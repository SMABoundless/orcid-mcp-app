// Makes a page per view that shows the built view with made-up data, for
// looking at the views in a browser without a host or a network connection.
//
//   npm run build && npm run preview
//   open dist/preview/search.html     (add #dark for the dark theme,
//                                      #open for views that start open,
//                                      or #dark-open for both)
//   open dist/preview/all.html        (every view stacked, as in a chat)
//
// Every view has a page of its own name; "search-empty" is a search that
// found nothing, "record-bare" a record with only a name, "record-retired" a
// retired duplicate iD and "works-filtered" a list narrowed to one type.
//
// Each page embeds the built view in a frame and plays the host's part of the
// MCP Apps handshake: it answers the view's hello, then hands it a tool result.
// Buttons that call the server get made-up replies where there are some, and
// a refusal otherwise. This checks layout and colour only; the sandbox,
// links, clipboard and downloads have to be tested in a real host.
//
// Every person, organisation and work here is invented. The iDs are made up
// too, with correct check characters so they look as real ones do.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type {
  CollectedWork, CollectedWorksOutput, ConflictPerson, ConflictsOutput, CsvOutput, PanelMember, PanelOutput, ReviewersOutput, CurrentPosition, ExpertPerson, PersonScreening, SnowballOutput, SnowballPerson,
  AffiliationOutput, ExpertsOutput, ExportOutput, FundingListOutput, FundingOutput, OrganizationOutput, PersonOutput, RecordOutput, SearchOutput, WorkOutput, WorksOutput,
} from "../server/output-types.js";
import { AFFILIATION_LABELS } from "../server/constants.js";
import { exportFile } from "../server/services/export.js";
import { expertRows, toCsv } from "../server/services/people-csv.js";
import { checkCharacter } from "../server/services/ids.js";
import { typeCounts, typeLabel, yearSpan } from "../server/services/works.js";

const UI = "dist/ui";
const OUT = "dist/preview";

// ---------- Made-up data ----------

/** A made-up iD with a correct check character. */
const iD = (n: number): string => {
  const first15 = `00000009${String(1000000 + n * 7919).padStart(7, "0")}`;
  return `${first15}${checkCharacter(first15)}`.replace(/(.{4})(?=.)/g, "$1-");
};

const org = (name: string, city: string, region: string | null, country: string, ror: string | null): OrganizationOutput => ({
  name, city, region, country, id: ror ? `https://ror.org/${ror}` : null, id_source: ror ? "ROR" : null, id_url: ror ? `https://ror.org/${ror}` : null,
});
const EXAMPLES = org("University of Examples", "Sampleton", "Illinois", "US", "00example1");
const PLACEHOLDERS = org("Institute of Placeholders", "Mockford", null, "GB", "00example2");
const PREVIEW = org("Preview Data Laboratory", "Testville", "Ontario", "CA", null);
const FOUNDATION = org("Example Research Foundation", "Sampleton", "Illinois", "US", "00example3");

const person = (n: number, name: string, over: Partial<PersonOutput> = {}): PersonOutput => {
  const [given, ...rest] = name.split(" ");
  return {
    orcid: iD(n), url: `https://orcid.org/${iD(n)}`, name, given, family: rest.join(" "), credit_name: null, other_names: [],
    institutions: [], emails: [], ...over,
  };
};

const people: PersonOutput[] = [
  person(1, "Ada M. Example", { given: "Ada", family: "Example", credit_name: "Ada M. Example", other_names: ["A. M. Example", "Ada Sample-Example"], institutions: ["University of Examples", "Institute of Placeholders", "Preview Data Laboratory", "Made-up Society for Sample Studies", "Example Research Foundation", "Journal of Preview Data", "Mockford College", "Sampleton City Library"] }),
  person(2, "Ada Example", { institutions: ["Institute of Placeholders"] }),
  person(3, "Ada Example", {}),
  person(4, "Adalbert Example", { other_names: ["Bert Example"], institutions: ["Preview Data Laboratory", "University of Examples"], emails: ["a.example@preview.example"] }),
  person(5, "A. Example", { given: "A.", family: "Example", institutions: ["Mockford College"] }),
];

const affiliation = (kind: AffiliationOutput["kind"], organization: OrganizationOutput, role: string | null, department: string | null, start: string | null, end: string | null, source = "Ada M. Example"): AffiliationOutput => ({
  kind, organization, role, department, start, end, url: null, source,
});

