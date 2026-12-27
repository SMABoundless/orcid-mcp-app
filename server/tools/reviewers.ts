import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import {
  CONFLICT_DEFAULT_YEARS, CONFLICT_MAX_AUTHORS, CONFLICT_MAX_REVIEWERS, CONFLICT_MAX_YEARS, EXPERT_SOURCES, MAX_POSITION_TERMS, OPENALEX_DEFAULT_AUTHORS,
  OPENALEX_MAX_AUTHORS, PANEL_DEFAULT_SIZE, PANEL_MAX_PEOPLE, PANEL_MAX_SIZE, REVIEWERS_DEFAULT_CANDIDATES, REVIEWERS_DEFAULT_MIN_WORKS, SCREEN_DEFAULT,
  SCREEN_MAX, TOPIC_FIELDS,
} from "../constants.js";
import type { ExpertPerson, OpenAlexSummary, PanelMember, PanelOutput, ReviewersOutput, ScreeningSummary } from "../output-types.js";
import { checkConflicts, readProfiles, type Profile } from "../services/conflicts.js";
import { InputError, readOrcid } from "../services/ids.js";
import { openalexSource } from "../services/openalex.js";
import { buildPanel } from "../services/panel.js";
import { expertRows } from "../services/people-csv.js";
import { buildExpertQuery } from "../services/query.js";
import { rankExperts, SourceUnavailable, type RankQuery } from "../services/ranking.js";
import { READ_ONLY_ANNOTATIONS, peopleListError, toolError, toolResult } from "../services/result.js";
import { countryName, readCountry, screenCandidates, screenProblem } from "../services/screen.js";
import { lastPeople, rememberPeople, type Cell, type PeopleRow } from "../services/store.js";
import { organizationText } from "./conflicts.js";
import { OPENALEX_CAVEAT, openalexLines, openalexProblem, openalexSummary, quoted, screeningLines } from "./experts.js";
import { OrcidIdSchema, YearSchema } from "./schemas.js";
import { num, personEntry } from "./search.js";

const TermSchema = z.string().trim().min(1).max(200);

/** iDs in their usual form, without repeats; an InputError naming any that are not iDs */
function readIds(values: string[], what: string): string[] {
  const out: string[] = [];
  const bad: string[] = [];
  for (const v of values) {
    const r = readOrcid(v);
    if (r.orcid === null) bad.push(`"${v}"`);
    else if (!out.includes(r.orcid)) out.push(r.orcid);
  }
  if (bad.length > 0) throw new InputError(`Not ORCID iDs in ${what}: ${bad.join(", ")}.`);
  return out;
}

const REVIEWER_CAVEAT = "Suggested reviewers are the ranked candidates whose records show no work published with an author, and no organisation shared with one, in the years checked. Records show only what has been added to them, and advisors, family, money and friendships are not on ORCID: ask each reviewer to declare their conflicts.";

// ---------- Finding reviewers ----------

interface Candidates {
  people: ExpertPerson[];
  source: "orcid" | "openalex";
  fallback: string | null;
  openalex: OpenAlexSummary | null;
  screening: ScreeningSummary | null;
  notes: string[];
  query: string;
}

interface FindArgs {
  topic: string;
  synonyms: string[];
  source: "orcid" | "openalex";
  published_since?: number;
  countries: string[];
  exclude_institution?: string;
  min_matching_works: number;
  max_authors: number;
  screen_limit: number;
}

