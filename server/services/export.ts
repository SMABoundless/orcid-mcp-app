// Turning a person's works into RIS and BibTeX.
//
// ORCID's own BibTeX (the citation some works carry) is whatever its source
// wrote, with keys that are DOIs or addresses. Files are written here from the
// work's fields instead: keys are FamilyYearWord in plain ASCII, made unique
// within the file and against keys the caller already uses.
//
// Names come as people wrote them, so names.ts works out the family name.
import type { ContributorOutput, WorkOutput } from "../output-types.js";
import { bibtexName, isEtAl, splitName, surnameFirst } from "./names.js";

const RIS_TYPES: Record<string, string> = {
  "journal-article": "JOUR",
  "book-review": "JOUR",
  "review": "JOUR",
  "book": "BOOK",
  "edited-book": "EDBOOK",
  "book-chapter": "CHAP",
  "encyclopedia-entry": "ENCYC",
  "dictionary-entry": "DICT",
  "conference-paper": "CONF",
  "conference-abstract": "CONF",
  "conference-poster": "CONF",
  "conference-presentation": "CONF",
  "conference-proceedings": "CONF",
  "conference-output": "CONF",
  "dissertation-thesis": "THES",
  "dissertation": "THES",
  "report": "RPRT",
  "working-paper": "RPRT",
  "data-set": "DATA",
  "software": "COMP",
  "preprint": "UNPB",
  "magazine-article": "MGZN",
  "newspaper-article": "NEWS",
  "website": "ELEC",
  "online-resource": "ELEC",
  "blog-post": "BLOG",
  "patent": "PAT",
  "technical-standard": "STAND",
  "standards-and-policy": "STAND",
};

const BIBTEX_TYPES: Record<string, string> = {
  "journal-article": "article",
  "book-review": "article",
  "review": "article",
  "magazine-article": "article",
  "newspaper-article": "article",
  "book": "book",
  "edited-book": "book",
  "book-chapter": "incollection",
  "encyclopedia-entry": "incollection",
  "dictionary-entry": "incollection",
  "conference-paper": "inproceedings",
  "conference-abstract": "inproceedings",
  "conference-poster": "inproceedings",
  "conference-proceedings": "proceedings",
  "dissertation-thesis": "phdthesis",
  "dissertation": "phdthesis",
  "report": "techreport",
  "working-paper": "techreport",
};

/** One line of text: RIS is read a line at a time, so line breaks inside a value are removed. */
const oneLine = (value: string): string => value.replace(/\s*[\r\n]+\s*/g, " ").trim();

const isEditor = (c: ContributorOutput): boolean => /editor/i.test(c.role ?? "");
/** Authors are everyone who is not an editor: most records give no role, or "author" */
export const authorsOf = (w: Pick<WorkOutput, "contributors">): ContributorOutput[] => w.contributors.filter(c => !isEditor(c));
export const editorsOf = (w: Pick<WorkOutput, "contributors">): ContributorOutput[] => w.contributors.filter(isEditor);

/**
 * The RIS tag for a work's editors. It depends on the type: an edited book's AU
 * is its editor, and in other books A2 is the series editor.
 */
function editorTag(type: string, hasAuthors: boolean): string {
  if (type === "EDBOOK" && !hasAuthors) return "AU";
  return type === "BOOK" || type === "EDBOOK" ? "A3" : "A2";
}

/** Works without repeats: the same put-code, or the same DOI under two put-codes. */
export function dedupe(works: WorkOutput[]): { works: WorkOutput[]; removed: number } {
  const seen = new Set<string>();
  const out: WorkOutput[] = [];
  for (const w of works) {
    const keys = [`p:${w.put_code}`, ...(w.doi ? [`d:${w.doi.toLowerCase()}`] : [])];
    if (keys.some(k => seen.has(k))) continue;
    for (const k of keys) seen.add(k);
    out.push(w);
  }
  return { works: out, removed: works.length - out.length };
}