const record: RecordOutput = {
  orcid: iD(1),
  url: `https://orcid.org/${iD(1)}`,
  name: "Ada M. Example",
  given: "Ada",
  family: "Example",
  credit_name: "Ada M. Example",
  other_names: ["A. M. Example", "Ada Sample-Example"],
  biography: [
    "Ada Example is a made-up researcher who exists only to show how a biography looks in this view. She studies how placeholder text behaves when it is laid out in cards, lists and profiles, and how long a paragraph can run before a reader gives up on it.",
    "Before joining the University of Examples she worked at the Institute of Placeholders, where she led the preview data group. Her invented work has appeared in journals that do not exist, and she has reviewed for several of them.",
    "This third paragraph is here so the biography is long enough to be folded, with the rest a click away.",
  ].join("\n\n"),
  keywords: ["preview data", "sample studies", "layout of result cards", "made-up methods", "placeholder text"],
  links: [
    { name: "Laboratory page", url: "https://www.preview.example/people/ada-example" },
    { name: null, url: "https://ada.example.org" },
  ],
  emails: [],
  countries: ["US"],
  identifiers: [
    { type: "Scopus Author ID", value: "55500000000", url: "https://www.scopus.com/authid/detail.uri?authorId=55500000000" },
    { type: "ResearcherID", value: "A-0000-2020", url: "https://www.webofscience.com/wos/author/rid/A-0000-2020" },
    { type: "ISNI", value: "0000000000000000", url: null },
  ],
  sections: [
    { kind: "employment", label: AFFILIATION_LABELS.employment, items: [
      affiliation("employment", EXAMPLES, "Associate Professor", "Department of Sample Studies", "2019-08-01", null, "University of Examples"),
      affiliation("employment", PLACEHOLDERS, "Research Fellow", "Preview Data Group", "2014-09", "2019-07"),
      affiliation("employment", PREVIEW, "Research Assistant", null, "2010", "2011"),
    ] },
    { kind: "education", label: AFFILIATION_LABELS.education, items: [
      affiliation("education", PLACEHOLDERS, "PhD", "School of Made-up Methods", "2011-10", "2014-06"),
      affiliation("education", EXAMPLES, "BSc", "Department of Sample Studies", "2006", "2010"),
    ] },
    { kind: "distinction", label: AFFILIATION_LABELS.distinction, items: [
      affiliation("distinction", FOUNDATION, "Early Career Award for Placeholder Research", null, "2021", null, "Example Research Foundation"),
    ] },
    { kind: "membership", label: AFFILIATION_LABELS.membership, items: [
      affiliation("membership", org("Made-up Society for Sample Studies", "Mockford", null, "GB", null), "Member", null, "2015", null),
    ] },
  ],
  counts: { works: 47, fundings: 3, peer_reviews: 12 },
  last_modified: "2026-11-30",
  deprecated_id: null,
};

const bare: RecordOutput = {
  ...record, orcid: iD(3), url: `https://orcid.org/${iD(3)}`, name: "Ada Example", credit_name: null, other_names: [], biography: null, keywords: [], links: [],
  identifiers: [], countries: [], sections: [], counts: { works: 0, fundings: 0, peer_reviews: 0 }, last_modified: "2019-02-14",
};

const TITLES = [
  "An invented study of sample titles in preview data",
  "Placeholder findings on the layout of result cards: a made-up review",
  "Example record with a longer title that wraps onto a second line to show how the card copes with it",
  "Made-up methods for telling one researcher from another",
  "Preview dataset of sample profiles",
];
const NAMES = ["Ada M. Example", "Ben Sample", "Chen Placeholder", "Dee Mockup", "Eli Preview", "Fay Specimen"];
const KINDS = ["journal-article", "conference-paper", "preprint", "book-chapter", "data-set"];
const WHERE = ["Journal of Preview Data", "Proceedings of the Made-up Results Conference", null, "Handbook of Sample Studies", null];

const work = (n: number, over: Partial<WorkOutput> = {}): WorkOutput => {
  const type = KINDS[n % KINDS.length];
  const doi = n % 7 === 6 ? null : `10.1234/preview.${n}`;
  const count = [1, 3, 2, 6, 0][n % 5];
  const year = 2025 - (n % 9);
  return {
    put_code: String(100200 + n * 13),
    title: TITLES[n % TITLES.length],
    subtitle: null,
    translated_title: null,
    type,
    type_label: typeLabel(type),
    year,
    date: `${year}-0${(n % 9) + 1}`,
    container: WHERE[n % WHERE.length],
    volume: type === "journal-article" ? "12" : null,
    issue: type === "journal-article" ? "4" : null,
    pages: type === "journal-article" ? "101-118" : null,
    publisher: null,
    doi,
    url: doi ? `https://doi.org/${doi}` : n % 7 === 6 ? "https://www.preview.example/works/6" : null,
    ids: [
      ...(doi ? [{ type: "doi", label: "DOI", value: doi, url: `https://doi.org/${doi}`, relationship: "self" }] : []),
      ...(n % 4 === 0 ? [{ type: "pmid", label: "PubMed", value: String(30000000 + n), url: `https://pubmed.ncbi.nlm.nih.gov/${30000000 + n}`, relationship: "self" }] : []),
    ],
    contributors: NAMES.slice(0, count).map((name, i) => ({ name, orcid: i === 0 ? iD(1) : null, role: "author" })),
    contributor_count: count,
    contributors_from: count === 0 ? null : n % 5 === 1 ? "citation" : "record",
    abstract: n % 2 === 0 ? "This abstract is made up. It says in a few sentences what an invented study set out to do, how it went about it and what it found, so that the layout of a real abstract can be judged. Nothing in it is true." : null,
    abstract_truncated: false,
    detailed: true,
    source: ["Ada M. Example", "Crossref", "Scopus - Elsevier", "DataCite"][n % 4],
    versions: n % 4 === 1 ? 3 : 1,
    full_text: doi ? { url: `https://libkey.io/${doi}`, via: "LibKey" } : null,
    ...over,
  };
};

