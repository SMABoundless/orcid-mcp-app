// The tools as a host calls them: through a real client, with ORCID replaced
// by canned replies. Each test ends with no request left unanswered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { EXPORT_MAX_WORKS } from "../../server/constants.js";
import type { CollectedWorksOutput, ConflictsOutput, CsvOutput, PanelOutput, ReviewersOutput, SnowballOutput, ExpertsOutput, ExportOutput, FundingListOutput, RecordOutput, SearchOutput, WorksOutput } from "../../server/output-types.js";
import { SKILL_URI } from "../../server/resources/skill.js";
import { UI_FILES } from "../../server/resources/ui-resources.js";
import { SUMMARIZED_TOOLS } from "../../ui/shared/utils/summary.js";
import {
  api, bulk, found, openalexApi, fullWork, fundingGroup, record, refusal, results, startHarness, textOf, tokenRequest, workGroup, workSummary,
  type Call, type Harness, type Route,
} from "../helpers/harness.js";

const TOOLS = ["orcid_search", "orcid_find_experts", "orcid_snowball", "orcid_read_record", "orcid_read_works", "orcid_read_funding", "orcid_export_ris", "orcid_export_bibtex", "orcid_check_conflicts", "orcid_export_csv", "orcid_find_reviewers", "orcid_build_panel", "orcid_collect_works"];
const ID = "0000-0002-1825-0097";
const OTHER = "0000-0002-1694-233X";

async function run(routes: Route[], body: (h: Harness) => Promise<void>, env: Record<string, string> = {}): Promise<void> {
  const harness = await startHarness(routes, env);
  try {
    await body(harness);
    assert.deepEqual(harness.unmatched.map(c => `${c.method} ${c.url}`), [], "every request had a canned reply");
  } finally {
    await harness.close();
  }
}

const data = <T>(result: { structuredContent?: unknown }): T => result.structuredContent as T;
const paths = (calls: Call[]): string[] => calls.map(c => decodeURIComponent(c.url.pathname).replace("/v3.0", ""));

/** Replies to a request for works in full with a full work for each put-code asked for. */
const anyBulk = (id: string, make: (code: number) => Parameters<typeof fullWork>[0] = code => ({ code, contributors: ["Ada Example"] })): Route => ({
  name: "works in full",
  match: call => call.url.hostname === "pub.orcid.org" && decodeURIComponent(call.url.pathname).startsWith(`/v3.0/${id}/works/`),
  reply: (call: Call) => bulk(...decodeURIComponent(call.url.pathname).split("/works/")[1].split(",").map(c => fullWork(make(Number(c))))),
});

// ---------- What the server offers ----------

test("the thirteen tools are listed, read-only, described, each with its own view; the guide is a resource", async () => {
  await run([], async ({ client }) => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(t => t.name).sort(), [...TOOLS].sort());
    for (const t of tools) {
      assert.equal(t.annotations?.readOnlyHint, true, t.name);
      assert.ok(t.title, `${t.name} has a title`);
      assert.ok((t.description ?? "").length > 80, `${t.name} is described`);
      const uri = (t._meta as { ui?: { resourceUri?: string } })?.ui?.resourceUri;
      assert.equal(uri, `ui://orcid/${t.name.replace(/^orcid_(read_)?/, "").replace(/_/g, "-")}.html`, t.name);
      assert.ok(UI_FILES.includes(uri!.slice("ui://orcid/".length, -".html".length)), `${t.name}'s view is served`);
      assert.ok(SUMMARIZED_TOOLS.includes(t.name), `${t.name} has a fold label`);
    }
    assert.equal(UI_FILES.length, TOOLS.length);
    const { resources } = await client.listResources();
    assert.ok(resources.some(r => r.uri === SKILL_URI));
    const guide = await client.readResource({ uri: SKILL_URI });
    const text = (guide.contents[0] as { text: string }).text;
    assert.match(text, /^---\nname: orcid-guide/);
    for (const name of TOOLS) assert.ok(text.includes(name), `the guide covers ${name}`);
  });
});

test("the server introduces itself: every tool is named in its instructions", async () => {
  await run([], async ({ client }) => {
    const instructions = client.getInstructions() ?? "";
    for (const name of TOOLS) assert.match(instructions, new RegExp(`\\b${name}\\b(?!_)`), `${name} is in the instructions`);
    assert.ok(instructions.includes(SKILL_URI), "the instructions point at the fuller guide");
    // Short, because every conversation carries it
    assert.ok(instructions.length < 2000, `${instructions.length} characters`);
  });
});

// ---------- Search ----------

test("a name search groups the words, pages by offset and needs no credentials", async () => {
  const group = "(Haak AND Laurel)";
  await run([
    {
      name: "search",
      match: api("/expanded-search/", { q: `given-and-family-names:${group} OR credit-name:${group} OR other-names:${group}`, rows: "2", start: "4" }),
      reply: results([
        found(ID, "Laurel", "Haak", { "credit-name": "Laurel L Haak", "other-name": ["L. L. Haak"], "institution-name": ["Example University", "Example Institute"] }),
        found(OTHER, null, null),
      ], 1234),
    },
  ], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Haak, Laurel", count: 2, offset: 4 } });
    assert.notEqual(result.isError, true, textOf(result));
    const text = textOf(result);
    assert.match(text, /^ORCID search: 1,234 researchers; showing 5–6\./);
    assert.ok(text.includes(`Query sent to ORCID: given-and-family-names:${group}`));
    assert.ok(text.includes(`5. Laurel L Haak — ${ID}`));
    assert.ok(text.includes("   Registered as: Laurel Haak"));
    assert.ok(text.includes("   Also known as: L. L. Haak"));
    assert.ok(text.includes("   Organisations: Example University; Example Institute"));
    assert.ok(text.includes(`6. Name not public — ${OTHER}`));
    assert.ok(text.includes("Several people share this name: pass affiliation"));
    assert.ok(text.includes("More results: call again with offset=6."));

    const d = data<SearchOutput>(result);
    assert.deepEqual(d.page, { offset: 4, count: 2, rows: 2, total: 1234, next: 6 });
    assert.equal(d.capped, false);
    assert.equal(d.people[0].url, `https://orcid.org/${ID}`);
    assert.equal(d.search_type, "name");

    assert.equal(calls.length, 1, "no token was asked for");
    assert.equal(calls[0].headers.Authorization, undefined);
    assert.match(calls[0].headers["User-Agent"], /^orcid-mcp-app\/\d+\.\d+\.\d+ /);
    assert.equal(calls[0].headers.Accept, "application/json");
  });
});

test("an affiliation narrows a name search; an organisation is searched by ROR when that is given", async () => {
  await run([
    { name: "narrowed", match: api("/expanded-search/", { q: '(given-and-family-names:(Ada AND Example) OR credit-name:(Ada AND Example) OR other-names:(Ada AND Example)) AND affiliation-org-name:"Example University"' }), reply: results([found(ID, "Ada", "Example")]) },
    { name: "by ROR", match: api("/expanded-search/", { q: 'ror-org-id:"https://ror.org/000e0be47"', rows: "25", start: "0" }), reply: results([found(ID, "Ada", "Example")], 19697) },
    { name: "by keyword", match: api("/expanded-search/", { q: 'keyword:"machine learning"' }), reply: results([]) },
    { name: "by DOI", match: api("/expanded-search/", { q: 'doi-self:"10.1087/20120404"' }), reply: results([found(ID, "Ada", "Example")]) },
  ], async ({ client }) => {
    const narrowed = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example", affiliation: "Example University" } });
    assert.match(textOf(narrowed), /^ORCID search: 1 researcher; showing 1–1\./);
    assert.ok(!textOf(narrowed).includes("Several people share"));
    assert.equal(data<SearchOutput>(narrowed).affiliation, "Example University");

    const byRor = await client.callTool({ name: "orcid_search", arguments: { query: "https://ror.org/000e0be47", search_type: "affiliation" } });
    assert.match(textOf(byRor), /19,697 researchers/);

    const none = await client.callTool({ name: "orcid_search", arguments: { query: "machine learning", search_type: "keyword" } });
    assert.notEqual(none.isError, true);
    assert.match(textOf(none), /^No researchers found for “machine learning”\.\nQuery sent to ORCID: keyword:"machine learning"/);
    assert.match(textOf(none), /orcid_find_experts also searches the titles of their works/, "a keyword search points to the topic search");
    assert.deepEqual(data<SearchOutput>(none).people, []);

    const byDoi = await client.callTool({ name: "orcid_search", arguments: { query: "https://doi.org/10.1087/20120404", search_type: "doi" } });
    assert.equal(data<SearchOutput>(byDoi).solr_query, 'doi-self:"10.1087/20120404"');
  });
});

test("a search past ORCID's paging limit says so instead of offering a page that cannot be had", async () => {
  await run([
    { name: "last page", match: api("/expanded-search/", { rows: "10", start: "9990" }), reply: results(Array.from({ length: 10 }, () => found(ID, "Ada", "Example")), 8_700_000) },
  ], async ({ client }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "university", search_type: "keyword", count: 10, offset: 9990 } });
    const d = data<SearchOutput>(result);
    assert.equal(d.page.next, null);
    assert.equal(d.capped, true);
    assert.ok(textOf(result).includes("ORCID pages only to result 10,000"));
    assert.ok(!textOf(result).includes("More results"));
    const past = await client.callTool({ name: "orcid_search", arguments: { query: "university", offset: 10_000 } });
    assert.equal(past.isError, true, "the schema refuses an offset ORCID would refuse");
  });
});

test("a search that cannot be made is refused without asking ORCID; one ORCID cannot parse is explained and not retried", async () => {
  await run([
    {
      name: "bad syntax",
      match: api("/expanded-search/", { q: "family-name:(" }),
      status: 500,
      reply: { "developer-message": "org.apache.solr.search.SyntaxError: Cannot parse 'family-name:(': Encountered \"<EOF>\" at line 1, column 13.\nWas expecting one of: ..." },
    },
  ], async ({ client, calls }) => {
    const notDoi = await client.callTool({ name: "orcid_search", arguments: { query: "not a doi", search_type: "doi" } });
    assert.equal(notDoi.isError, true);
    assert.match(textOf(notDoi), /"not a doi" is not a DOI/);
    assert.equal(calls.length, 0);

    const bad = await client.callTool({ name: "orcid_search", arguments: { query: "family-name:(", search_type: "advanced" } });
    assert.equal(bad.isError, true);
    assert.match(textOf(bad), /ORCID could not read the query: Cannot parse 'family-name:\(': Encountered "<EOF>" at line 1, column 13\. In search_type advanced the query is Solr syntax/);
    assert.equal(calls.length, 1, "asking again would get the same answer");
  });
});

// ---------- Experts on a topic ----------

