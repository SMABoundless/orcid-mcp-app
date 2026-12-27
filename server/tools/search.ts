import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { DEFAULT_ROWS, MAX_OFFSET, SEARCH_TYPES } from "../constants.js";
import type { PersonOutput, SearchOutput } from "../output-types.js";
import { InputError } from "../services/ids.js";
import { searchPeople } from "../services/people.js";
import { buildQuery } from "../services/query.js";
import { plainRows } from "../services/people-csv.js";
import { READ_ONLY_ANNOTATIONS, peopleListError, toolResult } from "../services/result.js";
import { rememberPeople } from "../services/store.js";
import { CountSchema } from "./schemas.js";

export const num = (n: number): string => n.toLocaleString("en-US");

/** Said after every keyword search, since keywords are a small part of what a topic search covers */
const KEYWORD_HINT = "Keywords are the few words people choose for their own record. For people who work on a topic, orcid_find_experts also searches the titles of their works, which finds far more.";

/** Organisations named for each person in the text reply; the view shows them all */
const LISTED_ORGS = 8;

/** One person in a text reply, numbered. */
export function personEntry(p: PersonOutput, i: number): string {
  const lines = [`${i}. ${p.name} — ${p.orcid}`];
  if (p.credit_name && (p.given || p.family)) lines.push(`   Registered as: ${[p.given, p.family].filter(Boolean).join(" ")}`);
  if (p.other_names.length > 0) lines.push(`   Also known as: ${p.other_names.join("; ")}`);
  if (p.institutions.length > 0) {
    const more = p.institutions.length - LISTED_ORGS;
    lines.push(`   Organisations: ${p.institutions.slice(0, LISTED_ORGS).join("; ")}${more > 0 ? `; and ${more} more` : ""}`);
  }
  if (p.emails.length > 0) lines.push(`   Email: ${p.emails.join("; ")}`);
  return lines.join("\n");
}

export function registerSearchTools(server: McpServer): void {
  registerAppTool(server, "orcid_search", {
    title: "Find Researchers by Name or Organisation",
    description: `Find a researcher by name in the ORCID registry (the default), to get their ORCID iD and profile; or find people by organisation, keyword or DOI. Each result gives the person's ORCID iD, names and the organisations on their record; orcid_read_record then reads the full profile.

Args:
  - query (string): what to look for
  - search_type (string): how to read the query. One of:
      name (default): a person's name, in any order ("Laurel Haak", "Haak, Laurel"). An ORCID iD here finds that record.
      affiliation: everyone with an organisation on their record, by its name ("Northwestern University"), or exactly by its ROR ID (https://ror.org/000e0be47)
      keyword: a keyword people put on their own record ("machine learning"). Few people add keywords: for people who work on a topic, orcid_find_experts also searches the titles of their works and finds far more.
      doi: the people who list this DOI among their works
      advanced: the query is ORCID's own search syntax (Solr), e.g. family-name:Einstein AND keyword:relativity
  - affiliation (string, optional): narrow any search to people with this organisation on their record, by name or ROR ID. The way to tell apart people who share a name.
  - count (number): results per page (1-100, default 25)
  - offset (number): results to skip, for the next page

Returns: the researchers, with the total found and the query as it was sent to ORCID. Organisations are every one on a record, past and present, in no order: orcid_read_record gives dates and roles. A common name finds many people, and many records are nearly empty, so check the organisations before taking a result to be the person meant.`,
    inputSchema: z.object({
      query: z.string().trim().min(1).max(1000).describe("A name, an organisation, a keyword, a DOI or an advanced query, as search_type says"),
      search_type: z.enum(SEARCH_TYPES).default("name").describe("name (default), affiliation, keyword, doi or advanced"),
      affiliation: z.string().trim().max(300).optional().describe("Only people with this organisation on their record: its name or ROR ID"),
      count: CountSchema("Researchers", DEFAULT_ROWS),
      offset: z.number().int().min(0).max(MAX_OFFSET - 1).default(0).describe("Results to skip, for the next page: the reply says which offset to use. ORCID pages only to result 10,000."),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/search.html" } },
  }, async ({ query, search_type, affiliation, count, offset }) => {
    try {
      const built = buildQuery(query, search_type, affiliation);
      if (built.problem !== null) throw new InputError(built.problem);
      const { people, page, capped } = await searchPeople(built.solr, count, offset);
      rememberPeople({ label: `search results for “${query}”${offset > 0 || page.total > people.length ? ` (${num(offset + 1)}–${num(offset + people.length)} of ${num(page.total)})` : ""}`, tool: "orcid_search", ...plainRows(people) });
      const output: SearchOutput = { query, search_type, affiliation: affiliation || null, solr_query: built.solr, page, capped, people };
      if (people.length === 0) {
        const none = offset > 0 ? `No researchers on this page (${num(page.total)} in all).` : `No researchers found for “${query}”${affiliation ? ` at “${affiliation}”` : ""}.`;
        return toolResult(`${none}\nQuery sent to ORCID: ${built.solr}${search_type === "keyword" ? `\n${KEYWORD_HINT}` : ""}`, output);
      }
      const lines = [
        `ORCID search: ${num(page.total)} researcher${page.total === 1 ? "" : "s"}; showing ${num(offset + 1)}–${num(offset + people.length)}.`,
        `Query sent to ORCID: ${built.solr}`,
      ];
      if (search_type === "name" && page.total > people.length && !affiliation) lines.push("Several people share this name: pass affiliation to narrow to one organisation.");
      lines.push("", people.map((p, i) => personEntry(p, offset + i + 1)).join("\n\n"), "");
      if (page.next !== null) lines.push(`More results: call again with offset=${page.next}.`);
      else if (capped) lines.push("ORCID pages only to result 10,000: narrow the search to reach people past that.");
      if (search_type === "keyword") lines.push(KEYWORD_HINT);
      lines.push("orcid_read_record gives a person's profile; orcid_read_works their works.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return peopleListError(error);
    }
  });
}
