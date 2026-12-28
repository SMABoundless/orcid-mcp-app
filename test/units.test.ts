// The pure parts: reading iDs, building queries, reading ORCID's JSON, sorting
// and filtering works, writing RIS and BibTeX, and the views' folded labels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { describeCredentials, errorMessage, OrcidError, QueryError, readFailure, retryWait, throttle } from "../server/services/client.js";
import { asciiWord, baseKey, bibtexKeys, dedupe, joinNames, bibtexVerbatim, protectCase, texEscape, toBibtex, toRis } from "../server/services/export.js";
import { bibtexName, givenFirst, splitName, surnameFirst } from "../server/services/names.js";
import { fuzzyDate, organization, organizationUrl, stampDate, text, webUrl } from "../server/services/fields.js";
import { fundingsOf } from "../server/services/funding.js";
import { checkCharacter, InputError, looksLikeOrcid, normalizeDoi, readOrcid } from "../server/services/ids.js";
import { toPerson } from "../server/services/people.js";
import { readRor, affiliationQuery, buildExpertQuery, buildQuery, escapeWord, nameQuery, nameWords, phrase, readDay, readIssn, topicTerm, type ExpertQueryInput } from "../server/services/query.js";
import { affiliationSections, displayName, primaryOf, toRecord } from "../server/services/records.js";
import { eligibleWorks, network, type Snowball } from "../server/services/snowball.js";
import { describeOpenAlex, openalexOff, searchExpression } from "../server/services/openalex.js";
import { countryName, currentPositions, readCountry, screenActivities, screenProblem, titleMatcher } from "../server/services/screen.js";
import { cut, paragraphs, plainText } from "../server/services/text.js";
import {
  bibtexFields, bibtexNames, filterWords, filterWorks, forList, pageOf, sortWorks, summaryWorks, toWork, typeCounts, typeLabel, untex, yearSpan, type WorkRecord,
} from "../server/services/works.js";
import type { SnowballOutput, SnowballPerson, ExpertsOutput, ExportOutput, FundingListOutput, RecordOutput, SearchOutput, WorksOutput } from "../server/output-types.js";
import { contributorsText, monthYear, pageRange, period, sourceText } from "../ui/shared/utils/format.js";
import { currentEmployer, shownRange, summarize } from "../ui/shared/utils/summary.js";
import { found, fullWork, fundingGroup, record, workGroup, workSummary } from "./helpers/harness.js";

const ID = "0000-0002-1825-0097";

// ---------- iDs ----------

test("the check character is ISO 7064 mod 11-2", () => {
  assert.equal(checkCharacter("000000021825009"), "7");
  assert.equal(checkCharacter("000000021694233"), "X");
  assert.equal(checkCharacter("000000015109370"), "0");
});

test("an iD is read in every form people paste it", () => {
  for (const form of [ID, `https://orcid.org/${ID}`, `http://www.orcid.org/${ID}`, "0000000218250097", " 0000 0002 1825 0097 ", `orcid: ${ID}`, `ORCID iD: ${ID}`, `<${ID}>`, "0000‐0002‐1825‐0097"]) {
    assert.deepEqual(readOrcid(form), { orcid: ID, problem: null }, form);
  }
  assert.equal(readOrcid("0000-0002-1694-233x").orcid, "0000-0002-1694-233X");
  assert.equal(looksLikeOrcid(ID), true);
  assert.equal(looksLikeOrcid("Laurel Haak"), false);
});

test("a mistyped iD is told apart from something that is not an iD", () => {
  const mistyped = readOrcid("0000-0002-1825-0098");
  assert.equal(mistyped.orcid, null);
  assert.match(mistyped.problem ?? "", /not a valid ORCID iD.*mistyped/);
  const wrongShape = readOrcid("0000-0002-1825");
  assert.match(wrongShape.problem ?? "", /is not an ORCID iD\. An iD is sixteen characters/);
  assert.equal(readOrcid("0000-0002-1825-009X").orcid, null, "X where a digit belongs");
  assert.equal(readOrcid("").orcid, null);
});

test("a DOI is read bare, as an address, with doi: and URL-encoded", () => {
  for (const form of ["10.1087/20120404", "https://doi.org/10.1087/20120404", "http://dx.doi.org/10.1087/20120404", "doi:10.1087/20120404", " DOI: 10.1087/20120404 ", "10.1087%2F20120404"]) {
    assert.equal(normalizeDoi(form), "10.1087/20120404", form);
  }
  for (const not of ["", "20120404", "https://example.org/a", "10.1087"]) assert.equal(normalizeDoi(not), null, not);
});

// ---------- Queries ----------

test("a name's words are grouped, so the field applies to all of them", () => {
  const group = "(Haak AND Laurel AND L)";
  assert.equal(nameQuery("Haak, Laurel L."), `given-and-family-names:${group} OR credit-name:${group} OR other-names:${group}`);
  assert.equal(nameQuery("Laurel Haak"), nameQuery("  Laurel   Haak "));
  assert.deepEqual(nameWords("Haak, Laurel L."), ["Haak", "Laurel", "L"]);
  // A name that is also an operator is a word, not an operator
  assert.deepEqual(nameWords("OR Chen"), ["or", "Chen"]);
});

test("characters Solr reads as syntax are escaped", () => {
  assert.equal(escapeWord("O'Brien-Smith"), "O'Brien\\-Smith");
  assert.equal(escapeWord("a:b(c)*"), "a\\:b\\(c\\)\\*");
  assert.equal(phrase('  The "Open"   University '), '"The \\"Open\\" University"');
});

test("an organisation is searched by ROR or GRID when that is given, else as a phrase", () => {
  assert.equal(affiliationQuery("Northwestern University"), 'affiliation-org-name:"Northwestern University"');
  assert.equal(affiliationQuery("https://ror.org/000e0be47"), 'ror-org-id:"https://ror.org/000e0be47"');
  assert.equal(affiliationQuery("ror.org/000E0BE47/"), 'ror-org-id:"https://ror.org/000e0be47"');
  assert.equal(affiliationQuery("000e0be47"), 'ror-org-id:"https://ror.org/000e0be47"');
  assert.equal(affiliationQuery("grid.16753.36"), 'grid-org-id:"grid.16753.36"');
});

test("each search type builds its query, and an affiliation narrows any of them", () => {
  assert.equal(buildQuery("machine learning", "keyword").solr, 'keyword:"machine learning"');
  assert.equal(buildQuery("https://doi.org/10.1087/20120404", "doi").solr, 'doi-self:"10.1087/20120404"');
  assert.equal(buildQuery(" family-name:Einstein AND keyword:relativity ", "advanced").solr, "family-name:Einstein AND keyword:relativity");
  assert.equal(buildQuery("Northwestern University", "affiliation").solr, 'affiliation-org-name:"Northwestern University"');
  assert.equal(buildQuery(`https://orcid.org/${ID}`, "name").solr, `orcid:${ID}`);
  assert.equal(
    buildQuery("Ada Example", "name", "000e0be47").solr,
    '(given-and-family-names:(Ada AND Example) OR credit-name:(Ada AND Example) OR other-names:(Ada AND Example)) AND ror-org-id:"https://ror.org/000e0be47"',
  );
  assert.equal(buildQuery("x", "keyword", "  ").solr, 'keyword:"x"', "a blank affiliation is none");
});

test("a query that cannot be built says why", () => {
  assert.match(buildQuery("not a doi", "doi").problem ?? "", /is not a DOI/);
  assert.match(buildQuery(" , . ", "name").problem ?? "", /empty/);
});

// ---------- ORCID's JSON ----------

test("wrapped values, dates and addresses are read whatever their shape", () => {
  assert.equal(text({ value: "  Ada " }), "Ada");
  assert.equal(text({ content: "bio" }), "bio");
  assert.equal(text("A <i>title</i> &amp; more"), "A title & more");
  assert.equal(text(42), "42");
  for (const empty of [null, undefined, "", "  ", { value: null }, [], {}]) assert.equal(text(empty), null);

  const d = (y: string | null, m?: string | null, day?: string | null) => ({ year: y ? { value: y } : null, month: m ? { value: m } : null, day: day ? { value: day } : null });
  assert.equal(fuzzyDate(d("2015", "05", "28")), "2015-05-28");
  assert.equal(fuzzyDate(d("2015", "5")), "2015-05");
  assert.equal(fuzzyDate(d("2015")), "2015");
  assert.equal(fuzzyDate(d("2015", "13", "01")), "2015", "a month that is not one is dropped, and the day with it");
  assert.equal(fuzzyDate(d(null, "05")), null);
  assert.equal(fuzzyDate(null), null);

  assert.equal(stampDate({ value: Date.UTC(2026, 10, 14, 12) }), "2026-11-14");
  assert.equal(stampDate(null), null);

  assert.equal(webUrl({ value: "https://example.org/a" }), "https://example.org/a");
  assert.equal(webUrl("javascript:alert(1)"), null);
  assert.equal(webUrl("example.org"), null);
});