test("a topic search sends one grouped query with its filters and says how the list is ordered", async () => {
  const q = '(work-titles:("scoping review" OR "evidence synthesis")) AND current-institution-affiliation-name:"Example University" AND funding-titles:[* TO *]';
  await run([
    { name: "experts", match: api("/expanded-search/", { q, rows: "25", start: "0", sort: null }), reply: results([found(ID, "Ada", "Example", { "institution-name": ["Example University"] })], 94) },
  ], async ({ client }) => {
    const result = await client.callTool({
      name: "orcid_find_experts",
      arguments: { topic: "scoping review", synonyms: ["evidence synthesis"], search_in: ["titles"], institution: "Example University", has_funding: true },
    });
    const text = textOf(result);
    assert.match(text, /^ORCID experts: 94 researchers; showing 1–1\.\n/);
    assert.ok(text.includes("Topic: “scoping review” or “evidence synthesis”."));
    assert.ok(text.includes("Searched in: work titles."));
    assert.ok(text.includes("Filters: currently at Example University; with grants on their record."));
    assert.ok(text.includes(`Query sent to ORCID: ${q}`));
    assert.ok(text.includes("1. Ada Example — 0000-0002-1825-0097"));
    assert.ok(text.includes("not by how much each person has published on the topic"), "the reply says the order is not a ranking by output");
    const d = data<ExpertsOutput>(result);
    assert.deepEqual(d.filters, ["currently at Example University", "with grants on their record"]);
    assert.deepEqual(d.search_in, ["titles"]);
    assert.equal(d.solr_query, q);
    assert.equal(d.people[0].orcid, ID);
  });
});

test("a topic search by ROR ID warns that it covers any time; recently_updated sorts by ORCID's change date", async () => {
  await run([
    { name: "recent", match: api("/expanded-search/", { sort: "profile-last-modified-date desc" }), reply: results([found(OTHER, "Bea", "Sample")], 3) },
  ], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "librar*", institution: "https://ror.org/000e0be47", sort: "recently_updated" } });
    const text = textOf(result);
    assert.match(text, /^ORCID experts: 3 researchers; showing 1–1, most recently updated first\./);
    assert.match(text, /Note: ORCID cannot tell current from past affiliations for a ROR or GRID ID/);
    assert.ok(decodeURIComponent(calls[0].url.search.replace(/\+/g, " ")).includes('ror-org-id:"https://ror.org/000e0be47"'));
    assert.equal(data<ExpertsOutput>(result).notes.length, 1);
    assert.ok(text.includes("Listed by when each record last changed, not by how much"), "the reply names the order actually used");
  });
});

test("a topic search finding nobody suggests what to loosen; one that cannot be made never reaches ORCID", async () => {
  await run([
    { name: "none", match: api("/expanded-search/"), reply: results([]) },
  ], async ({ client, calls }) => {
    const bad = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", reviews_for: "2046-4054" } });
    assert.equal(bad.isError, true);
    assert.match(textOf(bad), /"2046-4054" is not an ISSN/);
    assert.equal(calls.length, 0);

    const none = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", has_funding: true } });
    assert.notEqual(none.isError, true);
    assert.match(textOf(none), /^No researchers found for “scoping review” with these filters\. Try synonyms/);
    assert.deepEqual(data<ExpertsOutput>(none).people, []);

    const empty = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "x", search_in: [] } });
    assert.equal(empty.isError, true, "the schema needs at least one part of the record");
  });
});

const THIRD = "0000-0003-0000-0011";
const FOURTH = "0000-0003-0000-002X";
const activitiesOf = (orcid: string, spec: Parameters<typeof record>[1]) => record(orcid, spec)["activities-summary"];

test("screening reads the candidates' records, keeps those who pass and ranks them by matching works", async () => {
  await run([
    { name: "candidates", match: api("/expanded-search/", { rows: "100", start: "0" }), reply: results([found(OTHER, "Bea", "Sample"), found(ID, "Ada", "Example"), found(THIRD, "Cy", "Unread")], 3) },
    {
      name: "ada",
      match: api(`/${ID}/activities`),
      reply: activitiesOf(ID, {
        works: [
          workGroup(workSummary({ code: 1, title: "A scoping review of examples", date: "2019" })),
          workGroup(workSummary({ code: 2, title: "Scoping reviews in practice", date: "2023" })),
          workGroup(workSummary({ code: 3, title: "Another scoping review", date: "2024" })),
          workGroup(workSummary({ code: 4, title: "Something else", date: "2024" })),
        ],
        employment: [{ org: "Example University", role: "Evidence Synthesis Librarian", department: "Health Sciences Library", start: "2019", country: "US" }],
      }),
    },
    {
      name: "bea",
      match: api(`/${OTHER}/activities`),
      reply: activitiesOf(OTHER, {
        works: [workGroup(workSummary({ code: 5, title: "Scoping review of samples", date: "2018" }))],
        employment: [{ org: "Mockford College", role: "Professor", start: "2010", country: "CA" }, { org: "Old Place", role: "Lecturer", start: "2001", end: "2009", country: "US" }],
      }),
    },
    { name: "unread", match: api(`/${THIRD}/activities`), status: 404, reply: refusal(9016, "Not found") },
  ], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", search_in: ["titles"], rank_by: "matching_works", published_since: 2020 } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    assert.match(text, /^ORCID experts: 1 of the 2 candidates read passed; showing 1–1, most matching works first\./);
    assert.ok(text.includes("Screening: read the records of 2 of 3 candidates; 1 could not be read and is left out."));
    assert.ok(text.includes("Kept only people with a matching work from 2020 on."));
    assert.ok(text.includes("Left out: 1 with no matching work from 2020 on."));
    assert.ok(text.includes("1. Ada Example — 0000-0002-1825-0097"));
    assert.match(text, /Matching works: 3 of 4, 2019–2024; \d+ since \d{4}; 2 since 2020/);
    assert.ok(text.includes("Now: Evidence Synthesis Librarian, Health Sciences Library, Example University (United States)"));
    assert.ok(text.includes("Matching titles: “Another scoping review” (2024); “Scoping reviews in practice” (2023); “A scoping review of examples” (2019)"));
    assert.ok(text.includes("Matching works are counted from the titles of each person's works"));
    const d = data<ExpertsOutput>(result);
    assert.equal(d.page.total, 1);
    assert.equal(d.people[0].screening?.matching_works, 3);
    assert.equal(d.people[0].screening?.in_range, 2);
    assert.deepEqual(d.people[0].screening?.by_year, [{ year: 2019, count: 1 }, { year: 2023, count: 1 }, { year: 2024, count: 1 }]);
    assert.equal(d.screening?.complete, true);
    assert.equal(d.screening?.unreadable, 1);
    const read = calls.length;

    // Another filter on the same search reuses the records already read
    const canada = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", search_in: ["titles"], countries: ["Canada"], roles: ["prof"] } });
    assert.equal(calls.length, read, "no request goes to ORCID");
    const c = data<ExpertsOutput>(canada);
    assert.deepEqual(c.people.map(p => p.orcid), [OTHER]);
    assert.deepEqual(c.screening?.countries, [{ code: "CA", name: "Canada" }]);
    assert.ok(textOf(canada).includes("Left out: 1 with no current position in the country, department or role asked for."));
    assert.ok(textOf(canada).includes("Now: Professor, Mockford College (Canada)"), "a past position is not current");

    const nobody = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", search_in: ["titles"], min_matching_works: 5 } });
    assert.match(textOf(nobody), /^None of the 2 candidates read passed the screening\./);
  });
});

test("screening that cannot be done never reaches ORCID; without screening, nothing extra is read", async () => {
  await run([
    { name: "search", match: api("/expanded-search/", { rows: "25" }), reply: results([found(ID, "Ada", "Example")], 1) },
  ], async ({ client, calls }) => {
    const bad = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", published_since: 2025, published_until: 2020 } });
    assert.equal(bad.isError, true);
    assert.match(textOf(bad), /published_since \(2025\) is after published_until \(2020\)/);
    const nowhere = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", countries: ["Atlantis"] } });
    assert.match(textOf(nowhere), /Not a country this app knows: "Atlantis"/);
    assert.equal(calls.length, 0);

    const plain = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review" } });
    assert.equal(calls.length, 1, "one search, no records");
    assert.equal(data<ExpertsOutput>(plain).screening, null);
    assert.equal(data<ExpertsOutput>(plain).people[0].screening, null);
  });
});

// ---------- Ranking by OpenAlex ----------

const OA = "https://openalex.org/";
const NU = { id: `${OA}I1`, display_name: "Example University", ror: "https://ror.org/000e0be47", country_code: "US", lineage: [`${OA}I1`] };
const NU_MED = { id: `${OA}I9`, display_name: "Example University School of Medicine", ror: null, country_code: "US", lineage: [`${OA}I9`, `${OA}I1`] };
const ELSEWHERE = { id: `${OA}I7`, display_name: "Mockford College", ror: null, country_code: "GB", lineage: [`${OA}I7`] };
const oaAuthor = (n: number, name: string, orcid: string | null, now: object[], before: object[] = []) => ({
  id: `${OA}A${n}`, display_name: name, orcid: orcid ? `https://orcid.org/${orcid}` : null, works_count: 40 + n, cited_by_count: 1000 + n,
  summary_stats: { h_index: 10 + n }, last_known_institutions: now, affiliations: before.map(institution => ({ institution, years: [2015] })),
});

