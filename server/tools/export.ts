import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { EXPORT_MAX_WORKS, INLINE_FILE_MAX_RECORDS } from "../constants.js";
import type { ExportOutput } from "../output-types.js";
import { dedupe, exportFile } from "../services/export.js";
import { InputError } from "../services/ids.js";
import { loadRecord } from "../services/records.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { collection, lastWorks, type WorksList } from "../services/store.js";
import { summaryWorks, withDetails, type WorkRecord } from "../services/works.js";
import { OrcidIdSchema, PutCodeSchema } from "./schemas.js";
import { num } from "./search.js";

const COMMON_ARGS = `  - orcid_id (string, optional): whose works to export. Leave out, with put_codes left out too, to export the works orcid_read_works or orcid_collect_works last listed.
  - collection (string, optional): the id orcid_collect_works gave a collection of works from many records, to export it (up to ${EXPORT_MAX_WORKS}, in its order)
  - put_codes (array, optional): the works to export, by the put-code orcid_read_works gives each (up to ${EXPORT_MAX_WORKS}). With orcid_id and no put_codes, every work on the record is exported, up to ${EXPORT_MAX_WORKS}, newest first.
  - include_abstracts (boolean): include abstracts where the record has them (default true)
  - include_file (boolean, optional): put the file's text in the reply. Defaults to true for up to ${INLINE_FILE_MAX_RECORDS} records; above that the view's Download button saves it.`;

const NOTE = `Authors are the contributors the record names, or the authors in the citation it carries; a work with neither is exported without authors, and the reply says how many.`;

interface ExportArgs {
  orcid_id?: string;
  collection?: string;
  put_codes?: string[];
  include_abstracts: boolean;
  include_file?: boolean;
  taken_keys?: string[];
}

interface Gathered {
  orcid: string | null;
  works: WorkRecord[];
  notFound: string[];
  /** Works on the record past the most one export holds, when the whole record was asked for */
  leftOut: number;
}

/** A list's works in full. A collection's are read on each work's own record, the most one export holds, in its order. */
async function listInFull(list: WorksList): Promise<Gathered> {
  if (!list.owners) return { orcid: list.orcid, works: await withDetails(list.orcid!, list.works), notFound: [], leftOut: 0 };
  const works = list.works.slice(0, EXPORT_MAX_WORKS);
  const owners = list.owners.slice(0, EXPORT_MAX_WORKS);
  const full = new Map<string, WorkRecord>();
  for (const owner of new Set(owners)) {
    const mine = works.filter((_w, i) => owners[i] === owner);
    for (const w of await withDetails(owner, mine)) full.set(`${owner}/${w.put_code}`, w);
  }
  return { orcid: null, works: works.map((w, i) => full.get(`${owners[i]}/${w.put_code}`) ?? w), notFound: [], leftOut: list.works.length - works.length };
}

async function gather(args: ExportArgs): Promise<Gathered> {
  const codes = args.put_codes ?? [];
  if (args.collection) {
    if (args.orcid_id || codes.length > 0) throw new InputError("collection names a whole collection: leave out orcid_id and put_codes with it.");
    const kept = collection(args.collection);
    if (!kept) throw new InputError(`No collection "${args.collection}" is kept: collections are kept while the server runs, the last few only. Run orcid_collect_works again.`);
    return listInFull(kept.list);
  }
  if (!args.orcid_id && codes.length === 0) {
    const last = lastWorks();
    return last ? listInFull(last) : { orcid: null, works: [], notFound: [], leftOut: 0 };
  }
  // Put-codes alone refer to the record last listed
  const whose = args.orcid_id ?? lastWorks()?.orcid;
  if (!whose) throw new InputError("put_codes name works on one person's record: pass orcid_id with them.");
  const loaded = await loadRecord(whose);
  const all = summaryWorks(loaded.raw);
  if (codes.length === 0) {
    const newest = [...all].sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    return { orcid: loaded.orcid, works: await withDetails(loaded.orcid, newest.slice(0, EXPORT_MAX_WORKS)), notFound: [], leftOut: Math.max(0, all.length - EXPORT_MAX_WORKS) };
  }
  const byCode = new Map(all.map(w => [w.put_code, w]));
  const wanted: WorkRecord[] = [];
  const notFound: string[] = [];
  for (const code of codes) {
    const w = byCode.get(code);
    if (w) wanted.push(w);
    else notFound.push(code);
  }
  return { orcid: loaded.orcid, works: await withDetails(loaded.orcid, wanted), notFound, leftOut: 0 };
}