test("an organisation keeps its identifier and drops placeholder places", () => {
  const org = organization({
    name: "Example University",
    address: { city: "n/a", region: "-", country: "US" },
    "disambiguated-organization": { "disambiguated-organization-identifier": "https://ror.org/000e0be47", "disambiguation-source": "ROR" },
  });
  assert.deepEqual(org, { name: "Example University", city: null, region: null, country: "US", id: "https://ror.org/000e0be47", id_source: "ROR", id_url: "https://ror.org/000e0be47" });
  assert.equal(organization({ name: null }), null);
  assert.equal(organizationUrl("100000001", "FUNDREF"), "https://doi.org/10.13039/100000001");
  assert.equal(organizationUrl("10.13039/100000001", "FUNDREF"), "https://doi.org/10.13039/100000001");
  assert.equal(organizationUrl("000e0be47", "ROR"), "https://ror.org/000e0be47");
  assert.equal(organizationUrl("1234", "RINGGOLD"), null);
});

test("a search result becomes a person, named as they publish", () => {
  const p = toPerson(found(ID, "Ada", "Example", { "credit-name": "A. B. Example", "other-name": ["Ada B. Example", "ada b. example"], "institution-name": ["Example University", "Example Institute"], email: ["ada@example.org"] }));
  assert.deepEqual(p, {
    orcid: ID, url: `https://orcid.org/${ID}`, name: "A. B. Example", given: "Ada", family: "Example", credit_name: "A. B. Example",
    other_names: ["Ada B. Example"], institutions: ["Example University", "Example Institute"], emails: ["ada@example.org"],
  });
  assert.equal(toPerson(found(ID, null, null))?.name, "Name not public");
  assert.equal(toPerson({}), null);
});

test("text is cleaned, cut at a word and kept in paragraphs", () => {
  assert.equal(plainText("  Two&nbsp;words <sub>2</sub> &#233; "), "Two words 2 é");
  assert.deepEqual(cut("short", 10), { text: "short", cut: false });
  assert.deepEqual(cut("one two three four five", 14), { text: "one two three…", cut: true });
  assert.equal(paragraphs("<p>First   one.</p><p>Second.</p>"), "First one.\n\nSecond.");
  // Encoded twice, as some sources add them
  assert.equal(paragraphs("&lt;p&gt;First, p&amp;gt;0.05.&lt;/p&gt;&lt;p class=\"x\"&gt;Second.&lt;/p&gt;"), "First, p>0.05.\n\nSecond.");
  assert.equal(plainText("p &lt; 0.05 or a&lt;b and c&gt;d"), "p < 0.05 or a<b and c>d");
  assert.equal(paragraphs("Line one\n\n\nLine two"), "Line one\n\nLine two");
  assert.equal(paragraphs(null), "");
});

// ---------- A record ----------

const FULL_RECORD = record(ID, {
  given: "Ada", family: "Example", credit: "Ada B. Example", otherNames: ["A. Example", "a. example"],
  biography: "Works on examples.\n\nAnd on samples.", keywords: ["examples", "samples"], countries: ["US"], emails: ["ada@example.org"],
  links: [["Home page", "https://example.org/ada"], [null, "not an address"]],
  identifiers: [["Scopus Author ID", "7000000000", "https://www.scopus.com/authid/detail.uri?authorId=7000000000"]],
  employment: [
    { org: "Old Institute", role: "Fellow", start: "2010", end: "2015-06" },
    { org: "Example University", role: "Professor", department: "Examples", start: "2015-08", city: "Evanston", country: "US", ror: "https://ror.org/000e0be47" },
    { org: "Undated Lab" },
  ],
  education: [{ org: "Example College", role: "PhD", start: "2004", end: "2009" }],
  works: [workGroup(workSummary({ code: 1 })), workGroup(workSummary({ code: 2 }))],
  fundings: [fundingGroup({ code: 5, title: "A grant" })],
  peerReviews: 3,
});

test("a record becomes a profile: names, sections in order, counts", () => {
  const r = toRecord({ orcid: ID, deprecatedId: null, raw: FULL_RECORD });
  assert.equal(r.name, "Ada B. Example");
  assert.equal(r.given, "Ada");
  assert.deepEqual(r.other_names, ["A. Example"], "repeats differing only in case are one");
  assert.equal(r.biography, "Works on examples.\n\nAnd on samples.");
  assert.deepEqual(r.keywords, ["examples", "samples"]);
  assert.deepEqual(r.links, [{ name: "Home page", url: "https://example.org/ada" }], "a link that is not an address is left out");
  assert.equal(r.identifiers[0].type, "Scopus Author ID");
  assert.deepEqual(r.counts, { works: 2, fundings: 1, peer_reviews: 3 });
  assert.equal(r.last_modified, "2026-11-14");
  assert.equal(r.deprecated_id, null);
  assert.deepEqual(r.sections.map(s => [s.kind, s.label, s.items.length]), [["employment", "Employment", 3], ["education", "Education", 1]]);
  // Ongoing first, then the most recently ended, then the undated
  assert.deepEqual(r.sections[0].items.map(a => a.organization.name), ["Example University", "Old Institute", "Undated Lab"]);
  assert.equal(r.sections[0].items[0].department, "Examples");
  assert.equal(r.sections[0].items[0].organization.id_source, "ROR");
  assert.equal(currentEmployer(r), "Example University");
});

test("the current employer is the organisation with most current posts, then the longest held", () => {
  const job = (name: string, start: string | null, end: string | null = null) => ({ organization: { name }, start, end });
  const rec = (items: ReturnType<typeof job>[]) => ({ sections: [{ kind: "employment", items }] }) as unknown as Parameters<typeof currentEmployer>[0];
  // ORCID lists the newest first: a council seat from 2024 above a chair held since 1980
  assert.equal(currentEmployer(rec([job("Town Council", "2024"), job("Visiting College", "2023"), job("Example University", "2023"), job("Example University", "2008"), job("Example University", "1980"), job("Old Institute", "1975", "1979")])), "Example University");
  assert.equal(currentEmployer(rec([job("New Lab", "2025-01"), job("Example University", "1999-09")])), "Example University", "one post each: the one held longest");
  assert.equal(currentEmployer(rec([job("Undated Lab", null), job("Example University", "2010")])), "Example University", "a dated post beats an undated one");
  assert.equal(currentEmployer(rec([job("Old Institute", "1975", "1979")])), null, "no current post");
});

test("a record that makes nothing public is still a record", () => {
  const raw = record(ID, { given: null, family: null });
  const r = toRecord({ orcid: ID, deprecatedId: null, raw });
  assert.equal(r.name, "Name not public");
  assert.equal(displayName(raw), null);
  assert.deepEqual(r.sections, []);
  assert.deepEqual(affiliationSections({}), []);
  assert.deepEqual(r.counts, { works: 0, fundings: 0, peer_reviews: 0 });
  assert.deepEqual(toRecord({ orcid: ID, deprecatedId: null, raw: {} }).counts, { works: 0, fundings: 0, peer_reviews: 0 }, "an empty reply does not throw");
});

test("the record a retired duplicate points to is read from ORCID's refusal", () => {
  // ORCID's wording: the record to use, then the one asked for
  const refusal = new OrcidError(301, `301 Moved Permanently: This account is deprecated. Please refer to account: https://orcid.org/0000-0002-1694-233X. ORCID https://orcid.org/${ID}`, 9007);
  assert.equal(primaryOf(refusal, ID), "0000-0002-1694-233X");
  assert.equal(primaryOf(new OrcidError(409, "The record is deprecated in favour of 0000-0002-1694-233X", null), ID), "0000-0002-1694-233X", "whatever status and number it comes with");
  // The iD asked for is not the answer, and a locked record names no other
  assert.equal(primaryOf(new OrcidError(301, `301 Moved Permanently: This account is deprecated. ORCID https://orcid.org/${ID}`, 9007), ID), null);
  assert.match(errorMessage(new OrcidError(301, "This account is deprecated.", 9007), `ORCID iD ${ID}`), /^ORCID will not show ORCID iD .*deprecated/);
  assert.equal(primaryOf(new OrcidError(409, "409 Conflict: The ORCID record is locked.", 9018), ID), null);
});

test("funding is listed the most recently begun first, each grant number once", () => {
  const raw = record(ID, {
    fundings: [
      fundingGroup({ code: 1, title: "Older", start: "2006-04-01", end: "2007-03-31", grants: [["0536999", "https://example.gov/award/0536999"], ["0536999"]] }),
      fundingGroup({ code: 2, title: "Undated", type: "award" }),
      fundingGroup({ code: 3, title: "Newer", start: "2019", type: "salary-award" }),
    ],
  });
  const f = fundingsOf(raw);
  assert.deepEqual(f.map(x => x.title), ["Newer", "Older", "Undated"]);
  assert.deepEqual(f[1].grant_numbers, [{ value: "0536999", url: "https://example.gov/award/0536999" }]);
  assert.equal(f[1].funder?.name, "Example Science Foundation");
  assert.equal(f[1].funder?.city, null, "a placeholder city is dropped");
  assert.equal(f[1].type_label, "Grant");
  assert.equal(f[1].source, "Example Funder Wizard");
  assert.deepEqual(fundingsOf({}), []);
});

