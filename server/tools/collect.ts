import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { COLLECT_MAX_PEOPLE, COLLECT_SORTS, DEFAULT_ROWS, EXPORT_MAX_WORKS } from "../constants.js";
import type { CollectedWork, CollectedWorksOutput } from "../output-types.js";
import { collectWorks, normalizeType, sortCollected } from "../services/collect.js";
import { readProfiles, type Profile } from "../services/conflicts.js";
import { InputError, readOrcid } from "../services/ids.js";
import { READ_ONLY_ANNOTATIONS, toolResult, worksListError } from "../services/result.js";
import { screenProblem } from "../services/screen.js";
import { lastPeople, rememberCollection } from "../services/store.js";
import { pageOf, typeLabel, withDetails, type WorkRecord } from "../services/works.js";
import { quoted } from "./experts.js";
import { CountSchema, OrcidIdSchema, YearSchema } from "./schemas.js";
import { num } from "./search.js";

const TermSchema = z.string().trim().min(1).max(200);

const SORT_WORDS: Record<(typeof COLLECT_SORTS)[number], string> = {
  newest: "newest first",
  most_listed: "works most people list first",
  title: "by title",
};

/** The page's works in full, each read on its own record, for contributors and abstracts */
async function inFull(page: { work: WorkRecord; record: string }[]): Promise<WorkRecord[]> {
  const full = new Map<string, WorkRecord>();
  for (const record of new Set(page.map(c => c.record))) {
    const mine = page.filter(c => c.record === record).map(c => c.work);
    const read = await withDetails(record, mine).catch(() => mine);
    for (const w of read) full.set(`${record}/${w.put_code}`, w);
  }
  return page.map(c => full.get(`${c.record}/${c.work.put_code}`) ?? c.work);
}

function workLine(w: CollectedWork, i: number): string {
  const lines = [`${i}. ${w.title}${w.subtitle ? `: ${w.subtitle}` : ""}${w.year ? ` (${w.year})` : ""}`];
  const facts = [w.type_label, w.container, w.doi ? `doi:${w.doi}` : w.url].filter(Boolean);
  lines.push(`   ${facts.join(" · ")}`);
  if (w.contributors.length > 0) lines.push(`   By: ${w.contributors.slice(0, 6).map(c => c.name).join(", ")}${w.contributor_count > 6 ? ", and others" : ""}`);
  lines.push(`   Listed by: ${w.listed_by.map(l => l.name).join("; ")}`);
  return lines.join("\n");
}

