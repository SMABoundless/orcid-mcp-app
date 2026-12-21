// Against the real ORCID: run with `npm run test:live`, not in CI.
// These check that ORCID still answers the way the app expects. They use
// ORCID's own example record (Josiah Carberry, a fictitious person) and assert
// stable facts, not counts. No credentials are needed; when ORCID_CLIENT_ID and
// ORCID_CLIENT_SECRET are set in the environment, the token path is used too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../../server/create-server.js";
import type { CollectedWorksOutput, ConflictsOutput, CsvOutput, PanelOutput, ReviewersOutput, SnowballOutput, ExpertsOutput, ExportOutput, RecordOutput, SearchOutput, WorksOutput } from "../../server/output-types.js";

const CARBERRY = "0000-0002-1825-0097";

async function connect(): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  await createServer().connect(a);
  const client = new Client({ name: "live-test", version: "1.0.0" });
  await client.connect(b);
  return client;
}

const client = await connect();
const call = async <T>(name: string, args: Record<string, unknown>): Promise<T> => {
  const r = await client.callTool({ name, arguments: args });
  assert.notEqual(r.isError, true, JSON.stringify(r.content));
  return r.structuredContent as T;
};
const failure = async (name: string, args: Record<string, unknown>): Promise<string> => {
  const r = await client.callTool({ name, arguments: args });
  assert.equal(r.isError, true, "expected a refusal");
  return (r.content as { text?: string }[]).map(c => c.text ?? "").join("\n");
};

test("a name is found whichever way round it is written", async () => {
  const d = await call<SearchOutput>("orcid_search", { query: "Carberry, Josiah", count: 50 });
  assert.ok(d.people.some(p => p.orcid === CARBERRY), "ORCID's example record is among the results");
  assert.ok(d.page.total < 200, `grouping keeps the search narrow (${d.page.total} found)`);
});

test("a topic finds far more people in work titles than in keywords, and an institution narrows it", async () => {
  const titles = await call<ExpertsOutput>("orcid_find_experts", { topic: "systematic review", search_in: ["titles"], count: 1 });
  const keywords = await call<ExpertsOutput>("orcid_find_experts", { topic: "systematic review", search_in: ["keywords"], count: 1 });
  assert.ok(titles.page.total > 10 * keywords.page.total, `titles ${titles.page.total}, keywords ${keywords.page.total}`);
  const here = await call<ExpertsOutput>("orcid_find_experts", { topic: "systematic review", search_in: ["titles"], institution: "Northwestern University", count: 5 });
  assert.ok(here.page.total > 0 && here.page.total < titles.page.total / 100, `${here.page.total} at Northwestern`);
  assert.ok(here.people.every(p => p.institutions.some(i => /northwestern/i.test(i))), "everyone listed has the institution on their record");
});

test("screening reads the first candidates' records, ranks by matching works and filters by year and country", async () => {
  const args = { topic: "scoping review", search_in: ["titles"], institution: "Northwestern University", screen_limit: 20, count: 20 };
  const ranked = await call<ExpertsOutput>("orcid_find_experts", { ...args, rank_by: "matching_works", published_since: 2020 });
  const s = ranked.screening!;
  assert.ok(s.screened + s.unreadable <= 20 && s.screened > 10, "about screen_limit records were read");
  assert.ok(ranked.people.length > 0);
  const counts = ranked.people.map(p => p.screening!.in_range!);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a), "most matching works first");
  assert.ok(ranked.people.every(p => p.screening!.by_year.some(y => y.year >= 2020)), "everyone has a matching work since 2020");
  assert.ok(ranked.people.some(p => p.screening!.matching_titles.some(w => /scoping\W+reviews?/i.test(w.title))), "matching titles hold the topic (a subtitle may hold it instead)");

  // The same search with another filter reuses the records read: it comes back at once
  const started = Date.now();
  const us = await call<ExpertsOutput>("orcid_find_experts", { ...args, countries: ["United States"] });
  assert.ok(Date.now() - started < 2000, "no records read again");
  assert.ok(us.people.every(p => p.screening!.positions.some(q => q.country === "US")));
});