// ---------- Works ----------

const BIBTEX = `@article{Example_2012, title={{ORCID}: a system to uniquely identify researchers}, volume={25}, number={4},
  journal={Learned Publishing}, publisher={Wiley}, author={Garc{\\'i}a, Ada and M{\\"u}ller, Ben and others}, editor = "Sample, Cy",
  year=2012, pages={259--264}, abstract={An abstract in the citation.} }`;

test("LaTeX in a citation becomes plain text", () => {
  assert.equal(untex("Garc{\\'i}a"), "García");
  assert.equal(untex('M{\\"u}ller'), "Müller");
  assert.equal(untex("\\'{e}cole"), "école");
  assert.equal(untex("Fran\\c{c}ois"), "François");
  assert.equal(untex("\\v{S}imon"), "Šimon");
  assert.equal(untex("Stra{\\ss}e"), "Straße");
  assert.equal(untex("{DNA} repair \\& {RNA}"), "DNA repair & RNA");
  assert.equal(untex("10--20"), "10–20");
  assert.equal(untex("\\textit{Nature}~521"), "Nature 521");
});

test("a BibTeX citation gives its fields, braced, quoted or bare", () => {
  const f = bibtexFields(BIBTEX);
  assert.equal(f.title, "ORCID: a system to uniquely identify researchers");
  assert.equal(f.volume, "25");
  assert.equal(f.number, "4");
  assert.equal(f.journal, "Learned Publishing");
  assert.equal(f.year, "2012");
  assert.equal(f.pages, "259–264");
  assert.equal(f.editor, "Sample, Cy");
  assert.equal(f.author, "García, Ada and Müller, Ben and others");
  assert.deepEqual(bibtexNames(f.author), ["Ada García", "Ben Müller"]);
  assert.deepEqual(bibtexNames("Haak, Jr., Laurel AND Martin Fenner"), ["Laurel Haak Jr.", "Martin Fenner"]);
  assert.deepEqual(bibtexFields("Haak LL (2012) ORCID. Learned Publishing 25:259."), {}, "a citation that is not BibTeX gives nothing");
  assert.deepEqual(bibtexFields("@article{broken, title={unclosed"), {});
});

test("a summary gives what a list needs; the full work adds contributors and an abstract", () => {
  const spec = { code: 11, title: "A <i>marked-up</i> title", doi: "10.1234/Example.11", date: "2012-10", ids: [["pmid", "123456"], ["issn", "0953-1513", "part-of"]] as [string, string, string?][], source: "Crossref" };
  const summary = toWork(workSummary(spec), false, 2)!;
  assert.equal(summary.put_code, "11");
  assert.equal(summary.title, "A marked-up title");
  assert.equal(summary.type_label, "Journal article");
  assert.equal(summary.year, 2012);
  assert.equal(summary.date, "2012-10");
  assert.equal(summary.container, "Journal of Examples");
  assert.equal(summary.doi, "10.1234/Example.11");
  assert.equal(summary.url, "https://doi.org/10.1234/Example.11");
  assert.equal(summary.source, "Crossref");
  assert.equal(summary.versions, 2);
  assert.equal(summary.detailed, false);
  assert.deepEqual(summary.contributors, []);
  assert.equal(summary.contributors_from, null);
  assert.equal(summary.abstract, null);
  assert.deepEqual(summary.ids.map(i => [i.type, i.label, i.relationship]), [["doi", "DOI", "self"], ["pmid", "PubMed", "self"], ["issn", "ISSN", "part-of"]]);
  assert.deepEqual(summary.full_text, { url: "https://libkey.io/10.1234/Example.11", via: "LibKey" });

  const full = toWork(fullWork({ ...spec, contributors: [["Ada Example", "author", ID], ["Cy Sample", "editor"], "Ben Sample"], abstract: "<p>What it found.</p>", bibtex: BIBTEX }).work, true)!;
  assert.deepEqual(full.contributors, [{ name: "Ada Example", orcid: ID, role: "author" }, { name: "Cy Sample", orcid: null, role: "editor" }, { name: "Ben Sample", orcid: null, role: null }]);
  assert.equal(full.contributors_from, "record");
  assert.equal(full.abstract, "What it found.");
  // ORCID has no fields for these: they come from the citation
  assert.deepEqual([full.volume, full.issue, full.pages, full.publisher], ["25", "4", "259-264", "Wiley"]);
  assert.equal(toWork({}, true), null, "nothing without a put-code");
});

test("when a full work names no contributors, the citation's authors are used and marked as such", () => {
  const full = toWork(fullWork({ code: 12, journal: null, bibtex: BIBTEX }).work, true)!;
  assert.deepEqual(full.contributors.map(c => [c.name, c.role]), [["Ada García", "author"], ["Ben Müller", "author"], ["Cy Sample", "editor"]]);
  assert.equal(full.contributors_from, "citation");
  assert.equal(full.container, "Learned Publishing", "the journal too, when the record has none");
  assert.equal(full.abstract, "An abstract in the citation.");
  const bare = toWork(fullWork({ code: 13 }).work, true)!;
  assert.equal(bare.contributor_count, 0);
  assert.equal(bare.contributors_from, null);
});

test("a work's own DOI is preferred to the DOI of what it is part of", () => {
  const chapter = toWork(workSummary({ code: 14, doi: null, type: "book-chapter", ids: [["doi", "10.1234/book", "part-of"], ["doi", "10.1234/book.ch3", "self"], ["isbn", "9780000000002", "part-of"]] }), false)!;
  assert.equal(chapter.doi, "10.1234/book.ch3");
  const onlyBook = toWork(workSummary({ code: 15, doi: null, ids: [["doi", "10.1234/book", "part-of"]] }), false)!;
  assert.equal(onlyBook.doi, "10.1234/book", "better than none");
  const noDoi = toWork(workSummary({ code: 16, doi: null, url: "https://example.org/report.pdf", type: "report", date: null, journal: null }), false)!;
  assert.deepEqual([noDoi.doi, noDoi.url, noDoi.year, noDoi.date, noDoi.container], [null, "https://example.org/report.pdf", null, null, null]);
  assert.equal(noDoi.full_text, null, "LibKey needs a DOI");
  // A subtitle is kept, unless it only repeats the journal's name, as some sources fill it
  assert.equal(toWork(workSummary({ code: 17, subtitle: "A second look" }), false)!.subtitle, "A second look");
  assert.equal(toWork(workSummary({ code: 18, subtitle: "journal of examples" }), false)!.subtitle, null);
  assert.equal(typeLabel("data-set"), "Dataset");
  assert.equal(typeLabel("some-new_kind"), "Some new kind");
});

test("each group of summaries is one work: the version the person prefers", () => {
  const raw = record(ID, {
    works: [
      workGroup(workSummary({ code: 21, title: "From Crossref", source: "Crossref", displayIndex: "0" }), workSummary({ code: 22, title: "As the author wrote it", displayIndex: "2" })),
      workGroup(workSummary({ code: 23, title: "Alone" })),
      { "external-ids": { "external-id": [] }, "work-summary": [] },
    ],
  });
  const works = summaryWorks(raw);
  assert.deepEqual(works.map(w => [w.put_code, w.title, w.versions]), [["22", "As the author wrote it", 2], ["23", "Alone", 1]]);
  assert.deepEqual(summaryWorks({}), []);
});

const LIST: WorkRecord[] = [
  toWork(workSummary({ code: 1, title: "beta", date: "2020-05", type: "journal-article" }), false)!,
  toWork(workSummary({ code: 2, title: "Alpha", date: null, type: "preprint" }), false)!,
  toWork(workSummary({ code: 3, title: "Gamma", date: "2023", type: "journal-article" }), false)!,
  toWork(workSummary({ code: 4, title: "delta", date: "2018-01-02", type: "book-chapter" }), false)!,
];
const codes = (works: WorkRecord[]): string => works.map(w => w.put_code).join("");

test("works sort by date either way with the undated last, by title, and by type", () => {
  assert.equal(codes(sortWorks(LIST, "newest")), "3142");
  assert.equal(codes(sortWorks(LIST, "oldest")), "4132");
  assert.equal(codes(sortWorks(LIST, "title")), "2143");
  assert.equal(codes(sortWorks(LIST, "type")), "4312", "Book chapter, Journal article (newest first), Preprint");
  assert.equal(codes(LIST), "1234", "the list given is not reordered");
});

test("works filter by type and by years, and a work with no date is in no range", () => {
  assert.equal(codes(filterWorks(LIST, {})), "1234");
  assert.equal(codes(filterWorks(LIST, { work_type: "journal-article" })), "13");
  assert.equal(codes(filterWorks(LIST, { year_from: 2020 })), "13");
  assert.equal(codes(filterWorks(LIST, { year_to: 2020 })), "14");
  assert.equal(codes(filterWorks(LIST, { year_from: 2019, year_to: 2021, work_type: "journal-article" })), "1");
  assert.deepEqual(filterWords({ work_type: "book-chapter", year_from: 2019, year_to: 2021 }), ["Book chapter", "2019–2021"]);
  assert.deepEqual(filterWords({ year_from: 2020, year_to: 2020 }), ["2020"]);
  assert.deepEqual(filterWords({ year_from: 2020 }), ["2020 or later"]);
  assert.deepEqual(filterWords({ year_to: 2020 }), ["2020 or earlier"]);
  assert.deepEqual(filterWords({}), []);
});