const openalexRoutes = (orcidReply?: (q: string) => string[]): Route[] => [
  { name: "institution", match: openalexApi("/institutions", { search: "Example University" }), headers: { "x-ratelimit-cost-usd": "0.001" }, reply: { results: [{ ...NU, works_count: 1000 }] } },
  { name: "institution by ROR", match: openalexApi("/institutions/ror:000e0be47"), reply: NU },
  {
    name: "ranking",
    match: openalexApi("/works", { group_by: "authorships.author.id" }),
    headers: { "x-ratelimit-cost-usd": "0.001" },
    reply: {
      meta: { count: 321 },
      group_by: [
        { key: `${OA}A1`, key_display_name: "Ada Example", count: 12 },
        { key: `${OA}A2`, key_display_name: "Bea Sample", count: 8 },
        { key: `${OA}A3`, key_display_name: "Cy Unlinked", count: 6 },
        { key: `${OA}A4`, key_display_name: "Dee Moved", count: 5 },
        { key: `${OA}A5`, key_display_name: "Eve Once", count: 1 },
      ],
    },
  },
  {
    name: "authors",
    match: openalexApi("/authors"),
    headers: { "x-ratelimit-cost-usd": "0.0001" },
    reply: {
      results: [
        oaAuthor(1, "Ada Example", ID, [NU_MED]),
        oaAuthor(2, "Bea Sample", OTHER, [NU]),
        oaAuthor(3, "Cy Unlinked", null, [NU]),
        oaAuthor(4, "Dee Moved", THIRD, [ELSEWHERE], [NU]),
        oaAuthor(5, "Eve Once", FOURTH, [NU]),
      ],
    },
  },
  {
    name: "profiles",
    match: api("/expanded-search/", { q: /^orcid:\(/ }),
    reply: (call: Call) => {
      const q = call.url.searchParams.get("q") ?? "";
      const ids = orcidReply ? orcidReply(q) : [...q.matchAll(/"(\d{4}-\d{4}-\d{4}-\d{3}[\dX])"/g)].map(m => m[1]);
      const names: Record<string, [string, string]> = { [ID]: ["Ada", "Example"], [OTHER]: ["Bea", "Sample"], [THIRD]: ["Dee", "Moved"], [FOURTH]: ["Eve", "Once"] };
      return results(ids.map(id => found(id, ...(names[id] ?? ["X", "Y"]), { "institution-name": ["Example University"] })));
    },
  },
];

test("ranking by OpenAlex keeps the authors with an ORCID iD at the institution now, most matching works first", async () => {
  await run(openalexRoutes(), async ({ client, calls, unmatched }) => {
    const result = await client.callTool({
      name: "orcid_find_experts",
      arguments: { topic: "scoping review", synonyms: ["evidence synthesis"], institution: "Example University", min_matching_works: 2, source: "openalex" },
    });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    assert.deepEqual(unmatched, []);
    assert.match(text, /^ORCID experts ranked by OpenAlex: 2 researchers with an ORCID iD; showing 1–2, most matching works first\./);
    assert.ok(text.includes("Searched in: titles and abstracts of works, in OpenAlex."));
    assert.ok(text.includes("OpenAlex: 321 works matched, leaving out works with more than 20 authors; read the 5 authors with most matching works; kept 3."));
    assert.ok(text.includes("Kept only people at Example University now; with at least 2 matching works."));
    assert.ok(text.includes("Left out: 1 not at Example University now; 1 with fewer than 2 matching works."), "someone who moved away is left out; a school counts as its university");
    assert.ok(text.includes("Not listed, as OpenAlex has no ORCID iD for them: 1, including Cy Unlinked (6)."));
    assert.ok(text.includes("1. Ada Example — 0000-0002-1825-0097"));
    assert.ok(text.includes("   OpenAlex: 12 matching works of 41; h-index 11; 1,001 citations"));
    assert.ok(text.includes("   Publishing now at: Example University School of Medicine (United States)"));
    assert.ok(text.includes("OpenAlex charged $0.0021 for this search, from the free budget of $0.10 a day"));
    assert.ok(text.includes("OpenAlex builds author profiles automatically"));

    const works = calls.find(c => c.url.pathname === "/works")!;
    assert.equal(works.url.searchParams.get("filter"), 'title_and_abstract.search:"scoping review" OR "evidence synthesis",authorships.institutions.lineage:I1,authors_count:<21');
    assert.equal(works.url.searchParams.get("api_key"), null, "no key, none sent");

    const d = data<ExpertsOutput>(result);
    assert.equal(d.source, "openalex");
    assert.equal(d.fallback, null);
    assert.deepEqual(d.people.map(p => [p.orcid, p.openalex?.matching_works]), [[ID, 12], [OTHER, 8]]);
    assert.equal(d.openalex?.unlinked, 1);
    assert.equal(d.openalex?.institution?.ror, "https://ror.org/000e0be47");

    const asked = calls.length;
    const next = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", synonyms: ["evidence synthesis"], institution: "Example University", min_matching_works: 2, source: "openalex", count: 1, offset: 1 } });
    assert.equal(calls.length, asked, "the next page asks no one again");
    assert.deepEqual(data<ExpertsOutput>(next).people.map(p => p.orcid), [OTHER]);
  });
});

test("ranking by OpenAlex sends the key when there is one, never shows it, and lets ORCID apply its own filters", async () => {
  await run(openalexRoutes(q => (q.includes("funding-titles:[* TO *]") ? [ID] : [ID, OTHER, THIRD, FOURTH])), async ({ client, calls }) => {
    const result = await client.callTool({
      name: "orcid_find_experts",
      arguments: { topic: "scoping review", institution: "https://ror.org/000e0be47", institution_when: "any", has_funding: true, published_since: 2021, source: "openalex" },
    });
    const text = textOf(result);
    assert.equal(calls.find(c => c.url.pathname === "/works")?.url.searchParams.get("api_key"), "test-key-123");
    assert.ok(!text.includes("test-key-123") && !JSON.stringify(result.structuredContent).includes("test-key-123"), "the key appears nowhere in the reply");
    assert.ok(text.includes("from the OpenAlex key's budget of $1 a day"));
    assert.ok(calls.some(c => c.url.pathname === "/institutions/ror:000e0be47"), "a ROR ID is looked up, not searched for");
    assert.match(calls.find(c => c.url.pathname === "/works")!.url.searchParams.get("filter")!, /publication_year:2021-,/);
    assert.ok(text.includes("Left out by ORCID's own filters (grants, peer reviews or recent change): 3."));
    assert.ok(text.includes("with grants on their record"));
    assert.deepEqual(data<ExpertsOutput>(result).people.map(p => p.orcid), [ID]);
  }, { OPENALEX_API_KEY: "test-key-123" });
});

test("when OpenAlex is off or out of budget, the search ranks from ORCID records and says why", async () => {
  const orcidCandidates: Route = { name: "candidates", match: api("/expanded-search/", { rows: "100" }), reply: results([]) };
  await run([
    { name: "spent", match: openalexApi("/works"), status: 429, reply: { error: "Rate limit exceeded", message: "Daily budget exhausted." } },
    orcidCandidates,
  ], async ({ client }) => {
    const result = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", source: "openalex" } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    assert.ok(text.includes("Note: OpenAlex was asked for but could not be used: OpenAlex's daily budget is spent for this IP address (a free OPENALEX_API_KEY gives $1 a day of its own): Daily budget exhausted. Ranked instead by reading ORCID records."));
    const d = data<ExpertsOutput>(result);
    assert.deepEqual([d.source_asked, d.source, d.openalex], ["openalex", "orcid", null]);
    assert.equal(d.screening?.rank_by, "matching_works", "the fallback ranks by matching works");
  });
  await run([orcidCandidates], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", source: "openalex" } });
    assert.ok(textOf(result).includes("OpenAlex is turned off in this app's settings (OPENALEX=off)."));
    assert.ok(calls.every(c => c.url.hostname !== "api.openalex.org"), "OpenAlex is not asked");
  }, { OPENALEX: "off" });
});

test("ranking by OpenAlex refuses what it cannot do before asking anyone", async () => {
  await run([], async ({ client, calls }) => {
    const roles = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "scoping review", roles: ["librarian"], source: "openalex" } });
    assert.match(textOf(roles), /Departments and roles come from ORCID records/);
    const star = await client.callTool({ name: "orcid_find_experts", arguments: { topic: "librar*", source: "openalex" } });
    assert.match(textOf(star), /takes no \* endings: give whole words in place of “librar\*”/);
    assert.equal(calls.length, 0);
  });
});

// ---------- Snowball ----------

const SNOW_WORKS = [
  { code: 1, title: "A scoping review of examples", date: "2024", doi: "10.5555/one" },
  { code: 2, title: "Scoping reviews in practice", date: "2022", doi: "10.5555/two" },
  { code: 3, title: "Unrelated methods", date: "2019", doi: "10.5555/three" },
  { code: 4, title: "A consortium study", date: "2023", doi: "10.5555/big" },
  { code: 5, title: "A scoping review without a DOI", date: "2021", doi: null },
];
const CONTRIBUTORS: Record<number, [string, string, string][]> = {
  1: [["Bea Sample", "author", OTHER]],
  5: [["Dee Fourth", "author", FOURTH], ["Ada Example", "author", ID]],
};
const doiSearch = (doi: string) => api("/expanded-search/", { q: `digital-object-ids:"${doi}"` });

const snowballRoutes = (): Route[] => [
  { name: "seed", match: api(`/${ID}/record`), reply: record(ID, { works: SNOW_WORKS.map(w => workGroup(workSummary(w))) }) },
  anyBulk(ID, code => ({ ...SNOW_WORKS.find(w => w.code === code)!, contributors: CONTRIBUTORS[code] ?? [] })),
  { name: "one", match: doiSearch("10.5555/one"), reply: results([found(ID, "Ada", "Example"), found(OTHER, "Bea", "Sample", { "institution-name": ["Mockford College"] }), found(THIRD, "Cy", "Third")]) },
  { name: "two", match: doiSearch("10.5555/two"), reply: results([found(OTHER, "Bea", "Sample", { "institution-name": ["Mockford College"] })]) },
  { name: "three", match: doiSearch("10.5555/three"), reply: results([found(THIRD, "Cy", "Third")]) },
  { name: "big", match: doiSearch("10.5555/big"), reply: results([found(THIRD, "Cy", "Third")], 120) },
  { name: "names", match: api("/expanded-search/", { q: `orcid:("${FOURTH}")` }), reply: results([found(FOURTH, "Dee", "Fourth", { "institution-name": ["Institute of Placeholders"] })]) },
];