async function runExport(format: "ris" | "bibtex", args: ExportArgs) {
  const gathered = await gather(args);
  const { works, removed } = dedupe(gathered.works);
  const file = exportFile(works, format, args.include_abstracts, args.taken_keys ?? [], gathered.orcid);
  const output: ExportOutput = {
    format, filename: file.filename, mime_type: file.mimeType, content: file.content, records: works.length,
    abstracts: args.include_abstracts, duplicates_removed: removed, not_found: gathered.notFound, orcid: gathered.orcid,
    exported_at: new Date().toISOString(),
  };
  const missing = gathered.notFound.length > 0 ? `Not on the record of ${gathered.orcid}, so not in the file: put-code ${gathered.notFound.join(", ")}.` : null;
  if (works.length === 0) {
    return toolResult(missing ?? (gathered.orcid ? `No works are public on the record of ${gathered.orcid}.` : "Nothing to export. List a person's works with orcid_read_works first, or pass orcid_id."), output);
  }
  const inline = args.include_file ?? works.length <= INLINE_FILE_MAX_RECORDS;
  const lines = [`${file.label} export: ${num(works.length)} record${works.length === 1 ? "" : "s"}${gathered.orcid ? ` from the record of ${gathered.orcid}` : ""}, as ${file.filename}.`];
  if (removed > 0) lines.push(`${num(removed)} repeated record${removed === 1 ? "" : "s"} removed.`);
  if (gathered.leftOut > 0) {
    lines.push(gathered.orcid
      ? `The record holds ${num(gathered.leftOut)} more: one export holds ${EXPORT_MAX_WORKS}, the newest. Name the others by put_codes to export them.`
      : `The collection holds ${num(gathered.leftOut)} more: one export holds the first ${EXPORT_MAX_WORKS}. Narrow it (years, work types) to export the rest.`);
  }
  const bare = works.filter(w => w.contributor_count === 0).length;
  if (bare > 0) lines.push(`${num(bare)} record${bare === 1 ? " has" : "s have"} no authors: the ORCID record names none for ${bare === 1 ? "it" : "them"}.`);
  if (missing) lines.push(missing);
  if (!args.include_abstracts) lines.push("Abstracts left out.");
  lines.push(inline ? `\n${file.content}` : "The file is not repeated here because it is long. The view's Download button saves it; pass include_file=true to have its text in the reply.");
  return toolResult(lines.join("\n"), output);
}

const exportSchema = {
  orcid_id: OrcidIdSchema.optional(),
  collection: z.string().trim().regex(/^c\d{1,9}$/).optional().describe("A collection's id, from orcid_collect_works"),
  put_codes: z.array(PutCodeSchema).min(1).max(EXPORT_MAX_WORKS).optional().describe(`The works to export, by put-code (up to ${EXPORT_MAX_WORKS})`),
  include_abstracts: z.boolean().default(true).describe("Include abstracts (default true)"),
  include_file: z.boolean().optional().describe(`Put the file's text in the reply (default: only up to ${INLINE_FILE_MAX_RECORDS} records)`),
};

export function registerExportTools(server: McpServer): void {
  registerAppTool(server, "orcid_export_ris", {
    title: "Export Works as RIS",
    description: `Export works from an ORCID record as an RIS file, for Zotero, EndNote, Mendeley and most reference managers. With no arguments it exports the works orcid_read_works or orcid_collect_works last listed. ${NOTE}

Args:
${COMMON_ARGS}

Returns: the file, with counts of records and of repeats removed.`,
    inputSchema: z.object(exportSchema),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/export-ris.html" } },
  }, async args => {
    try {
      return await runExport("ris", args);
    } catch (error) {
      return toolError(error, args.orcid_id ? `ORCID iD ${args.orcid_id}` : undefined);
    }
  });

  registerAppTool(server, "orcid_export_bibtex", {
    title: "Export Works as BibTeX",
    description: `Export works from an ORCID record as a BibTeX file, for LaTeX, Overleaf, JabRef and BibDesk. With no arguments it exports the works orcid_read_works or orcid_collect_works last listed. Keys read like Haak2012Orcid (first author, year, first word of the title), in plain ASCII, made unique within the file with a, b, c. Accented letters are written as LaTeX commands and acronyms in titles are braced so styles keep their capitals. ${NOTE}

Args:
${COMMON_ARGS}
  - taken_keys (string[], optional): keys already in the reader's .bib file, so new keys do not clash with them

Returns: the file, with counts of records and of repeats removed.`,
    inputSchema: z.object({
      ...exportSchema,
      taken_keys: z.array(z.string().max(200)).max(20_000).optional().describe("Keys already in use, so new keys do not clash"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/export-bibtex.html" } },
  }, async args => {
    try {
      return await runExport("bibtex", args);
    } catch (error) {
      return toolError(error, args.orcid_id ? `ORCID iD ${args.orcid_id}` : undefined);
    }
  });
}