/** The title with its subtitle. */
export const fullTitle = (w: Pick<WorkOutput, "title" | "subtitle">): string => (w.subtitle ? `${w.title}: ${w.subtitle}` : w.title);

/** Names in a row. Names written family-first ("Haak, L.L.") have commas of their own, so they are set apart by semicolons. */
export const joinNames = (names: string[]): string => names.join(names.some(n => n.includes(",")) ? "; " : ", ");
const idsOf = (w: WorkOutput, type: string): string[] => [...new Set(w.ids.filter(i => i.type === type).map(i => i.value))];

export function toRis(works: WorkOutput[], includeAbstracts = true): string {
  return works
    .map(w => {
      const tag = RIS_TYPES[w.type] ?? "GEN";
      const lines = [`TY  - ${tag}`];
      const add = (key: string, value: string | null | undefined): void => {
        if (value && value.trim()) lines.push(`${key}  - ${oneLine(value)}`);
      };
      add("TI", fullTitle(w));
      const authors = authorsOf(w).filter(a => !isEtAl(a.name));
      for (const a of authors) add("AU", surnameFirst(a.name));
      for (const e of editorsOf(w)) if (!isEtAl(e.name)) add(editorTag(tag, authors.length > 0), surnameFirst(e.name));
      if (w.year != null) add("PY", String(w.year));
      if (w.date) {
        const [y, m, d] = w.date.split("-");
        add("DA", `${y}/${m ?? ""}/${d ?? ""}/`);
      }
      if (tag === "JOUR") add("JO", w.container);
      add("T2", w.container);
      add("VL", w.volume);
      add("IS", w.issue);
      if (w.pages) {
        const [start, end] = w.pages.split("-");
        add("SP", start);
        add("EP", end);
      }
      add("PB", w.publisher);
      for (const sn of [...idsOf(w, "issn"), ...idsOf(w, "isbn")]) add("SN", sn);
      if (includeAbstracts) add("AB", w.abstract);
      add("DO", w.doi);
      add("UR", w.url);
      for (const pmid of idsOf(w, "pmid")) add("AN", pmid);
      if (tag === "UNPB" || tag === "GEN") add("M3", w.type_label);
      lines.push("ER  - ");
      return lines.join("\n");
    })
    .join("\n\n");
}

// ============================================
// BibTeX
// ============================================

const BIBTEX_ESCAPES: Record<string, string> = {
  "\\": "\\textbackslash{}",
  "{": "\\{",
  "}": "\\}",
  "&": "\\&",
  "%": "\\%",
  $: "\\$",
  "#": "\\#",
  _: "\\_",
  "~": "\\textasciitilde{}",
  "^": "\\textasciicircum{}",
};

// Accents written as LaTeX commands, so files work with BibTeX as well as Biber
const ACCENTS: Record<string, string> = {
  "̀": "`", "́": "'", "̂": "^", "̃": "~", "̄": "=", "̆": "u", "̇": ".",
  "̈": '"', "̊": "r", "̋": "H", "̌": "v", "̧": "c", "̨": "k",
};
const LETTERS: Record<string, string> = {
  ß: "{\\ss}", æ: "{\\ae}", Æ: "{\\AE}", ø: "{\\o}", Ø: "{\\O}", œ: "{\\oe}", Œ: "{\\OE}", ł: "{\\l}", Ł: "{\\L}", ı: "{\\i}",
  "–": "--", "—": "---", "“": "``", "”": "''", "‘": "`", "’": "'",
};

/**
 * The braces in a text that have no partner. BibTeX counts braces even after
 * a backslash, so "\{" on its own would leave the field open, and "\}"
 * would close it early: either way the rest of the file is misread.
 */