test("a snowball finds who shares the seed's works, by DOI and by contributor iD, and leaves out large teams", async () => {
  await run(snowballRoutes(), async ({ client, calls, unmatched }) => {
    const result = await client.callTool({ name: "orcid_snowball", arguments: { orcid_id: ID } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    assert.deepEqual(unmatched, []);
    assert.match(text, /^ORCID snowball from Ada Example \(0000-0002-1825-0097\): 3 people share works with them; showing 1–3, most shared works first\./);
    assert.ok(text.includes("Works checked: 5 of 5 on the record, newest first; 4 with a DOI searched; 2 with contributors named by iD."));
    assert.ok(text.includes("Left out as large teams (more than 50 people on ORCID): “A consortium study” (2023). Raise max_team to include them."));
    assert.ok(text.includes("1. Bea Sample — 0000-0002-1694-233X"));
    assert.ok(text.includes("   Shared works: 2, latest 2024 (lists the same DOI; named with their iD in a contributor list)"));
    assert.ok(text.includes("Dee Fourth"), "someone only a contributor list names is found, with the name ORCID gives");
    assert.ok(text.includes("Coauthors without an ORCID iD, or who do not list the work, are missed"));
    const d = data<SnowballOutput>(result);
    assert.deepEqual(d.people.map(p => [p.orcid, p.shared]), [[OTHER, 2], [THIRD, 2], [FOURTH, 1]], "most shared first; a tie goes to the latest, then by name");
    assert.equal(d.people.find(p => p.orcid === FOURTH)?.institutions[0], "Institute of Placeholders");
    assert.deepEqual(d.people.find(p => p.orcid === THIRD)?.found_by, ["doi"]);
    assert.ok(!d.people.some(p => p.orcid === ID), "the seed is not their own coauthor");
    assert.equal(d.network.nodes[0].seed, true);
    assert.deepEqual(d.network.links.filter(l => l.source !== ID).map(l => [l.source, l.target, l.weight]), [[OTHER, THIRD, 1]], "Bea and Cy share a work, so they are linked");
    const searched = calls.length;

    const again = await client.callTool({ name: "orcid_snowball", arguments: { orcid_id: ID, count: 1, offset: 1 } });
    assert.equal(calls.length, searched, "paging does not search again");
    assert.equal(data<SnowballOutput>(again).people.length, 1);
    assert.match(textOf(again), /More results: call again with offset=2/);
  });
});

test("a snowball can keep to the seed's works on a topic and in some years; impossible limits never reach ORCID", async () => {
  await run(snowballRoutes(), async ({ client, calls }) => {
    const bad = await client.callTool({ name: "orcid_snowball", arguments: { orcid_id: ID, published_since: 2025, published_until: 2020 } });
    assert.equal(bad.isError, true);
    assert.equal(calls.length, 0);
    const orphan = await client.callTool({ name: "orcid_snowball", arguments: { orcid_id: ID, synonyms: ["evidence synthesis"] } });
    assert.match(textOf(orphan), /give the topic too/);

    const topical = await client.callTool({ name: "orcid_snowball", arguments: { orcid_id: ID, topic: "scoping review", published_since: 2022 } });
    const text = textOf(topical);
    assert.ok(text.includes("Limited to: works whose titles hold “scoping review”; published since 2022."));
    assert.ok(text.includes("Works checked: 2 of 2 eligible (5 on the record)"));
    assert.deepEqual(data<SnowballOutput>(topical).people.map(p => p.orcid).sort(), [OTHER, THIRD].sort());
    assert.ok(!paths(calls).some(p => p.includes("three")), "works outside the limits are not searched");
  });
});

// ---------- One person ----------

const ADA = record(ID, {
  credit: "Ada B. Example", biography: "Works on examples.", keywords: ["examples"], countries: ["US"],
  identifiers: [["Scopus Author ID", "7000000000", "https://www.scopus.com/authid/detail.uri?authorId=7000000000"]],
  links: [["Home page", "https://example.org/ada"]],
  employment: [
    { org: "Old Institute", role: "Fellow", start: "2010", end: "2015-06" },
    { org: "Example University", role: "Professor", department: "Examples", start: "2015-08", city: "Evanston", country: "US", ror: "https://ror.org/000e0be47" },
  ],
  education: [{ org: "Example College", role: "PhD", start: "2004", end: "2009" }],
  works: [
    workGroup(workSummary({ code: 1, title: "Older article", date: "2019-02", doi: "10.1234/a" })),
    workGroup(workSummary({ code: 2, title: "Newest preprint", date: "2024-06-01", type: "preprint", journal: null, doi: "10.1234/b" })),
    workGroup(workSummary({ code: 3, title: "Undated talk", date: null, type: "lecture-speech", journal: null, doi: null })),
    workGroup(workSummary({ code: 4, title: "Middle article", date: "2021", doi: "10.1234/d", source: "Crossref", displayIndex: "0" }), workSummary({ code: 5, title: "Middle article, as I titled it", date: "2021", doi: "10.1234/d", displayIndex: "1" })),
  ],
  fundings: [fundingGroup({ code: 9, title: "A study of examples", start: "2020-01", end: "2023-12", grants: [["EX-123", "https://example.gov/award/EX-123"]] })],
  peerReviews: 2,
});
const adaRecord: Route = { name: "record", match: api(`/${ID}/record`), reply: ADA };

test("a profile is read from one request, by an iD in any form, and a second tool reuses the record", async () => {
  await run([adaRecord, anyBulk(ID)], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: `https://orcid.org/${ID}` } });
    assert.notEqual(result.isError, true, textOf(result));
    const text = textOf(result);
    assert.ok(text.startsWith(`Name: Ada B. Example\nORCID iD: ${ID} (https://orcid.org/${ID})\nRegistered as: Ada Example`));
    assert.ok(text.includes("Country: US"));
    assert.ok(text.includes("Record last changed: 2026-11-14"));
    assert.ok(text.includes("Biography:\nWorks on examples."));
    assert.ok(text.includes("  - Scopus Author ID: 7000000000 (https://www.scopus.com/authid/detail.uri?authorId=7000000000)"));
    assert.ok(text.includes("  - Home page: https://example.org/ada"));
    assert.ok(text.includes("Employment (2):\n  - Example University (Evanston, US): Professor, Examples [since 2015-08] https://ror.org/000e0be47\n  - Old Institute: Fellow [2010 to 2015-06]"));
    assert.ok(text.includes("Education (1):\n  - Example College: PhD [2004 to 2009]"));
    assert.ok(text.includes("Works: 4 (orcid_read_works lists them)\nFunding: 1 (orcid_read_funding lists it)\nPeer reviews: 2"));
    const d = data<RecordOutput>(result);
    assert.equal(d.orcid, ID);
    assert.deepEqual(d.counts, { works: 4, fundings: 1, peer_reviews: 2 });

    const funding = await client.callTool({ name: "orcid_read_funding", arguments: { orcid_id: "0000000218250097" } });
    assert.match(textOf(funding), new RegExp(`^Funding on the record of Ada B\\. Example \\(${ID}\\): 1 item, the most recently begun first\\.`));
    assert.ok(textOf(funding).includes("1. A study of examples\n   Funder: Example Science Foundation (US)\n   Grant · 2020-01 to 2023-12\n   Grant number: EX-123\n   https://example.gov/award/EX-123\n   Added by: Example Funder Wizard"));
    assert.equal(data<FundingListOutput>(funding).total, 1);

    await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, details: false } });
    assert.deepEqual(paths(calls), [`/${ID}/record`], "three tools, one request");
  });
});

test("a record that shows nothing says that this is common, and its lists are empty without being errors", async () => {
  await run([{ name: "bare record", match: api(`/${ID}/record`), reply: record(ID, { given: null, family: null }) }], async ({ client }) => {
    const profile = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: ID } });
    assert.notEqual(profile.isError, true);
    assert.ok(textOf(profile).startsWith("Name: Name not public"));
    assert.ok(textOf(profile).includes("Works: 0\nFunding: 0\nPeer reviews: 0"));
    assert.ok(textOf(profile).includes("makes little or nothing public beyond the name. That is common"));
    const works = await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID } });
    assert.equal(textOf(works), `No works are public on the record of ${ID}.`);
    assert.equal(data<WorksOutput>(works).total_all, 0);
    const funding = await client.callTool({ name: "orcid_read_funding", arguments: { orcid_id: ID } });
    assert.equal(textOf(funding), `No funding is public on the record of ${ID}.`);
    const exported = await client.callTool({ name: "orcid_export_ris", arguments: { orcid_id: ID } });
    assert.equal(textOf(exported), `No works are public on the record of ${ID}.`);
  });
});

test("a mistyped iD is caught before ORCID is asked; an iD ORCID does not know is said plainly", async () => {
  await run([
    { name: "unknown", match: api(`/${OTHER}/record`), status: 404, reply: refusal(9016, `404 Not Found: The resource was not found. Full validation error: ORCID iD ${OTHER} not found`) },
  ], async ({ client, calls }) => {
    for (const name of ["orcid_read_record", "orcid_read_works", "orcid_read_funding", "orcid_export_bibtex"]) {
      const mistyped = await client.callTool({ name, arguments: { orcid_id: "0000-0002-1825-0098" } });
      assert.equal(mistyped.isError, true, name);
      assert.match(textOf(mistyped), /is not a valid ORCID iD: its last character is a check on the rest/, name);
    }
    const notAnId = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: "Laurel Haak, Ronin" } });
    assert.match(textOf(notAnId), /is not an ORCID iD\. An iD is sixteen characters/);
    assert.equal(calls.length, 0);

    const unknown = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: OTHER } });
    assert.equal(unknown.isError, true);
    assert.equal(textOf(unknown), `ORCID has no record of ORCID iD ${OTHER}.`);
    assert.equal(calls.length, 1, "a 404 is not retried");
  });
});

test("a retired duplicate is followed to the record that replaced it, and the reply says so", async () => {
  await run([
    {
      name: "retired",
      match: api(`/${OTHER}/record`),
      status: 301,
      reply: refusal(9007, `301 Moved Permanently: This account is deprecated. Please refer to account: https://orcid.org/${ID}. ORCID https://orcid.org/${OTHER}`),
    },
    adaRecord,
    anyBulk(ID),
  ], async ({ client, calls }) => {
    const profile = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: OTHER } });
    assert.notEqual(profile.isError, true, textOf(profile));
    assert.ok(textOf(profile).startsWith(`${OTHER} is a retired duplicate; ORCID points to ${ID}, which is shown here.\n\nName: Ada B. Example`));
    assert.equal(data<RecordOutput>(profile).orcid, ID);
    assert.equal(data<RecordOutput>(profile).deprecated_id, OTHER);

    const works = await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: OTHER, count: 1 } });
    assert.ok(textOf(works).startsWith(`${OTHER} is a retired duplicate`));
    assert.equal(data<WorksOutput>(works).orcid, ID);
    assert.deepEqual(paths(calls), [`/${OTHER}/record`, `/${ID}/record`, `/${ID}/works/2`], "the works are asked of the record that holds them");
  });
});

test("a record sent in place of the one asked for is recognised by the iD it carries", async () => {
  await run([{ name: "redirected", match: api(`/${OTHER}/record`), reply: ADA }], async ({ client }) => {
    const profile = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: OTHER } });
    assert.equal(data<RecordOutput>(profile).orcid, ID);
    assert.equal(data<RecordOutput>(profile).deprecated_id, OTHER);
  });
});

test("a record ORCID will not show is reported in ORCID's words", async () => {
  await run([{ name: "locked", match: api(`/${ID}/record`), status: 409, reply: refusal(9018, "409 Conflict: The ORCID record is locked and cannot be edited. ORCID https://orcid.org/" + ID) }], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_read_record", arguments: { orcid_id: ID } });
    assert.equal(result.isError, true);
    assert.match(textOf(result), new RegExp(`^ORCID will not show ORCID iD ${ID}: 409 Conflict: The ORCID record is locked`));
    assert.equal(calls.length, 1);
  });
});

// ---------- Works ----------