const allWorks = Array.from({ length: 47 }, (_, i) => work(i));
const worksPage = (items: WorkOutput[], total: number, over: Partial<WorksOutput> = {}): WorksOutput => ({
  orcid: record.orcid, url: record.url, name: record.name,
  page: { offset: 0, count: items.length, rows: 10, total, next: items.length < total ? items.length : null },
  total_all: allWorks.length, sort: "newest", filters: [], types: typeCounts(allWorks), years: yearSpan(allWorks), works: items, deprecated_id: null, ...over,
});
const works = worksPage(allWorks.slice(0, 10), allWorks.length);
const articles = allWorks.filter(w => w.type === "journal-article");
const worksFiltered = worksPage(articles.slice(0, 10), articles.length, { filters: ["Journal article", "2020 or later"] });

const funding = (n: number, title: string, type: string, start: string | null, end: string | null, numbers: string[], source: string): FundingOutput => ({
  put_code: String(5000 + n), title, type, type_label: type === "grant" ? "Grant" : type === "award" ? "Award" : "Contract", funder: n === 3 ? null : FOUNDATION,
  start, end, grant_numbers: numbers.map(value => ({ value, url: `https://www.preview.example/grants/${value}` })), url: null, source,
});
const fundings: FundingListOutput = {
  orcid: record.orcid, url: record.url, name: record.name, total: 3, deprecated_id: null,
  fundings: [
    funding(1, "Made-up methods for telling one researcher from another", "grant", "2023-01-01", "2026-12-31", ["EX-2023-0042"], "Example Research Foundation"),
    funding(2, "Early Career Award for Placeholder Research", "award", "2021", null, [], "Ada M. Example"),
    funding(3, "A contract with no funder named, to show how that looks", "contract", null, null, ["PD-17"], "Ada M. Example"),
  ],
};

const search: SearchOutput = {
  query: "Ada Example", search_type: "name", affiliation: null,
  solr_query: "given-and-family-names:(Ada AND Example) OR credit-name:(Ada AND Example) OR other-names:(Ada AND Example)",
  page: { offset: 0, count: people.length, rows: 25, total: 5, next: null }, capped: false, people,
};

const experts: ExpertsOutput = {
  topic: "scoping review",
  synonyms: ["evidence synthesis"],
  also_require: [],
  search_in: ["titles", "keywords", "biography", "funding"],
  institution: "University of Examples",
  institution_when: "current",
  exclude_institution: null,
  has_funding: true,
  reviews_for: null,
  active_since: "2025-01-01",
  sort: "relevance",
  filters: ["currently at University of Examples", "with grants on their record", "whose record changed since 2025-01-01"],
  notes: [],
  solr_query: '((work-titles:("scoping review" OR "evidence synthesis") OR keyword:("scoping review" OR "evidence synthesis") OR biography:("scoping review" OR "evidence synthesis") OR funding-titles:("scoping review" OR "evidence synthesis"))) AND current-institution-affiliation-name:"University of Examples" AND funding-titles:[* TO *] AND profile-last-modified-date:[2025-01-01T00:00:00Z TO NOW]',
  page: { offset: 0, count: people.length, rows: 25, total: 94, next: 25 },
  capped: false,
  people: people.map(p => ({ ...p, screening: null, openalex: null })),
  screening: null,
  source_asked: "orcid",
  source: "orcid",
  fallback: null,
  openalex: null,
};

const screening = (matched: [number, number][], works: number, positions: CurrentPosition[], titles: string[]): PersonScreening => {
  const byYear = matched.map(([year, count]) => ({ year, count }));
  const total = byYear.reduce((n, y) => n + y.count, 0);
  return {
    works,
    matching_works: total,
    in_range: byYear.filter(y => y.year >= 2021).reduce((n, y) => n + y.count, 0),
    recent_matching_works: byYear.filter(y => y.year >= 2022).reduce((n, y) => n + y.count, 0),
    first_year: byYear[0]?.year ?? null,
    last_year: byYear.at(-1)?.year ?? null,
    by_year: byYear,
    matching_titles: titles.map((title, i) => ({ title, year: byYear.at(-1 - Math.min(i, byYear.length - 1))?.year ?? null, type_label: "Journal article", url: i === 0 ? "https://doi.org/10.5555/preview.1" : null })),
    positions,
  };
};

const screenedPeople: ExpertPerson[] = [
  { ...people[0], openalex: null, screening: screening([[2016, 1], [2018, 2], [2019, 3], [2020, 2], [2021, 4], [2022, 3], [2023, 6], [2024, 2], [2025, 3], [2026, 2]], 64,
    [{ organization: "University of Examples", department: "Health Sciences Library", role: "Evidence Synthesis Librarian", country: "US", start: "2019-08" }],
    ["Searching for qualitative evidence: a scoping review of methods", "Evidence synthesis services in academic libraries", "A scoping review of search filter validation"]) },
  { ...people[3], openalex: null, screening: screening([[2021, 1], [2023, 3], [2024, 4], [2025, 2]], 23,
    [{ organization: "University of Examples", department: "Department of Preventive Medicine", role: "Associate Professor", country: "US", start: "2021" }, { organization: "Preview Data Laboratory", department: null, role: "Affiliate", country: "GB", start: null }],
    ["Placeholder outcomes in sample trials: a scoping review", "Evidence synthesis for made-up interventions"]) },
  { ...people[4], openalex: null, screening: screening([[2022, 1]], 7, [], ["Mapping preview data: a scoping review"]) },
];

