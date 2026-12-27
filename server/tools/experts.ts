import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  DEFAULT_ROWS, EXPERT_RANKS, EXPERT_SORTS, EXPERT_SOURCES, INSTITUTION_WHEN, MAX_OFFSET, MAX_POSITION_TERMS, OPENALEX_DEFAULT_AUTHORS, OPENALEX_MAX_AUTHORS,
  OPENALEX_UNLINKED_NAMED, RECENT_YEARS, SCREEN_DEFAULT, SCREEN_MAX, TOPIC_FIELD_LABELS, TOPIC_FIELDS,
} from "../constants.js";
import type { ExpertPerson, ExpertSort, ExpertsOutput, OffsetPage, OpenAlexAuthorOutput, OpenAlexSummary, PersonScreening, ScreeningSummary } from "../output-types.js";
import { InputError } from "../services/ids.js";
import { RECENTLY_UPDATED, searchPeople } from "../services/people.js";
import { buildExpertQuery } from "../services/query.js";
import { expertRows } from "../services/people-csv.js";
import { READ_ONLY_ANNOTATIONS, peopleListError, toolResult } from "../services/result.js";
import { rememberPeople } from "../services/store.js";
import { openalexSource } from "../services/openalex.js";
import { rankExperts, SourceUnavailable, type RankedExperts, type RankQuery } from "../services/ranking.js";
import { countryName, readCountry, screenCandidates, screenProblem } from "../services/screen.js";
import { CountSchema, YearSchema } from "./schemas.js";
import { num, personEntry } from "./search.js";

export const quoted = (terms: string[]): string => terms.map(t => `“${t}”`).join(" or ");

const TermSchema = z.string().trim().min(1).max(200);
const PositionTermsSchema = (what: string) => z.array(z.string().trim().min(1).max(100)).max(MAX_POSITION_TERMS).default([]).describe(what);

/** What a reader should keep in mind about a list of ORCID's results as they came */
function caveat(sort: ExpertSort): string {
  const order = sort === "recently_updated" ? "Listed by when each record last changed" : "Listed by ORCID's relevance score";
  return `${order}, not by how much each person has published on the topic: one matching title counts as much as twenty. rank_by matching_works reads the records and counts. Records are kept by their owners, so someone missing may simply not list their work.`;
}

const ORDER: Record<ScreeningSummary["rank_by"], string> = {
  relevance: "in ORCID's relevance order",
  matching_works: "most matching works first",
  recent_matching_works: "most recent matching works first",
};

/** What a reader should keep in mind about a screened list */
function screeningCaveat(s: ScreeningSummary, sort: ExpertSort): string {
  const lines = ["Matching works are counted from the titles of each person's works, by the words of the topic and its synonyms; the search also matched keywords, biographies and grant titles, so someone can be found with no matching title. Current positions are employments with no end date. Records are kept by their owners, so a count is only as full as the record."];
  if (!s.complete) {
    lines.push(`Only the first ${num(s.limit)} of ${num(s.candidates)} candidates (${sort === "recently_updated" ? "most recently updated first" : "in ORCID's relevance order"}) were read: to screen everyone, narrow the search, with an institution for example, or raise screen_limit (up to ${SCREEN_MAX}).`);
  }
  return lines.join(" ");
}

/** The years asked for, as a reader would say them */
function rangeText(s: ScreeningSummary): string {
  const [a, b] = [s.published_since, s.published_until];
  return a != null && b != null ? (a === b ? `in ${a}` : `in ${a}–${b}`) : a != null ? `since ${a}` : `up to ${b}`;
}

/** A person's screening in a text reply, indented under their entry */
export function screeningLines(s: PersonScreening, summary: ScreeningSummary): string[] {
  const span = s.first_year == null ? "" : s.first_year === s.last_year ? `, ${s.first_year}` : `, ${s.first_year}–${s.last_year}`;
  let counts = `   Matching works: ${num(s.matching_works)} of ${num(s.works)}${span}; ${num(s.recent_matching_works)} since ${summary.recent_from}`;
  if (s.in_range != null) counts += `; ${num(s.in_range)} ${rangeText(summary)}`;
  const lines = [counts];
  for (const p of s.positions.slice(0, 3)) {
    lines.push(`   Now: ${[p.role, p.department, p.organization].filter(Boolean).join(", ")}${p.country ? ` (${countryName(p.country)})` : ""}`);
  }
  if (s.positions.length > 3) lines.push(`   and ${s.positions.length - 3} more current positions`);
  if (s.positions.length === 0) lines.push("   Now: no current position on the record");
  if (s.matching_titles.length > 0) lines.push(`   Matching titles: ${s.matching_titles.slice(0, 3).map(w => `“${w.title}”${w.year ? ` (${w.year})` : ""}`).join("; ")}`);
  return lines;
}