test("works are listed newest first, one per group, and the page's works are read in full in one request", async () => {
  const full: Route = {
    name: "page in full",
    match: api(`/${ID}/works/2,5`),
    reply: bulk(
      fullWork({ code: 2, title: "Newest preprint", date: "2024-06-01", type: "preprint", journal: null, doi: "10.1234/b", contributors: ["Ada B. Example", "Ben Sample", "C", "D", "E", "F", "G"], abstract: "What the preprint says." }),
      fullWork({ code: 5, title: "Middle article, as I titled it", date: "2021", doi: "10.1234/d" }),
    ),
  };
  await run([adaRecord, full], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, count: 2 } });
    assert.notEqual(result.isError, true, textOf(result));
    const text = textOf(result);
    assert.ok(text.startsWith(`Works on the record of Ada B. Example (${ID}): 4; showing 1–2, newest first.\nBy type: Journal article 2, Lecture or speech 1, Preprint 1. Years: 2019–2024.`), text);
    assert.ok(text.includes("1 of these works names no contributors on the record, so none are shown for it."));
    assert.ok(text.includes("1. Newest preprint\n   Ada B. Example, Ben Sample, C, D, E, and 2 more\n   Preprint · 2024-06-01\n   DOI: 10.1234/b\n   Full text via the reader's library (LibKey): https://libkey.io/10.1234/b\n   Abstract: What the preprint says.\n   put-code 2 · added by Ada Example"));
    assert.ok(text.includes("2. Middle article, as I titled it\n   Journal article · 2021 · Journal of Examples\n   DOI: 10.1234/d"));
    assert.ok(text.includes("More works: call again with offset=2."));

    const d = data<WorksOutput>(result);
    assert.deepEqual(d.page, { offset: 0, count: 2, rows: 2, total: 4, next: 2 });
    assert.equal(d.total_all, 4);
    assert.deepEqual(d.works.map(w => [w.put_code, w.detailed, w.versions, w.contributor_count]), [["2", true, 1, 7], ["5", true, 2, 0]]);
    assert.deepEqual(d.years, { first: 2019, last: 2024 });
    assert.equal(d.name, "Ada B. Example");

    // The same page again asks ORCID for nothing: the record and the full works are kept
    await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, count: 2 } });
    assert.deepEqual(paths(calls), [`/${ID}/record`, `/${ID}/works/2,5`]);
  });
});

test("works page, sort and filter without asking ORCID again; details off reads nothing more", async () => {
  await run([adaRecord], async ({ client, calls }) => {
    const call = async (args: Record<string, unknown>) => {
      const r = await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, details: false, ...args } });
      assert.notEqual(r.isError, true, textOf(r));
      return r;
    };
    const order = async (args: Record<string, unknown>) => data<WorksOutput>(await call(args)).works.map(w => w.put_code).join("");
    assert.equal(await order({}), "2513");
    assert.equal(await order({ sort: "oldest" }), "1523");
    assert.equal(await order({ sort: "title" }), "5213");
    assert.equal(await order({ count: 2, offset: 2 }), "13");
    assert.equal(await order({ work_type: "Journal-Article" }), "51");
    assert.equal(await order({ year_from: "2020", year_to: 2021 }), "5", "a year given as text is read as a year");

    const filtered = await call({ year_from: 2020 });
    assert.ok(textOf(filtered).startsWith(`Works on the record of Ada B. Example (${ID}): 2 of 4 (2020 or later); showing 1–2, newest first.`));
    assert.deepEqual(data<WorksOutput>(filtered).filters, ["2020 or later"]);
    assert.equal(data<WorksOutput>(filtered).works[0].detailed, false);
    assert.ok(!textOf(filtered).includes("names no contributors"), "a summary cannot say a work has none");

    const none = await call({ work_type: "book" });
    assert.ok(textOf(none).startsWith(`None of the 4 works on the record of Ada B. Example (${ID}) match: Book.`));
    const pastEnd = await call({ offset: 50 });
    assert.ok(textOf(pastEnd).startsWith("No works on this page (4 in all)."));

    const backwards = await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, year_from: 2022, year_to: 2020 } });
    assert.equal(backwards.isError, true);
    assert.equal(textOf(backwards), "year_from (2022) is after year_to (2020).");
    assert.deepEqual(paths(calls), [`/${ID}/record`]);
  });
});

test("a work ORCID does not send in full keeps its summary", async () => {
  await run([adaRecord, { name: "one of two", match: api(`/${ID}/works/2,5`), reply: bulk(fullWork({ code: 2, contributors: ["Ada Example"] })) }], async ({ client }) => {
    const d = data<WorksOutput>(await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, count: 2 } }));
    assert.deepEqual(d.works.map(w => [w.put_code, w.detailed]), [["2", true], ["5", false]]);
    assert.equal(d.works[1].title, "Middle article, as I titled it");
  });
});

// ---------- Exports ----------

test("an export with no arguments is the list last shown, and asks ORCID for nothing more", async () => {
  await run([adaRecord, anyBulk(ID)], async ({ client, calls }) => {
    await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, count: 2 } });
    const before = calls.length;
    const ris = await client.callTool({ name: "orcid_export_ris", arguments: {} });
    assert.notEqual(ris.isError, true, textOf(ris));
    const d = data<ExportOutput>(ris);
    assert.equal(d.records, 2);
    assert.equal(d.orcid, ID);
    assert.match(d.filename, new RegExp(`^orcid-${ID}-\\d{4}-\\d{2}-\\d{2}\\.ris$`));
    assert.equal(d.mime_type, "application/x-research-info-systems");
    assert.match(d.content, /^TY  - JOUR\nTI  - Example work 2\nAU  - Example, Ada\n/);
    assert.equal((d.content.match(/^ER  - $/gm) ?? []).length, 2);
    assert.match(textOf(ris), new RegExp(`^RIS export: 2 records from the record of ${ID}, as orcid-`));
    assert.ok(textOf(ris).includes(d.content), "a short file is in the reply");
    assert.equal(calls.length, before);
  });
});

test("an export with nothing to go on says how to get something", async () => {
  await run([], async ({ client }) => {
    const nothing = await client.callTool({ name: "orcid_export_bibtex", arguments: {} });
    assert.notEqual(nothing.isError, true);
    assert.equal(textOf(nothing), "Nothing to export. List a person's works with orcid_read_works first, or pass orcid_id.");
    assert.equal(data<ExportOutput>(nothing).records, 0);
    const codesAlone = await client.callTool({ name: "orcid_export_ris", arguments: { put_codes: [1] } });
    assert.equal(codesAlone.isError, true);
    assert.match(textOf(codesAlone), /pass orcid_id with them/);
  });
});

test("a call that fails leaves nothing to export, not the results before it", async () => {
  await run([
    adaRecord, anyBulk(ID),
    { name: "gone", match: api(`/${OTHER}/record`), status: 404, reply: refusal(9016, "Not found") },
  ], async ({ client, calls }) => {
    await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, count: 2 } });
    assert.equal((await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: OTHER } })).isError, true);
    const before = calls.length;
    assert.match(textOf(await client.callTool({ name: "orcid_export_ris", arguments: {} })), /^Nothing to export/);
    // Put-codes alone meant the record last listed, which is no longer Ada's
    assert.match(textOf(await client.callTool({ name: "orcid_export_ris", arguments: { put_codes: [1] } })), /pass orcid_id with them/);
    assert.equal(calls.length, before);
  });
  await run([
    { name: "people", match: api("/expanded-search/", { q: /found/i }), reply: results([found(ID, "Ada", "Example")]) },
    { name: "refused", match: api("/expanded-search/", { q: /refused/i }), status: 400, reply: refusal(9006, "Bad query") },
  ], async ({ client }) => {
    await client.callTool({ name: "orcid_search", arguments: { query: "found" } });
    assert.match(textOf(await client.callTool({ name: "orcid_export_csv", arguments: {} })), /^CSV export: 1 person/);
    assert.equal((await client.callTool({ name: "orcid_search", arguments: { query: "refused" } })).isError, true);
    assert.match(textOf(await client.callTool({ name: "orcid_export_csv", arguments: {} })), /No list of people to export yet/);
  });
});

test("works named by put-code are exported in the order named; one not on the record is reported; repeats go", async () => {
  await run([adaRecord, anyBulk(ID, code => ({ code, title: `The DNA of example ${code}`, date: "2021-05", doi: `10.1234/x${code}`, contributors: ["Ada B. Example", "José García"] }))], async ({ client, calls }) => {
    const bib = await client.callTool({ name: "orcid_export_bibtex", arguments: { orcid_id: ID, put_codes: ["5", 1, 777, "5"], taken_keys: ["Example2021Dna"], include_abstracts: false } });
    assert.notEqual(bib.isError, true, textOf(bib));
    const d = data<ExportOutput>(bib);
    assert.equal(d.records, 2);
    assert.equal(d.duplicates_removed, 1);
    assert.deepEqual(d.not_found, ["777"]);
    assert.equal(d.abstracts, false);
    assert.match(d.filename, /\.bib$/);
    assert.deepEqual([...d.content.matchAll(/^@(\w+)\{([^,]+),/gm)].map(m => [m[1], m[2]]), [["article", "Example2021Dnaa"], ["article", "Example2021Dnab"]], "keys avoid the one in use, and each other");
    assert.ok(d.content.includes("  title = {The {DNA} of example 5},"));
    assert.ok(d.content.includes("  author = {Example, Ada B. and Garc{\\'\\i}a, Jos{\\'e}},"));
    const text = textOf(bib);
    assert.ok(text.includes("1 repeated record removed."));
    assert.ok(text.includes(`Not on the record of ${ID}, so not in the file: put-code 777.`));
    assert.ok(text.includes("Abstracts left out."));
    assert.deepEqual(paths(calls), [`/${ID}/record`, `/${ID}/works/5,1`]);

    // Put-codes alone now refer to the record just used... only once a list has been shown
    await client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID, count: 1 } });
    const again = await client.callTool({ name: "orcid_export_ris", arguments: { put_codes: [1], include_file: false } });
    assert.equal(data<ExportOutput>(again).records, 1);
    assert.ok(textOf(again).includes("The file is not repeated here"));
    assert.ok(!textOf(again).includes("TY  -"));

    const onlyMissing = await client.callTool({ name: "orcid_export_ris", arguments: { orcid_id: ID, put_codes: [777] } });
    assert.equal(textOf(onlyMissing), `Not on the record of ${ID}, so not in the file: put-code 777.`);
  });
});