const screenedExperts: ExpertsOutput = {
  ...experts,
  has_funding: false,
  active_since: null,
  filters: ["currently at University of Examples"],
  solr_query: '((work-titles:("scoping review" OR "evidence synthesis") OR keyword:("scoping review" OR "evidence synthesis") OR biography:("scoping review" OR "evidence synthesis") OR funding-titles:("scoping review" OR "evidence synthesis"))) AND current-institution-affiliation-name:"University of Examples"',
  page: { offset: 0, count: screenedPeople.length, rows: 25, total: 61, next: 25 },
  people: screenedPeople,
  screening: {
    rank_by: "matching_works", published_since: 2021, published_until: null, min_matching_works: 1, countries: [], departments: [], roles: [],
    recent_from: 2022, limit: 100, candidates: 508, screened: 99, unreadable: 1, passed: 61,
    excluded: [{ reason: "no matching work from 2021 on", count: 38 }], complete: false, filters: ["with a matching work from 2021 on"],
  },
};

// A seed's coauthors: a few close collaborators who also work with each other, and a tail of one-off coauthors
const FIRST = ["Bea", "Cy", "Dee", "Eli", "Fay", "Gus", "Hal", "Ida", "Jo", "Kit", "Lou", "Max", "Ned", "Oda", "Pia", "Quin", "Rae", "Sol", "Tam", "Uma", "Vic", "Wes"];
const FAMILY = ["Sample", "Placeholder", "Mockford", "Fixture", "Dummy", "Stubbs", "Template", "Proxy", "Draft", "Ersatz", "Specimen", "Model", "Pattern", "Trial", "Demo", "Pilot", "Sketch", "Outline", "Example", "Instance", "Token", "Facsimile"];
const SHARED = [14, 11, 9, 7, 6, 5, 4, 4, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 1, 1, 1];
const coauthors: SnowballPerson[] = SHARED.map((n, i) => ({
  ...person(20 + i, `${FIRST[i]} ${FAMILY[i]}`, { institutions: [["University of Examples", "Institute of Placeholders", "Mockford College", "Preview Data Laboratory"][i % 4]] }),
  shared: n,
  last_year: 2026 - (i % 5),
  found_by: i === 0 ? ["doi", "contributors"] : i === 6 ? ["contributors"] : ["doi"],
  shared_works: Array.from({ length: Math.min(n, 5) }, (_, k) => ({ title: `${["A scoping review", "Evidence synthesis", "Search methods", "Sample studies", "Placeholder trials"][k]} of made-up topic ${i + 1}`, year: 2026 - k - (i % 5), doi: null, url: k === 0 ? "https://doi.org/10.5555/preview.2" : null })),
}));
const pairs: [number, number, number][] = [[0, 1, 6], [0, 2, 4], [1, 2, 3], [3, 4, 3], [3, 5, 2], [4, 5, 2], [0, 6, 2], [7, 8, 1], [9, 10, 1], [1, 11, 1], [2, 12, 1], [5, 13, 1]];
const snowballed: SnowballOutput = {
  seed: { orcid: record.orcid, name: record.name, url: record.url },
  deprecated_id: null,
  topic: null, synonyms: [], published_since: null, published_until: null, max_works: 50, max_team: 50, min_shared: 1,
  filters: [],
  works_total: 64, works_eligible: 64, works_checked: 50, dois_searched: 46, works_with_ids: 9,
  large_teams: [{ title: "A made-up consortium study with very many authors", year: 2024, doi: "10.5555/preview.3", url: null }],
  failed: 0,
  page: { offset: 0, count: 6, rows: 6, total: coauthors.length, next: 6 },
  people: coauthors.slice(0, 6),
  network: {
    nodes: [{ orcid: record.orcid, name: record.name, shared: 50, seed: true }, ...coauthors.map(p => ({ orcid: p.orcid, name: p.name, shared: p.shared, seed: false }))],
    links: [
      ...coauthors.map(p => ({ source: record.orcid, target: p.orcid, weight: p.shared })),
      ...pairs.map(([a, b, w]) => ({ source: coauthors[a].orcid, target: coauthors[b].orcid, weight: w })),
    ],
  },
};

const oaInst = (name: string, country: string, n: number) => ({ name, country, id: `https://openalex.org/I${4210000000 + n}`, ror: null });
const rankedPeople: ExpertPerson[] = [people[0], people[3], people[1], people[4]].map((p, i) => ({
  ...p,
  screening: null,
  openalex: {
    id: `https://openalex.org/A${5000000000 + i}`,
    matching_works: [44, 31, 22, 9][i],
    works_count: [75, 94, 301, 23][i],
    cited_by_count: [1474, 2516, 16408, 211][i],
    h_index: [19, 20, 54, null][i],
    institutions: [[oaInst("University of Examples", "US", 1)], [oaInst("University of Examples", "US", 1), oaInst("Examples Medicine", "US", 2)], [oaInst("University of Examples", "US", 1)], [oaInst("University of Examples", "US", 1)]][i],
  },
}));
const rankedExperts: ExpertsOutput = {
  ...experts,
  synonyms: ["systematic review"],
  has_funding: false,
  active_since: null,
  filters: [],
  notes: ["OpenAlex has several organisations matching “University of Examples”; this search used University of Examples (United States). Give a ROR ID to choose another."],
  page: { offset: 0, count: rankedPeople.length, rows: 25, total: 115, next: 25 },
  people: rankedPeople,
  source_asked: "openalex",
  source: "openalex",
  openalex: {
    works_matched: 1613, authors_read: 200, kept: 118, unlinked: 3,
    unlinked_named: [{ name: "Ivy Unlinked", matching_works: 7, url: "https://openalex.org/A5999999991" }, { name: "Jon Nolink", matching_works: 5, url: "https://openalex.org/A5999999992" }, { name: "Kay Absent", matching_works: 5, url: "https://openalex.org/A5999999993" }],
    orcid_filtered: 0, institution: oaInst("University of Examples", "US", 1), excluded_institution: null, max_authors: 20,
    excluded: [{ reason: "not at University of Examples now", count: 82 }],
    filters: ["with matching works published since 2021", "at University of Examples now"],
    cost_usd: 0.0022, key: false,
    query_url: "https://api.openalex.org/works?filter=title_and_abstract.search%3A%22scoping+review%22+OR+%22systematic+review%22%2Cpublication_year%3A2021-&group_by=authorships.author.id&per_page=200",
  },
};