test("counts by type, the span of years and pages", () => {
  assert.deepEqual(typeCounts(LIST), [
    { type: "journal-article", label: "Journal article", count: 2 },
    { type: "book-chapter", label: "Book chapter", count: 1 },
    { type: "preprint", label: "Preprint", count: 1 },
  ]);
  assert.deepEqual(yearSpan(LIST), { first: 2018, last: 2023 });
  assert.equal(yearSpan([LIST[1]]), null);
  assert.deepEqual(pageOf([1, 2, 3, 4, 5], 0, 2), { items: [1, 2], page: { offset: 0, count: 2, rows: 2, total: 5, next: 2 } });
  assert.deepEqual(pageOf([1, 2, 3, 4, 5], 4, 2), { items: [5], page: { offset: 4, count: 1, rows: 2, total: 5, next: null } });
  assert.deepEqual(pageOf([1, 2], 10, 2).page, { offset: 10, count: 0, rows: 2, total: 2, next: null });
});

test("a long abstract is cut for a list and left whole in the record", () => {
  const long = toWork(fullWork({ code: 31, abstract: "word ".repeat(400) }).work, true)!;
  const listed = forList(long);
  assert.equal(listed.abstract_truncated, true);
  assert.ok(listed.abstract!.length <= 601 && listed.abstract!.endsWith("…"));
  assert.equal(long.abstract_truncated, false);
  assert.equal(long.abstract!.length, 1999);
  const short = toWork(fullWork({ code: 32, abstract: "Short." }).work, true)!;
  assert.equal(forList(short), short);
});

// ---------- Exports ----------

test("a name as written is split into family and given, particles kept with the family", () => {
  assert.deepEqual(splitName("Laurel L. Haak"), { family: "Haak", given: "Laurel L." });
  assert.deepEqual(splitName("Haak, Laurel L."), { family: "Haak", given: "Laurel L." });
  assert.deepEqual(splitName("Ludwig van Beethoven"), { family: "van Beethoven", given: "Ludwig" });
  assert.deepEqual(splitName("Maria de la Cruz"), { family: "de la Cruz", given: "Maria" });
  assert.deepEqual(splitName("Plato"), { family: "Plato", given: "" });
  assert.deepEqual(splitName("Van Morrison"), { family: "Morrison", given: "Van" }, "a first word is a given name whatever it is");
  assert.equal(surnameFirst("Ludwig van Beethoven"), "van Beethoven, Ludwig");
  assert.equal(surnameFirst("Plato"), "Plato");
});

test("initials last, suffixes and groups are told apart from a first and last name", () => {
  const cases: [string, string, string][] = [
    // as written, for RIS, for BibTeX
    ["Groth P", "Groth, P", "Groth, P"],
    ["Groth P.-T.", "Groth, P.-T.", "Groth, P.-T."],
    ["van der Berg JA", "van der Berg, JA", "van der Berg, JA"],
    ["J. K. LEE", "LEE, J. K.", "LEE, J. K."],
    ["Martin FENNER", "FENNER, Martin", "FENNER, Martin"],
    ["Washington R. De Carvalho", "De Carvalho, Washington R.", "De Carvalho, Washington R."],
    ["Chun-Kai (Karl) Huang", "Huang, Chun-Kai (Karl)", "Huang, Chun-Kai (Karl)"],
    ["Clifford Jack Jr.", "Jack, Clifford, Jr.", "Jack, Jr., Clifford"],
    ["Jack, Clifford, Jr.", "Jack, Clifford, Jr.", "Jack, Jr., Clifford"],
    ["Jack, Jr., Clifford", "Jack, Clifford, Jr.", "Jack, Jr., Clifford"],
    ["ORCID", "ORCID", "ORCID"],
    ["Impactstory team", "Impactstory team", "{Impactstory team}"],
    ["Health and Safety Group", "Health and Safety Group", "{Health and Safety Group}"],
    ["Declaration on Open Science", "Declaration on Open Science", "{Declaration on Open Science}"],
    ["R&D Lab", "R&D Lab", "{R\\&D Lab}"],
  ];
  for (const [name, ris, bibtex] of cases) {
    assert.equal(surnameFirst(name), ris, name);
    assert.equal(bibtexName(name, texEscape), bibtex, name);
  }
  assert.equal(bibtexName("et al.", texEscape), "others");
});

test("capitals are initials or a family name, and a capital does not make a particle of a name", () => {
  const cases: [string, string][] = [
    // Initials, as PubMed writes them
    ["Haak LL", "Haak, LL"], ["Wolfe LA", "Wolfe, LA"], ["Horst MA", "Horst, MA"], ["Kneyber MCJ", "Kneyber, MCJ"], ["Sartre J-P", "Sartre, J-P"],
    ["Hari Prasad H R", "Hari Prasad, H R"], ["Vivek R. S.", "Vivek, R. S."],
    // A family name in capitals
    ["Ilhak LEE", "LEE, Ilhak"], ["Dae Kyun KIM", "KIM, Dae Kyun"], ["Youn-suck KOH", "KOH, Youn-suck"], ["WEN-YU HU", "HU, WEN-YU"], ["CHIN-HUNG SUN", "SUN, CHIN-HUNG"],
    ["SMITH J", "SMITH, J"],
    // Particles in capitals
    ["Miriam Di Nunzio", "Di Nunzio, Miriam"], ["Toon Van Gorp", "Van Gorp, Toon"], ["Aziza Al Rawahi", "Al Rawahi, Aziza"],
    // Names that only look like particles
    ["Pham Van Quyet", "Quyet, Pham Van"], ["Hung Van Nguyen", "Nguyen, Hung Van"], ["Dong Bin Lee", "Lee, Dong Bin"], ["Jong Do Seo", "Seo, Jong Do"],
    ["Talha bin Sarwar", "bin Sarwar, Talha"],
    // Two family names joined
    ["José Ortega y Gasset", "Ortega y Gasset, José"], ["Ana Mara de Oliveira e Silva", "de Oliveira e Silva, Ana Mara"], ["Ralph E Horne", "Horne, Ralph E"],
    // People, not groups
    ["Jan in 't Veld", "Veld, Jan in 't"], ["Phan The Duy", "Duy, Phan The"],
    // Groups
    ["on behalf of the COACT group", "on behalf of the COACT group"], ["Undiagnosed Diseases Network", "Undiagnosed Diseases Network"],
  ];
  for (const [name, ris] of cases) assert.equal(surnameFirst(name), ris, name);
  assert.equal(givenFirst("LEE, Ilhak"), "Ilhak LEE");
  assert.equal(givenFirst("Nguyen, Hung Van"), "Hung Van Nguyen");
});

test("a citation's names are turned round only when the family name can be told apart again", () => {
  assert.equal(givenFirst("Haak, Laurel L."), "Laurel L. Haak");
  assert.equal(givenFirst("van Beethoven, Ludwig"), "Ludwig van Beethoven");
  assert.equal(givenFirst("García Lorca, Federico"), "García Lorca, Federico");
  assert.equal(givenFirst("LI, Wei"), "LI, Wei");
  assert.equal(givenFirst("Laurel Haak"), "Laurel Haak");
});

test("groups and editors reach a file whole and under the right tag", () => {
  const typed = (type: string, contributors: ([string, string] | string)[]) => toWork(fullWork({ code: 1, type, date: "2020", contributors }).work, true)!;
  const report = typed("report", ["Impactstory team", "Groth P", "et al."]);
  assert.deepEqual([...toRis([report]).matchAll(/^AU {2}- (.*)$/gm)].map(m => m[1]), ["Impactstory team", "Groth, P"]);
  assert.ok(toBibtex([report]).includes("  author = {{Impactstory team} and Groth, P and others},"));
  // In a book, A2 would be the series editor
  assert.match(toRis([typed("edited-book", [["Al Jones", "editor"]])]), /^TY {2}- EDBOOK\n.*\nAU {2}- Jones, Al$/m);
  assert.match(toRis([typed("book", ["Ada Example", ["Al Jones", "editor"]])]), /^A3 {2}- Jones, Al$/m);
  assert.match(toRis([typed("book-chapter", ["Ada Example", ["Al Jones", "editor"]])]), /^A2 {2}- Jones, Al$/m);
});

const ARTICLE = toWork(fullWork({
  code: 41, title: "ORCID: a system to uniquely identify researchers", doi: "10.1087/20120404", date: "2012-10-01", journal: "Learned Publishing",
  contributors: ["Laurel L. Haak", ["Martin Fenner", "author"], ["Ed Pentz", "editor"]], abstract: "Line one.\n\nLine two.", ids: [["issn", "0953-1513", "part-of"], ["pmid", "123456"]],
  bibtex: "@article{x, volume={25}, number={4}, pages={259--264}, publisher={Wiley}}",
}).work, true)!;

