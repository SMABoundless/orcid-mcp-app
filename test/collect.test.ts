// The rules for collecting works from many records, without a server.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { WorkOutput } from "../server/output-types.js";
import type { Profile } from "../server/services/conflicts.js";
import { collectWorks, normalizeType, sortCollected } from "../server/services/collect.js";

const work = (code: string, title: string, year: number | null, doi: string | null = null, type = "journal-article"): WorkOutput => ({
  put_code: code, title, subtitle: null, translated_title: null, type, type_label: type, year, date: year ? String(year) : null,
  container: null, volume: null, issue: null, pages: null, publisher: null, doi, url: null, ids: [], contributors: [], contributor_count: 0,
  contributors_from: null, abstract: null, abstract_truncated: false, detailed: false, source: null, versions: 1, full_text: null,
});

const person = (orcid: string, works: WorkOutput[]): Profile => ({ orcid, deprecatedId: null, name: orcid.toUpperCase(), works, stints: [], current: [], countries: [], firstYear: null });

const all = { terms: [] as string[], published_since: null, published_until: null, work_types: [] as string[] };

test("a work type is read the way people write it", () => {
  assert.equal(normalizeType("Journal article"), "journal-article");
  assert.equal(normalizeType(" BOOK_CHAPTER "), "book-chapter");
  assert.equal(normalizeType("data-set"), "data-set");
});

test("works merge by DOI, or by a long title in the same year; short titles and other years stay apart", () => {
  const c = collectWorks([
    person("a", [work("1", "Editorial", 2024), work("2", "A long enough title to compare", 2023), work("3", "Same DOI here", 2024, "10.1/X")]),
    person("b", [work("11", "Editorial", 2024), work("12", "A long enough title to compare", 2021), work("13", "Same DOI, other title", 2024, "10.1/x")]),
  ], all);
  assert.equal(c.entries, 6);
  assert.equal(c.repeats_merged, 1);
  const shared = c.works.find(w => w.work.doi);
  assert.deepEqual(shared?.listed_by.map(l => l.orcid), ["a", "b"]);
  assert.equal(shared?.record, "a", "the copy kept is the first person's");
  assert.equal(c.works.filter(w => w.work.title === "Editorial").length, 2);
});

test("one person listing a work twice is listed once", () => {
  const c = collectWorks([person("a", [work("1", "Same DOI", 2024, "10.1/y"), work("2", "Same DOI again", 2024, "10.1/Y")])], all);
  assert.equal(c.works.length, 1);
  assert.deepEqual(c.works[0].listed_by.map(l => l.orcid), ["a"]);
});

test("a collection sorts newest first, by how many list a work, or by title", () => {
  const c = collectWorks([
    person("a", [work("1", "Beta: an older study of things", 2020, "10.1/b"), work("2", "Alpha: a newer study of things", 2024, "10.1/a")]),
    person("b", [work("11", "Beta: an older study of things", 2020, "10.1/b")]),
  ], all);
  assert.deepEqual(sortCollected(c.works, "newest").map(w => w.work.year), [2024, 2020]);
  assert.deepEqual(sortCollected(c.works, "most_listed").map(w => w.listed_by.length), [2, 1]);
  assert.deepEqual(sortCollected(c.works, "title").map(w => w.work.title[0]), ["A", "B"]);
});
