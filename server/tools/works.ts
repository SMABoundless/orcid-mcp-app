import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { DEFAULT_ROWS, LIST_CONTRIBUTORS, WORK_SORTS } from "../constants.js";
import type { WorkOutput, WorksOutput } from "../output-types.js";
import { authorsOf, fullTitle, joinNames } from "../services/export.js";
import { InputError, orcidUrl } from "../services/ids.js";
import { displayName, loadRecord } from "../services/records.js";
import { READ_ONLY_ANNOTATIONS, toolResult, worksListError } from "../services/result.js";
import { remember } from "../services/store.js";
import { filterWords, filterWorks, forList, pageOf, sortWorks, summaryWorks, typeCounts, withDetails, yearSpan } from "../services/works.js";
import { deprecatedNote } from "./record.js";
import { CountSchema, OrcidIdSchema, YearSchema } from "./schemas.js";
import { num } from "./search.js";

const SORT_WORDS: Record<(typeof WORK_SORTS)[number], string> = {
  newest: "newest first",
  oldest: "oldest first",
  title: "by title",
  type: "by type",
};

/** One work in the text reply. */
export function workEntry(w: WorkOutput, i: number): string {
  const lines = [`${i}. ${fullTitle(w)}`];
  const authors = authorsOf(w);
  if (authors.length > 0) {
    const named = joinNames(authors.slice(0, LIST_CONTRIBUTORS).map(a => a.name));
    lines.push(`   ${named}${authors.length > LIST_CONTRIBUTORS ? `${named.includes(";") ? ";" : ","} and ${authors.length - LIST_CONTRIBUTORS} more` : ""}`);
  }
  const where = [w.container, [w.volume, w.issue ? `(${w.issue})` : ""].filter(Boolean).join(""), w.pages].filter(Boolean).join(" ");
  const facts = [w.type_label, w.date ?? "no date", where].filter(Boolean);
  lines.push(`   ${facts.join(" · ")}`);
  if (w.doi) lines.push(`   DOI: ${w.doi}`);
  else if (w.url) lines.push(`   ${w.url}`);
  const others = w.ids.filter(id => id.type !== "doi" && id.relationship !== "part-of" && ["pmid", "pmc", "arxiv", "isbn", "eid", "wosuid"].includes(id.type));
  if (others.length > 0) lines.push(`   ${others.map(id => `${id.label}: ${id.value}`).join(" · ")}`);
  if (w.full_text) lines.push(`   Full text via the reader's library (${w.full_text.via}): ${w.full_text.url}`);
  if (w.abstract) lines.push(`   Abstract: ${w.abstract.replace(/\s+/g, " ")}`);
  lines.push(`   put-code ${w.put_code}${w.source ? ` · added by ${w.source}` : ""}`);
  return lines.join("\n");
}

export function registerWorkTools(server: McpServer): void {
  registerAppTool(server, "orcid_read_works", {
    title: "Read a Researcher's Works",
    description: `List the works on a researcher's ORCID record: publications, preprints, datasets, talks and the rest. Each comes with its title, type, date, journal or book, DOI and other identifiers, and (with details on) its contributors and abstract where the record has them.

Args:
  - orcid_id (string): the ORCID iD, e.g. "0000-0002-1825-0097", or its orcid.org address
  - count (number): works per page (1-100, default 25)
  - offset (number): works to skip, for the next page
  - sort (string): newest (default), oldest, title or type
  - year_from, year_to (number, optional): only works published in these years
  - work_type (string, optional): only works of this ORCID type, e.g. journal-article, book-chapter, preprint, conference-paper, data-set, dissertation-thesis
  - details (boolean): read each listed work in full for its contributors and abstract (default true; one more request per page)

Returns: the page of works, with the record's total, counts by type and the span of years. A record holds what its owner or a service such as Crossref or Scopus added: it can miss works and can list the same work twice under different titles. Each work's put-code names it for orcid_export_ris and orcid_export_bibtex.`,
    inputSchema: z.object({
      orcid_id: OrcidIdSchema,
      count: CountSchema("Works", DEFAULT_ROWS),
      offset: z.number().int().min(0).max(100_000).default(0).describe("Works to skip, for the next page: the reply says which offset to use"),
      sort: z.enum(WORK_SORTS).default("newest").describe("newest (default), oldest, title or type"),
      year_from: YearSchema.optional().describe("Published in or after this year"),
      year_to: YearSchema.optional().describe("Published in or before this year"),
      work_type: z.string().trim().min(1).max(60).optional().describe("Only works of this ORCID type, e.g. journal-article, book-chapter, preprint, data-set"),
      details: z.boolean().default(true).describe("Read each listed work in full, for contributors and abstracts (default true)"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/works.html" } },
  }, async ({ orcid_id, count, offset, sort, year_from, year_to, work_type, details }) => {
    try {
      if (year_from != null && year_to != null && year_from > year_to) throw new InputError(`year_from (${year_from}) is after year_to (${year_to}).`);
      const loaded = await loadRecord(orcid_id);
      const all = summaryWorks(loaded.raw);
      const filters = { year_from, year_to, work_type: work_type?.toLowerCase() };
      const matching = sortWorks(filterWorks(all, filters), sort);
      const { items, page } = pageOf(matching, offset, count);
      const works = details ? await withDetails(loaded.orcid, items) : items;
      remember(loaded.orcid, works);
      const name = displayName(loaded.raw);
      const output: WorksOutput = {
        orcid: loaded.orcid, url: orcidUrl(loaded.orcid), name, page, total_all: all.length, sort, filters: filterWords(filters),
        types: typeCounts(all), years: yearSpan(all), works: works.map(forList), deprecated_id: loaded.deprecatedId,
      };
      const who = name ? `${name} (${loaded.orcid})` : loaded.orcid;
      const note = deprecatedNote(loaded.deprecatedId, loaded.orcid);
      const lines: string[] = note ? [note] : [];
      if (all.length === 0) {
        lines.push(`No works are public on the record of ${who}.`);
        return toolResult(lines.join("\n"), output);
      }
      const filtered = output.filters.length > 0;
      if (works.length === 0) {
        lines.push(filtered && matching.length === 0
          ? `None of the ${num(all.length)} works on the record of ${who} match: ${output.filters.join(", ")}.`
          : `No works on this page (${num(matching.length)} in all).`);
      } else {
        lines.push(`Works on the record of ${who}: ${num(matching.length)}${filtered ? ` of ${num(all.length)} (${output.filters.join(", ")})` : ""}; showing ${num(offset + 1)}–${num(offset + works.length)}, ${SORT_WORDS[sort]}.`);
      }
      lines.push(`By type: ${output.types.map(t => `${t.label} ${num(t.count)}`).join(", ")}.${output.years ? ` Years: ${output.years.first}–${output.years.last}.` : ""}`);
      if (works.length > 0) {
        const bare = works.filter(w => w.detailed && w.contributor_count === 0).length;
        if (details && bare > 0) lines.push(`${bare === works.length ? "None of these works" : `${num(bare)} of these works`} name${bare === 1 ? "s" : ""} no contributors on the record, so none are shown for ${bare === 1 ? "it" : "them"}.`);
        lines.push("", works.map((w, i) => workEntry(forList(w), offset + i + 1)).join("\n\n"), "");
        if (page.next !== null) lines.push(`More works: call again with offset=${page.next}.`);
        lines.push("orcid_export_ris and orcid_export_bibtex export this list, or works named by put_codes.");
      }
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return worksListError(error, `ORCID iD ${orcid_id}`);
    }
  });
}
