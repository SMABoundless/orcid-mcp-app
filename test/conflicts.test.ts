// The rules a conflict check, a panel and a CSV file follow, without a server.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ConflictsOutput, CsvOutput, WorkOutput } from "../server/output-types.js";
import { orgName, sharedOrganizations, sharedWorks, titleKey, type Profile, type Stint } from "../server/services/conflicts.js";
import { csvCell, expertRows, positionText, toCsv } from "../server/services/people-csv.js";
import { parseCsv } from "../ui/shared/components/CsvView.js";
import { summarize } from "../ui/shared/utils/summary.js";
import { buildPanel, careerStage } from "../server/services/panel.js";

const work = (title: string, year: number | null, doi: string | null = null): WorkOutput => ({
  put_code: title, title, subtitle: null, translated_title: null, type: "journal-article", type_label: "Journal article", year, date: year ? String(year) : null,
  container: null, volume: null, issue: null, pages: null, publisher: null, doi, url: null, ids: [], contributors: [], contributor_count: 0,
  contributors_from: null, abstract: null, abstract_truncated: false, detailed: false, source: null, versions: 1, full_text: null,
});

const stint = (name: string, start: number | null, end: number | null, more: Partial<Stint> = {}): Stint => ({
  org: { name, city: null, region: null, country: null, id: null, id_source: null, id_url: null },
  ids: [], name: orgName(name), kind: "employment", role: null, department: null, start, end, ...more,
});

test("organisation names compare without case, accents, punctuation or a leading The", () => {
  assert.equal(orgName("The University of São Paulo"), "university of sao paulo");
  assert.equal(orgName("Texas A&M University"), "texas a and m university");
  assert.equal(orgName("Université  Paris-Saclay"), "universite paris saclay");
});

test("a title is compared only when it is long enough not to be common", () => {
  assert.equal(titleKey("Editorial"), null);
  assert.equal(titleKey("Book review"), null);
  assert.equal(titleKey("Scoping Reviews: A Primer!"), "scoping reviews a primer");
});

test("shared works match by DOI whatever its case, or by title within a year, and only in the window", () => {
  const a = [work("One study", 2024, "10.1/ABC"), work("A long title about library searching", 2023), work("Too old to count here", 2010, "10.1/old"), work("Undated but long enough title", null, "10.1/undated")];
  const b = [work("One study (preprint)", 2024, "10.1/abc"), work("A LONG TITLE ABOUT LIBRARY SEARCHING", 2024), work("Too old to count here", 2010, "10.1/old"), work("Undated but long enough title", null, "10.1/undated")];
  assert.deepEqual(sharedWorks(a, b, 2022, 2026).map(w => w.title), ["One study", "A long title about library searching"]);
  // Two years apart: two works that happen to share a title
  assert.deepEqual(sharedWorks([work("A long title about library searching", 2022)], [work("A long title about library searching", 2025)], 2020, 2026), []);
});

test("shared organisations need overlapping years in the window; identifiers win over names", () => {
  // Both still there: to is null, from is the later start
  assert.deepEqual(sharedOrganizations([stint("Example University", 2015, null)], [stint("Example University", 2023, null)], 2022, 2026).map(o => [o.from, o.to]), [[2023, null]]);
  // One left before the window began
  assert.deepEqual(sharedOrganizations([stint("Example University", 2010, 2018)], [stint("Example University", 2015, null)], 2022, 2026), []);
  // They were there in different years
  assert.deepEqual(sharedOrganizations([stint("Example University", 2022, 2023)], [stint("Example University", 2025, null)], 2022, 2026), []);
  // No dates at all: taken as there throughout, so both still there
  assert.deepEqual(sharedOrganizations([stint("Example University", null, null)], [stint("Example University", 2024, 2025)], 2022, 2026).map(o => [o.from, o.to]), [[2024, 2025]]);
  // Two RORs that differ are two organisations, whatever the names
  const ror = (id: string) => ({ ids: [`ror:${id}`] });
  assert.deepEqual(sharedOrganizations([stint("Example University", 2020, null, ror("01"))], [stint("Example University", 2020, null, ror("02"))], 2022, 2026), []);
  // A ROR on one side only: the names decide
  assert.equal(sharedOrganizations([stint("Example University", 2020, null, ror("01"))], [stint("The Example University", 2020, null)], 2022, 2026).length, 1);
  // One entry per organisation, with the department when both name it
  const many = sharedOrganizations(
    [stint("Example University", 2020, null, { department: "Library" }), stint("Example University", 2016, 2023, { kind: "education" })],
    [stint("Example University", 2021, null, { department: "library" })], 2022, 2026);
  assert.equal(many.length, 1);
  assert.equal(many[0].department, "Library");
});

test("a CSV cell is quoted when it must be and never starts a formula", () => {
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(12), "12");
  assert.equal(csvCell("plain"), "plain");
  assert.equal(csvCell('Say "hi", then go'), '"Say ""hi"", then go"');
  assert.equal(csvCell("two\r\nlines"), '"two\nlines"');
  assert.equal(csvCell("=HYPERLINK(1)"), "'=HYPERLINK(1)");
  assert.equal(csvCell("-1+2"), "'-1+2");
  assert.equal(csvCell("@sum"), "'@sum");
});