const exported = (format: "ris" | "bibtex"): ExportOutput => {
  const file = exportFile(allWorks.slice(0, 6), format, true, [], record.orcid);
  return {
    format, filename: file.filename, mime_type: file.mimeType, content: file.content, records: 6, abstracts: true, duplicates_removed: 0,
    not_found: format === "bibtex" ? ["999999"] : [], orcid: record.orcid, exported_at: "2026-12-17T12:00:00.000Z",
  };
};

const party = (n: number, name: string, organizations: string[], conflicts = 0, error: string | null = null): ConflictPerson => ({
  orcid: iD(n), deprecated_id: null, url: `https://orcid.org/${iD(n)}`, name, organizations, works_in_window: 12, conflicts, error,
});

const conflicts: ConflictsOutput = {
  years: 4, from: 2022, to: 2026,
  authors: [party(1, "Ada M. Example", ["University of Examples"], 2), party(30, "Bram Placeholder", ["Institute of Placeholders"], 1)],
  reviewers: [
    party(31, "Carla Sample", ["University of Examples"], 2),
    party(32, "Dov Mockford", ["Mockford College"], 1),
    party(33, "Esi Preview", ["Preview Data Laboratory"]),
    party(34, "Femi Template", ["Sampleton City Library"]),
    party(35, "Gita Dummy", []),
    party(36, "Record not read", [], 0, "ORCID has no record of ORCID iD " + iD(36) + "."),
  ],
  reviewers_from: "list",
  list_label: "experts on “scoping review”, ranked by OpenAlex",
  list_left_out: 0,
  pairs: [
    {
      author: iD(1), reviewer: iD(31), work_count: 3,
      works: [
        { title: "Placeholder text in systematic searching: a scoping review", year: 2025, doi: "10.5555/preview.1", url: "https://doi.org/10.5555/preview.1" },
        { title: "Made-up methods for sample studies", year: 2024, doi: "10.5555/preview.2", url: "https://doi.org/10.5555/preview.2" },
        { title: "How long can a paragraph run?", year: 2023, doi: null, url: null },
      ],
      organizations: [{ organization: "University of Examples", id_url: "https://ror.org/000example", from: 2021, to: null, author_kind: "employment", author_role: "Associate Professor", reviewer_kind: "employment", reviewer_role: "Librarian", department: "Department of Sample Studies" }],
    },
    {
      author: iD(30), reviewer: iD(31), work_count: 0, works: [],
      organizations: [{ organization: "Institute of Placeholders", id_url: null, from: 2022, to: 2023, author_kind: "employment", author_role: "Research Fellow", reviewer_kind: "education", reviewer_role: "PhD", department: null }],
    },
    {
      author: iD(1), reviewer: iD(32), work_count: 1, organizations: [],
      works: [{ title: "Sample studies at Mockford: ten years on", year: 2022, doi: "10.5555/preview.3", url: "https://doi.org/10.5555/preview.3" }],
    },
  ],
  pairs_checked: 10,
  same_person: [],
};

const csvList = expertRows(rankedExperts.people);
const csvFile = toCsv(csvList.rows, csvList.columns);
const csv: CsvOutput = {
  format: "csv", filename: "orcid-people-2026-12-20.csv", mime_type: "text/csv", content: csvFile.content, records: csvList.rows.length, columns: csvFile.columns,
  list_label: "experts on “scoping review”, ranked by OpenAlex", list_tool: "orcid_find_experts", not_found: [], duplicates_removed: 0, exported_at: "2026-12-20T12:00:00.000Z",
};

const reviewers: ReviewersOutput = {
  topic: "scoping review", synonyms: ["systematic review"], authors: conflicts.authors, years: 4, from: 2022, to: 2026,
  source_asked: "openalex", source: "openalex", fallback: null, openalex: rankedExperts.openalex, screening: null,
  filters: ["with matching works since 2021", "with at least 2 matching works"], notes: [], query: rankedExperts.openalex!.query_url,
  candidates_found: 112, candidates_checked: 30,
  suggested: rankedExperts.people.slice(1),
  left_out: [
    { person: conflicts.reviewers[0], pairs: conflicts.pairs.filter((p) => p.reviewer === conflicts.reviewers[0].orcid) },
    { person: conflicts.reviewers[1], pairs: conflicts.pairs.filter((p) => p.reviewer === conflicts.reviewers[1].orcid) },
  ],
  unread: [],
};