test("a whole record is exported newest first, a hundred works to a request, up to the limit", async () => {
  const many = record(ID, { works: Array.from({ length: EXPORT_MAX_WORKS + 5 }, (_v, i) => workGroup(workSummary({ code: i + 1, date: String(1800 + i), doi: null }))) });
  await run([{ name: "big record", match: api(`/${ID}/record`), reply: many }, anyBulk(ID, code => ({ code, date: String(1799 + code), doi: null }))], async ({ client, calls }) => {
    const ris = await client.callTool({ name: "orcid_export_ris", arguments: { orcid_id: ID } });
    assert.notEqual(ris.isError, true, textOf(ris));
    const d = data<ExportOutput>(ris);
    assert.equal(d.records, EXPORT_MAX_WORKS);
    assert.match(d.content, /^TY  - JOUR\nTI  - Example work 205\n/, "the newest is first");
    assert.ok(!d.content.includes("TI  - Example work 5\n"), "the five oldest are left out");
    const text = textOf(ris);
    assert.ok(text.includes("The record holds 5 more: one export holds 200, the newest."));
    assert.ok(text.includes("200 records have no authors: the ORCID record names none for them."));
    assert.ok(text.includes("The file is not repeated here because it is long."));
    assert.equal(calls.length, 3, "the record, then two requests of a hundred works");
    assert.equal(decodeURIComponent(calls[1].url.pathname).split("/works/")[1].split(",").length, 100);
  });
});

// ---------- Credentials, pacing and failures ----------

const CREDENTIALS = { ORCID_CLIENT_ID: "APP-EXAMPLE0000000", ORCID_CLIENT_SECRET: "example-secret" };
const search: Route = { name: "search", match: api("/expanded-search/"), reply: results([found(ID, "Ada", "Example")]) };

test("with credentials, a token is asked for once and sent with every request", async () => {
  await run([{ name: "token", match: tokenRequest(), reply: { access_token: "token-123", token_type: "bearer", scope: "/read-public" } }, search], async ({ client, calls }) => {
    await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    await client.callTool({ name: "orcid_search", arguments: { query: "Ada Sample" } });
    assert.deepEqual(calls.map(c => c.method), ["POST", "GET", "GET"]);
    const sent = new URLSearchParams(calls[0].body);
    assert.deepEqual(Object.fromEntries(sent), { client_id: "APP-EXAMPLE0000000", client_secret: "example-secret", grant_type: "client_credentials", scope: "/read-public" });
    assert.equal(calls[0].url.search, "", "the secret is in the body, not the address");
    assert.equal(calls[1].headers.Authorization, "Bearer token-123");
    assert.equal(calls[2].headers.Authorization, "Bearer token-123");
  }, CREDENTIALS);
});

test("credentials ORCID refuses are tried once, and the search goes ahead without them", async () => {
  const errors: string[] = [];
  const realError = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.join(" ")); };
  try {
    await run([{ name: "token refused", match: tokenRequest(), status: 401, reply: { error: "invalid_client", error_description: "Client not found" } }, search], async ({ client, calls }) => {
      const first = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
      assert.notEqual(first.isError, true, textOf(first));
      await client.callTool({ name: "orcid_search", arguments: { query: "Ada Sample" } });
      assert.deepEqual(calls.map(c => c.method), ["POST", "GET", "GET"]);
      assert.equal(calls[1].headers.Authorization, undefined);
    }, CREDENTIALS);
  } finally {
    console.error = realError;
  }
  assert.equal(errors.length, 1);
  assert.match(errors[0], /did not accept ORCID_CLIENT_ID and ORCID_CLIENT_SECRET \(HTTP 401\)/);
  assert.ok(!errors[0].includes("example-secret") && !errors[0].includes("APP-EXAMPLE"), "the warning does not repeat the credentials");
});

test("a token ORCID stops accepting is dropped and the request sent again without it", async () => {
  const realError = console.error;
  console.error = () => undefined;
  try {
    await run([
      { name: "token", match: tokenRequest(), reply: { access_token: "stale" } },
      { name: "with the stale token", match: call => call.headers.Authorization === "Bearer stale", status: 401, reply: { error: "invalid_token" } },
      search,
    ], async ({ client, calls }) => {
      const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
      assert.notEqual(result.isError, true, textOf(result));
      assert.deepEqual(calls.map(c => [c.method, c.headers.Authorization]), [["POST", undefined], ["GET", "Bearer stale"], ["GET", undefined]]);
    }, CREDENTIALS);
  } finally {
    console.error = realError;
  }
});

test("one credential without the other is no credential", async () => {
  await run([search], async ({ client, calls }) => {
    await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.deepEqual(calls.map(c => c.method), ["GET"]);
  }, { ORCID_CLIENT_ID: "APP-EXAMPLE0000000" });
});

test("a busy ORCID is asked again; one that stays busy, or has no allowance left, is reported", async () => {
  await run([{ ...search, status: [503, 503, 200] }], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.notEqual(result.isError, true, textOf(result));
    assert.equal(calls.length, 3);
  });
  await run([{ ...search, status: 503, reply: "<html>Service Unavailable</html>" }], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.equal(result.isError, true);
    assert.equal(textOf(result), "ORCID is not answering at the moment (HTTP 503). Try again shortly.");
    assert.equal(calls.length, 4, "three more tries, then it gives up");
  });
  await run([{ ...search, status: 429, reply: "" }], async ({ client }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.match(textOf(result), /day's allowance is used up.*ORCID_CLIENT_ID and ORCID_CLIENT_SECRET.*100,000/);
  });
  await run([{ ...search, reply: "<html>not JSON</html>" }], async ({ client }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /not the JSON ORCID sends/);
  });
});

test("a dropped connection is tried again; one that stays down is reported with its cause", async () => {
  await run([{ ...search, drops: 2 }], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.notEqual(result.isError, true, textOf(result));
    assert.equal(calls.length, 3);
  });
  await run([{ ...search, drops: 99 }], async ({ client, calls }) => {
    const result = await client.callTool({ name: "orcid_search", arguments: { query: "Ada Example" } });
    assert.equal(result.isError, true);
    assert.equal(textOf(result), "Could not reach ORCID (read ECONNRESET). Check the network connection and try again.");
    assert.equal(calls.length, 4);
  });
});

test("arguments outside what a tool takes are refused before ORCID is asked", async () => {
  await run([], async ({ client, calls }) => {
    for (const [name, args] of [
      ["orcid_search", { query: "" }],
      ["orcid_search", { query: "x", count: 101 }],
      ["orcid_search", { query: "x", search_type: "title" }],
      ["orcid_read_works", { orcid_id: ID, sort: "cited" }],
      ["orcid_read_works", { orcid_id: ID, count: 0 }],
      ["orcid_export_ris", { orcid_id: ID, put_codes: [] }],
      ["orcid_export_ris", { orcid_id: ID, put_codes: ["abc"] }],
      ["orcid_export_ris", { orcid_id: ID, put_codes: Array.from({ length: EXPORT_MAX_WORKS + 1 }, (_v, i) => i + 1) }],
    ] as const) {
      const result = await client.callTool({ name, arguments: args }).catch((e: unknown) => ({ isError: true, content: [{ type: "text", text: String(e) }] }));
      assert.equal(result.isError, true, `${name} ${JSON.stringify(args).slice(0, 60)}`);
    }
    assert.equal(calls.length, 0);
  });
});

// ---------- Conflicts of interest ----------

const Y = new Date().getUTCFullYear();
const R2 = "0000-0003-0000-0011";
const R3 = "0000-0003-0000-002X";
const R4 = "0000-0003-0000-0038";
const R5 = "0000-0003-0000-0046";
const SHARED_TITLE = "Searching for scoping reviews in library science";

const conflictRoutes = (): Route[] => [
  {
    name: "author",
    match: api(`/${ID}/record`),
    reply: record(ID, {
      given: "Ada", family: "Author",
      works: [
        workGroup(workSummary({ code: 1, title: "A study we wrote together", doi: "10.5555/Shared", date: `${Y - 1}` })),
        workGroup(workSummary({ code: 2, title: SHARED_TITLE, doi: null, date: `${Y - 2}` })),
        workGroup(workSummary({ code: 3, title: "An old paper from long ago", doi: "10.5555/old", date: `${Y - 12}` })),
      ],
      employment: [{ org: "Northwestern University", ror: "https://ror.org/000e0be47", department: "Library", role: "Librarian", start: `${Y - 7}` }],
      education: [{ org: "Example University", start: `${Y - 20}`, end: `${Y - 15}` }],
    }),
  },
  {
    name: "colleague and coauthor",
    match: api(`/${OTHER}/record`),
    reply: record(OTHER, {
      given: "Bea", family: "Colleague",
      works: [workGroup(workSummary({ code: 11, title: "A study we wrote together", doi: "10.5555/shared", date: `${Y - 1}` }))],
      // No ROR here: the names match, "The" and case aside
      employment: [{ org: "The Northwestern University", department: "library", role: "Professor", start: `${Y - 3}` }],
    }),
  },
  {
    name: "same title",
    match: api(`/${R2}/record`),
    reply: record(R2, { given: "Cy", family: "Title", works: [workGroup(workSummary({ code: 21, title: SHARED_TITLE.toUpperCase(), doi: null, date: `${Y - 1}` }))], employment: [{ org: "Mockford College", start: `${Y - 5}` }] }),
  },
  {
    name: "long ago",
    match: api(`/${R3}/record`),
    reply: record(R3, {
      given: "Dee", family: "Clear",
      works: [workGroup(workSummary({ code: 31, title: "An old paper from long ago", doi: "10.5555/old", date: `${Y - 12}` }))],
      education: [{ org: "Example University", start: `${Y - 19}`, end: `${Y - 14}` }],
      employment: [{ org: "Institute of Placeholders", start: `${Y - 10}` }],
    }),
  },
  { name: "missing", match: api(`/${R4}/record`), status: 404, reply: refusal(9016, "The resource was not found.") },
  // The author's works in full: the first names a coauthor by iD whose own record does not list it
  anyBulk(ID, code => ({ code, title: code === 1 ? "A study we wrote together" : code === 2 ? SHARED_TITLE : "An old paper from long ago", contributors: code === 1 ? ["Ada Author", ["Eve Unlisted", "author", R5]] : ["Ada Author"] })),
  { name: "unlisted coauthor", match: api(`/${R5}/record`), reply: record(R5, { given: "Eve", family: "Unlisted", employment: [{ org: "Mockford College", start: `${Y - 2}` }] }) },
];