function loneBraces(chars: string[]): Set<number> {
  const lone = new Set<number>();
  const open: number[] = [];
  chars.forEach((c, i) => {
    if (c === "{") open.push(i);
    else if (c === "}" && open.pop() === undefined) lone.add(i);
  });
  for (const i of open) lone.add(i);
  return lone;
}
const LONE_BRACE: Record<string, string> = { "{": "\\textbraceleft{}", "}": "\\textbraceright{}" };

/** Text for a BibTeX value: LaTeX's special characters escaped, accented letters as commands, a brace with no partner as a command. */
export function texEscape(value: string): string {
  const chars = [...value.normalize("NFD")];
  const lone = loneBraces(chars);
  let out = "";
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    // A letter followed by combining marks: the first mark becomes a command, the rest (rare) are dropped
    if (/[A-Za-z]/.test(ch) && /[̀-ͯ]/.test(chars[i + 1] ?? "")) {
      let j = i + 1;
      while (/[̀-ͯ]/.test(chars[j] ?? "")) j++;
      const cmd = ACCENTS[chars[i + 1]];
      const letter = ch === "i" ? "\\i" : ch;
      out += !cmd ? (ch + chars.slice(i + 1, j).join("")).normalize("NFC") : /[a-z]/i.test(cmd) ? `{\\${cmd}{${letter}}}` : `{\\${cmd}${letter}}`;
      i = j - 1;
      continue;
    }
    // Other characters go back to their composed form (the decomposition above split some that have no mark command)
    out += lone.has(i) ? LONE_BRACE[ch] : (BIBTEX_ESCAPES[ch] ?? LETTERS[ch] ?? ch);
  }
  return out.normalize("NFC");
}

/**
 * A DOI or an address for a BibTeX field. LaTeX packages read these fields as
 * they stand, so nothing in them is escaped. BibTeX still counts their braces,
 * though, and one with no partner would leave the field open or close it early.
 * Such a brace is written as %7B or %7D, the way a web address writes a brace,
 * so a link made from the field still leads to the same place.
 */
export function bibtexVerbatim(value: string): string {
  const chars = [...value];
  const lone = loneBraces(chars);
  return chars.map((c, i) => (lone.has(i) ? (c === "{" ? "%7B" : "%7D") : c)).join("");
}

/** Words of a title that LaTeX styles must not lower-case: acronyms and words with a capital after the first letter (DNA, mRNA, COVID-19, iPhone). */
export function protectCase(title: string): string {
  return title.replace(/(?<![{\\\w])([A-Za-z]*[A-Z][A-Za-z]*[A-Z0-9][\w-]*|[a-z]+[A-Z][\w-]*)/g, "{$1}");
}

/** Plain ASCII letters and digits, accents dropped: for keys. */
export function asciiWord(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/Æ/g, "AE")
    .replace(/ø/g, "o")
    .replace(/Ø/g, "O")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .replace(/[^A-Za-z0-9]/g, "");
}

const KEY_STOP_WORDS = new Set(["a", "an", "the", "on", "of", "in", "for", "and", "to", "at", "by", "with", "from", "is", "are", "le", "la", "les", "der", "die", "das", "el"]);

/** "Haak2012Orcid": the first author's family name, the year and the title's first word that says something. */
export function baseKey(w: Pick<WorkOutput, "contributors" | "year" | "title">): string {
  const first = authorsOf(w)[0] ?? w.contributors[0];
  const family = first ? asciiWord(splitName(first.name).family.split(/\s+/).pop() ?? "") : "";
  const word = w.title.split(/[\s\-‐–—/:]+/).map(asciiWord).find(t => t.length > 0 && !KEY_STOP_WORDS.has(t.toLowerCase())) ?? "";
  const key = `${family || "Anon"}${w.year ?? "nd"}${word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : ""}`;
  return key.slice(0, 60);
}