test("a snowball from ORCID's example record finds no one, and from a real coauthor's record finds people who share works", async () => {
  const lone = await call<SnowballOutput>("orcid_snowball", { orcid_id: CARBERRY, max_works: 10 });
  assert.equal(lone.seed.orcid, CARBERRY);
  assert.ok(lone.works_checked > 0 && lone.works_checked <= 10);
  // Find a real seed through ORCID's own search for a common topic, then snowball from them
  const found = await call<ExpertsOutput>("orcid_find_experts", { topic: "scoping review", search_in: ["titles"], institution: "Northwestern University", count: 5 });
  const seed = found.people[0].orcid;
  const s = await call<SnowballOutput>("orcid_snowball", { orcid_id: seed, max_works: 20 });
  assert.ok(s.dois_searched > 0, "the seed has works with DOIs");
  assert.ok(s.people.every(p => p.orcid !== seed && p.shared >= 1));
  const counts = s.people.map(p => p.shared);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a), "most shared first");
  assert.equal(s.network.nodes[0].orcid, seed);
});

test("the people a snowball found are checked for conflicts with its seed, and saved as a spreadsheet with the results", async () => {
  const found = await call<ExpertsOutput>("orcid_find_experts", { topic: "scoping review", search_in: ["titles"], institution: "Northwestern University", count: 5 });
  const seed = found.people[0].orcid;
  const s = await call<SnowballOutput>("orcid_snowball", { orcid_id: seed, max_works: 30 });
  assert.ok(s.people.length > 0, "the seed shares works with someone");
  const c = await call<ConflictsOutput>("orcid_check_conflicts", { authors: [seed], years: 20 });
  assert.equal(c.reviewers_from, "list");
  assert.equal(c.reviewers.length, Math.min(s.page.total, 50));
  assert.ok(c.pairs.some(p => p.work_count > 0), "people who share the seed's works are found to share works");
  const csv = await call<CsvOutput>("orcid_export_csv", {});
  assert.equal(csv.list_tool, "orcid_snowball");
  assert.ok(csv.columns.includes("shared_works") && csv.columns.includes("conflict_check"));
  assert.equal(csv.records, s.page.total);
});

test("reviewers for a topic are found clear of the authors, and a panel is drawn from them", async () => {
  const found = await call<ExpertsOutput>("orcid_find_experts", { topic: "scoping review", search_in: ["titles"], institution: "Northwestern University", count: 2 });
  const authors = found.people.map(p => p.orcid);
  const r = await call<ReviewersOutput>("orcid_find_reviewers", { topic: "scoping review", authors, published_since: 2021, max_candidates: 15 });
  assert.ok(r.candidates_checked > 0 && r.candidates_checked <= 15);
  assert.equal(r.suggested.length + r.left_out.length + r.unread.length, r.candidates_checked);
  assert.ok(r.suggested.every(p => !authors.includes(p.orcid)), "no author is suggested");
  const p = await call<PanelOutput>("orcid_build_panel", { size: 3 });
  assert.equal(p.people_from, "list");
  assert.ok(p.members.length > 0 && p.members.length <= 3);
  assert.ok(p.members.every(m => r.suggested.some(s => s.orcid === m.orcid)), "the panel comes from the suggestions");
});