/** The topic's experts, ranked by OpenAlex or, failing that, by reading ORCID records */
async function candidatesFor(args: FindArgs): Promise<Candidates> {
  const codes = [...new Set(args.countries.map(c => readCountry(c)).filter((c): c is string => c !== null))];
  let fallback: string | null = null;
  if (args.source === "openalex") {
    const problem = openalexProblem({ topic: args.topic, synonyms: args.synonyms, also_require: [], departments: [], roles: [] });
    if (problem) throw new InputError(problem);
    const query: RankQuery = {
      terms: [args.topic, ...args.synonyms], also_require: [], published_since: args.published_since ?? null, published_until: null,
      institution: null, institution_when: "current", exclude_institution: args.exclude_institution || null, countries: codes,
      min_matching_works: args.min_matching_works, max_authors: args.max_authors,
    };
    try {
      const off = openalexSource.unavailable();
      if (off) throw new SourceUnavailable(off);
      const ranked = await rankExperts(openalexSource, query, []);
      return { people: ranked.people, source: "openalex", fallback: null, openalex: openalexSummary(ranked, args.max_authors, []), screening: null, notes: ranked.ranking.notes, query: ranked.ranking.query_url };
    } catch (e) {
      if (!(e instanceof SourceUnavailable)) throw e;
      fallback = e.message;
    }
  }
  const built = buildExpertQuery({ topic: args.topic, synonyms: args.synonyms, search_in: [...TOPIC_FIELDS], institution_when: "current", exclude_institution: args.exclude_institution });
  if (built.problem !== null) throw new InputError(built.problem);
  const screened = await screenCandidates({
    solr: built.solr, terms: [args.topic, ...args.synonyms], limit: args.screen_limit, rank_by: "matching_works",
    published_since: args.published_since, min_matching_works: args.min_matching_works, countries: args.countries,
  });
  return { people: screened.people, source: "orcid", fallback, openalex: null, screening: screened.summary, notes: built.notes, query: built.solr };
}

/** A reviewer's figures as one line under their entry */
function figureLines(p: ExpertPerson, s: ScreeningSummary | null): string[] {
  if (p.openalex) return openalexLines(p.openalex).slice(0, 2);
  if (p.screening && s) return screeningLines(p.screening, s).slice(0, 2);
  return [];
}

// ---------- Panels ----------

const STAGE: Record<string, string> = { early: "early-career", mid: "mid-career", senior: "senior" };

function memberLine(m: PanelMember, i: number): string {
  const facts = [
    m.organizations.length > 0 ? m.organizations.slice(0, 2).join("; ") : "no current employment on the record",
    m.country ? countryName(m.country) : null,
    m.career_stage ? `${STAGE[m.career_stage]} (earliest work ${m.first_year})` : "career stage unknown (no dated works)",
  ].filter(Boolean);
  return `${i}. ${m.name} — ${m.orcid} (#${m.rank} on the list)\n   ${facts.join(" · ")}\n   Why: ${m.note}`;
}

const PANEL_CAVEAT = "Career stage is read from the year of the earliest dated work on the record, which a sparse or recent record makes late; institution and country from current employment. Two people count as coauthors when both records list a work from the years checked. Check each choice before inviting anyone.";

