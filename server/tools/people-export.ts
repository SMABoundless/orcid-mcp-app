import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { CSV_ID_BATCH, CSV_MAX_PEOPLE, INLINE_FILE_MAX_RECORDS } from "../constants.js";
import type { CsvOutput, PersonOutput } from "../output-types.js";
import { orcidGet } from "../services/client.js";
import { arr, obj, type Raw } from "../services/fields.js";
import { InputError, readOrcid } from "../services/ids.js";
import { csvFilename, plainRows, toCsv } from "../services/people-csv.js";
import { toPerson } from "../services/people.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { lastPeople, type PeopleRow } from "../services/store.js";
import { OrcidIdSchema } from "./schemas.js";
import { num } from "./search.js";

/** Names, organisations and emails for some iDs, by ORCID's search, 50 to a request */
async function lookUp(ids: string[]): Promise<Map<string, PersonOutput>> {
  const found = new Map<string, PersonOutput>();
  for (let i = 0; i < ids.length; i += CSV_ID_BATCH) {
    const batch = ids.slice(i, i + CSV_ID_BATCH);
    const data = await orcidGet<Raw>("/expanded-search/", { q: `orcid:(${batch.map(id => `"${id}"`).join(" OR ")})`, rows: batch.length });
    for (const p of arr(data["expanded-result"]).map(r => toPerson(obj(r))).filter((p): p is PersonOutput => p !== null)) found.set(p.orcid, p);
  }
  return found;
}

export function registerPeopleExportTools(server: McpServer): void {
  registerAppTool(server, "orcid_export_csv", {
    title: "Export People as CSV",
    description: `Export a list of researchers as a CSV file for Excel, Google Sheets or Numbers: one row each, with name, ORCID iD and address, organisations and public emails, then the figures the list gave each person.

With no arguments it exports the people orcid_search, orcid_find_experts, orcid_snowball, orcid_check_conflicts, orcid_find_reviewers or orcid_build_panel last listed: the whole list, not only the page shown (a search without ranking keeps only the page shown). The extra columns follow the list: matching works, years and current positions from screening; OpenAlex's counts; works shared with a snowball's seed; a conflict check's results; a panel's members and alternates, with country and career stage.

Args:
  - orcid_ids (string[], optional): export these people instead, in this order (up to ${CSV_MAX_PEOPLE}). ORCID's search gives their names, organisations and emails; no extra columns.
  - include_file (boolean, optional): put the file's text in the reply. Defaults to true for up to ${INLINE_FILE_MAX_RECORDS} people; above that the view's Download button saves it.

Returns: the file, with its columns and the number of people.`,
    inputSchema: z.object({
      orcid_ids: z.array(OrcidIdSchema).min(1).max(CSV_MAX_PEOPLE).optional().describe(`The people to export, by ORCID iD (up to ${CSV_MAX_PEOPLE}). Leave out to export the list last shown.`),
      include_file: z.boolean().optional().describe(`Put the file's text in the reply (default: only up to ${INLINE_FILE_MAX_RECORDS} people)`),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/export-csv.html" } },
  }, async args => {
    try {
      let rows: PeopleRow[];
      let columns: string[];
      let label: string;
      let tool: string | null = null;
      const notFound: string[] = [];
      let repeats = 0;
      if (args.orcid_ids) {
        const ids: string[] = [];
        const bad: string[] = [];
        for (const v of args.orcid_ids) {
          const r = readOrcid(v);
          if (r.orcid === null) bad.push(`"${v}"`);
          else if (ids.includes(r.orcid)) repeats++;
          else ids.push(r.orcid);
        }
        if (bad.length > 0) throw new InputError(`Not ORCID iDs: ${bad.join(", ")}.`);
        const found = await lookUp(ids);
        const people: PersonOutput[] = [];
        for (const id of ids) {
          const p = found.get(id);
          if (p) people.push(p);
          else notFound.push(id);
        }
        ({ rows, columns } = plainRows(people));
        label = "the iDs given";
      } else {
        const list = lastPeople();
        if (!list) throw new InputError("No list of people to export yet: list people with orcid_search, orcid_find_experts or orcid_snowball first, or pass orcid_ids.");
        rows = list.rows.slice(0, CSV_MAX_PEOPLE);
        columns = list.columns;
        label = list.label;
        tool = list.tool;
      }

      const file = toCsv(rows, columns);
      const filename = csvFilename();
      const output: CsvOutput = {
        format: "csv", filename, mime_type: "text/csv", content: file.content, records: rows.length, columns: file.columns,
        list_label: label, list_tool: tool, not_found: notFound, duplicates_removed: repeats, exported_at: new Date().toISOString(),
      };
      const missing = notFound.length > 0 ? `Not found on ORCID, so not in the file: ${notFound.join(", ")}.` : null;
      if (rows.length === 0) return toolResult(missing ?? "Nothing to export.", output);

      const inline = args.include_file ?? rows.length <= INLINE_FILE_MAX_RECORDS;
      const lines = [`CSV export: ${num(rows.length)} ${rows.length === 1 ? "person" : "people"}, ${label}, as ${filename}.`, `Columns: ${file.columns.join(", ")}.`];
      if (repeats > 0) lines.push(`${num(repeats)} repeated iD${repeats === 1 ? "" : "s"} removed.`);
      if (missing) lines.push(missing);
      if (!args.orcid_ids && (lastPeople()?.rows.length ?? 0) > CSV_MAX_PEOPLE) lines.push(`The list holds more: one file holds the first ${num(CSV_MAX_PEOPLE)}.`);
      lines.push("Emails are only those people have made public on their records.");
      lines.push(inline ? `\n${file.content.replace(/^\uFEFF/, "")}` : "The file is not repeated here because it is long. The view's Download button saves it; pass include_file=true to have its text in the reply.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });
}