test("the works of a topic's experts are collected, merged across their records and exported by the collection's id", async () => {
  await call<ExpertsOutput>("orcid_find_experts", { topic: "scoping review", search_in: ["titles"], institution: "Northwestern University", count: 10 });
  const c = await call<CollectedWorksOutput>("orcid_collect_works", { topic: "scoping review", count: 10 });
  assert.ok(c.people_read > 0 && c.people_read <= 10);
  assert.ok(c.page.total > 0, "Northwestern's people on the topic list works on it");
  assert.ok(c.works.every(w => w.listed_by.length >= 1 && /scoping review/i.test(w.title + " " + (w.subtitle ?? ""))));
  assert.equal(c.entries, c.page.total + c.repeats_merged);
  const ris = await call<ExportOutput>("orcid_export_ris", { collection: c.collection, include_file: false });
  assert.equal(ris.records + ris.duplicates_removed, Math.min(c.page.total, 200));
});

test("OpenAlex ranks a topic's authors at an institution, and ORCID supplies their profiles", async () => {
  const r = await call<ExpertsOutput>("orcid_find_experts", { topic: "scoping review", synonyms: ["systematic review"], institution: "https://ror.org/000e0be47", published_since: 2021, source: "openalex", count: 10 });
  if (r.fallback) {
    // OpenAlex's shared free budget can be spent by others on the same network: the fallback is then the right answer
    assert.equal(r.source, "orcid");
    return;
  }
  const o = r.openalex!;
  assert.equal(r.source, "openalex");
  assert.ok(o.works_matched > 100 && o.authors_read > 50);
  assert.equal(o.institution?.ror, "https://ror.org/000e0be47");
  assert.ok(r.people.length > 0 && r.people.every(p => p.openalex && p.openalex.institutions.length > 0));
  const counts = r.people.map(p => p.openalex!.matching_works);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a), "most matching works first");
  assert.ok(o.cost_usd > 0 && o.cost_usd < 0.01, "a search costs a fraction of a cent");
  assert.ok(!o.query_url.includes("api_key"), "the request shown carries no key");
});

test("an iD typed into a name search finds that record", async () => {
  const d = await call<SearchOutput>("orcid_search", { query: `https://orcid.org/${CARBERRY}` });
  assert.deepEqual(d.people.map(p => p.orcid), [CARBERRY]);
});

test("an organisation's ROR ID finds people, and paging moves on", async () => {
  const first = await call<SearchOutput>("orcid_search", { query: "https://ror.org/000e0be47", search_type: "affiliation", count: 3 });
  assert.equal(first.people.length, 3);
  assert.equal(first.page.next, 3);
  const second = await call<SearchOutput>("orcid_search", { query: "https://ror.org/000e0be47", search_type: "affiliation", count: 3, offset: 3 });
  assert.equal(second.page.offset, 3);
  assert.notDeepEqual(second.people.map(p => p.orcid), first.people.map(p => p.orcid));
});

test("a profile is read, and its works and an export come from the same record", async () => {
  const profile = await call<RecordOutput>("orcid_read_record", { orcid_id: CARBERRY });
  assert.equal(profile.family, "Carberry");
  assert.ok(profile.counts.works > 0);
  const works = await call<WorksOutput>("orcid_read_works", { orcid_id: CARBERRY, count: 3 });
  assert.equal(works.total_all, profile.counts.works);
  assert.ok(works.works.length > 0 && works.works.every(w => w.title && w.put_code && w.detailed));
  const file = await call<ExportOutput>("orcid_export_ris", {});
  assert.equal(file.records, works.works.length);
  assert.match(file.content, /^TY  - /);
  assert.equal(file.orcid, CARBERRY);
});

test("an iD nobody has is refused by ORCID, and a mistyped one before ORCID is asked", async () => {
  // A well-formed iD below the range ORCID assigns from
  assert.match(await failure("orcid_read_record", { orcid_id: "0000-0000-0000-0001" }), /ORCID has no record of/);
  assert.match(await failure("orcid_read_record", { orcid_id: "0000-0002-1825-0098" }), /not a valid ORCID iD/);
});

test("a query ORCID cannot parse comes back as a readable complaint", async () => {
  assert.match(await failure("orcid_search", { query: "family-name:(", search_type: "advanced" }), /ORCID could not read the query/);
});
