// A person's works.
//
// A record lists each work as a summary: title, type, date, journal and
// identifiers, but no contributors and no abstract. Those are in the full
// work, fetched up to 100 to a request. A work that several sources added
// (the person, Crossref, Scopus) is one group of summaries; the one the
// person prefers is shown.
//
// ORCID has no fields for volume, issue, pages or publisher. Many works carry
// a BibTeX citation that does, and that names the authors when the record's
// own contributor list is empty, so the citation is read for what the fields
// lack.
import { ID_LABELS, LIST_ABSTRACT_CHARS, SEEN_MAX_WORKS, WORK_BATCH, WORK_TYPE_LABELS } from "../constants.js";
import type { ContributorOutput, OffsetPage, TypeCount, WorkIdOutput, WorkOutput, WorkSort } from "../output-types.js";
import { orcidGet } from "./client.js";
import { arr, fuzzyDate, obj, sourceName, text, webUrl, type Raw } from "./fields.js";
import { fullTextLink } from "./full-text.js";
import { doiUrl, normalizeDoi, readOrcid } from "./ids.js";
import { cut, paragraphs } from "./text.js";

/** What a work type is called: ORCID's "data-set" is "Dataset", an unknown "new-kind" is "New kind". */
export function typeLabel(type: string): string {
  if (WORK_TYPE_LABELS[type]) return WORK_TYPE_LABELS[type];
  const words = type.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Work";
}

// ---------- The citation a work carries ----------

const ACCENT_MARKS: Record<string, string> = {
  "'": "\u0301", "`": "\u0300", '"': "\u0308", "^": "\u0302", "~": "\u0303", "=": "\u0304", ".": "\u0307",
  u: "\u0306", v: "\u030C", H: "\u030B", c: "\u0327", k: "\u0328", r: "\u030A",
};
const TEX_LETTERS: Record<string, string> = { ss: "ß", ae: "æ", AE: "Æ", o: "ø", O: "Ø", oe: "œ", OE: "Œ", l: "ł", L: "Ł", i: "ı", aa: "å", AA: "Å" };

