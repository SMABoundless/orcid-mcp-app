import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { DEFAULT_ROWS, EXPERT_SORTS, INSTITUTION_WHEN, MAX_OFFSET, TOPIC_FIELD_LABELS, TOPIC_FIELDS } from "../constants.js";
import type { ExpertSort, ExpertsOutput } from "../output-types.js";
import { InputError } from "../services/ids.js";
import { RECENTLY_UPDATED, searchPeople } from "../services/people.js";
import { buildExpertQuery } from "../services/query.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { CountSchema } from "./schemas.js";
import { num, personEntry } from "./search.js";

const quoted = (terms: string[]): string => terms.map(t => `“${t}”`).join(" or ");

const TermSchema = z.string().trim().min(1).max(200);

/** What a reader should keep in mind about any list this tool gives */
function caveat(sort: ExpertSort): string {
  const order = sort === "recently_updated" ? "Listed by when each record last changed" : "Listed by ORCID's relevance score";
  return `${order}, not by how much each person has published on the topic: one matching title counts as much as twenty. Records are kept by their owners, so someone missing may simply not list their work.`;
}

export function registerExpertTools(server: McpServer): void {
  registerAppTool(server, "orcid_find_experts", {
    title: "Find Experts on a Topic",
    description: `Find researchers who work on a topic: people whose work titles, keywords, biography or grant titles mention it, narrowed by institution, funding, peer reviewing and how recently their record changed. Each result gives the person's ORCID iD, names and organisations.

Use this for "who works on X", "experts on X at Y", "people at Y who publish on X". For a person by name use orcid_search.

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
  - sort (string): relevance (default) or recently_updated
  - count (number): results per page (1-100, default 25)
  - offset (number): results to skip, for the next page

Returns: the researchers, with the total found, the filters as applied and the query as sent to ORCID. Results are in ORCID's relevance order, not ranked by how much each person has published on the topic: read someone's works with orcid_read_works to judge. Organisations are every one on a record, past and present.`,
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
      count: CountSchema("Researchers", DEFAULT_ROWS),
      offset: z.number().int().min(0).max(MAX_OFFSET - 1).default(0).describe("Results to skip, for the next page: the reply says which offset to use. ORCID pages only to result 10,000."),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/find-experts.html" } },
  }, async (args) => {
    try {
      const built = buildExpertQuery(args);
      if (built.problem !== null) throw new InputError(built.problem);
      const { people, page, capped } = await searchPeople(built.solr, args.count, args.offset, args.sort === "recently_updated" ? RECENTLY_UPDATED : undefined);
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
        filters: built.filters,
        notes: built.notes,
        solr_query: built.solr,
        page,
        capped,
        people,
      };

      const about = [
        `Topic: ${quoted([args.topic, ...args.synonyms])}${args.also_require.length > 0 ? `; also requiring ${quoted(args.also_require).replace(/ or /g, " and ")}` : ""}.`,
        `Searched in: ${output.search_in.map(f => TOPIC_FIELD_LABELS[f]).join(", ")}.`,
        ...(built.filters.length > 0 ? [`Filters: ${built.filters.join("; ")}.`] : []),
        ...built.notes.map(n => `Note: ${n}`),
        `Query sent to ORCID: ${built.solr}`,
      ];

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
      return toolError(error);
    }
  });
}