test("a conflict check finds shared works by DOI and title and shared organisations in the years asked, and says who could not be read", async () => {
  await run(conflictRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID], reviewers: [OTHER, R2, R3, R4, `https://orcid.org/${OTHER}`] } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    assert.match(text, new RegExp(`^ORCID conflict check: 2 of 3 reviewers share a work or an organisation with the author since ${Y - 4}\\.`));
    assert.ok(text.includes("1. Bea Colleague — 0000-0002-1694-233X (The Northwestern University)"));
    assert.ok(text.includes("   With Ada Author:"));
    assert.ok(text.includes(`     1 shared work: “A study we wrote together” (${Y - 1})`));
    assert.ok(text.includes(`     Same organisation: Northwestern University, Library, ${Y - 3}–now (author: employment, Librarian; reviewer: employment, Professor)`));
    assert.ok(text.includes(`2. Cy Title — ${R2}`));
    assert.ok(text.includes(`     1 shared work: “${SHARED_TITLE}” (${Y - 2})`));
    assert.ok(text.includes(`Nothing in common found: Dee Clear (${R3}).`), "works and schools from before the window do not count");
    assert.match(text, new RegExp(`Not read, so not checked: ${R4}: ORCID has no record of ORCID iD ${R4}`));
    assert.ok(text.includes("a clear result is not a clearance"));

    const d = data<ConflictsOutput>(result);
    assert.equal(d.from, Y - 4);
    assert.equal(d.reviewers.length, 4, "a repeated iD is checked once");
    assert.equal(d.reviewers_from, "given");
    assert.equal(d.pairs_checked, 3);
    assert.deepEqual(d.pairs.map(p => [p.reviewer, p.work_count, p.organizations.length]), [[OTHER, 1, 1], [R2, 1, 0]]);
    const org = d.pairs[0].organizations[0];
    assert.equal(org.id_url, "https://ror.org/000e0be47");
    assert.deepEqual([org.from, org.to, org.department], [Y - 3, null, "Library"]);
    assert.equal(d.reviewers.find(r => r.orcid === R4)!.error?.includes("no record"), true);
    assert.equal(d.authors[0].conflicts, 2);
  });
});

test("a longer look back finds the older work and school, and the reviewers can be saved as a spreadsheet with their results", async () => {
  await run(conflictRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID], reviewers: [R3], years: 20 } });
    const d = data<ConflictsOutput>(result);
    assert.equal(d.pairs.length, 1, textOf(result));
    assert.equal(d.pairs[0].work_count, 1);
    assert.deepEqual(d.pairs[0].organizations.map(o => [o.organization, o.from, o.to, o.author_kind]), [["Example University", Y - 19, Y - 15, "education"]]);

    const csv = await client.callTool({ name: "orcid_export_csv", arguments: {} });
    const c = data<CsvOutput>(csv);
    assert.equal(c.list_tool, "orcid_check_conflicts");
    assert.equal(c.records, 1);
    assert.ok(c.columns.includes("conflict_with"));
    const [head, row] = c.content.replace(/^\uFEFF/, "").split("\r\n");
    assert.ok(head.startsWith("rank,name,orcid,orcid_url,given_names,family_name,organisations,emails,conflict_check,conflicts,conflict_with"));
    assert.ok(row.startsWith(`1,Dee Clear,${R3},https://orcid.org/${R3},,,Institute of Placeholders,,conflict found,1,Ada Author,1,Example University`), row);
  });
});

test("a coauthor the author's own work names by iD is found, though their record does not list the work", async () => {
  await run(conflictRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID], reviewers: [R5, R2] } });
    const d = data<ConflictsOutput>(result);
    assert.deepEqual(d.pairs.map(p => [p.reviewer, p.work_count, p.works[0]?.title]), [[R5, 1, "A study we wrote together"], [R2, 1, SHARED_TITLE]], textOf(result));
  });
});

test("a conflict check needs reviewers or a list, and says which iDs are not iDs", async () => {
  await run([], async ({ client }) => {
    const none = await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID] } });
    assert.equal(none.isError, true);
    assert.match(textOf(none), /Give the reviewers' iDs, or list people first/);
    const bad = await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID], reviewers: ["0000-0002-1825-0098"] } });
    assert.equal(bad.isError, true);
    assert.match(textOf(bad), /^Not ORCID iDs in reviewers: "0000-0002-1825-0098"/);
  });
});

test("the people last listed are checked when no reviewers are given, and their spreadsheet keeps the list's figures with the results added", async () => {
  await run([
    {
      name: "search",
      match: api("/expanded-search/", { q: /given-and-family-names/ }),
      reply: results([found(OTHER, "Bea", "Colleague", { "institution-name": ["Northwestern University"], email: ["bea@example.org"] }), found(R3, "Dee", "Clear", { "institution-name": ["Institute of Placeholders"] })]),
    },
    ...conflictRoutes(),
  ], async ({ client }) => {
    await client.callTool({ name: "orcid_search", arguments: { query: "Example" } });
    const result = await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID] } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    assert.ok(text.includes("Reviewers: the first 2 of the last list, search results for “Example”."));
    const d = data<ConflictsOutput>(result);
    assert.equal(d.reviewers_from, "list");
    assert.deepEqual(d.reviewers.map(r => [r.orcid, r.conflicts]), [[OTHER, 1], [R3, 0]]);

    const csv = await client.callTool({ name: "orcid_export_csv", arguments: {} });
    const c = data<CsvOutput>(csv);
    assert.equal(c.list_label, "search results for “Example”, checked for conflicts");
    const lines = c.content.replace(/^\uFEFF/, "").trimEnd().split("\r\n");
    assert.equal(lines.length, 3);
    assert.ok(lines[1].includes("bea@example.org,conflict found,1,Ada Author,1,Northwestern University"), lines[1]);
    assert.ok(lines[2].endsWith("none found,0,,0,"), lines[2]);
    assert.match(textOf(csv), /^CSV export: 2 people, search results for “Example”, checked for conflicts, as orcid-people-\d{4}-\d\d-\d\d\.csv\./);

    // A second check of the same list says once that it was checked
    await client.callTool({ name: "orcid_check_conflicts", arguments: { authors: [ID], years: 10 } });
    const again = data<CsvOutput>(await client.callTool({ name: "orcid_export_csv", arguments: {} }));
    assert.equal(again.list_label, "search results for “Example”, checked for conflicts");
    assert.equal(again.columns.filter(c => c === "conflicts").length, 1);
  });
});

// ---------- People as a spreadsheet ----------