const seat = (n: number, name: string, rank: number, org: string, country: string | null, stage: PanelMember["career_stage"], first: number | null, note: string): PanelMember => ({
  orcid: iD(n), url: `https://orcid.org/${iD(n)}`, name, rank, organizations: [org], country, career_stage: stage, first_year: first, works: 40, note,
});

const panel: PanelOutput = {
  size: 5, list_label: "reviewers for “scoping review” or “systematic review”", people_from: "list", considered: 26,
  max_per_institution: 1, max_per_country: null, avoid_coauthors: true, balance: true, years: 4,
  members: [
    seat(40, "Hana Example", 1, "University of Examples", "US", "senior", 1998, "highest on the list"),
    seat(41, "Ivo Sample", 2, "Mockford College", "GB", "mid", 2012, "next on the list; adds United Kingdom, adds a mid-career member"),
    seat(42, "Jun Preview", 5, "Institute of Placeholders", "CA", "early", 2019, "adds Canada, adds an early-career member; taken ahead of Kim Dummy (#3)"),
    seat(43, "Kim Dummy", 3, "Preview Data Laboratory", "US", "senior", 2001, "next on the list who fits"),
    seat(44, "Lea Template", 6, "Sampleton University", "AU", "mid", 2010, "adds Australia; taken ahead of Max Mock (#4)"),
  ],
  alternates: [seat(46, "Nia Stand-in", 7, "Example Polytechnic", "DE", "mid", 2013, "adds Germany"), seat(47, "Oto Fill", 9, "Mock State University", "US", "early", 2020, "fits beside the panel")],
  passed_over: [seat(45, "Max Mock", 4, "University of Examples", "US", "senior", 1995, "same institution as Hana Example")],
  countries: [{ code: "US", name: "United States", count: 2 }, { code: "GB", name: "United Kingdom", count: 1 }, { code: "CA", name: "Canada", count: 1 }, { code: "AU", name: "Australia", count: 1 }],
  stages: [{ stage: "early", count: 1 }, { stage: "mid", count: 2 }, { stage: "senior", count: 2 }],
  gaps: [],
  unread: [],
};

const lister = (n: number, name: string) => ({ orcid: iD(n), name });
const collectedWorks: CollectedWork[] = allWorks.slice(0, 5).map((w, i) => ({
  ...w,
  record: iD(40 + (i % 3)),
  listed_by: i === 0 ? [lister(40, "Hana Example"), lister(41, "Ivo Sample"), lister(42, "Jun Preview")] : i === 2 ? [lister(42, "Jun Preview"), lister(43, "Kim Dummy")] : [lister(40 + (i % 3), ["Hana Example", "Ivo Sample", "Jun Preview"][i % 3])],
}));
const collection: CollectedWorksOutput = {
  collection: "c3", list_label: "a panel of 5 from reviewers for “scoping review”", people_from: "list", people_read: 5, unread: [],
  topic: "scoping review", synonyms: [], published_since: 2020, published_until: null, work_types: [],
  filters: ["titles holding “scoping review”", "published since 2020"], sort: "newest", entries: 31, repeats_merged: 6,
  types: [{ type: "journal-article", label: "Journal article", count: 18 }, { type: "book-chapter", label: "Book chapter", count: 4 }, { type: "preprint", label: "Preprint", count: 2 }, { type: "conference-paper", label: "Conference paper", count: 1 }],
  by_person: [{ orcid: iD(40), name: "Hana Example", works: 12 }, { orcid: iD(41), name: "Ivo Sample", works: 9 }, { orcid: iD(42), name: "Jun Preview", works: 6 }, { orcid: iD(43), name: "Kim Dummy", works: 4 }],
  page: { offset: 0, count: 5, rows: 5, total: 25, next: 5 },
  works: collectedWorks,
};