export function registerCollectTools(server: McpServer): void {
  registerAppTool(server, "orcid_collect_works", {
    title: "Collect Works from a List of People",
    description: `Collect the works of a list of researchers into one list: the works on each person's ORCID record whose titles hold a topic, in some years, of some types, with works several people list merged into one.

With no orcid_ids it reads the people orcid_find_experts, orcid_find_reviewers, orcid_snowball, orcid_build_panel or orcid_search last listed, the first ${COLLECT_MAX_PEOPLE}. Each record takes about a tenth of a second. Works are merged when they have the same DOI, or the same title in the same year; each says who on the list lists it. The works on the page shown are read in full, for contributors and abstracts.

Use this for "what have these experts published on X", "the panel's papers since 2020", "a reading list from these people", and to export their works: orcid_export_ris or orcid_export_bibtex with the collection id the reply gives (or with no arguments, straight after) exports the whole collection, up to ${EXPORT_MAX_WORKS}.

Args:
  - orcid_ids (string[], optional): the people, best first (up to ${COLLECT_MAX_PEOPLE}). Leave out to use the last list.
  - topic (string, optional): only works whose titles hold this word or phrase (one word may end in *). Leave out for every work.
  - synonyms (string[], optional): other words for the topic, any of which may match
  - published_since, published_until (number, optional): only works published in these years
  - work_types (string[], optional): only works of these ORCID types: journal-article, book, book-chapter, conference-paper, preprint, review, report, data-set, dissertation-thesis, and others. The reply counts every type found.
  - sort (string): newest (default), most_listed (works most people on the list list first) or title
  - count (number): works per page (1-100, default ${DEFAULT_ROWS})
  - offset (number): works to skip, for the next page

Returns: the works, merged, each with its type, year, DOI, contributors where the record names them and who on the list lists it; counts by type and by person; and the collection id for export.`,
    inputSchema: z.object({
      orcid_ids: z.array(OrcidIdSchema).min(1).max(COLLECT_MAX_PEOPLE).optional().describe(`The people, best first (up to ${COLLECT_MAX_PEOPLE}). Leave out to use the last list.`),
      topic: TermSchema.optional().describe("Only works whose titles hold this word or phrase"),
      synonyms: z.array(TermSchema).max(10).default([]).describe("Other words for the topic, any of which may match"),
      published_since: YearSchema.optional().describe("Only works published in or after this year"),
      published_until: YearSchema.optional().describe("Only works published in or before this year"),
      work_types: z.array(z.string().trim().min(1).max(60)).max(20).default([]).describe("Only works of these ORCID types, e.g. journal-article, book-chapter, preprint"),
      sort: z.enum(COLLECT_SORTS).default("newest").describe("newest (default), most_listed or title"),
      count: CountSchema("Works", DEFAULT_ROWS),
      offset: z.number().int().min(0).max(100_000).default(0).describe("Works to skip, for the next page: the reply says which offset to use"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/collect-works.html" } },
  }, async args => {
    try {
      if (args.synonyms.length > 0 && !args.topic) throw new InputError("synonyms are other words for a topic: give the topic too.");
      const problem = screenProblem({ published_since: args.published_since, published_until: args.published_until });
      if (problem) throw new InputError(problem);
      const list = args.orcid_ids ? null : lastPeople();
      if (!args.orcid_ids && !list) throw new InputError("Give the people as orcid_ids, or list them first with orcid_find_experts, orcid_find_reviewers, orcid_snowball or orcid_search.");
      let ids: string[];
      if (args.orcid_ids) {
        const bad = args.orcid_ids.filter(v => readOrcid(v).orcid === null);
        if (bad.length > 0) throw new InputError(`Not ORCID iDs: ${bad.map(b => `"${b}"`).join(", ")}.`);
        ids = [...new Set(args.orcid_ids.map(v => readOrcid(v).orcid!))];
      } else {
        ids = list!.rows.slice(0, COLLECT_MAX_PEOPLE).map(r => r.person.orcid);
      }

      const read = await readProfiles(ids);
      const profiles: Profile[] = [];
      const unread: CollectedWorksOutput["unread"] = [];
      const seen = new Set<string>();
      for (const id of ids) {
        const p = read.get(id);
        if (!p) continue;
        if ("error" in p) unread.push({ orcid: id, error: p.error });
        else if (!seen.has(p.orcid)) {
          seen.add(p.orcid);
          profiles.push(p);
        }
      }

      const terms = args.topic ? [args.topic, ...args.synonyms] : [];
      const workTypes = [...new Set(args.work_types.map(normalizeType))];
      const c = collectWorks(profiles, { terms, published_since: args.published_since ?? null, published_until: args.published_until ?? null, work_types: workTypes });
      const sorted = sortCollected(c.works, args.sort);
      const label = list ? list.label : "the iDs given";
      const id = rememberCollection(label, sorted.map(w => ({ owner: w.record, work: w.work })));

      const { items, page } = pageOf(sorted, args.offset, args.count);
      const full = await inFull(items);
      const works: CollectedWork[] = items.map((cw, i) => ({ ...full[i], record: cw.record, listed_by: cw.listed_by }));

      const filters: string[] = [];
      if (args.topic) filters.push(`titles holding ${quoted(terms)}`);
      const [a, b] = [args.published_since, args.published_until];
      if (a != null || b != null) filters.push(a != null && b != null ? (a === b ? `published in ${a}` : `published ${a}–${b}`) : a != null ? `published since ${a}` : `published up to ${b}`);
      if (workTypes.length > 0) filters.push(`of type ${workTypes.map(typeLabel).join(" or ")}`);

      const output: CollectedWorksOutput = {
        collection: id, list_label: label, people_from: list ? "list" : "given", people_read: profiles.length, unread,
        topic: args.topic ?? null, synonyms: args.synonyms, published_since: a ?? null, published_until: b ?? null, work_types: workTypes,
        filters, sort: args.sort, entries: c.entries, repeats_merged: c.repeats_merged, types: c.types, by_person: c.by_person, page, works,
      };

      const lines = [
        `ORCID collected works: ${num(sorted.length)} work${sorted.length === 1 ? "" : "s"} from ${num(profiles.length)} ${profiles.length === 1 ? "person" : "people"} (${label})${filters.length > 0 ? `, ${filters.join(", ")}` : ""}; ${SORT_WORDS[args.sort]}.`,
      ];
      if (c.repeats_merged > 0) lines.push(`${num(c.entries)} entries on the records; ${num(c.repeats_merged)} were the same work listed by more than one person, and are merged.`);
      if (c.types.length > 0) lines.push(`Types${workTypes.length > 0 ? " before the type filter" : ""}: ${c.types.map(t => `${t.label} ${num(t.count)}`).join(", ")}.`);
      if (c.by_person.length > 0) lines.push(`Most matching works: ${c.by_person.slice(0, 5).map(p => `${p.name} ${num(p.works)}`).join("; ")}${c.by_person.length > 5 ? `; and ${c.by_person.length - 5} more people` : ""}.`);
      const none = profiles.length - c.by_person.length;
      if (none > 0) lines.push(`${num(none)} of the people have no matching work on their record.`);
      if (unread.length > 0) lines.push(`Not read: ${unread.map(u => `${u.orcid}: ${u.error}`).join("; ")}`);
      if (list && list.rows.length > COLLECT_MAX_PEOPLE) lines.push(`The list holds ${num(list.rows.length)} people; the first ${COLLECT_MAX_PEOPLE} were read.`);

      if (works.length === 0) {
        lines.push("", args.offset > 0 ? "No works on this page." : workTypes.length > 0 && c.types.length > 0 ? "No works of these types: the counts above say which types there are." : "No matching works on these records.");
        return toolResult(lines.join("\n"), output);
      }
      lines.push("", works.map((w, i) => workLine(w, args.offset + i + 1)).join("\n\n"), "");
      if (page.next !== null) lines.push(`More works: call again with offset=${page.next}; the records are not read again for 10 minutes.`);
      lines.push(`Export the whole collection with orcid_export_ris or orcid_export_bibtex and collection="${id}"${sorted.length > EXPORT_MAX_WORKS ? ` (the first ${EXPORT_MAX_WORKS}; narrow by years or types for the rest)` : ""}.`);
      lines.push("Works are those the people list on their own records, matched by title; a record shows only what its owner, or a service they allow, added.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return worksListError(error);
    }
  });
}