/** A BibTeX value as plain text: accent commands become letters, braces and other commands go. */
export function untex(value: string): string {
  let out = value
    // {\'e}, \'{e}, \'e, \c{c}, \v s
    .replace(/\\(['`"^~=.])\s*\{?\\?([A-Za-z])\}?/g, (_m, mark: string, letter: string) => (letter + ACCENT_MARKS[mark]).normalize("NFC"))
    .replace(/\\([uvHckr])\s*\{\\?([A-Za-z])\}/g, (_m, mark: string, letter: string) => (letter + ACCENT_MARKS[mark]).normalize("NFC"))
    .replace(/\\([uvHckr])\s+([A-Za-z])/g, (_m, mark: string, letter: string) => (letter + ACCENT_MARKS[mark]).normalize("NFC"))
    .replace(/\{?\\(ss|ae|AE|oe|OE|aa|AA|o|O|l|L|i)\b\}?/g, (_m, name: string) => TEX_LETTERS[name])
    .replace(/\\([&%$#_{}])/g, "$1")
    .replace(/\\textendash\b\s*|--/g, "–")
    .replace(/\\[a-zA-Z]+\s*/g, "")
    .replace(/[{}]/g, "")
    .replace(/~/g, " ");
  out = out.replace(/\s+/g, " ").trim();
  return out;
}

/**
 * The fields of the first entry in a BibTeX citation, by lower-case name, as
 * plain text. Reads values in braces (nested ones included), in quotes, or
 * bare. Returns nothing rather than guessing when the text is not BibTeX.
 */
export function bibtexFields(citation: string): Record<string, string> {
  const fields: Record<string, string> = {};
  const start = citation.search(/@\w+\s*[{(]/);
  if (start < 0) return fields;
  const body = citation.slice(citation.indexOf(",", start) + 1);
  const field = /([A-Za-z][\w-]*)\s*=\s*/g;
  let m: RegExpExecArray | null;
  while ((m = field.exec(body)) !== null) {
    let i = field.lastIndex;
    let raw = "";
    if (body[i] === "{") {
      let depth = 0;
      const from = i;
      for (; i < body.length; i++) {
        if (body[i] === "{") depth++;
        else if (body[i] === "}" && --depth === 0) break;
      }
      if (depth !== 0) break;
      raw = body.slice(from + 1, i);
    } else if (body[i] === '"') {
      const from = i + 1;
      i = from;
      while (i < body.length && !(body[i] === '"' && body[i - 1] !== "\\")) i++;
      raw = body.slice(from, i);
    } else {
      const rest = body.slice(i).match(/^[^,}\n]*/);
      raw = rest ? rest[0] : "";
      i += raw.length - 1;
    }
    field.lastIndex = i + 1;
    const name = m[1].toLowerCase();
    const value = untex(raw);
    if (value && !(name in fields)) fields[name] = value;
  }
  return fields;
}

/** "Haak, Laurel L." as "Laurel L. Haak"; a name without a comma is left as it is. */
function givenFirst(name: string): string {
  const parts = name.split(",").map(s => s.trim()).filter(Boolean);
  if (parts.length === 2) return `${parts[1]} ${parts[0]}`;
  if (parts.length === 3) return `${parts[2]} ${parts[0]} ${parts[1]}`;
  return name.trim();
}

/** The names in a BibTeX author or editor field. */
export function bibtexNames(value: string): string[] {
  return value
    .split(/\s+and\s+/i)
    .map(n => n.trim())
    .filter(n => n && !/^others$/i.test(n))
    .map(givenFirst);
}

// ---------- One work ----------

/** A work as the app keeps it: everything a list or an export needs, with the abstract whole. */
export type WorkRecord = WorkOutput;

function workIds(raw: unknown): WorkIdOutput[] {
  const out: WorkIdOutput[] = [];
  const seen = new Set<string>();
  for (const e of arr(obj(raw)["external-id"]).map(obj)) {
    const type = text(e["external-id-type"]);
    const value = text(e["external-id-value"]);
    if (!type || !value) continue;
    const key = `${type}|${value.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, label: ID_LABELS[type] ?? type, value, url: webUrl(e["external-id-url"]), relationship: text(e["external-id-relationship"]) });
  }
  return out;
}

function recordContributors(raw: Raw): ContributorOutput[] {
  const out: ContributorOutput[] = [];
  for (const c of arr(obj(raw.contributors).contributor).map(obj)) {
    const name = text(c["credit-name"]);
    if (!name) continue;
    const id = text(obj(c["contributor-orcid"]).path);
    out.push({
      name,
      orcid: id && readOrcid(id).orcid ? readOrcid(id).orcid : null,
      role: text(obj(c["contributor-attributes"])["contributor-role"]),
    });
  }
  return out;
}

/** OpenURL and LibKey think in Crossref's types */
const LINK_TYPE: Record<string, string> = {
  "book": "book", "edited-book": "edited-book", "book-chapter": "book-chapter", "preprint": "posted-content",
  "conference-paper": "proceedings-article", "encyclopedia-entry": "reference-entry", "dictionary-entry": "reference-entry",
};

/**
 * A work from ORCID's JSON: a summary (from the record) or a full work.
 * `detailed` says which, since only a full work can be trusted to have no
 * contributors or abstract when it shows none.
 */
export function toWork(raw: Raw, detailed: boolean, versions = 1): WorkRecord | null {
  const putCode = text(raw["put-code"]);
  if (!putCode) return null;
  const titles = obj(raw.title);
  const type = text(raw.type) ?? "other";
  const date = fuzzyDate(raw["publication-date"]);
  const ids = workIds(raw["external-ids"]);
  const own = ids.filter(i => i.relationship === "self" || i.relationship === "version-of" || i.relationship === null);
  let doi: string | null = null;
  for (const id of [...own, ...ids]) {
    if (id.type !== "doi" || (id.relationship === "part-of" && own.some(o => o.type === "doi"))) continue;
    doi = normalizeDoi(id.value);
    if (doi) break;
  }

  const citation = obj(raw.citation);
  const cite = text(citation["citation-type"])?.toLowerCase() === "bibtex" && typeof citation["citation-value"] === "string" ? bibtexFields(citation["citation-value"] as string) : {};

  let contributors = detailed ? recordContributors(raw) : [];
  let from: WorkRecord["contributors_from"] = contributors.length > 0 ? "record" : null;
  if (detailed && contributors.length === 0 && (cite.author || cite.editor)) {
    contributors = [
      ...bibtexNames(cite.author ?? "").map(name => ({ name, orcid: null, role: "author" })),
      ...bibtexNames(cite.editor ?? "").map(name => ({ name, orcid: null, role: "editor" })),
    ];
    from = contributors.length > 0 ? "citation" : null;
  }

  const container = text(raw["journal-title"]) ?? cite.journal ?? cite.booktitle ?? null;
  const year = date ? Number(date.slice(0, 4)) : null;
  const title = text(titles.title) ?? "Untitled";
  const subtitle = text(titles.subtitle);
  const firstAuthor = contributors.find(c => !c.role || c.role === "author") ?? contributors[0];
  const pages = cite.pages ? cite.pages.replace(/\s*[–—]+\s*|\s*-+\s*/g, "-") : null;
  const issn = ids.find(i => i.type === "issn")?.value ?? null;
  const isbn = ids.find(i => i.type === "isbn")?.value ?? null;

  return {
    put_code: putCode,
    title,
    // Some sources put the journal's name in the subtitle: that is not part of the title
    subtitle: subtitle && subtitle.toLowerCase() !== (container ?? "").toLowerCase() ? subtitle : null,
    translated_title: text(titles["translated-title"]),
    type,
    type_label: typeLabel(type),
    year,
    date,
    container,
    volume: cite.volume ?? null,
    issue: cite.number ?? cite.issue ?? null,
    pages,
    publisher: cite.publisher ?? cite.institution ?? cite.school ?? null,
    doi,
    url: doi ? doiUrl(doi) : webUrl(raw.url) ?? own.find(i => i.url)?.url ?? null,
    ids,
    contributors,
    contributor_count: contributors.length,
    contributors_from: from,
    abstract: detailed ? paragraphs(raw["short-description"]) || cite.abstract || null : null,
    abstract_truncated: false,
    detailed,
    source: sourceName(raw.source),
    versions,
    full_text: fullTextLink({
      doi, title, journal: container, year, author: firstAuthor?.name ?? null, volume: cite.volume ?? null, issue: cite.number ?? null,
      firstPage: pages?.split("-")[0] ?? null, type: LINK_TYPE[type] ?? type, issn, isbn,
    }),
  };
}

/** A work for a list: its abstract cut short, so a page of a hundred stays readable. Exports use the whole record. */
export function forList(work: WorkRecord): WorkOutput {
  if (!work.abstract) return work;
  const short = cut(work.abstract, LIST_ABSTRACT_CHARS);
  return short.cut ? { ...work, abstract: short.text, abstract_truncated: true } : work;
}

// ---------- A record's works ----------

/** Every work on a record, from its summaries: the one the person prefers in each group. */
export function summaryWorks(record: Raw): WorkRecord[] {
  const out: WorkRecord[] = [];
  for (const group of arr(obj(obj(record["activities-summary"]).works).group).map(obj)) {
    const summaries = arr(group["work-summary"]).map(obj);
    if (summaries.length === 0) continue;
    // The preferred entry has the highest display-index; ORCID lists it first, and this does not rely on that
    const preferred = summaries.reduce((best, s) => (Number(text(s["display-index"]) ?? 0) > Number(text(best["display-index"]) ?? 0) ? s : best), summaries[0]);
    const work = toWork(preferred, false, summaries.length);
    if (work) out.push(work);
  }
  return out;
}

export interface WorkFilters {
  year_from?: number;
  year_to?: number;
  work_type?: string;
}

/** The filters in words, for a heading. */
export function filterWords(f: WorkFilters): string[] {
  const out: string[] = [];
  if (f.work_type) out.push(typeLabel(f.work_type));
  if (f.year_from != null && f.year_to != null) out.push(f.year_from === f.year_to ? `${f.year_from}` : `${f.year_from}–${f.year_to}`);
  else if (f.year_from != null) out.push(`${f.year_from} or later`);
  else if (f.year_to != null) out.push(`${f.year_to} or earlier`);
  return out;
}

export function filterWorks(works: WorkRecord[], f: WorkFilters): WorkRecord[] {
  return works.filter(w => {
    if (f.work_type && w.type !== f.work_type) return false;
    // A work with no date cannot be said to fall in a range of years
    if ((f.year_from != null || f.year_to != null) && w.year == null) return false;
    if (f.year_from != null && w.year! < f.year_from) return false;
    if (f.year_to != null && w.year! > f.year_to) return false;
    return true;
  });
}

const byTitle = (a: WorkRecord, b: WorkRecord): number => a.title.localeCompare(b.title, "en", { sensitivity: "base" });

/** Works in the order asked for. Undated works go last whichever way dates run. */
export function sortWorks(works: WorkRecord[], sort: WorkSort): WorkRecord[] {
  const out = [...works];
  if (sort === "title") return out.sort(byTitle);
  if (sort === "type") return out.sort((a, b) => a.type_label.localeCompare(b.type_label) || (b.date ?? "").localeCompare(a.date ?? "") || byTitle(a, b));
  const direction = sort === "oldest" ? 1 : -1;
  return out.sort((a, b) => {
    if (a.date === null || b.date === null) return Number(a.date === null) - Number(b.date === null) || byTitle(a, b);
    return direction * a.date.localeCompare(b.date) || byTitle(a, b);
  });
}

/** How many works of each type, most common first. */
export function typeCounts(works: WorkRecord[]): TypeCount[] {
  const counts = new Map<string, number>();
  for (const w of works) counts.set(w.type, (counts.get(w.type) ?? 0) + 1);
  return [...counts.entries()]
    .map(([type, count]) => ({ type, label: typeLabel(type), count }))
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

export function yearSpan(works: WorkRecord[]): { first: number; last: number } | null {
  const years = works.map(w => w.year).filter((y): y is number => y != null);
  return years.length > 0 ? { first: Math.min(...years), last: Math.max(...years) } : null;
}

export function pageOf<T>(items: T[], offset: number, rows: number): { items: T[]; page: OffsetPage } {
  const slice = items.slice(offset, offset + rows);
  const end = offset + slice.length;
  return { items: slice, page: { offset, count: slice.length, rows, total: items.length, next: end < items.length ? end : null } };
}

// ---------- Full works ----------

/** Full works already read, by "iD/put-code", so paging back or exporting does not fetch them again */
const seen = new Map<string, WorkRecord>();

/** Forgets every full work. For the tests. */
export function clearWorks(): void {
  seen.clear();
}

function keep(orcid: string, work: WorkRecord): void {
  const key = `${orcid}/${work.put_code}`;
  seen.delete(key);
  seen.set(key, work);
  for (const k of seen.keys()) {
    if (seen.size <= SEEN_MAX_WORKS) break;
    seen.delete(k);
  }
}

/**
 * The full records of these works, in the order given. A work ORCID does not
 * return in full (it answers per work, and one can fail) keeps its summary.
 */
export async function withDetails(orcid: string, works: WorkRecord[]): Promise<WorkRecord[]> {
  // Each work once, however many times it was named
  const missing = [...new Map(works.filter(w => !w.detailed && !seen.has(`${orcid}/${w.put_code}`)).map(w => [w.put_code, w])).values()];
  for (let i = 0; i < missing.length; i += WORK_BATCH) {
    const batch = missing.slice(i, i + WORK_BATCH);
    const versions = new Map(batch.map(w => [w.put_code, w.versions]));
    const data = await orcidGet<Raw>(`/${orcid}/works/${batch.map(w => w.put_code).join(",")}`);
    for (const entry of arr(data.bulk).map(obj)) {
      const raw = obj(entry.work);
      const code = text(raw["put-code"]);
      const full = code ? toWork(raw, true, versions.get(code) ?? 1) : null;
      if (full) keep(orcid, full);
    }
  }
  return works.map(w => (w.detailed ? w : seen.get(`${orcid}/${w.put_code}`) ?? w));
}