/** Keys for these works, unique within the list and against `taken` (compared whatever their case): a clash gets a, b, c… */
export function bibtexKeys(works: Pick<WorkOutput, "contributors" | "year" | "title">[], taken: string[] = []): string[] {
  const used = new Set(taken.map(k => k.trim().toLowerCase()).filter(Boolean));
  return works.map(w => {
    const base = baseKey(w);
    let key = base;
    for (let n = 0; used.has(key.toLowerCase()); n++) key = `${base}${suffix(n)}`;
    used.add(key.toLowerCase());
    return key;
  });
}

/** a, b, … z, aa, ab, … */
function suffix(n: number): string {
  let s = "";
  let i = n;
  do {
    s = String.fromCharCode(97 + (i % 26)) + s;
    i = Math.floor(i / 26) - 1;
  } while (i >= 0);
  return s;
}

/** BibTeX for the works. New keys clash with none of `taken`. */
export function toBibtex(works: WorkOutput[], includeAbstracts = true, taken: string[] = []): string {
  const keys = bibtexKeys(works, taken);
  return works
    .map((w, i) => {
      const type = BIBTEX_TYPES[w.type] ?? "misc";
      // "raw" values are written as they are: numbers, and names already escaped.
      // "verbatim" ones are DOIs and addresses: not escaped, but kept from unbalancing the file's braces
      const fields: [string, string, "text" | "raw" | "verbatim" | "title"][] = [];
      const add = (name: string, value: string | null | undefined, kind: "text" | "raw" | "verbatim" | "title" = "text") => {
        if (value && value.trim()) fields.push([name, value.trim(), kind]);
      };
      add("title", fullTitle(w), "title");
      add("author", authorsOf(w).map(a => bibtexName(a.name, texEscape)).join(" and "), "raw");
      add("editor", editorsOf(w).map(e => bibtexName(e.name, texEscape)).join(" and "), "raw");
      if (w.year != null) add("year", String(w.year), "raw");
      if (w.date && w.date.length >= 7) add("month", String(Number(w.date.slice(5, 7))), "raw");
      if (type === "article") add("journal", w.container);
      else if (type === "incollection" || type === "inproceedings") add("booktitle", w.container);
      else if (type === "misc" && w.container) add("howpublished", w.container);
      add("volume", w.volume);
      add("number", w.issue);
      if (w.pages) add("pages", w.pages.includes("-") ? w.pages.replace("-", "--") : w.pages);
      if (type === "phdthesis") add("school", w.publisher);
      else if (type === "techreport") add("institution", w.publisher);
      else add("publisher", w.publisher);
      add("issn", idsOf(w, "issn").join(", "));
      add("isbn", idsOf(w, "isbn").join(", "));
      add("doi", w.doi ?? undefined, "verbatim");
      add("url", w.url ?? undefined, "verbatim");
      if (includeAbstracts) add("abstract", w.abstract);
      if (type === "misc" && w.type !== "other") add("note", w.type_label);
      const lines = [`@${type}{${keys[i]},`];
      for (const [name, value, kind] of fields) {
        const body = kind === "raw" ? value : kind === "verbatim" ? bibtexVerbatim(value) : kind === "title" ? protectCase(texEscape(value)) : texEscape(value);
        lines.push(`  ${name} = {${body}},`);
      }
      lines.push("}");
      return lines.join("\n");
    })
    .join("\n\n");
}

export interface ExportFile {
  filename: string;
  mimeType: string;
  content: string;
  label: string;
}

/** `who` goes in the file's name: the iD when the works are one person's. */
export function exportFile(works: WorkOutput[], format: "ris" | "bibtex", includeAbstracts: boolean, taken: string[] = [], who: string | null = null): ExportFile {
  // The reader's own date, not UTC's
  const now = new Date();
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const stem = `orcid-${who ? `${who}-` : ""}${date}`;
  if (format === "ris") {
    return { filename: `${stem}.ris`, mimeType: "application/x-research-info-systems", content: toRis(works, includeAbstracts), label: "RIS" };
  }
  return { filename: `${stem}.bib`, mimeType: "application/x-bibtex", content: toBibtex(works, includeAbstracts, taken), label: "BibTeX" };
}