export function registerReviewerTools(server: McpServer): void {
  registerAppTool(server, "orcid_find_reviewers", {
    title: "Find Reviewers for a Manuscript or Grant",
    description: `Suggest reviewers for a manuscript or grant: experts on its topic who have no conflict of interest with its authors.

Ranks the topic's experts (by OpenAlex, matching works in titles and abstracts; or, if OpenAlex is off or source is orcid, by reading ORCID records), leaves out the authors, and checks the first max_candidates against every author as orcid_check_conflicts does: works published together, including coauthors an author's works name by iD, and organisations shared, in the last few years. The clear ones are suggested, in rank order; the others are listed with the evidence.

Use this for "suggest reviewers for this paper", "who could review this grant without a conflict". Follow with orcid_build_panel to pick a balanced few, or orcid_export_csv to save the list.

Args:
  - topic (string): the manuscript's or grant's subject, as a word or phrase
  - synonyms (string[], optional): other words for it, any of which may match
  - authors (string[]): the authors' or applicants' ORCID iDs (1-${CONFLICT_MAX_AUTHORS})
  - source (string): openalex (default) or orcid
  - published_since (number, optional): only people with matching works published since this year
  - countries (string[], optional): only people working now in these countries (code or English name)
  - exclude_institution (string, optional): leave out people at this organisation, by name or ROR ID
  - min_matching_works (number): at least this many matching works (default ${REVIEWERS_DEFAULT_MIN_WORKS})
  - max_candidates (number): ranked candidates to check (1-${CONFLICT_MAX_REVIEWERS}, default ${REVIEWERS_DEFAULT_CANDIDATES}); each record takes about a tenth of a second
  - years (number): years back to look for conflicts (1-${CONFLICT_MAX_YEARS}, default ${CONFLICT_DEFAULT_YEARS})
  - max_authors (number): with OpenAlex, leave out works with more authors than this (default ${OPENALEX_DEFAULT_AUTHORS})
  - screen_limit (number): with ORCID, candidates to read for ranking (10-${SCREEN_MAX}, default ${SCREEN_DEFAULT})

Returns: the suggested reviewers, each with their organisations and matching works; the candidates left out for a possible conflict, with the author and the evidence; and how the candidates were ranked.`,
    inputSchema: z.object({
      topic: TermSchema.describe("The manuscript's or grant's subject"),
      synonyms: z.array(TermSchema).max(10).default([]).describe("Other words for the topic, any of which may match"),
      authors: z.array(OrcidIdSchema).min(1).max(CONFLICT_MAX_AUTHORS).describe(`The authors' or applicants' ORCID iDs (1-${CONFLICT_MAX_AUTHORS})`),
      source: z.enum(EXPERT_SOURCES).default("openalex").describe("openalex (default) or orcid"),
      published_since: YearSchema.optional().describe("Only people with matching works published since this year"),
      countries: z.array(z.string().trim().min(1).max(100)).max(MAX_POSITION_TERMS).default([]).describe("Only people working now in these countries"),
      exclude_institution: z.string().trim().max(300).optional().describe("Leave out people at this organisation: its name or ROR ID"),
      min_matching_works: z.coerce.number().int().min(1).max(1000).default(REVIEWERS_DEFAULT_MIN_WORKS).describe(`At least this many matching works (default ${REVIEWERS_DEFAULT_MIN_WORKS})`),
      max_candidates: z.number().int().min(1).max(CONFLICT_MAX_REVIEWERS).default(REVIEWERS_DEFAULT_CANDIDATES).describe(`Ranked candidates to check for conflicts (default ${REVIEWERS_DEFAULT_CANDIDATES})`),
      years: z.coerce.number().int().min(1).max(CONFLICT_MAX_YEARS).default(CONFLICT_DEFAULT_YEARS).describe(`Years back to look for conflicts (default ${CONFLICT_DEFAULT_YEARS})`),
      max_authors: z.number().int().min(2).max(OPENALEX_MAX_AUTHORS).default(OPENALEX_DEFAULT_AUTHORS).describe(`With OpenAlex: leave out works with more authors than this (default ${OPENALEX_DEFAULT_AUTHORS})`),
      screen_limit: z.number().int().min(10).max(SCREEN_MAX).default(SCREEN_DEFAULT).describe(`With ORCID: candidates to read for ranking (default ${SCREEN_DEFAULT})`),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/find-reviewers.html" } },
  }, async args => {
    try {
      const authorIds = readIds(args.authors, "authors");
      const problem = screenProblem({ published_since: args.published_since, countries: args.countries });
      if (problem) throw new InputError(problem);
      const found = await candidatesFor(args);
      const pool = found.people.filter(p => !authorIds.includes(p.orcid));
      const checked = pool.slice(0, args.max_candidates);

      const c = await checkConflicts({ authors: authorIds, reviewers: checked.map(p => p.orcid), years: args.years });
      const suggested: ExpertPerson[] = [];
      const leftOut: ReviewersOutput["left_out"] = [];
      const unread: ReviewersOutput["unread"] = [];
      c.reviewers.forEach((r, i) => {
        if (r.error) unread.push(r);
        else if (r.conflicts > 0) leftOut.push({ person: r, pairs: c.pairs.filter(p => p.reviewer === r.orcid) });
        // In the ranking's own entry, under the iD it gave
        else suggested.push(checked[i]);
      });

      const filters: string[] = [];
      if (args.published_since != null) filters.push(`with matching works since ${args.published_since}`);
      if (args.countries.length > 0) filters.push(`working now in ${args.countries.map(x => countryName(readCountry(x) ?? x)).join(" or ")}`);
      if (args.exclude_institution) filters.push(`not at ${args.exclude_institution}`);
      filters.push(`with at least ${args.min_matching_works} matching work${args.min_matching_works === 1 ? "" : "s"}`);

      const output: ReviewersOutput = {
        topic: args.topic, synonyms: args.synonyms, authors: c.authors, years: args.years, from: c.from, to: c.to,
        source_asked: args.source, source: found.source, fallback: found.fallback, openalex: found.openalex, screening: found.screening,
        filters, notes: found.notes, query: found.query, candidates_found: pool.length, candidates_checked: checked.length, suggested, left_out: leftOut, unread,
      };

      const rows = expertRows(suggested);
      rememberPeople({
        label: `reviewers for ${quoted([args.topic, ...args.synonyms])}`,
        tool: "orcid_find_reviewers",
        columns: [...rows.columns, "conflict_check"],
        rows: rows.rows.map(r => ({ ...r, values: { ...r.values, conflict_check: "none found" } })),
      });

      const names = new Map(c.authors.map(a => [a.orcid, a.name]));
      const lines = [
        `ORCID reviewer finder: ${num(suggested.length)} suggested reviewer${suggested.length === 1 ? "" : "s"} for ${quoted([args.topic, ...args.synonyms])}, from the top ${num(checked.length)} of ${num(pool.length)} ranked candidates; ${num(leftOut.length)} left out for a possible conflict since ${c.from}.`,
        `Authors: ${c.authors.map(a => `${a.name} (${a.orcid})${a.error ? ` — not read: ${a.error}` : ""}`).join("; ")}.`,
        found.source === "openalex"
          ? `Ranked by OpenAlex: matching works in titles and abstracts, leaving out works with more than ${num(args.max_authors)} authors; ${num(found.openalex!.works_matched)} works matched. OpenAlex charged $${found.openalex!.cost_usd.toFixed(4)}.`
          : `Ranked by reading ORCID records: matching works in titles, among the first ${num(found.screening!.screened)} of ${num(found.screening!.candidates)} candidates.`,
        `Kept only people ${filters.join("; ")}.`,
      ];
      if (found.fallback) lines.push(`OpenAlex was asked for but could not be used: ${found.fallback} Ranked instead by reading ORCID records.`);
      for (const n of found.notes) lines.push(`Note: ${n}`);
      if (pool.length > checked.length) lines.push(`${num(pool.length - checked.length)} more candidates were not checked: raise max_candidates (up to ${CONFLICT_MAX_REVIEWERS}) for more.`);

      if (suggested.length > 0) {
        lines.push("", "Suggested reviewers:", suggested.map((p, i) => [personEntry(p, i + 1), ...figureLines(p, found.screening)].join("\n")).join("\n\n"));
      } else {
        lines.push("", checked.length === 0 ? "No candidates were found within these limits." : "Every candidate checked shares a work or an organisation with an author: raise max_candidates, or widen the topic.");
      }
      if (leftOut.length > 0) {
        lines.push("", "Left out for a possible conflict:");
        for (const { person, pairs } of leftOut) {
          const why = pairs.map(p => {
            const parts = [
              ...(p.work_count > 0 ? [`${num(p.work_count)} shared work${p.work_count === 1 ? "" : "s"}`] : []),
              ...p.organizations.map(o => `same organisation: ${organizationText(o)}`),
            ];
            return `with ${names.get(p.author) ?? p.author}: ${parts.join("; ")}`;
          });
          lines.push(`- ${person.name} (${person.orcid}): ${why.join(" | ")}`);
        }
      }
      if (unread.length > 0) lines.push("", `Not read, so not checked or suggested: ${unread.map(u => `${u.orcid}: ${u.error}`).join("; ")}`);
      lines.push("", REVIEWER_CAVEAT);
      if (found.source === "openalex") lines.push(OPENALEX_CAVEAT);
      lines.push("orcid_build_panel picks a balanced few from these; orcid_export_csv saves them as a spreadsheet.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return peopleListError(error);
    }
  });

  registerAppTool(server, "orcid_build_panel", {
    title: "Build a Balanced Review Panel",
    description: `Pick a review panel from a ranked list of people: the highest ranked, with at most so many from one institution or country, no two who published together lately, and a spread of countries and career stages.

Reads each person's record for their current institution and country, their earliest dated work (career stage: early under 10 years ago, mid 10-19, senior 20 or more) and their works. People are taken in list order under the limits; with balance on, someone who adds a country or a career stage the panel lacks may be taken ahead of up to five people ranked above them for each. The reply names alternates who would fit if a member declines, who was passed over and why, and what the panel lacks.

With no orcid_ids it uses the people orcid_find_reviewers, orcid_find_experts, orcid_snowball or orcid_search last listed, the first ${PANEL_MAX_PEOPLE}. Use it after orcid_find_reviewers, whose list is already clear of conflicts with the authors.

Args:
  - orcid_ids (string[], optional): the people to choose from, best first (up to ${PANEL_MAX_PEOPLE}). Leave out to use the last list.
  - size (number): members wanted (1-${PANEL_MAX_SIZE}, default ${PANEL_DEFAULT_SIZE})
  - max_per_institution (number): at most this many from one institution (default 1)
  - max_per_country (number, optional): at most this many from one country
  - avoid_coauthors (boolean): no two members who list a work from the last few years in common (default true)
  - balance (boolean): let people who add a country or career stage move up (default true); false keeps strict list order under the limits
  - years (number): the years, back from this year, in which a shared work makes two people coauthors (default ${CONFLICT_DEFAULT_YEARS})

Returns: the members, each with their rank on the list, institution, country, career stage and why they were picked; alternates; people passed over, with why; the panel's countries and stages; and its gaps.`,
    inputSchema: z.object({
      orcid_ids: z.array(OrcidIdSchema).min(1).max(PANEL_MAX_PEOPLE).optional().describe(`The people to choose from, best first (up to ${PANEL_MAX_PEOPLE}). Leave out to use the last list.`),
      size: z.number().int().min(1).max(PANEL_MAX_SIZE).default(PANEL_DEFAULT_SIZE).describe(`Members wanted (default ${PANEL_DEFAULT_SIZE})`),
      max_per_institution: z.number().int().min(1).max(PANEL_MAX_SIZE).default(1).describe("At most this many from one institution (default 1)"),
      max_per_country: z.number().int().min(1).max(PANEL_MAX_SIZE).optional().describe("At most this many from one country"),
      avoid_coauthors: z.boolean().default(true).describe("No two members who published together lately (default true)"),
      balance: z.boolean().default(true).describe("Let people who add a country or career stage move up (default true)"),
      years: z.coerce.number().int().min(1).max(CONFLICT_MAX_YEARS).default(CONFLICT_DEFAULT_YEARS).describe(`Years in which a shared work makes two people coauthors (default ${CONFLICT_DEFAULT_YEARS})`),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/build-panel.html" } },
  }, async args => {
    try {
      const list = args.orcid_ids ? null : lastPeople();
      if (!args.orcid_ids && !list) throw new InputError("Give the people to choose from as orcid_ids, or list them first with orcid_find_reviewers, orcid_find_experts or orcid_snowball.");
      const ids = args.orcid_ids ? readIds(args.orcid_ids, "orcid_ids") : list!.rows.slice(0, PANEL_MAX_PEOPLE).map(r => r.person.orcid);
      const read = await readProfiles(ids);
      const profiles: Profile[] = [];
      const unread: PanelOutput["unread"] = [];
      // A retired duplicate is read under its current iD: the list knows it by the one it gave
      const askedAs = new Map<string, string>();
      for (const id of ids) {
        const p = read.get(id);
        if (!p) continue;
        if ("error" in p) unread.push({ orcid: id, error: p.error });
        else if (!askedAs.has(p.orcid)) {
          askedAs.set(p.orcid, id);
          profiles.push(p);
        }
      }
      const panel = buildPanel(profiles, {
        size: args.size, max_per_institution: args.max_per_institution, max_per_country: args.max_per_country ?? null,
        avoid_coauthors: args.avoid_coauthors, balance: args.balance, years: args.years,
      });
      // Ranks count the people read, in list order; give them back as places on the list
      const place = new Map(ids.map((id, i) => [id, i + 1]));
      const placed = (m: PanelMember): PanelMember => ({ ...m, rank: place.get(askedAs.get(m.orcid) ?? m.orcid) ?? m.rank });
      const label = list ? list.label : "the iDs given";
      const output: PanelOutput = {
        size: args.size, list_label: label, people_from: list ? "list" : "given", considered: profiles.length,
        max_per_institution: args.max_per_institution, max_per_country: args.max_per_country ?? null, avoid_coauthors: args.avoid_coauthors,
        balance: args.balance, years: args.years,
        members: panel.members.map(placed), alternates: panel.alternates.map(placed), passed_over: panel.passed_over.map(placed),
        countries: panel.countries, stages: panel.stages, gaps: panel.gaps, unread,
      };

      // The panel and its alternates as the last list, keeping the figures the list they came from gave them
      const original = new Map((list?.rows ?? []).map(r => [r.person.orcid, r]));
      const rowOf = (m: PanelMember, role: string): PeopleRow => {
        const from = original.get(askedAs.get(m.orcid) ?? m.orcid);
        const values: Record<string, Cell> = {
          ...(from?.values ?? {}), panel: role, panel_note: m.note, country: m.country ? countryName(m.country) : null,
          career_stage: m.career_stage, first_work_year: m.first_year,
        };
        return { person: from?.person ?? { orcid: m.orcid, url: m.url, name: m.name, given: null, family: null, credit_name: null, other_names: [], institutions: m.organizations, emails: [] }, values };
      };
      rememberPeople({
        label: `a panel of ${output.members.length} from ${label}`,
        tool: "orcid_build_panel",
        columns: [...(list?.columns ?? []), "panel", "panel_note", "country", "career_stage", "first_work_year"],
        rows: [...output.members.map(m => rowOf(m, "member")), ...output.alternates.map(m => rowOf(m, "alternate"))],
      });

      const limits = [
        `at most ${args.max_per_institution} per institution`,
        ...(args.max_per_country ? [`at most ${args.max_per_country} per country`] : []),
        ...(args.avoid_coauthors ? [`no two who published together since ${new Date().getUTCFullYear() - args.years}`] : []),
        args.balance ? "balanced for country and career stage" : "strict list order",
      ];
      const lines = [
        `ORCID panel: ${num(output.members.length)} of ${num(args.size)} picked from ${num(profiles.length)} ${profiles.length === 1 ? "person" : "people"} (${label}); ${limits.join("; ")}.`,
      ];
      if (output.countries.length > 0) lines.push(`Countries: ${output.countries.map(c => `${c.name} ${c.count}`).join(", ")}.`);
      if (output.stages.length > 0) lines.push(`Career stages: ${output.stages.map(s => `${STAGE[s.stage]} ${s.count}`).join(", ")}.`);
      lines.push("", output.members.map((m, i) => memberLine(m, i + 1)).join("\n\n"));
      if (output.gaps.length > 0) lines.push("", "Gaps:", ...output.gaps.map(g => `- ${g}`));
      if (output.alternates.length > 0) lines.push("", `Alternates, should a member decline: ${output.alternates.map(m => `${m.name} (#${m.rank}; ${m.note})`).join("; ")}.`);
      if (output.passed_over.length > 0) lines.push("", `Passed over: ${output.passed_over.map(m => `${m.name} (#${m.rank}): ${m.note}`).join("; ")}.`);
      if (unread.length > 0) lines.push("", `Not read, so not considered: ${unread.map(u => `${u.orcid}: ${u.error}`).join("; ")}`);
      if (!list || list.tool !== "orcid_find_reviewers") lines.push("", "These people were not checked for conflicts with any authors: orcid_check_conflicts does that.");
      lines.push("", PANEL_CAVEAT, "orcid_export_csv saves the panel and alternates as a spreadsheet.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });
}