/** A person's OpenAlex figures in a text reply, indented under their entry */
export function openalexLines(a: OpenAlexAuthorOutput): string[] {
  const lines = [`   OpenAlex: ${num(a.matching_works)} matching work${a.matching_works === 1 ? "" : "s"} of ${num(a.works_count)}${a.h_index != null ? `; h-index ${a.h_index}` : ""}; ${num(a.cited_by_count)} citations`];
  if (a.institutions.length > 0) lines.push(`   Publishing now at: ${a.institutions.slice(0, 3).map(i => `${i.name}${i.country ? ` (${countryName(i.country)})` : ""}`).join("; ")}`);
  lines.push(`   OpenAlex profile: ${a.id}`);
  return lines;
}

export const OPENALEX_CAVEAT = "OpenAlex matched the topic in the titles and abstracts of works and counted each author's matching works; the counts are OpenAlex's, not the ORCID record's. OpenAlex builds author profiles automatically and sometimes merges two people or splits one: check a profile before relying on a count. Where OpenAlex and an ORCID record disagree, the record, kept by the person, is the better guide.";

/** Why OpenAlex cannot rank this search as asked, or null. */
export function openalexProblem(args: { topic: string; synonyms: string[]; also_require: string[]; departments: string[]; roles: string[] }): string | null {
  if (args.departments.length > 0 || args.roles.length > 0) {
    return "Departments and roles come from ORCID records, which ranking by OpenAlex does not read: leave them out, or use source orcid to screen ORCID records.";
  }
  const starred = [args.topic, ...args.synonyms, ...args.also_require].find(t => t.trim().endsWith("*"));
  if (starred) return `OpenAlex matches the forms of a word itself and takes no * endings: give whole words in place of “${starred.trim()}” (library, librarian).`;
  return null;
}

/** What OpenAlex did for a ranking, for the reply and the view */
export function openalexSummary(ranked: RankedExperts, maxAuthors: number, orcidFilters: string[]): OpenAlexSummary {
  const r = ranked.ranking;
  return {
    works_matched: r.works_matched,
    authors_read: r.authors_read,
    kept: r.authors.length + r.unlinked.length,
    unlinked: r.unlinked.length,
    unlinked_named: r.unlinked.slice(0, OPENALEX_UNLINKED_NAMED),
    orcid_filtered: ranked.orcid_filtered,
    institution: r.institution,
    excluded_institution: r.excluded_institution,
    max_authors: maxAuthors,
    excluded: r.excluded,
    filters: [...r.filters, ...orcidFilters],
    cost_usd: r.cost_usd,
    key: r.key,
    query_url: r.query_url,
  };
}