test("a CSV of iDs looks the people up in one search, keeps the order given and says which were not found", async () => {
  await run([
    {
      name: "iDs",
      match: api("/expanded-search/", { q: `orcid:("${R3}" OR "${ID}" OR "${R2}")`, rows: "3" }),
      reply: results([found(ID, "Ada", "Author", { "institution-name": ["Example University", "Mockford, College"], email: ["ada@example.org"] }), found(R3, "=Dee", "Clear")]),
    },
  ], async ({ client }) => {
    const result = await client.callTool({ name: "orcid_export_csv", arguments: { orcid_ids: [R3, ID, R2, R3] } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    const c = data<CsvOutput>(result);
    assert.equal(c.records, 2);
    assert.deepEqual(c.not_found, [R2]);
    assert.equal(c.duplicates_removed, 1);
    assert.equal(c.mime_type, "text/csv");
    assert.ok(c.content.startsWith("\uFEFFrank,name,orcid,"), "Excel reads the file as UTF-8");
    const lines = c.content.slice(1).trimEnd().split("\r\n");
    assert.equal(lines[1], `1,'=Dee Clear,${R3},https://orcid.org/${R3},'=Dee,Clear,,`, "a cell that would be a formula is not one");
    assert.equal(lines[2], `2,Ada Author,${ID},https://orcid.org/${ID},Ada,Author,"Example University; Mockford, College",ada@example.org`);
    assert.ok(text.includes(`Not found on ORCID, so not in the file: ${R2}.`));
    assert.ok(text.includes("1 repeated iD removed."));
    assert.ok(!text.includes("\uFEFF"), "the reply's copy has no byte order mark");
  });
});

test("a CSV with nothing listed yet says how to make a list", async () => {
  await run([], async ({ client }) => {
    const result = await client.callTool({ name: "orcid_export_csv", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(textOf(result), /No list of people to export yet/);
  });
});

// ---------- Reviewers and panels ----------

const scoping = (n: number, from: number) => Array.from({ length: n }, (_v, i) => workGroup(workSummary({ code: 500 + from + i, title: `A scoping review number ${i + 1}`, date: `${Y - from - i}` })));

const reviewerRoutes = (): Route[] => [
  { name: "candidates", match: api("/expanded-search/", { rows: "100", start: "0" }), reply: results([found(ID, "Ada", "Author"), found(OTHER, "Bea", "Colleague"), found(R3, "Dee", "Clear"), found(R2, "Cy", "Title")], 4) },
  { name: "ada", match: api(`/${ID}/activities`), reply: activitiesOf(ID, { works: scoping(5, 1) }) },
  { name: "bea", match: api(`/${OTHER}/activities`), reply: activitiesOf(OTHER, { works: scoping(2, 1) }) },
  { name: "dee", match: api(`/${R3}/activities`), reply: activitiesOf(R3, { works: scoping(3, 1) }) },
  { name: "cy", match: api(`/${R2}/activities`), reply: activitiesOf(R2, { works: scoping(2, 1) }) },
  ...conflictRoutes(),
];

test("the reviewer finder ranks the topic's experts, leaves out the authors and anyone with a conflict, and suggests the rest", async () => {
  await run(reviewerRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_find_reviewers", arguments: { topic: "scoping review", authors: [ID] } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    const d = data<ReviewersOutput>(result);
    assert.equal(d.source, "orcid");
    assert.match(d.fallback ?? "", /OPENALEX=off/);
    assert.deepEqual(d.suggested.map(p => p.orcid), [R3]);
    assert.deepEqual(d.left_out.map(l => l.person.orcid), [OTHER, R2], "most matching works first, the author left out of the pool");
    assert.equal(d.candidates_found, 3);
    assert.equal(d.suggested[0].screening?.matching_works, 3);
    assert.match(text, /^ORCID reviewer finder: 1 suggested reviewer for “scoping review”, from the top 3 of 3 ranked candidates; 2 left out for a possible conflict since/);
    assert.ok(text.includes("OpenAlex was asked for but could not be used:"));
    assert.ok(text.includes(`- Bea Colleague (${OTHER}): with Ada Author: 1 shared work; same organisation: Northwestern University, Library`));
    assert.ok(text.includes("ask each reviewer to declare their conflicts"));

    // The suggestions are the last list: a spreadsheet and a panel come from them
    const csv = data<CsvOutput>(await client.callTool({ name: "orcid_export_csv", arguments: {} }));
    assert.equal(csv.list_tool, "orcid_find_reviewers");
    assert.ok(csv.columns.includes("matching_works") && csv.columns.includes("conflict_check"));
    const panel = await client.callTool({ name: "orcid_build_panel", arguments: { size: 1 } });
    const p = data<PanelOutput>(panel);
    assert.equal(p.people_from, "list");
    assert.deepEqual(p.members.map(m => m.orcid), [R3]);
    assert.ok(!textOf(panel).includes("were not checked for conflicts"), "a reviewer list is already checked");
  }, { OPENALEX: "off" });
});

test("the reviewer finder refuses * endings for OpenAlex and iDs that are not iDs", async () => {
  await run([], async ({ client }) => {
    const star = await client.callTool({ name: "orcid_find_reviewers", arguments: { topic: "librar*", authors: [ID] } });
    assert.equal(star.isError, true);
    assert.match(textOf(star), /takes no \* endings/);
    const bad = await client.callTool({ name: "orcid_find_reviewers", arguments: { topic: "x", authors: ["0000-0002-1825-0098"] } });
    assert.match(textOf(bad), /^Not ORCID iDs in authors/);
  });
});

const panelRoutes = (): Route[] => {
  const person = (orcid: string, given: string, org: string, country: string, first: number, ror: string | null, works: ReturnType<typeof workGroup>[] = []) => ({
    name: given,
    match: api(`/${orcid}/record`),
    reply: record(orcid, {
      given, family: "Panel",
      employment: [{ org, country, ror, start: `${Y - 3}` }],
      works: [workGroup(workSummary({ code: first, title: `${given}'s first paper on its topic`, date: `${Y - first}` })), ...works],
    }),
  });
  const together = workGroup(workSummary({ code: 99, title: "Written together lately", doi: "10.5555/together", date: `${Y - 1}` }));
  return [
    person(ID, "Ann", "Example University", "US", 25, "https://ror.org/0example", [together]),
    person(OTHER, "Ben", "The Example University", "US", 15, null),
    person(R2, "Cyd", "Mockford College", "US", 12, null),
    person(R3, "Dot", "Institute of Placeholders", "CA", 5, null),
    person(R5, "Eli", "Sampleton Library", "GB", 30, null, [together]),
  ];
};

test("a panel takes the list in order under the limits, lets someone who adds a country or stage move up, and names who was passed over", async () => {
  await run(panelRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_build_panel", arguments: { orcid_ids: [ID, OTHER, R2, R3, R5], size: 3 } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    const d = data<PanelOutput>(result);
    assert.deepEqual(d.members.map(m => [m.name, m.rank, m.career_stage, m.country]), [["Ann Panel", 1, "senior", "US"], ["Dot Panel", 4, "early", "CA"], ["Cyd Panel", 3, "mid", "US"]]);
    assert.equal(d.members[1].note, "adds Canada, adds an early-career member; taken ahead of Cyd Panel (#3)");
    assert.deepEqual(d.passed_over.map(m => [m.name, m.note]), [["Ben Panel", "same institution as Ann Panel"]]);
    assert.deepEqual(d.alternates, [], "Ben shares Ann's institution, Eli published with her");
    assert.deepEqual(d.countries.map(c => [c.code, c.count]), [["US", 2], ["CA", 1]]);
    assert.deepEqual(d.gaps, []);
    assert.match(text, /^ORCID panel: 3 of 3 picked from 5 people \(the iDs given\); at most 1 per institution; no two who published together since \d{4}; balanced for country and career stage\./);
    assert.ok(text.includes("These people were not checked for conflicts with any authors"));

    const strict = data<PanelOutput>(await client.callTool({ name: "orcid_build_panel", arguments: { orcid_ids: [ID, OTHER, R2, R3, R5], size: 2, balance: false } }));
    assert.deepEqual(strict.members.map(m => m.name), ["Ann Panel", "Cyd Panel"]);
    assert.deepEqual(strict.alternates.map(m => m.name), ["Dot Panel"]);

    const tight = data<PanelOutput>(await client.callTool({ name: "orcid_build_panel", arguments: { orcid_ids: [ID, OTHER, R2, R5], size: 4, max_per_country: 1 } }));
    assert.deepEqual(tight.members.map(m => m.name), ["Ann Panel"], "Ben shares her institution, the US is full, Eli published with her");
    assert.equal(tight.gaps[0], "Only 1 of 4 could be picked from 4 within these limits; of the others, 1 at an institution already on the panel, 1 from a country at its limit, 1 published with a member.");
  });
});

// ---------- Works collected from many records ----------

const collectRoutes = (): Route[] => [
  {
    name: "ada", match: api(`/${ID}/record`),
    reply: record(ID, {
      given: "Ada", family: "First",
      works: [
        workGroup(workSummary({ code: 1, title: "A scoping review of shared things", doi: "10.5555/SHARED", date: "2024" })),
        workGroup(workSummary({ code: 2, title: "Scoping reviews without a DOI at all", doi: null, date: "2023", type: "book-chapter" })),
        workGroup(workSummary({ code: 3, title: "Something else entirely", doi: "10.5555/else", date: "2024" })),
        workGroup(workSummary({ code: 4, title: "An old scoping review", doi: "10.5555/old", date: "2010" })),
      ],
    }),
  },
  {
    name: "bea", match: api(`/${OTHER}/record`),
    reply: record(OTHER, {
      given: "Bea", family: "Second",
      works: [
        workGroup(workSummary({ code: 11, title: "A scoping review of shared things", doi: "10.5555/shared", date: "2024" })),
        workGroup(workSummary({ code: 12, title: "SCOPING REVIEWS WITHOUT A DOI AT ALL", doi: null, date: "2023", type: "book-chapter" })),
        workGroup(workSummary({ code: 13, title: "A scoping review preprint", doi: "10.5555/pre", date: "2025", type: "preprint" })),
      ],
    }),
  },
  { name: "cy", match: api(`/${R2}/record`), reply: record(R2, { given: "Cy", family: "Third", works: [workGroup(workSummary({ code: 21, title: "Unrelated work", date: "2024" }))] }) },
  anyBulk(ID, code => ({ code, title: code === 1 ? "A scoping review of shared things" : code === 2 ? "Scoping reviews without a DOI at all" : "An old scoping review", doi: code === 1 ? "10.5555/SHARED" : code === 4 ? "10.5555/old" : null, date: code === 4 ? "2010" : code === 2 ? "2023" : "2024", type: code === 2 ? "book-chapter" : "journal-article", contributors: ["Ada First", "Bea Second"] })),
  anyBulk(OTHER, code => ({ code, title: "A scoping review preprint", doi: "10.5555/pre", date: "2025", type: "preprint", contributors: ["Bea Second"] })),
];

test("works collected from several records are matched by title and years, merged across people, and exported by the collection's id", async () => {
  await run(collectRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_collect_works", arguments: { orcid_ids: [ID, OTHER, R2], topic: "scoping review", published_since: 2020 } });
    const text = textOf(result);
    assert.notEqual(result.isError, true, text);
    const d = data<CollectedWorksOutput>(result);
    assert.equal(d.collection, "c1");
    assert.deepEqual(d.works.map(w => [w.title, w.record, w.listed_by.map(l => l.name)]), [
      ["A scoping review preprint", OTHER, ["Bea Second"]],
      ["A scoping review of shared things", ID, ["Ada First", "Bea Second"]],
      ["Scoping reviews without a DOI at all", ID, ["Ada First", "Bea Second"]],
    ], "newest first; the same DOI whatever its case, or the same title and year, is one work");
    assert.equal(d.entries, 5);
    assert.equal(d.repeats_merged, 2);
    assert.deepEqual(d.by_person.map(p => [p.name, p.works]), [["Ada First", 2], ["Bea Second", 3]].sort((a, b) => (b[1] as number) - (a[1] as number)));
    assert.deepEqual(d.works[1].contributors.map(c => c.name), ["Ada First", "Bea Second"], "the page is read in full on each work's own record");
    assert.match(text, /^ORCID collected works: 3 works from 3 people \(the iDs given\), titles holding “scoping review”, published since 2020; newest first\./);
    assert.ok(text.includes("5 entries on the records; 2 were the same work listed by more than one person, and are merged."));
    assert.ok(text.includes("1 of the people have no matching work on their record."));
    assert.ok(text.includes("   Listed by: Ada First; Bea Second"));
    assert.ok(text.includes('collection="c1"'));

    const ris = data<ExportOutput>(await client.callTool({ name: "orcid_export_ris", arguments: { collection: "c1" } }));
    assert.equal(ris.records, 3);
    assert.equal(ris.orcid, null);
    assert.match(ris.content, /TI  - A scoping review preprint/);
    assert.match(ris.content, /AU  - First, Ada/);

    // Straight after, no arguments export the same collection; put-codes alone need an iD
    const last = data<ExportOutput>(await client.callTool({ name: "orcid_export_bibtex", arguments: {} }));
    assert.equal(last.records, 3);
    const codes = await client.callTool({ name: "orcid_export_ris", arguments: { put_codes: ["1"] } });
    assert.equal(codes.isError, true);
    assert.match(textOf(codes), /pass orcid_id with them/);
  });
});

test("a type filter narrows the collection, and the counts still show every type found", async () => {
  await run(collectRoutes(), async ({ client }) => {
    const result = await client.callTool({ name: "orcid_collect_works", arguments: { orcid_ids: [ID, OTHER], topic: "scoping review", work_types: ["Book chapter", "preprint"], sort: "most_listed" } });
    const d = data<CollectedWorksOutput>(result);
    assert.deepEqual(d.work_types, ["book-chapter", "preprint"]);
    assert.deepEqual(d.works.map(w => w.title), ["Scoping reviews without a DOI at all", "A scoping review preprint"], "most listed first");
    assert.deepEqual(d.types.map(t => [t.type, t.count]), [["journal-article", 2], ["book-chapter", 1], ["preprint", 1]]);
    assert.ok(textOf(result).includes("Types before the type filter: Journal article 2, Book chapter 1, Preprint 1."));
    const none = data<CollectedWorksOutput>(await client.callTool({ name: "orcid_collect_works", arguments: { orcid_ids: [ID], topic: "scoping review", work_types: ["data-set"] } }));
    assert.equal(none.page.total, 0);
  });
});

test("works are collected from the people last listed, and a collection no longer kept is refused", async () => {
  await run([
    { name: "search", match: api("/expanded-search/", { q: /given-and-family-names/ }), reply: results([found(OTHER, "Bea", "Second"), found(R2, "Cy", "Third")]) },
    ...collectRoutes(),
  ], async ({ client }) => {
    const none = await client.callTool({ name: "orcid_collect_works", arguments: { topic: "x" } });
    assert.match(textOf(none), /Give the people as orcid_ids, or list them first/);
    await client.callTool({ name: "orcid_search", arguments: { query: "Example" } });
    const d = data<CollectedWorksOutput>(await client.callTool({ name: "orcid_collect_works", arguments: { topic: "scoping review" } }));
    assert.equal(d.people_from, "list");
    assert.equal(d.list_label, "search results for “Example”");
    assert.equal(d.page.total, 3);
    const gone = await client.callTool({ name: "orcid_export_ris", arguments: { collection: "c99" } });
    assert.equal(gone.isError, true);
    assert.match(textOf(gone), /No collection "c99" is kept/);
  });
});