const PAGES: Record<string, { view: string; data: object }> = {
  search: { view: "search", data: search },
  "search-affiliation": { view: "search", data: { ...search, query: "University of Examples", search_type: "affiliation", solr_query: 'affiliation-org-name:"University of Examples"', page: { offset: 25, count: people.length, rows: 25, total: 19_697, next: 50 }, capped: true } satisfies SearchOutput },
  "search-empty": { view: "search", data: { ...search, query: "Nobody Atall", page: { offset: 0, count: 0, rows: 25, total: 0, next: null }, people: [] } satisfies SearchOutput },
  experts: { view: "find-experts", data: experts },
  "experts-ror": {
    view: "find-experts",
    data: {
      ...experts, synonyms: [], also_require: ["librar*"], search_in: ["titles"], institution: "https://ror.org/000e0be47", has_funding: false, active_since: null, sort: "recently_updated",
      filters: ["at https://ror.org/000e0be47, now or in the past"],
      notes: ["ORCID cannot tell current from past affiliations for a ROR or GRID ID, so this matches anyone with the organisation on their record at any time. Give the organisation's name instead to search only current or only past affiliations."],
    } satisfies ExpertsOutput,
  },
  "experts-empty": { view: "find-experts", data: { ...experts, page: { offset: 0, count: 0, rows: 25, total: 0, next: null }, people: [] } satisfies ExpertsOutput },
  "experts-screened": { view: "find-experts", data: screenedExperts },
  "experts-openalex": { view: "find-experts", data: rankedExperts },
  "experts-fallback": {
    view: "find-experts",
    data: { ...screenedExperts, source_asked: "openalex", fallback: "OpenAlex's daily budget is spent for this IP address (a free OPENALEX_API_KEY gives $1 a day of its own)." } satisfies ExpertsOutput,
  },
  snowball: { view: "snowball", data: snowballed },
  "snowball-topic": {
    view: "snowball",
    data: { ...snowballed, topic: "scoping review", filters: ["works whose titles hold “scoping review”", "published since 2020"], published_since: 2020, works_eligible: 12, works_checked: 12, dois_searched: 12, works_with_ids: 2, large_teams: [] } satisfies SnowballOutput,
  },
  "snowball-empty": {
    view: "snowball",
    data: { ...snowballed, page: { offset: 0, count: 0, rows: 25, total: 0, next: null }, people: [], network: { nodes: snowballed.network.nodes.slice(0, 1), links: [] }, large_teams: [] } satisfies SnowballOutput,
  },
  "experts-screened-none": {
    view: "find-experts",
    data: {
      ...screenedExperts, page: { offset: 0, count: 0, rows: 25, total: 0, next: null }, people: [],
      screening: { ...screenedExperts.screening!, rank_by: "relevance", published_since: null, min_matching_works: 0, countries: [{ code: "CA", name: "Canada" }], roles: ["librarian"], passed: 0, complete: true, candidates: 42, screened: 42, unreadable: 0,
        excluded: [{ reason: "no current position in the country, department or role asked for", count: 35 }, { reason: "no current position on the record", count: 7 }],
        filters: ["working now in Canada", "with a role named “librarian”"] },
    } satisfies ExpertsOutput,
  },
  record: { view: "record", data: record },
  "record-bare": { view: "record", data: bare },
  "record-retired": { view: "record", data: { ...record, deprecated_id: iD(9) } satisfies RecordOutput },
  works: { view: "works", data: works },
  "works-filtered": { view: "works", data: worksFiltered },
  "works-none": { view: "works", data: worksPage([], 0, { total_all: 0, types: [], years: null, orcid: bare.orcid, url: bare.url, name: bare.name }) },
  funding: { view: "funding", data: fundings },
  "funding-none": { view: "funding", data: { ...fundings, total: 0, fundings: [] } satisfies FundingListOutput },
  "export-ris": { view: "export-ris", data: exported("ris") },
  "export-bibtex": { view: "export-bibtex", data: exported("bibtex") },
  conflicts: { view: "check-conflicts", data: conflicts },
  "conflicts-clear": {
    view: "check-conflicts",
    data: { ...conflicts, authors: conflicts.authors.map((a) => ({ ...a, conflicts: 0 })), reviewers: conflicts.reviewers.slice(2, 5), reviewers_from: "given", list_label: null, pairs: [], pairs_checked: 6 } satisfies ConflictsOutput,
  },
  "export-csv": { view: "export-csv", data: csv },
  reviewers: { view: "find-reviewers", data: reviewers },
  "reviewers-fallback": {
    view: "find-reviewers",
    data: { ...reviewers, source: "orcid", fallback: "OpenAlex's free daily budget is spent: it resets at midnight UTC.", openalex: null, screening: screenedExperts.screening, suggested: screenedExperts.people, query: screenedExperts.solr_query, left_out: [] } satisfies ReviewersOutput,
  },
  panel: { view: "build-panel", data: panel },
  collected: { view: "collect-works", data: collection },
  "collected-types": {
    view: "collect-works",
    data: { ...collection, work_types: ["book-chapter", "preprint"], filters: [...collection.filters, "of type Book chapter or Preprint"], page: { offset: 0, count: 2, rows: 25, total: 6, next: null }, works: [collectedWorks[2], collectedWorks[3]] } satisfies CollectedWorksOutput,
  },
  "panel-short": {
    view: "build-panel",
    data: { ...panel, size: 5, members: panel.members.slice(0, 2), alternates: [], countries: [{ code: "US", name: "United States", count: 1 }, { code: "GB", name: "United Kingdom", count: 1 }], stages: [{ stage: "mid", count: 1 }, { stage: "senior", count: 1 }], gaps: ["Only 2 of 5 could be picked from 6 within these limits; of the others, 3 at an institution already on the panel, 1 published with a member.", "No early-career member (earliest work under 10 years ago)."] } satisfies PanelOutput,
  },
};

// A view can also be shown with data saved from a real call:
//   npm run preview -- --with works=/path/to/structured-content.json
// which adds the page <view>-given.html
const given = process.argv.indexOf("--with");
if (given >= 0 && process.argv[given + 1]) {
  const [view, ...file] = process.argv[given + 1].split("=");
  PAGES[`${view}-given`] = { view, data: JSON.parse(readFileSync(file.join("="), "utf8")) as object };
}

if (!existsSync(UI)) {
  console.error(`${UI}/ not found. Run "npm run build" first.`);
  process.exit(1);
}

// A view added later without preview data should not go unnoticed
const built = readdirSync(UI).filter(f => f.endsWith(".html")).map(f => basename(f, ".html"));
const shown = new Set(Object.values(PAGES).map(p => p.view));
const missing = built.filter(view => !shown.has(view));
if (missing.length > 0) {
  console.error(`No preview data for: ${missing.join(", ")}. Add them to PAGES in scripts/preview.ts.`);
  process.exit(1);
}

