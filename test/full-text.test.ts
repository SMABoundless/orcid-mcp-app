// Where "Full text" links go: LibKey by default, LibKey for one library, a
// library's own link resolver or proxy, or nowhere.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bareDoi, describeFullTextConfig, fullTextLink, fullTextUrl, readFullTextConfig, type FullTextRef } from "../server/services/full-text.js";
import { toRis } from "../server/services/export.js";
import type { WorksOutput } from "../server/output-types.js";
import { startHarness, textOf, api, bulk, fullWork, record, workGroup, workSummary } from "./helpers/harness.js";

const REF: FullTextRef = {
  doi: "https://doi.org/10.7717/peerj.4375",
  title: "The state of OA: a large-scale analysis",
  journal: "PeerJ",
  year: 2018,
  author: "Heather Piwowar",
  authorFamily: "Piwowar",
  volume: "6",
  issue: null,
  firstPage: "e4375",
  type: "journal-article",
  issn: "2167-8359",
  isbn: null,
};

const SETTINGS = ["FULL_TEXT_LINKS", "LIBKEY_LIBRARY_ID", "LINK_RESOLVER_URL", "FULL_TEXT_LINK_NAME"];

/** Runs with the given settings in the environment, then puts back what was there. */
async function withSettings(settings: Record<string, string>, run: () => Promise<void>): Promise<void> {
  const before = SETTINGS.map(key => [key, process.env[key]] as const);
  for (const key of SETTINGS) delete process.env[key];
  Object.assign(process.env, settings);
  try {
    await run();
  } finally {
    for (const [key, value] of before) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("bareDoi accepts a DOI in any usual form and refuses anything else", () => {
  assert.equal(bareDoi("https://doi.org/10.7717/peerj.4375"), "10.7717/peerj.4375");
  assert.equal(bareDoi("10.7717/peerj.4375"), "10.7717/peerj.4375");
  assert.equal(bareDoi("doi:10.7717/peerj.4375"), "10.7717/peerj.4375");
  for (const not of [null, undefined, "", "ISSN 2167-8359", "https://example.org/not-a-doi"]) assert.equal(bareDoi(not), null);
});

test("with no settings, links go to LibKey with no library named", () => {
  const config = readFullTextConfig({});
  assert.equal(config.mode, "libkey");
  assert.deepEqual(config.warnings, []);
  assert.deepEqual(fullTextLink(REF, config), { url: "https://libkey.io/10.7717/peerj.4375", via: "LibKey" });
  assert.equal(fullTextLink({ ...REF, doi: null }, config), null, "LibKey needs a DOI");
  assert.match(describeFullTextConfig(config), /each reader chooses/);
});

test("a LibKey library number pins the links to that library", () => {
  const config = readFullTextConfig({ LIBKEY_LIBRARY_ID: " 603 " });
  assert.equal(fullTextUrl(REF, config), "https://libkey.io/libraries/603/10.7717/peerj.4375");
  assert.match(describeFullTextConfig(config), /library 603/);

  const wrong = readFullTextConfig({ LIBKEY_LIBRARY_ID: "northwestern" });
  assert.equal(fullTextUrl(REF, wrong), "https://libkey.io/10.7717/peerj.4375", "an unusable number falls back to the general link");
  assert.match(wrong.warnings[0], /not a library number/);
});

test("off removes the link, whatever else is set", () => {
  const config = readFullTextConfig({ FULL_TEXT_LINKS: "OFF", LIBKEY_LIBRARY_ID: "603", LINK_RESOLVER_URL: "https://resolver.example.edu/openurl" });
  assert.equal(config.mode, "off");
  assert.equal(fullTextLink(REF, config), null);
  assert.equal(describeFullTextConfig(config), "Full-text links: off");
});

test("a resolver address with no placeholders gets an OpenURL request added", () => {
  const config = readFullTextConfig({ LINK_RESOLVER_URL: "https://resolver.example.edu/openurl", FULL_TEXT_LINK_NAME: "Example University Library" });
  assert.equal(config.mode, "resolver", "setting a resolver is enough to use it");
  const link = fullTextLink(REF, config);
  assert.equal(link?.via, "Example University Library");
  const url = new URL(link!.url);
  assert.equal(url.origin + url.pathname, "https://resolver.example.edu/openurl");
  assert.equal(url.searchParams.get("url_ver"), "Z39.88-2004");
  assert.equal(url.searchParams.get("rft_val_fmt"), "info:ofi/fmt:kev:mtx:journal");
  assert.equal(url.searchParams.get("rft.genre"), "article");
  assert.deepEqual(url.searchParams.getAll("rft_id"), ["info:doi/10.7717/peerj.4375"]);
  assert.equal(url.searchParams.get("rft.issn"), "2167-8359");
  assert.equal(url.searchParams.get("rft.atitle"), "The state of OA: a large-scale analysis");
  assert.equal(url.searchParams.get("rft.jtitle"), "PeerJ");
  assert.equal(url.searchParams.get("rft.date"), "2018");
  assert.equal(url.searchParams.get("rft.volume"), "6");
  assert.equal(url.searchParams.get("rft.spage"), "e4375");
  assert.equal(url.searchParams.get("rft.aulast"), "Piwowar");
  assert.equal(url.searchParams.has("rft.issue"), false, "what is not known is left out");

  // Unlike LibKey, a resolver can look a work up by its title
  const byTitle = new URL(fullTextUrl({ title: "A report with no DOI", year: 2020 }, config)!);
  assert.equal(byTitle.searchParams.get("rft.atitle"), "A report with no DOI");
  assert.equal(byTitle.searchParams.has("rft_id"), false);
  assert.equal(fullTextUrl({ year: 2020 }, config), null, "nothing to identify the work by");

  const book = new URL(fullTextUrl({ ...REF, type: "book-chapter", journal: "A Handbook", issn: null, isbn: "9780000000002" }, config)!);
  assert.equal(book.searchParams.get("rft_val_fmt"), "info:ofi/fmt:kev:mtx:book");
  assert.equal(book.searchParams.get("rft.genre"), "bookitem");
  assert.equal(book.searchParams.get("rft.btitle"), "A Handbook");
  assert.equal(book.searchParams.get("rft.isbn"), "9780000000002");

  // A family name given apart from the displayed name is used, not a guess from it
  const twoPart = new URL(fullTextUrl({ ...REF, author: "Ludwig van Beethoven", authorFamily: "van Beethoven" }, config)!);
  assert.equal(twoPart.searchParams.get("rft.aulast"), "van Beethoven");
});

test("an OpenURL base that already has a query keeps it", () => {
  const withQuery = readFullTextConfig({ LINK_RESOLVER_URL: "https://example.primo.exlibrisgroup.com/openurl/01EX/01EX:VIEW?vid=01EX:VIEW" });
  const url = fullTextUrl(REF, withQuery)!;
  assert.ok(url.startsWith("https://example.primo.exlibrisgroup.com/openurl/01EX/01EX:VIEW?vid=01EX:VIEW&url_ver=Z39.88-2004&"));
  const trailing = readFullTextConfig({ LINK_RESOLVER_URL: "https://resolver.example.edu/sfx?" });
  assert.ok(fullTextUrl(REF, trailing)!.startsWith("https://resolver.example.edu/sfx?url_ver="));
});

test("a template is filled in, and gives no link when the work lacks what it asks for", () => {
  const proxy = readFullTextConfig({ LINK_RESOLVER_URL: "https://ezproxy.example.edu/login?url=https://doi.org/{doi}" });
  assert.equal(proxy.template, true);
  assert.equal(fullTextUrl(REF, proxy), "https://ezproxy.example.edu/login?url=https://doi.org/10.7717/peerj.4375");
  assert.equal(fullTextUrl({ ...REF, doi: null }, proxy), null);
  assert.equal(fullTextLink(REF, proxy)?.via, "library link resolver");

  const encoded = readFullTextConfig({ LINK_RESOLVER_URL: "https://example.edu/go?u={doi_url}&issn={issn}&t={title}&y={year}" });
  assert.equal(
    fullTextUrl(REF, encoded),
    "https://example.edu/go?u=https%3A%2F%2Fdoi.org%2F10.7717%2Fpeerj.4375&issn=2167-8359&t=The%20state%20of%20OA%3A%20a%20large-scale%20analysis&y=2018"
  );

  // Characters that would break out of the address are encoded
  const odd = fullTextUrl({ doi: '10.1234/a"<c>&d=e#f' }, proxy);
  assert.equal(odd, "https://ezproxy.example.edu/login?url=https://doi.org/10.1234/a%22%3Cc%3E%26d%3De%23f");
});

test("a resolver setting that cannot be used is ignored with a warning, and LibKey is used", () => {
  for (const [value, reason] of [
    ["javascript:alert(1)//{doi}", /not an http or https address/],
    ["resolver.example.edu/openurl", /not an http or https address/],
    ["https://resolver.example.edu/openurl FULL_TEXT_LINK_NAME=Example", /space, quote or angle bracket/],
    ["https://example.edu/?id={pmid}", /\{pmid\}/],
  ] as const) {
    const config = readFullTextConfig({ LINK_RESOLVER_URL: value });
    assert.equal(config.mode, "libkey", value);
    assert.match(config.warnings[0], reason);
    assert.equal(fullTextUrl(REF, config), "https://libkey.io/10.7717/peerj.4375");
  }

  const noAddress = readFullTextConfig({ FULL_TEXT_LINKS: "resolver" });
  assert.equal(noAddress.mode, "libkey");
  assert.match(noAddress.warnings[0], /LINK_RESOLVER_URL is not set/);

  const misspelt = readFullTextConfig({ FULL_TEXT_LINKS: "none" });
  assert.equal(misspelt.mode, "libkey");
  assert.match(misspelt.warnings[0], /should be libkey, resolver or off/);
});

test("libkey can be asked for by name while a resolver address is set", () => {
  const config = readFullTextConfig({ FULL_TEXT_LINKS: "libkey", LINK_RESOLVER_URL: "https://resolver.example.edu/openurl" });
  assert.equal(fullTextUrl(REF, config), "https://libkey.io/10.7717/peerj.4375");
  assert.equal(config.name, "LibKey");
});

const ID = "0000-0002-1825-0097";
const WORK = { code: 7, title: "Example work 7", doi: "10.1234/example.7" };
const ROUTES = [
  { name: "record", match: api(`/${ID}/record`), reply: record(ID, { works: [workGroup(workSummary(WORK))] }) },
  { name: "work in full", match: api(`/${ID}/works/7`), reply: bulk(fullWork({ ...WORK, contributors: ["Ada Example"] })) },
];

test("through the server: a resolver's link reaches the text, the view's data and not the export", async () => {
  await withSettings({ LINK_RESOLVER_URL: "https://ezproxy.example.edu/login?url=https://doi.org/{doi}", FULL_TEXT_LINK_NAME: "Example University Library" }, async () => {
    const harness = await startHarness(ROUTES);
    try {
      const result = await harness.client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID } });
      const link = "https://ezproxy.example.edu/login?url=https://doi.org/10.1234/example.7";
      assert.ok(textOf(result).includes(`Full text via the reader's library (Example University Library): ${link}`));
      const data = result.structuredContent as unknown as WorksOutput;
      assert.deepEqual(data.works[0].full_text, { url: link, via: "Example University Library" });
      assert.ok(!/libkey/i.test(textOf(result) + JSON.stringify(data)));

      // The works are in memory, so the export asks ORCID for nothing more
      const exported = await harness.client.callTool({ name: "orcid_export_ris", arguments: {} });
      assert.equal((exported.structuredContent as { records: number }).records, 1);
      // An export never carries a library link: the file outlives the setting
      assert.ok(!/ezproxy/i.test(textOf(exported)));
      assert.deepEqual(harness.unmatched, []);
      assert.equal(harness.calls.length, 2);
    } finally {
      await harness.close();
    }
  });
});

test("through the server: off leaves no full-text link anywhere", async () => {
  await withSettings({ FULL_TEXT_LINKS: "off" }, async () => {
    const harness = await startHarness(ROUTES);
    try {
      const result = await harness.client.callTool({ name: "orcid_read_works", arguments: { orcid_id: ID } });
      assert.ok(!/Full text via/.test(textOf(result)));
      const data = result.structuredContent as unknown as WorksOutput;
      assert.equal(data.works[0].full_text, null);
      assert.ok(!/libkey|ezproxy/i.test(toRis(data.works)));
    } finally {
      await harness.close();
    }
  });
});
