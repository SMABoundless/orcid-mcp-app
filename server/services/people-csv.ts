// Lists of people as rows, and rows as a CSV file for a spreadsheet.
//
// Each tool that lists people turns its list into rows when it lists them:
// the columns every person has (name, iD, organisations, emails), then the
// figures that list gives (matching works, shared works, conflicts). The
// rows are kept as the last list, so "export those as a spreadsheet" needs
// no arguments.
import type { CurrentPosition, ExpertPerson, PersonOutput, SnowballPerson } from "../output-types.js";
import { countryName } from "./screen.js";
import type { Cell, PeopleRow } from "./store.js";

/** The columns every person has, before a list's own */
export const BASE_COLUMNS = ["rank", "name", "orcid", "orcid_url", "given_names", "family_name", "organisations", "emails"];

const join = (values: (string | null | undefined)[]): string | null => {
  const kept = values.filter((v): v is string => Boolean(v));
  return kept.length > 0 ? kept.join("; ") : null;
};

/** "Professor, Department of Medicine, Northwestern University (United States)" */
export function positionText(p: CurrentPosition): string {
  return [p.role, p.department, p.organization].filter(Boolean).join(", ") + (p.country ? ` (${countryName(p.country)})` : "");
}

/** Every column some row has a value for, in the order first seen: a list where no one has a figure leaves its column out. */
function usedColumns(columns: string[], rows: PeopleRow[]): string[] {
  return columns.filter(c => rows.some(r => r.values[c] != null));
}

/** Rows for a list of experts, with the figures screening or OpenAlex gave. */
export function expertRows(people: ExpertPerson[]): { columns: string[]; rows: PeopleRow[] } {
  const columns = [
    "works", "matching_works", "matching_works_in_years", "recent_matching_works", "first_matching_year", "last_matching_year", "current_positions",
    "openalex_id", "openalex_matching_works", "openalex_works", "openalex_cited_by", "openalex_h_index", "openalex_institutions",
  ];
  const rows = people.map(p => {
    const s = p.screening;
    const o = p.openalex;
    const values: Record<string, Cell> = {
      works: s?.works ?? null,
      matching_works: s?.matching_works ?? null,
      matching_works_in_years: s?.in_range ?? null,
      recent_matching_works: s?.recent_matching_works ?? null,
      first_matching_year: s?.first_year ?? null,
      last_matching_year: s?.last_year ?? null,
      current_positions: s ? join(s.positions.map(positionText)) : null,
      openalex_id: o?.id ?? null,
      openalex_matching_works: o?.matching_works ?? null,
      openalex_works: o?.works_count ?? null,
      openalex_cited_by: o?.cited_by_count ?? null,
      openalex_h_index: o?.h_index ?? null,
      openalex_institutions: o ? join(o.institutions.map(i => i.name)) : null,
    };
    return { person: p, values };
  });
  return { columns: usedColumns(columns, rows), rows };
}

const FOUND_BY_WORDS: Record<SnowballPerson["found_by"][number], string> = { doi: "same DOI", contributors: "contributor list" };

/** Rows for a snowball's people, with what they share with the seed. */
export function snowballRows(people: SnowballPerson[]): { columns: string[]; rows: PeopleRow[] } {
  const columns = ["shared_works", "last_shared_year", "found_by", "shared_titles"];
  const rows = people.map(p => ({
    person: p,
    values: {
      shared_works: p.shared,
      last_shared_year: p.last_year,
      found_by: join(p.found_by.map(b => FOUND_BY_WORDS[b])),
      shared_titles: join(p.shared_works.map(w => `${w.title}${w.year ? ` (${w.year})` : ""}`)),
    },
  }));
  return { columns: usedColumns(columns, rows), rows };
}

/** Rows with no figures of their own: a name search, or iDs given. */
export function plainRows(people: PersonOutput[]): { columns: string[]; rows: PeopleRow[] } {
  return { columns: [], rows: people.map(person => ({ person, values: {} })) };
}

// ---------- The file ----------

/**
 * One cell, quoted when it holds a comma, a quote or a line break. A cell
 * that begins with = + - or @ would be read as a formula by a spreadsheet, so
 * it is started with an apostrophe, which the spreadsheet hides.
 */
export function csvCell(value: Cell): string {
  if (value === null) return "";
  if (typeof value === "number") return String(value);
  let v = value.replace(/\r\n?/g, "\n");
  if (/^[=+\-@\t]/.test(v)) v = `'${v}`;
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/** The values of one row, in the order of the file's columns */
function rowCells(row: PeopleRow, rank: number, columns: string[]): Cell[] {
  const p = row.person;
  const base: Record<string, Cell> = {
    rank,
    name: p.name,
    orcid: p.orcid,
    orcid_url: p.url,
    given_names: p.given,
    family_name: p.family,
    organisations: join(p.institutions),
    emails: join(p.emails),
  };
  return columns.map(c => (c in base ? base[c] : row.values[c] ?? null));
}

/**
 * A CSV file (RFC 4180: commas, double quotes, CRLF line ends), with a byte
 * order mark so Excel reads accented names as UTF-8.
 */
export function toCsv(rows: PeopleRow[], extra: string[]): { content: string; columns: string[] } {
  const columns = [...BASE_COLUMNS, ...extra];
  const lines = [columns.join(","), ...rows.map((r, i) => rowCells(r, i + 1, columns).map(csvCell).join(","))];
  return { content: `\uFEFF${lines.join("\r\n")}\r\n`, columns };
}

/** The file's name: orcid-people-2026-12-20.csv, in the reader's own date */
export function csvFilename(now: Date = new Date()): string {
  const date = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `orcid-people-${date}.csv`;
}