// What the tool was asked, for the views whose folded label quotes it
const ARGS: Record<string, Record<string, unknown>> = {
  search: { query: "Ada Example" },
  record: { orcid_id: record.orcid },
  works: { orcid_id: record.orcid, count: 10 },
  funding: { orcid_id: record.orcid },
};

// What the views get when they call a tool themselves
const REPLIES: Record<string, object> = {
  orcid_read_record: record,
  orcid_read_works: works,
  orcid_read_funding: fundings,
  orcid_export_ris: exported("ris"),
  orcid_export_bibtex: exported("bibtex"),
};

const json = (value: unknown): string => JSON.stringify(value).replace(/</g, "\\u003c");

// Plays the host for every frame on the page. The page's address can end in
// #dark, #open or #dark-open: dark theme, and views that start open.
// #open-press0 also presses the first count that opens a list.
// #open-act0 presses the first card's "Profile" button.
const HOST_SCRIPT = `
  const flags = location.hash.slice(1).split("-");
  const stacked = document.body.classList.contains("stacked");
  for (const page of PAGES) {
    const frame = document.createElement("iframe");
    frame.title = page.name;
    // A frame takes its light or dark preference from the colour scheme of the element that embeds it
    frame.style.colorScheme = flags.includes("dark") ? "dark" : "light";
    frame.srcdoc = flags.includes("open") ? page.html.replace("<html", '<html data-views-start="open"') : page.html;
    document.body.appendChild(frame);
    const send = (message) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...message }, "*");
    window.addEventListener("message", (event) => {
      const m = event.data;
      if (event.source !== frame.contentWindow || !m || m.jsonrpc !== "2.0") return;
      if (m.method === "ui/initialize") {
        send({ id: m.id, result: {
          protocolVersion: m.params.protocolVersion,
          hostInfo: { name: "preview", version: "1.0.0" },
          hostCapabilities: { serverTools: {}, openLinks: {} },
          hostContext: {},
        } });
      } else if (m.method === "ui/notifications/initialized") {
        send({ method: "ui/notifications/tool-input", params: { arguments: page.args } });
        send({ method: "ui/notifications/tool-result", params: { content: [{ type: "text", text: "preview" }], structuredContent: page.data } });
        // A still picture taken part-way through a transition shows neither state, so stills get none
        if (flags.some((f) => /^(press|act)\\d+$/.test(f))) frame.contentDocument.head.insertAdjacentHTML("beforeend", "<style>* { transition: none !important; }</style>");
        // #press0, #press1…: press the view's nth count that opens a list, for a picture of the list open
        const press = flags.find((f) => /^press\\d+$/.test(f));
        if (press) setTimeout(() => frame.contentDocument.querySelectorAll(".badge-button")[Number(press.slice(5))]?.click(), 400);
        // #act0, #act1…: press the view's nth card button that opens something under the card, such as a profile
        const act = flags.find((f) => /^act\\d+$/.test(f));
        if (act) setTimeout(() => frame.contentDocument.querySelectorAll(".metric-row button.link-button[aria-expanded]")[Number(act.slice(3))]?.click(), 400);
      } else if (m.method === "ui/notifications/size-changed") {
        // As a host does: the frame is as tall as the view says it is
        if (m.params && m.params.height) frame.dataset.height = String(Math.ceil(m.params.height));
        if (stacked && m.params && m.params.height) frame.style.height = m.params.height + "px";
      } else if (m.method === "tools/call" && REPLIES[m.params.name]) {
        // What a view fetches for itself: the same made-up data, so the lists it opens in place can be looked at
        send({ id: m.id, result: { content: [{ type: "text", text: "preview" }], structuredContent: REPLIES[m.params.name] } });
      } else if (m.id !== undefined && m.method) {
        send({ id: m.id, result: { isError: true, content: [{ type: "text", text: "This is a preview: there is no server to ask." }] } });
      }
    });
  }
`;

function writePage(file: string, title: string, names: string[], stacked: boolean): void {
  const pages = names.map((name) => {
    const { view, data } = PAGES[name];
    return { name, html: readFileSync(join(UI, `${view}.html`), "utf8"), data, args: ARGS[name] ?? {} };
  });
  const pageHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Preview: ${title}</title>
<style>
  html, body { margin: 0; height: 100%; background: #888; }
  iframe { display: block; width: 100%; height: 100%; border: 0; }
  body.stacked { height: auto; max-width: 760px; margin: 0 auto; padding: 12px; background: #e9e6df; }
  body.stacked iframe { height: 60px; margin-bottom: 10px; border-radius: 8px; }
</style>
</head>
<body${stacked ? ' class="stacked"' : ""}>
<script>
  const PAGES = ${json(pages)};
  const REPLIES = ${json(REPLIES)};
${HOST_SCRIPT}
</script>
</body>
</html>
`;
  writeFileSync(join(OUT, file), pageHtml);
}

mkdirSync(OUT, { recursive: true });
for (const name of Object.keys(PAGES)) writePage(`${name}.html`, name, [name], false);
// Every view in one column, each frame as tall as its view asks, the way a
// conversation stacks them. This is the page for checking the folded labels.
writePage("all.html", "all views", Object.keys(PAGES), true);
console.log(`${Object.keys(PAGES).length} preview pages and all.html in ${OUT}/`);