test("RIS carries every field a reference manager reads, one value to a line", () => {
  assert.equal(toRis([ARTICLE]), [
    "TY  - JOUR",
    "TI  - ORCID: a system to uniquely identify researchers",
    "AU  - Haak, Laurel L.",
    "AU  - Fenner, Martin",
    "A2  - Pentz, Ed",
    "PY  - 2012",
    "DA  - 2012/10/01/",
    "JO  - Learned Publishing",
    "T2  - Learned Publishing",
    "VL  - 25",
    "IS  - 4",
    "SP  - 259",
    "EP  - 264",
    "PB  - Wiley",
    "SN  - 0953-1513",
    "AB  - Line one. Line two.",
    "DO  - 10.1087/20120404",
    "UR  - https://doi.org/10.1087/20120404",
    "AN  - 123456",
    "ER  - ",
  ].join("\n"));
  assert.ok(!toRis([ARTICLE], false).includes("AB  -"));
});

test("RIS types follow ORCID's, and an unknown type says what it is", () => {
  const typed = (type: string) => toRis([toWork(workSummary({ code: 1, type, date: "2020", journal: "A Book" }), false)!]);
  assert.match(typed("book-chapter"), /^TY  - CHAP\n[\s\S]*T2  - A Book/);
  assert.ok(!typed("book-chapter").includes("JO  -"));
  assert.match(typed("data-set"), /^TY  - DATA/);
  assert.match(typed("dissertation-thesis"), /^TY  - THES/);
  assert.match(typed("preprint"), /^TY  - UNPB[\s\S]*M3  - Preprint/);
  assert.match(typed("lecture-speech"), /^TY  - GEN[\s\S]*M3  - Lecture or speech/);
  assert.match(typed("journal-article"), /DA  - 2020\/\/\//);
});

test("BibTeX is written from the work's fields, with a readable key", () => {
  assert.equal(toBibtex([ARTICLE]), [
    "@article{Haak2012Orcid,",
    "  title = {{ORCID}: a system to uniquely identify researchers},",
    "  author = {Haak, Laurel L. and Fenner, Martin},",
    "  editor = {Pentz, Ed},",
    "  year = {2012},",
    "  month = {10},",
    "  journal = {Learned Publishing},",
    "  volume = {25},",
    "  number = {4},",
    "  pages = {259--264},",
    "  publisher = {Wiley},",
    "  issn = {0953-1513},",
    "  doi = {10.1087/20120404},",
    "  url = {https://doi.org/10.1087/20120404},",
    "  abstract = {Line one.\n\nLine two.},",
    "}",
  ].join("\n"));
  const thesis = toBibtex([toWork(fullWork({ code: 2, type: "dissertation-thesis", journal: null, date: "2009", bibtex: "@phdthesis{t, school={Example University}}" }).work, true)!]);
  assert.match(thesis, /^@phdthesis\{Anon2009Example,[\s\S]*school = \{Example University\}/);
  const talk = toBibtex([toWork(workSummary({ code: 3, type: "lecture-speech", journal: "A Conference", date: null }), false)!]);
  assert.match(talk, /^@misc\{AnonndExample,[\s\S]*howpublished = \{A Conference\}[\s\S]*note = \{Lecture or speech\}/);
});

test("BibTeX text is escaped, accents become commands and acronyms keep their capitals", () => {
  assert.equal(texEscape("50% of R&D_costs #1 {x}"), "50\\% of R\\&D\\_costs \\#1 \\{x\\}");
  assert.equal(texEscape("García Müller Šimon François"), "Garc{\\'\\i}a M{\\\"u}ller {\\v{S}}imon Fran{\\c{c}}ois");
  assert.equal(texEscape("Straße – “quoted”"), "Stra{\\ss}e -- ``quoted''");
  assert.equal(protectCase("DNA repair in mRNA and COVID-19 on an iPhone"), "{DNA} repair in {mRNA} and {COVID-19} on an {iPhone}");
  assert.equal(protectCase("A plain Title"), "A plain Title");
  assert.equal(asciiWord("Gödel-Łoś ß"), "GodelLosss");
});

test("BibTeX keys are unique in the file and against keys already in use", () => {
  const w = (name: string | null, year: number | null, title: string) => ({ contributors: name ? [{ name, orcid: null, role: null }] : [], year, title });
  assert.equal(baseKey(w("Laurel L. Haak", 2012, "The ORCID system")), "Haak2012Orcid");
  assert.equal(baseKey(w("José García Márquez", 2020, "On a: thing")), "Marquez2020Thing");
  assert.equal(baseKey(w("Ludwig van Beethoven", 1808, "5th symphony")), "Beethoven18085th");
  assert.equal(baseKey(w(null, null, "")), "Anonnd");
  const same = [w("A Haak", 2012, "Orcid one"), w("B Haak", 2012, "ORCID two"), w("C Haak", 2012, "Orcid three")];
  assert.deepEqual(bibtexKeys(same), ["Haak2012Orcid", "Haak2012Orcida", "Haak2012Orcidb"]);
  assert.deepEqual(bibtexKeys(same.slice(0, 2), ["haak2012orcid", " Haak2012Orcida "]), ["Haak2012Orcidb", "Haak2012Orcidc"]);
});

test("an export holds each work once: by put-code, or by DOI under two put-codes", () => {
  const a = toWork(workSummary({ code: 1, doi: "10.1234/A" }), false)!;
  const sameDoi = toWork(workSummary({ code: 2, doi: "10.1234/a" }), false)!;
  const noDoi = toWork(workSummary({ code: 3, doi: null }), false)!;
  const { works, removed } = dedupe([a, sameDoi, noDoi, a, noDoi]);
  assert.equal(codes(works), "13");
  assert.equal(removed, 3);
});

// ---------- Failures ----------

test("ORCID's refusals are read: the message, its number, and a query it could not parse", () => {
  const notFound = readFailure(JSON.stringify({ "developer-message": "404 Not Found: The resource was not found. Full validation error: ORCID iD 0000-0002-1825-0098 not found", "user-message": "The resource was not found.", "error-code": 9016 }), "Not Found");
  assert.equal(notFound.code, 9016);
  assert.equal(notFound.syntax, null);
  assert.match(notFound.detail, /ORCID iD 0000-0002-1825-0098 not found/);

  const solr = readFailure(JSON.stringify({ "developer-message": "org.apache.solr.search.SyntaxError: Cannot parse 'family-name:(': Encountered \"<EOF>\" at line 1, column 13.\nWas expecting one of: <NOT> ..." }), "Internal Server Error");
  assert.equal(solr.syntax, "Cannot parse 'family-name:(': Encountered \"<EOF>\" at line 1, column 13");
  assert.equal(readFailure(JSON.stringify({ "developer-message": 'undefined field "nosuchfield"' }), "").syntax, "there is no field called nosuchfield");

  assert.equal(readFailure(JSON.stringify({ "developer-message": "Something went wrong here Full validation error: Something went wrong here" }), "").detail, "Something went wrong here");
  assert.equal(readFailure("<html>Bad Gateway</html>", "Bad Gateway").detail, "<html>Bad Gateway</html>");
  assert.equal(readFailure("", "Service Unavailable").detail, "Service Unavailable");
  assert.equal(readFailure("", "").detail, "no reason given");
  assert.ok(readFailure("x".repeat(900), "").detail.length <= 401);
});

test("a failure is put in words the reader can act on", () => {
  assert.equal(errorMessage(new OrcidError(404, "not found", 9016), `ORCID iD ${ID}`), `ORCID has no record of ORCID iD ${ID}.`);
  assert.match(errorMessage(new OrcidError(409, "The ORCID record is locked.", 9018), `ORCID iD ${ID}`), /ORCID will not show ORCID iD .*locked/);
  assert.match(errorMessage(new OrcidError(400, "rows must not exceed 1000")), /could not use this request: rows must not exceed 1000/);
  assert.match(errorMessage(new OrcidError(429, "")), /day's allowance.*ORCID_CLIENT_ID/);
  assert.match(errorMessage(new OrcidError(503, "")), /not answering at the moment \(HTTP 503\)/);
  assert.match(errorMessage(new QueryError("Cannot parse 'a:('")), /could not read the query: Cannot parse 'a:\('\..*Solr syntax/);
  assert.equal(errorMessage(new InputError("That is not an iD.")), "That is not an iD.");
  assert.match(errorMessage(Object.assign(new Error("timed out"), { name: "TimeoutError" })), /did not answer within 60 seconds/);
  assert.equal(errorMessage(new Error("boom")), "Error: boom");
});

test("a retry waits as long as it is asked to, or twice as long each time, up to a limit", () => {
  const before = { ...throttle };
  try {
    Object.assign(throttle, { scale: 1, backoffMs: 1000, maxWaitMs: 20_000 });
    assert.equal(retryWait(0, null), 1000);
    assert.equal(retryWait(2, null), 4000);
    assert.equal(retryWait(0, "3"), 3000);
    assert.equal(retryWait(0, "600"), 20_000);
    assert.equal(retryWait(1, "soon"), 2000);
    throttle.scale = 0;
    assert.equal(retryWait(3, "9"), 0);
  } finally {
    Object.assign(throttle, before);
  }
});

test("the startup log says what the credentials mean, and never what they are", () => {
  assert.match(describeCredentials({}), /none are needed/);
  const set = describeCredentials({ ORCID_CLIENT_ID: "APP-EXAMPLE", ORCID_CLIENT_SECRET: "s3cret-value" });
  assert.match(set, /100,000 reads a day/);
  assert.ok(!set.includes("APP-EXAMPLE") && !set.includes("s3cret-value"));
  assert.match(describeCredentials({ ORCID_CLIENT_ID: "APP-EXAMPLE" }), /only ORCID_CLIENT_ID is set/);
  assert.match(describeCredentials({ ORCID_CLIENT_SECRET: "x", ORCID_CLIENT_ID: "  " }), /only ORCID_CLIENT_SECRET is set/);
});

// ---------- What the views show ----------

test("dates, places and sources are worded for a card", () => {
  assert.equal(monthYear("2019-08-01"), "Aug 2019");
  assert.equal(monthYear("2019"), "2019");
  assert.equal(monthYear(null), "");
  assert.equal(period("2019-08", null), "Aug 2019 – present");
  assert.equal(period("2015", "2019-06"), "2015 – Jun 2019");
  assert.equal(period(null, "2019"), "until 2019");
  assert.equal(period("2019", "2019"), "2019");
  assert.equal(period(null, null), "");
  assert.equal(pageRange({ offset: 25, count: 25, rows: 25, total: 1234, next: 50 }), "26–50 of 1,234");
  assert.equal(sourceText(ARTICLE), "Learned Publishing 25(4): 259-264");
  assert.equal(sourceText({ container: "A Book", volume: null, issue: null, pages: null }), "A Book");
  assert.equal(contributorsText(ARTICLE), "Laurel L. Haak, Martin Fenner");
  const many = { contributors: ["A", "B", "C", "D", "E"].map(name => ({ name, orcid: null, role: null })) };
  assert.equal(contributorsText(many), "A, B, C, D, et al.");
  assert.equal(contributorsText({ contributors: [{ name: "Ed Pentz", orcid: null, role: "editor" }] }), "Ed Pentz (ed.)");
  assert.equal(contributorsText({ contributors: [] }), null);
  // Names written family-first are set apart by semicolons
  const familyFirst = { contributors: ["Fenner, M.", "Haak, L.L.", "Ruiz, S."].map(name => ({ name, orcid: null, role: null })) };
  assert.equal(contributorsText(familyFirst), "Fenner, M.; Haak, L.L.; Ruiz, S.");
  assert.equal(contributorsText(familyFirst, 2), "Fenner, M.; Haak, L.L.; et al.");
  assert.equal(joinNames(["Ada Example", "Ben Sample"]), "Ada Example, Ben Sample");
  assert.equal(joinNames(["Fenner, M.", "Laurel Haak"]), "Fenner, M.; Laurel Haak");
});

test("a folded view says what was asked for and what came back", () => {
  const page = (offset: number, count: number, total: number, next: number | null) => ({ offset, count, rows: 25, total, next });
  const search = (over: Partial<SearchOutput>): SearchOutput => ({ query: "Ada Example", search_type: "name", affiliation: null, solr_query: "", page: page(0, 25, 1234, 25), capped: false, people: [], ...over });
  assert.deepEqual(summarize("orcid_search", search({})), { title: "Search: Ada Example", facts: ["1,234 researchers", "showing 1–25"], alerts: [] });
  assert.deepEqual(summarize("orcid_search", search({ affiliation: "Example University", page: page(0, 1, 1, null) })), { title: "Search: Ada Example at Example University", facts: ["1 researcher"], alerts: [] });
  assert.deepEqual(summarize("orcid_search", search({ search_type: "affiliation", query: "Example University", page: page(0, 0, 0, null) })), { title: "People at: Example University", facts: [], alerts: [{ tone: "warn", text: "Nothing found" }] });
  assert.equal(shownRange(page(0, 3, 3, null)), null);
  assert.equal(shownRange(page(50, 25, 80, 75)), "showing 51–75");

  const profile = toRecord({ orcid: ID, deprecatedId: "0000-0002-1694-233X", raw: FULL_RECORD });
  assert.deepEqual(summarize("orcid_read_record", profile), { title: "Ada B. Example", facts: [ID, "Example University", "2 works"], alerts: [{ tone: "warn", text: "Retired iD followed" }] });
  const bare: RecordOutput = toRecord({ orcid: ID, deprecatedId: null, raw: record(ID) });
  assert.deepEqual(summarize("orcid_read_record", bare), { title: "Ada Example", facts: [ID], alerts: [] });

  const works = (over: Partial<WorksOutput>): WorksOutput => ({ orcid: ID, url: "", name: "Ada Example", page: page(0, 25, 227, 25), total_all: 227, sort: "newest", filters: [], types: [], years: null, works: [], deprecated_id: null, ...over });
  assert.deepEqual(summarize("orcid_read_works", works({})), { title: "Works: Ada Example", facts: ["227 works", "showing 1–25"], alerts: [] });
  assert.deepEqual(summarize("orcid_read_works", works({ filters: ["Preprint", "2020 or later"], page: page(0, 4, 4, null) })), { title: "Works: Ada Example", facts: ["4 of 227 works", "Preprint, 2020 or later"], alerts: [] });
  assert.deepEqual(summarize("orcid_read_works", works({ filters: ["Preprint"], page: page(0, 0, 0, null) })).alerts, [{ tone: "warn", text: "Nothing found" }]);
  assert.deepEqual(summarize("orcid_read_works", works({ name: null, total_all: 0, page: page(0, 0, 0, null) })), { title: `Works: ${ID}`, facts: [], alerts: [{ tone: "warn", text: "No public works" }] });

  const funding: FundingListOutput = { orcid: ID, url: "", name: "Ada Example", total: 1, fundings: [], deprecated_id: null };
  assert.deepEqual(summarize("orcid_read_funding", funding), { title: "Funding: Ada Example", facts: ["1 item"], alerts: [] });
  assert.deepEqual(summarize("orcid_read_funding", { ...funding, total: 0 }).alerts, [{ tone: "warn", text: "No public funding" }]);

  const file: ExportOutput = { format: "bibtex", filename: "", mime_type: "", content: "", records: 12, abstracts: true, duplicates_removed: 0, not_found: ["9"], orcid: ID, exported_at: "" };
  assert.deepEqual(summarize("orcid_export_bibtex", file), { title: "BibTeX export", facts: ["12 records", ID], alerts: [{ tone: "warn", text: "1 not found" }] });
  assert.deepEqual(summarize("orcid_export_ris", { ...file, format: "ris", records: 0, not_found: [] }), { title: "RIS export", facts: [], alerts: [{ tone: "warn", text: "Nothing to export" }] });
  assert.deepEqual(summarize("something_else", {}), { title: "something_else", facts: [], alerts: [] });
});

// ---------- Finding experts on a topic ----------

test("a topic term: a phrase stays a phrase, one word may end in *, the rest is escaped", () => {
  assert.equal(topicTerm("scoping review"), '"scoping review"');
  assert.equal(topicTerm('  "scoping   review" '), '"scoping review"', "quotes the person typed are not doubled");
  assert.equal(topicTerm("librar*"), "librar*");
  assert.equal(topicTerm("li*"), "li\\*", "a stem shorter than three letters would match too much, so the * is literal");
  assert.equal(topicTerm("C++"), "C\\+\\+");
  assert.equal(topicTerm("NOT"), "not", "an operator typed as a topic is a word");
  assert.equal(topicTerm("   "), null);
});

test("an ISSN is read with or without its hyphen and checked; a wrong check digit is refused", () => {
  assert.equal(readIssn("2046-4053"), "2046-4053");
  assert.equal(readIssn("20464053"), "2046-4053");
  assert.equal(readIssn("issn:1471-2288"), "1471-2288");
  assert.equal(readIssn("2434-561x"), "2434-561X");
  assert.equal(readIssn("2046-4054"), null);
  assert.equal(readIssn("Systematic Reviews"), null);
});

test("a date is a year, a month or a day in the past", () => {
  const today = new Date("2026-12-20T12:00:00Z");
  assert.equal(readDay("2025", today), "2025-01-01");
  assert.equal(readDay("2025-06", today), "2025-06-01");
  assert.equal(readDay("2025-06-30", today), "2025-06-30");
  assert.equal(readDay("2025-02-30", today), null);
  assert.equal(readDay("2025-13", today), null);
  assert.equal(readDay("2027", today), null, "a future date would match nothing");
  assert.equal(readDay("last year", today), null);
});

const expertInput = (over: Partial<ExpertQueryInput> = {}): ExpertQueryInput => ({ topic: "scoping review", search_in: ["titles", "keywords", "biography", "funding"], institution_when: "current", ...over });
const built = (over: Partial<ExpertQueryInput> = {}) => {
  const b = buildExpertQuery(expertInput(over), new Date("2026-12-20T12:00:00Z"));
  if (b.problem !== null) throw new Error(b.problem);
  return b;
};
const problem = (over: Partial<ExpertQueryInput>): string => {
  const b = buildExpertQuery(expertInput(over), new Date("2026-12-20T12:00:00Z"));
  assert.notEqual(b.problem, null, "expected a refusal");
  return b.problem as string;
};

test("a topic is looked for in each chosen part of the record, its synonyms with it", () => {
  assert.equal(built().solr, '(work-titles:("scoping review") OR keyword:("scoping review") OR biography:("scoping review") OR funding-titles:("scoping review"))');
  assert.equal(built({ search_in: ["titles"], synonyms: ["evidence synthesis", "librar*"] }).solr, '(work-titles:("scoping review" OR "evidence synthesis" OR librar*))');
  assert.equal(built({ search_in: ["titles", "titles"] }).solr, '(work-titles:("scoping review"))', "a part named twice is searched once");
  assert.deepEqual(built().filters, []);
});

test("also_require adds terms that must match too, each in the same parts", () => {
  assert.equal(
    built({ search_in: ["titles", "keywords"], also_require: ["librar*"] }).solr,
    '(work-titles:("scoping review") OR keyword:("scoping review")) AND (work-titles:(librar*) OR keyword:(librar*))',
  );
});

test("an institution by name is current, past or any; by ROR it is any time, and the reply says so", () => {
  const title = '(work-titles:("scoping review"))';
  const t = { search_in: ["titles"] as ExpertQueryInput["search_in"] };
  assert.equal(built({ ...t, institution: "Northwestern University" }).solr, `${title} AND current-institution-affiliation-name:"Northwestern University"`);
  assert.deepEqual(built({ ...t, institution: "Northwestern University" }).filters, ["currently at Northwestern University"]);
  assert.equal(built({ ...t, institution: "Northwestern University", institution_when: "past" }).solr, `${title} AND past-institution-affiliation-name:"Northwestern University"`);
  assert.equal(built({ ...t, institution: "Northwestern University", institution_when: "any" }).solr, `${title} AND affiliation-org-name:"Northwestern University"`);
  const byRor = built({ ...t, institution: "https://ror.org/000e0be47" });
  assert.equal(byRor.solr, `${title} AND ror-org-id:"https://ror.org/000e0be47"`);
  assert.match(byRor.notes[0], /ORCID cannot tell current from past affiliations for a ROR or GRID ID/);
  assert.deepEqual(built({ ...t, institution: "000e0be47", institution_when: "any" }).notes, [], "nothing to warn about when any time was asked for");
});

test("exclusions, funding, journals reviewed for and recent activity become filters", () => {
  const b = built({ search_in: ["titles"], exclude_institution: "Example Corp", has_funding: true, reviews_for: "20464053", active_since: "2025" });
  assert.equal(
    b.solr,
    '(work-titles:("scoping review")) NOT affiliation-org-name:"Example Corp" AND funding-titles:[* TO *] AND peer-review-group-id:"issn:2046-4053" AND profile-last-modified-date:[2025-01-01T00:00:00Z TO NOW]',
  );
  assert.deepEqual(b.filters, ["never at Example Corp", "with grants on their record", "reviewing for the journal with ISSN 2046-4053", "whose record changed since 2025-01-01"]);
  assert.equal(b.reviews_for, "2046-4053");
  assert.equal(b.active_since, "2025-01-01");
});

test("a topic search that cannot be made says why", () => {
  assert.match(problem({ topic: "  " }), /The topic to search for is empty/);
  assert.match(problem({ search_in: [] }), /Choose at least one part of the record/);
  assert.match(problem({ reviews_for: "2046-4054" }), /"2046-4054" is not an ISSN/);
  assert.match(problem({ active_since: "2030" }), /"2030" is not a past date/);
  assert.match(problem({ synonyms: Array.from({ length: 10 }, (_, i) => `term ${i}`), also_require: ["a1", "b2"] }), /at most 12 words or phrases in all/);
});

test("a folded topic search says the topic, the institution and what came back", () => {
  const page = (offset: number, count: number, total: number, next: number | null) => ({ offset, count, rows: 25, total, next });
  const d = (over: Partial<ExpertsOutput>): ExpertsOutput => ({
    topic: "scoping review", synonyms: [], also_require: [], search_in: ["titles"], institution: null, institution_when: "current", exclude_institution: null,
    has_funding: false, reviews_for: null, active_since: null, sort: "relevance", filters: [], notes: [], solr_query: "", page: page(0, 25, 395, 25), capped: false, people: [], screening: null, source_asked: "orcid", source: "orcid", fallback: null, openalex: null, ...over,
  });
  assert.deepEqual(summarize("orcid_find_experts", d({})), { title: "Experts: scoping review", facts: ["395 researchers", "showing 1–25"], alerts: [] });
  assert.deepEqual(summarize("orcid_find_experts", d({ institution: "Northwestern University", page: page(0, 0, 0, null) })), { title: "Experts: scoping review at Northwestern University", facts: [], alerts: [{ tone: "warn", text: "Nothing found" }] });
  const screening = {
    rank_by: "matching_works", published_since: null, published_until: null, min_matching_works: 0, countries: [], departments: [], roles: [], recent_from: 2022,
    limit: 100, candidates: 508, screened: 100, unreadable: 0, passed: 61, excluded: [], complete: false, filters: [],
  } satisfies ExpertsOutput["screening"];
  assert.deepEqual(summarize("orcid_find_experts", d({ screening, page: page(0, 25, 61, 25) })), { title: "Experts: scoping review", facts: ["61 researchers", "100 records read", "showing 1–25"], alerts: [] });
});

// ---------- Screening candidates by their records ----------

test("a title matches the topic as a phrase, with plurals, accents and a trailing * allowed", () => {
  const m = titleMatcher(["scoping review", "librar*", '"case study"']);
  assert.ok(m("A Scoping Review of search methods"));
  assert.ok(m("Scoping reviews: a primer"), "a plural matches");
  assert.ok(m("scoping-review methods"), "punctuation between the words is a space");
  assert.ok(m("The academic librarian's role"), "a stem matches its endings");
  assert.ok(m("Three case studies in public health"), "study matches studies");
  assert.ok(!m("A review of scoping exercises"), "the words must come together, in order");
  assert.ok(!m("Interlibrary loan"), "a stem matches only at the start of a word");
  assert.ok(!m("Reviewing the scope"));
  assert.ok(titleMatcher(["meta-analysis"])("Two meta analyses of example trials"), "analysis matches analyses");
  assert.ok(titleMatcher(["revisión sistemática"])("Una revision sistematica"), "accents are ignored");
  assert.ok(!titleMatcher(["   "])("anything"), "an empty term matches nothing");
});

test("a country is read from its code, its English name or a common other name", () => {
  assert.equal(readCountry("us"), "US");
  assert.equal(readCountry("United States"), "US");
  assert.equal(readCountry("USA"), "US");
  assert.equal(readCountry("the Netherlands"), "NL");
  assert.equal(readCountry("Côte d’Ivoire") ?? readCountry("ivory coast"), "CI");
  assert.equal(readCountry("england"), "GB");
  assert.equal(readCountry("Canada"), "CA");
  assert.equal(readCountry("Atlantis"), null);
  assert.equal(readCountry("XX"), null, "a code no country has");
  assert.equal(countryName("de"), "Germany");
});

const activities = (spec: Parameters<typeof record>[1]) => record("0000-0002-1825-0097", spec)["activities-summary"];
const summaryWorksOf = (works: Parameters<typeof workSummary>[0][]) => summaryWorks(record("0000-0002-1825-0097", { works: works.map(w => workGroup(workSummary(w))) }));

test("current positions are employments with no end, or an end still to come", () => {
  const today = new Date("2026-12-20T12:00:00Z");
  const positions = currentPositions(activities({
    employment: [
      { org: "University of Examples", role: "Librarian", department: "Health Sciences Library", start: "2019-08", country: "US" },
      { org: "Mockford College", role: "Visiting Fellow", start: "2025", end: "2027-06", country: "gb" },
      { org: "Institute of Placeholders", role: "Lecturer", start: "2012", end: "2019-07", country: "CA" },
      { org: "Preview Data Laboratory", role: "Affiliate", start: "2024", end: "2026", country: "DE" },
    ],
  }), today);
  assert.deepEqual(positions.map(p => [p.organization, p.role, p.country]), [
    ["University of Examples", "Librarian", "US"],
    ["Mockford College", "Visiting Fellow", "GB"],
    ["Preview Data Laboratory", "Affiliate", "DE"],
  ], "an end in this year counts as current; one in the past does not");
  assert.equal(positions[0].department, "Health Sciences Library");
});

test("screening a record counts its works and the ones whose titles match, newest first", () => {
  const raw = activities({
    works: [
      workGroup(workSummary({ code: 1, title: "A scoping review of examples", date: "2019" })),
      workGroup(workSummary({ code: 2, title: "Unrelated work", date: "2024" })),
      workGroup(workSummary({ code: 3, title: "Methods", subtitle: "Scoping reviews in practice", date: "2024-05" })),
      workGroup(workSummary({ code: 4, title: "Scoping review, undated", date: null })),
      workGroup(workSummary({ code: 5, title: "Scoping review of examples", date: "2023" }), workSummary({ code: 6, title: "Scoping review of examples", date: "2023" })),
    ],
    employment: [{ org: "University of Examples", country: "US" }],
  });
  const s = screenActivities(raw, titleMatcher(["scoping review"]));
  assert.equal(s.works, 5, "a work listed by two sources counts once");
  assert.deepEqual(s.matched.map(w => [w.title, w.year]), [["Methods", 2024], ["Scoping review of examples", 2023], ["A scoping review of examples", 2019], ["Scoping review, undated", null]], "a subtitle can match");
  assert.equal(s.positions.length, 1);
});

test("screening that cannot be done as asked says why", () => {
  const today = new Date("2026-12-20T12:00:00Z");
  assert.equal(screenProblem({ published_since: 2020, published_until: 2025, countries: ["US", "Canada"] }, today), null);
  assert.match(screenProblem({ published_since: 2025, published_until: 2020 }, today) ?? "", /published_since \(2025\) is after published_until \(2020\)/);
  assert.match(screenProblem({ published_since: 1850 }, today) ?? "", /1850 is not a year/);
  assert.match(screenProblem({ published_until: 2030 }, today) ?? "", /2030 is not a year/);
  assert.match(screenProblem({ countries: ["Atlantis", "US"] }, today) ?? "", /Not a country this app knows: "Atlantis"/);
});

// ---------- Snowball ----------

test("a snowball checks the seed's works on the topic and in the years asked for, newest first", () => {
  const works = summaryWorksOf([
    { code: 1, title: "A scoping review of examples", date: "2019" },
    { code: 2, title: "Scoping reviews in practice", date: "2024" },
    { code: 3, title: "Unrelated methods", date: "2023" },
    { code: 4, title: "A scoping review, undated", date: null },
  ]);
  assert.deepEqual(eligibleWorks(works, {}).map(w => w.put_code), ["2", "3", "1", "4"], "every work, newest first, the undated last");
  assert.deepEqual(eligibleWorks(works, { topic: "scoping review" }).map(w => w.put_code), ["2", "1", "4"]);
  assert.deepEqual(eligibleWorks(works, { topic: "scoping review", published_since: 2020 }).map(w => w.put_code), ["2"], "an undated work is in no range");
  assert.deepEqual(eligibleWorks(works, { topic: "methods", synonyms: ["practice"] }).map(w => w.put_code), ["2", "3"]);
});

test("the network links the seed to the people sharing most, and links people who share a work", () => {
  const person = (orcid: string, shared: number): SnowballPerson => ({
    orcid, url: "", name: orcid, given: null, family: null, credit_name: null, other_names: [], institutions: [], emails: [], shared, last_year: 2024, found_by: ["doi"], shared_works: [],
  });
  const people = Array.from({ length: 32 }, (_, i) => person(`p${String(i).padStart(2, "0")}`, 40 - i));
  const s = {
    seed: { orcid: "seed", name: "Seed", url: "" }, works_checked: 50,
    teams: new Map([["1", new Set(["p00", "p01", "p31"])], ["2", new Set(["p00", "p01"])], ["3", new Set(["p02"])]]),
  } as unknown as Snowball;
  const n = network(s, people);
  assert.equal(n.nodes.length, 31, "the seed and the 30 sharing most");
  assert.deepEqual(n.nodes[0], { orcid: "seed", name: "Seed", shared: 50, seed: true });
  assert.equal(n.links.filter(l => l.source === "seed").length, 30);
  assert.deepEqual(n.links.filter(l => l.source !== "seed"), [{ source: "p00", target: "p01", weight: 2 }], "two shared works make a weight of 2; someone outside the 30 has no link");
});

test("a folded snowball says whose it is, the people found and the works checked", () => {
  const d = {
    seed: { orcid: "0000-0002-1825-0097", name: "Ada Example", url: "" }, deprecated_id: null, topic: "scoping review", works_checked: 37,
    page: { offset: 0, count: 25, rows: 25, total: 75, next: 25 },
  } as unknown as SnowballOutput;
  assert.deepEqual(summarize("orcid_snowball", d), { title: "Snowball: Ada Example · scoping review", facts: ["75 people", "37 works checked", "showing 1–25"], alerts: [] });
  assert.deepEqual(summarize("orcid_snowball", { ...d, page: { offset: 0, count: 0, rows: 25, total: 0, next: null } }).alerts, [{ tone: "warn", text: "Nothing found" }]);
});

// ---------- Ranking by OpenAlex ----------

test("OpenAlex's title-and-abstract search gets the topic's words joined with OR, and required words with AND", () => {
  assert.equal(searchExpression(["scoping review"], []), '"scoping review"');
  assert.equal(searchExpression(["scoping review", "evidence synthesis", "librarian"], []), '"scoping review" OR "evidence synthesis" OR librarian');
  assert.equal(searchExpression(["scoping review", "systematic review"], ["librarian", "search filter"]), '("scoping review" OR "systematic review") AND librarian AND "search filter"');
  assert.equal(searchExpression(['"umbrella, review"'], []), '"umbrella review"', "a comma would end the filter, and quotes typed are not doubled");
});

test("a ROR ID is read from its address or alone; a name is not one", () => {
  assert.equal(readRor("https://ror.org/000e0be47"), "000e0be47");
  assert.equal(readRor("000E0BE47"), "000e0be47");
  assert.equal(readRor("Northwestern University"), null);
});

test("the startup log says whether OpenAlex has a key or is off, and never what the key is", () => {
  assert.match(describeOpenAlex({}), /No OpenAlex key is set, and none is needed/);
  const keyed = describeOpenAlex({ OPENALEX_API_KEY: "secret-123" });
  assert.match(keyed, /OpenAlex key is set/);
  assert.ok(!keyed.includes("secret-123"));
  assert.match(describeOpenAlex({ OPENALEX: "off", OPENALEX_API_KEY: "secret-123" }), /OpenAlex is turned off/);
  assert.equal(openalexOff({ OPENALEX: "false" }), true);
  assert.equal(openalexOff({ OPENALEX: "on" }), false);
  assert.equal(openalexOff({}), false);
});

/** BibTeX's own count: every brace, whatever stands before it. True when none closes early and none is left open. */
function bracesBalance(text: string): boolean {
  let depth = 0;
  for (const c of text) {
    if (c === "{") depth++;
    else if (c === "}" && --depth < 0) return false;
  }
  return depth === 0;
}

test("a brace without its partner cannot break the BibTeX file", () => {
  assert.equal(texEscape("evidence {Ministry, 2004) shows"), "evidence \\textbraceleft{}Ministry, 2004) shows");
  assert.equal(texEscape("a } b { c"), "a \\textbraceright{} b \\textbraceleft{} c");
  assert.equal(texEscape("{a {b} c"), "\\textbraceleft{}a \\{b\\} c");
  assert.equal(texEscape("paired {x} stay"), "paired \\{x\\} stay");
  const bib = toBibtex([{ ...ARTICLE, title: "Best-evidence {Ministry of Education, 2004) suggests", abstract: "An abstract with a stray } brace.", container: "Journal {X" }, ARTICLE]);
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
  assert.ok(bib.includes("title = {Best-evidence \\textbraceleft{}Ministry of Education, 2004) suggests},"));
});

test("a DOI or an address is written as it stands, except a brace without its partner", () => {
  // LaTeX packages read these fields as they are, so "_", "%", "#" and "&" must not gain a backslash
  assert.equal(bibtexVerbatim("10.1007/978-3-030-12345-6_7"), "10.1007/978-3-030-12345-6_7");
  assert.equal(bibtexVerbatim("https://example.org/a_b?x=1&y=50%25#top"), "https://example.org/a_b?x=1&y=50%25#top");
  assert.equal(bibtexVerbatim("10.1000/a{b}c"), "10.1000/a{b}c");
  // BibTeX counts the braces all the same; one with no partner is written the way a web address writes it
  assert.equal(bibtexVerbatim("10.1000/a{b"), "10.1000/a%7Bb");
  assert.equal(bibtexVerbatim("10.1000/a}b{c"), "10.1000/a%7Db%7Bc");
  const bib = toBibtex([{ ...ARTICLE, doi: "10.1000/a{b_c", url: "https://example.org/x}y_z" }, ARTICLE]);
  assert.ok(bracesBalance(bib), "every brace in the file has its partner");
  assert.ok(bib.includes("  doi = {10.1000/a%7Bb_c},"));
  assert.ok(bib.includes("  url = {https://example.org/x%7Dy_z},"));
  assert.ok(toBibtex([ARTICLE]).includes("  doi = {10.1087/20120404},"), "an ordinary DOI is unchanged");
});