export function registerExpertTools(server: McpServer): void {
  registerAppTool(server, "orcid_find_experts", {
    title: "Find Experts on a Topic",
    description: `Find researchers who work on a topic: people whose work titles, keywords, biography or grant titles mention it, narrowed by institution, funding, peer reviewing and how recently their record changed. Each result gives the person's ORCID iD, names and organisations.

Screening reads the candidates' records to narrow and rank further: by how many of their works have the topic in the title and when they were published, and by the country, department and role of their current positions. It reads the first screen_limit candidates, about a tenth of a second each.

source openalex ranks instead with OpenAlex: it finds the works whose titles or abstracts hold the topic, counts each author's matching works, keeps those with an ORCID iD, and gets their profiles from ORCID. It is the better way to rank by output, and it adds h-index and citations; if OpenAlex is turned off or its daily budget is spent, the tool ranks from ORCID records instead and says why.

Use this for "who works on X", "experts on X at Y", "who has published most on X since 2020", "librarians in Canada who write about X". For a person by name use orcid_search.

Args:
  - topic (string): a word or phrase ("scoping review"). A phrase is matched as a phrase. One word may end in * to match its endings (librar* finds library, librarian, librarianship).
  - synonyms (string[], optional): other words for the topic, any of which may match ("evidence synthesis", "systematic review")
  - also_require (string[], optional): words or phrases that must match as well, in the same parts of the record (topic "systematic review" with also_require ["librar*"])
  - search_in (string[]): the parts of a record to search: titles (of works), keywords (chosen by the person), biography, funding (grant titles). Default all four. Titles find by far the most people.
  - institution (string, optional): only people with this organisation on their record, by name or ROR ID
  - institution_when (string): current (default), past or any. Applies to an organisation's name; ORCID cannot tell current from past for a ROR ID.
  - exclude_institution (string, optional): leave out people with this organisation on their record at any time, by name or ROR ID
  - has_funding (boolean): only people with grants on their record
  - reviews_for (string, optional): only people who list peer reviews for the journal with this ISSN (2046-4053)
  - active_since (string, optional): only records changed since this year, month or day (2025, 2025-06, 2025-06-30)
  - sort (string): relevance (default) or recently_updated: ORCID's order, and so which candidates screening reads first
  Screening (any of these reads the candidates' records):
  - published_since, published_until (number, optional): only people with a matching work published in these years
  - min_matching_works (number, optional): only people with at least this many works whose titles match, counted in those years when given
  - countries (string[], optional): only people with a current position in one of these countries: two-letter code (US) or English name
  - departments (string[], optional): only people with a current position in a department whose name contains one of these ("librar", "public health")
  - roles (string[], optional): only people with a current position whose role contains one of these ("librarian", "professor"). Country, department and role must all fit one position.
  - rank_by (string): relevance (default, ORCID's order), matching_works (most first, in the years asked for when given) or recent_matching_works (most in this year and the four before)
  - screen_limit (number): candidates to read, 10-${SCREEN_MAX} (default ${SCREEN_DEFAULT})
  Ranking by OpenAlex:
  - source (string): orcid (default) or openalex. With openalex, institution (name or ROR ID, current, past or any), exclude_institution, countries, published_since/until and min_matching_works are applied by OpenAlex; has_funding, reviews_for and active_since by ORCID; departments, roles, search_in, sort and screen_limit do not apply. No * endings: OpenAlex matches word forms itself. rank_by recent_matching_works counts the last ${RECENT_YEARS} years when no years are given.
  - max_authors (number): with openalex, leave out works with more authors than this (2-${OPENALEX_MAX_AUTHORS}, default ${OPENALEX_DEFAULT_AUTHORS}), so a consortium paper does not fill the list with its outside coauthors
  - count (number): results per page (1-100, default 25)
  - offset (number): results to skip, for the next page

Returns: the researchers, with the total found, the filters as applied and the query as sent to ORCID (or to OpenAlex). Ranked by OpenAlex, each person has their matching works, h-index, citations and where they publish now, and the reply says what the search cost. Without screening, results are in ORCID's relevance order, not ranked by how much each person has published on the topic. With screening, each person also has their works and matching works by year, their latest matching titles and their current positions, and the reply says how many candidates were read and why the others were left out. Organisations are every one on a record, past and present.`,
    inputSchema: z.object({
      topic: TermSchema.describe("A word or phrase to look for; one word may end in * to match its endings"),
      synonyms: z.array(TermSchema).max(10).default([]).describe("Other words for the topic, any of which may match"),
      also_require: z.array(TermSchema).max(5).default([]).describe("Words or phrases that must match as well"),
      search_in: z.array(z.enum(TOPIC_FIELDS)).min(1).max(TOPIC_FIELDS.length).default([...TOPIC_FIELDS]).describe("Parts of the record to search: titles, keywords, biography, funding (default all four)"),
      institution: z.string().trim().max(300).optional().describe("Only people with this organisation on their record: its name or ROR ID"),
      institution_when: z.enum(INSTITUTION_WHEN).default("current").describe("current (default), past or any; for an organisation's name only"),
      exclude_institution: z.string().trim().max(300).optional().describe("Leave out people with this organisation on their record: its name or ROR ID"),
      has_funding: z.boolean().default(false).describe("Only people with grants on their record"),
      reviews_for: z.string().trim().max(30).optional().describe("Only people who review for the journal with this ISSN"),
      active_since: z.string().trim().max(10).optional().describe("Only records changed since this year, month or day: 2025, 2025-06 or 2025-06-30"),
      sort: z.enum(EXPERT_SORTS).default("relevance").describe("relevance (default) or recently_updated"),
      published_since: YearSchema.optional().describe("Screening: only people with a matching work published in or after this year"),
      published_until: YearSchema.optional().describe("Screening: only people with a matching work published in or before this year"),
      min_matching_works: z.coerce.number().int().min(1).max(1000).optional().describe("Screening: only people with at least this many works whose titles match"),
      countries: PositionTermsSchema("Screening: only people with a current position in one of these countries (US, or United States)"),
      departments: PositionTermsSchema("Screening: only people with a current position in a department whose name contains one of these"),
      roles: PositionTermsSchema("Screening: only people with a current position whose role contains one of these"),
      rank_by: z.enum(EXPERT_RANKS).default("relevance").describe("relevance (default), matching_works or recent_matching_works; the last two read the candidates' records"),
      screen_limit: z.number().int().min(10).max(SCREEN_MAX).default(SCREEN_DEFAULT).describe(`Screening: candidates to read (10-${SCREEN_MAX}, default ${SCREEN_DEFAULT}), about a tenth of a second each`),
      source: z.enum(EXPERT_SOURCES).default("orcid").describe("orcid (default) or openalex: rank authors by matching works in OpenAlex, with profiles from ORCID"),
      max_authors: z.number().int().min(2).max(OPENALEX_MAX_AUTHORS).default(OPENALEX_DEFAULT_AUTHORS).describe(`With source openalex: leave out works with more authors than this (default ${OPENALEX_DEFAULT_AUTHORS})`),
      count: CountSchema("Researchers", DEFAULT_ROWS),
      offset: z.number().int().min(0).max(MAX_OFFSET - 1).default(0).describe("Results to skip, for the next page: the reply says which offset to use. ORCID pages only to result 10,000."),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/find-experts.html" } },
  }, async (args) => {
    try {
      const built = buildExpertQuery(args);
      if (built.problem !== null) throw new InputError(built.problem);
      const sort = args.sort === "recently_updated" ? RECENTLY_UPDATED : undefined;

      let fallback: string | null = null;
      let ranked: RankedExperts | null = null;
      const rankNotes: string[] = [];
      if (args.source === "openalex") {
        const problem = openalexProblem(args) ?? screenProblem(args);
        if (problem) throw new InputError(problem);
        const thisYear = new Date().getUTCFullYear();
        const recent = args.rank_by === "recent_matching_works" && args.published_since == null && args.published_until == null;
        if (recent) rankNotes.push(`rank_by recent_matching_works counts works published since ${thisYear - RECENT_YEARS + 1}.`);
        const query: RankQuery = {
          terms: [args.topic, ...args.synonyms],
          also_require: args.also_require,
          published_since: args.published_since ?? (recent ? thisYear - RECENT_YEARS + 1 : null),
          published_until: args.published_until ?? null,
          institution: args.institution || null,
          institution_when: args.institution_when,
          exclude_institution: args.exclude_institution || null,
          countries: [...new Set(args.countries.map(c => readCountry(c)).filter((c): c is string => c !== null))],
          min_matching_works: args.min_matching_works ?? 1,
          max_authors: args.max_authors,
        };
        try {
          const off = openalexSource.unavailable();
          if (off) throw new SourceUnavailable(off);
          ranked = await rankExperts(openalexSource, query, built.orcid_only);
        } catch (e) {
          if (!(e instanceof SourceUnavailable)) throw e;
          fallback = e.message;
        }
      }
      const screens = fallback !== null || args.published_since != null || args.published_until != null || args.min_matching_works != null
        || args.countries.length > 0 || args.departments.length > 0 || args.roles.length > 0 || args.rank_by !== "relevance";

      let people: ExpertPerson[];
      let page: OffsetPage;
      let capped = false;
      let screening: ScreeningSummary | null = null;
      let openalex: OpenAlexSummary | null = null;
      if (ranked) {
        const r = ranked.ranking;
        openalex = openalexSummary(ranked, args.max_authors, built.orcid_only_filters);
        rankNotes.push(...r.notes);
        rememberPeople({ label: `experts on ${quoted([args.topic, ...args.synonyms])}, ranked by OpenAlex`, tool: "orcid_find_experts", ...expertRows(ranked.people) });
        people = ranked.people.slice(args.offset, args.offset + args.count);
        const end = args.offset + people.length;
        page = { offset: args.offset, count: people.length, rows: args.count, total: ranked.people.length, next: people.length > 0 && end < ranked.people.length ? end : null };
      } else if (screens) {
        const problem = screenProblem(args);
        if (problem) throw new InputError(problem);
        const screened = await screenCandidates({
          solr: built.solr,
          sort,
          terms: [args.topic, ...args.synonyms],
          limit: args.screen_limit,
          rank_by: fallback !== null && args.rank_by === "relevance" ? "matching_works" : args.rank_by,
          published_since: args.published_since,
          published_until: args.published_until,
          min_matching_works: args.min_matching_works,
          countries: args.countries,
          departments: args.departments,
          roles: args.roles,
        });
        screening = screened.summary;
        rememberPeople({ label: `experts on ${quoted([args.topic, ...args.synonyms])}, screened`, tool: "orcid_find_experts", ...expertRows(screened.people) });
        people = screened.people.slice(args.offset, args.offset + args.count);
        const end = args.offset + people.length;
        page = { offset: args.offset, count: people.length, rows: args.count, total: screened.people.length, next: people.length > 0 && end < screened.people.length ? end : null };
      } else {
        const found = await searchPeople(built.solr, args.count, args.offset, sort);
        people = found.people.map(p => ({ ...p, screening: null, openalex: null }));
        page = found.page;
        capped = found.capped;
        rememberPeople({ label: `experts on ${quoted([args.topic, ...args.synonyms])}${args.offset > 0 || page.total > people.length ? ` (${num(args.offset + 1)}–${num(args.offset + people.length)} of ${num(page.total)})` : ""}`, tool: "orcid_find_experts", ...expertRows(people) });
      }

      const output: ExpertsOutput = {
        topic: args.topic,
        synonyms: args.synonyms,
        also_require: args.also_require,
        search_in: [...new Set(args.search_in)],
        institution: args.institution || null,
        institution_when: args.institution_when,
        exclude_institution: args.exclude_institution || null,
        has_funding: args.has_funding,
        reviews_for: built.reviews_for,
        active_since: built.active_since,
        sort: args.sort,
        filters: openalex ? [] : built.filters,
        notes: openalex ? rankNotes : built.notes,
        solr_query: built.solr,
        page,
        capped,
        people,
        screening,
        source_asked: args.source,
        source: openalex ? "openalex" : "orcid",
        fallback,
        openalex,
      };

      if (openalex) return toolResult(openalexReply(args, output, openalex, rankNotes), output);

      const about = [
        `Topic: ${quoted([args.topic, ...args.synonyms])}${args.also_require.length > 0 ? `; also requiring ${quoted(args.also_require).replace(/ or /g, " and ")}` : ""}.`,
        `Searched in: ${output.search_in.map(f => TOPIC_FIELD_LABELS[f]).join(", ")}.`,
        ...(built.filters.length > 0 ? [`Filters: ${built.filters.join("; ")}.`] : []),
        ...built.notes.map(n => `Note: ${n}`),
        `Query sent to ORCID: ${built.solr}`,
      ];

      if (fallback) about.unshift(`Note: OpenAlex was asked for but could not be used: ${fallback} Ranked instead by reading ORCID records.`);

      if (screening) {
        const s = screening;
        about.push(`Screening: read the records of ${num(s.screened)} of ${num(s.candidates)} candidates${s.unreadable > 0 ? `; ${num(s.unreadable)} could not be read and ${s.unreadable === 1 ? "is" : "are"} left out` : ""}.`);
        if (s.filters.length > 0) about.push(`Kept only people ${s.filters.join("; ")}.`);
        if (s.excluded.length > 0) about.push(`Left out: ${s.excluded.map(e => `${num(e.count)} with ${e.reason}`).join("; ")}.`);
        if (people.length === 0) {
          const none = args.offset > 0 ? `No researchers on this page (${num(page.total)} passed the screening).` : `None of the ${num(s.screened)} candidates read passed the screening.`;
          return toolResult([none, ...about, screeningCaveat(s, args.sort)].join("\n"), output);
        }
        const lines = [
          `ORCID experts: ${num(s.passed)} of the ${num(s.screened)} candidates read passed; showing ${num(args.offset + 1)}–${num(args.offset + people.length)}, ${ORDER[s.rank_by]}.`,
          ...about,
          "",
          people.map((p, i) => [personEntry(p, args.offset + i + 1), ...(p.screening ? screeningLines(p.screening, s) : [])].join("\n")).join("\n\n"),
          "",
        ];
        if (page.next !== null) lines.push(`More results: call again with offset=${page.next}; the records already read are reused.`);
        lines.push(screeningCaveat(s, args.sort));
        lines.push("orcid_read_record gives a person's profile; orcid_read_works their works.");
        return toolResult(lines.join("\n"), output);
      }

      if (people.length === 0) {
        const none = args.offset > 0
          ? `No researchers on this page (${num(page.total)} in all).`
          : `No researchers found for ${quoted([args.topic])}${built.filters.length > 0 ? " with these filters" : ""}. Try synonyms, all four parts of the record in search_in, or fewer filters.`;
        return toolResult([none, ...about].join("\n"), output);
      }

      const lines = [
        `ORCID experts: ${num(page.total)} researcher${page.total === 1 ? "" : "s"}; showing ${num(args.offset + 1)}–${num(args.offset + people.length)}${args.sort === "recently_updated" ? ", most recently updated first" : ""}.`,
        ...about,
        "",
        people.map((p, i) => personEntry(p, args.offset + i + 1)).join("\n\n"),
        "",
      ];
      if (page.next !== null) lines.push(`More results: call again with offset=${page.next}.`);
      else if (capped) lines.push("ORCID pages only to result 10,000: narrow the search to reach people past that.");
      lines.push(caveat(args.sort));
      lines.push("orcid_read_record gives a person's profile; orcid_read_works their works.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return peopleListError(error);
    }
  });
}

/** The reply for a list OpenAlex ranked */
function openalexReply(args: { topic: string; synonyms: string[]; also_require: string[]; offset: number; count: number }, output: ExpertsOutput, o: OpenAlexSummary, notes: string[]): string {
  const people = output.people;
  const about = [
    `Topic: ${quoted([args.topic, ...args.synonyms])}${args.also_require.length > 0 ? `; also requiring ${quoted(args.also_require).replace(/ or /g, " and ")}` : ""}.`,
    "Searched in: titles and abstracts of works, in OpenAlex.",
    `OpenAlex: ${num(o.works_matched)} works matched, leaving out works with more than ${num(o.max_authors)} authors; read the ${num(o.authors_read)} authors with most matching works; kept ${num(o.kept)}.`,
    ...(o.filters.length > 0 ? [`Kept only people ${o.filters.join("; ")}.`] : []),
    ...(o.excluded.length > 0 ? [`Left out: ${o.excluded.map(e => `${num(e.count)} ${e.reason}`).join("; ")}.`] : []),
    ...(o.unlinked > 0 ? [`Not listed, as OpenAlex has no ORCID iD for them: ${num(o.unlinked)}, including ${o.unlinked_named.map(u => `${u.name} (${u.matching_works})`).join("; ")}.`] : []),
    ...(o.orcid_filtered > 0 ? [`Left out by ORCID's own filters (grants, peer reviews or recent change): ${num(o.orcid_filtered)}.`] : []),
    ...notes.map(n => `Note: ${n}`),
    `OpenAlex ranking request: ${o.query_url}`,
    `OpenAlex charged $${o.cost_usd.toFixed(4)} for this search, from ${o.key ? "the OpenAlex key's budget of $1 a day" : "the free budget of $0.10 a day shared by this IP address (a free OPENALEX_API_KEY gives $1 a day)"}.`,
  ];
  if (people.length === 0) {
    const none = args.offset > 0 ? `No researchers on this page (${num(output.page.total)} in all).` : "OpenAlex found no one with an ORCID iD who passed these limits.";
    return [none, ...about, OPENALEX_CAVEAT].join("\n");
  }
  const lines = [
    `ORCID experts ranked by OpenAlex: ${num(output.page.total)} researcher${output.page.total === 1 ? "" : "s"} with an ORCID iD; showing ${num(args.offset + 1)}–${num(args.offset + people.length)}, most matching works first.`,
    ...about,
    "",
    people.map((p, i) => [personEntry(p, args.offset + i + 1), ...(p.openalex ? openalexLines(p.openalex) : [])].join("\n")).join("\n\n"),
    "",
  ];
  if (output.page.next !== null) lines.push(`More results: call again with offset=${output.page.next}; OpenAlex is not asked again.`);
  lines.push(OPENALEX_CAVEAT);
  lines.push("orcid_read_record gives a person's profile; orcid_read_works their works; orcid_snowball the people they work with.");
  return lines.join("\n");
}