test("a CSV file reads back as written, and a list with no figures of a kind has no columns for them", () => {
  const person = { orcid: "0000-0002-1825-0097", url: "https://orcid.org/0000-0002-1825-0097", name: "Ada, \"the\" Example", given: "Ada", family: "Example", credit_name: null, other_names: [], institutions: ["One", "Two, Ltd"], emails: [] };
  const { columns, rows } = expertRows([{ ...person, screening: null, openalex: { id: "https://openalex.org/A1", matching_works: 7, works_count: 40, cited_by_count: 900, h_index: 12, institutions: [] } }]);
  assert.deepEqual(columns, ["openalex_id", "openalex_matching_works", "openalex_works", "openalex_cited_by", "openalex_h_index"]);
  const file = toCsv(rows, columns);
  assert.ok(file.content.endsWith("\r\n"));
  const [head, row] = parseCsv(file.content);
  assert.deepEqual(head, file.columns);
  assert.deepEqual(row.slice(0, 8), ["1", 'Ada, "the" Example', person.orcid, person.url, "Ada", "Example", "One; Two, Ltd", ""]);
  assert.deepEqual(row.slice(8), ["https://openalex.org/A1", "7", "40", "900", "12"]);
});

test("a current position reads as role, department, organisation and country", () => {
  assert.equal(positionText({ organization: "Northwestern University", department: "Library", role: "Librarian", country: "US", start: null }), "Librarian, Library, Northwestern University (United States)");
  assert.equal(positionText({ organization: "Example Institute", department: null, role: null, country: null, start: null }), "Example Institute");
});

test("folded conflict checks and CSV exports say what they found", () => {
  const person = (orcid: string, conflicts: number, error: string | null = null) => ({ orcid, deprecated_id: null, url: "", name: orcid, organizations: [], works_in_window: 0, conflicts, error });
  const c: ConflictsOutput = {
    years: 4, from: 2022, to: 2026, authors: [person("a", 1)], reviewers: [person("r1", 1), person("r2", 0), person("r3", 0, "gone")], reviewers_from: "given",
    list_label: null, list_left_out: 0, pairs: [], pairs_checked: 2, same_person: [],
  };
  assert.deepEqual(summarize("orcid_check_conflicts", c), {
    title: "Conflicts: 2 reviewers · 1 author",
    facts: ["since 2022"],
    alerts: [{ tone: "warn", text: "1 possible conflict" }, { tone: "bad", text: "1 not read" }],
  });
  const csv: CsvOutput = { format: "csv", filename: "x.csv", mime_type: "text/csv", content: "", records: 3, columns: [], list_label: "experts on “x”", list_tool: null, not_found: [], duplicates_removed: 0, exported_at: "" };
  assert.deepEqual(summarize("orcid_export_csv", csv), { title: "CSV export", facts: ["3 people", "experts on “x”"], alerts: [] });
});

// ---------- Panels ----------


test("career stage is read from the earliest dated work", () => {
  assert.equal(careerStage(null, 2026), null);
  assert.equal(careerStage(2020, 2026), "early");
  assert.equal(careerStage(2016, 2026), "mid");
  assert.equal(careerStage(2006, 2026), "senior");
});

test("a panel says what it lacks: one country, no early or senior member, people without a country or employment", () => {
  const profile = (orcid: string, org: string | null, country: string | null, firstYear: number): Profile => ({
    orcid, deprecatedId: null, name: orcid, works: [], firstYear, current: org ? [org] : [], countries: country ? [country] : [],
    stints: org ? [{ org: { name: org, city: null, region: null, country, id: null, id_source: null, id_url: null }, ids: [], name: org.toLowerCase(), kind: "employment", role: null, department: null, start: 2020, end: null }] : [],
  });
  const today = new Date("2026-06-01T00:00:00Z");
  const panel = buildPanel([profile("a", "One", "US", 2012), profile("b", "Two", "US", 2014), profile("c", null, null, 2015)], { size: 3, max_per_institution: 1, max_per_country: null, avoid_coauthors: true, balance: true, years: 4 }, today);
  assert.deepEqual(panel.members.map(m => m.orcid), ["a", "b", "c"]);
  assert.deepEqual(panel.gaps, [
    "One member has no current position with a country on the record.",
    "No early-career member (earliest work under 10 years ago).",
    "No senior member (earliest work 20 or more years ago).",
    "One member has no current employment on the record, so the institution limit could not be applied to them.",
  ]);
  const two = buildPanel([profile("a", "One", "US", 2012), profile("b", "Two", "US", 2014)], { size: 2, max_per_institution: 1, max_per_country: null, avoid_coauthors: true, balance: false, years: 4 }, today);
  assert.deepEqual(two.gaps, ["Everyone works in United States."]);
});
