export const SERVER_NAME = "orcid-mcp-app";
export const SERVER_VERSION = "0.8.1";

/** ORCID's Public API. It answers without credentials; with them it allows more reads a day. */
export const API_URL = "https://pub.orcid.org/v3.0";

/** Where registered clients exchange their ID and secret for a token */
export const TOKEN_URL = "https://orcid.org/oauth/token";

/** Where a record is read by a person */
export const ORCID_ORG = "https://orcid.org";

/** How long one request may take. A record with thousands of works is several megabytes. */
export const REQUEST_TIMEOUT_MS = 60_000;

// ORCID's limits (its FAQ "What are the API limits?", read December 2026):
// 12 requests a second with a burst of 40, for everyone; 25,000 reads a day for
// each IP address without credentials, 100,000 a day for each registered
// client. Going over the burst gets a 503. The app sends one request at a
// time, this far apart, so it stays well inside the per-second limit.
export const REQUEST_GAP_MS = 100;

export const DEFAULT_ROWS = 25;
/** Most researchers or works one page holds. ORCID allows 1,000 search rows; a view of more than 100 cards is no use. */
export const MAX_ROWS = 100;
/** ORCID's Public API pages a search only this far */
export const MAX_OFFSET = 10_000;

/** Full work records are fetched this many to a request (ORCID's limit) */
export const WORK_BATCH = 100;

/** Records kept in memory, so listing a person's works after reading their profile does not fetch the record again */
export const RECORD_CACHE_SIZE = 8;
export const RECORD_CACHE_MS = 10 * 60 * 1000;
/** Full work records kept in memory, so exports and paging do not fetch them again */
export const SEEN_MAX_WORKS = 3000;

/** Most works one export holds when they are named by put-code. The views' selection limit is the same number. */
export const EXPORT_MAX_WORKS = 200;
/** A file with more records than this is left out of the text reply unless asked for */
export const INLINE_FILE_MAX_RECORDS = 100;

/** An abstract in a list reply is cut to this many characters; exports carry all of it */
export const LIST_ABSTRACT_CHARS = 600;
/** Contributors named for each work in a list reply; the view and exports get them all */
export const LIST_CONTRIBUTORS = 5;

/** ORCID's affiliation sections, in the order a profile shows them */
export const AFFILIATION_KINDS = [
  "employment", "education", "qualification", "invited-position", "distinction", "membership", "service",
] as const;

export const AFFILIATION_LABELS: Record<(typeof AFFILIATION_KINDS)[number], string> = {
  employment: "Employment",
  education: "Education",
  qualification: "Qualifications",
  "invited-position": "Invited positions",
  distinction: "Distinctions",
  membership: "Memberships",
  service: "Service",
};

/** What ORCID's work types are called. A type not listed here is shown with its hyphens as spaces. */
export const WORK_TYPE_LABELS: Record<string, string> = {
  "journal-article": "Journal article",
  "book": "Book",
  "book-chapter": "Book chapter",
  "book-review": "Book review",
  "edited-book": "Edited book",
  "conference-paper": "Conference paper",
  "conference-abstract": "Conference abstract",
  "conference-poster": "Conference poster",
  "conference-presentation": "Conference presentation",
  "conference-proceedings": "Conference proceedings",
  "conference-output": "Conference output",
  "dissertation-thesis": "Dissertation or thesis",
  "dissertation": "Dissertation or thesis",
  "preprint": "Preprint",
  "working-paper": "Working paper",
  "report": "Report",
  "review": "Review",
  "data-set": "Dataset",
  "software": "Software",
  "data-management-plan": "Data management plan",
  "magazine-article": "Magazine article",
  "newspaper-article": "Newspaper article",
  "newsletter-article": "Newsletter article",
  "encyclopedia-entry": "Encyclopedia entry",
  "dictionary-entry": "Dictionary entry",
  "online-resource": "Online resource",
  "website": "Website",
  "blog-post": "Blog post",
  "lecture-speech": "Lecture or speech",
  "public-speech": "Public speech",
  "patent": "Patent",
  "translation": "Translation",
  "supervised-student-publication": "Supervised student publication",
  "standards-and-policy": "Standard or policy",
  "technical-standard": "Technical standard",
  "research-tool": "Research tool",
  "research-technique": "Research technique",
  "annotation": "Annotation",
  "physical-object": "Physical object",
  "other": "Other",
};

/** What ORCID's funding types are called */
export const FUNDING_TYPE_LABELS: Record<string, string> = {
  grant: "Grant",
  contract: "Contract",
  award: "Award",
  "salary-award": "Salary award",
};

/** What the kinds of identifier on a work are called. One not listed is shown as ORCID names it. */
export const ID_LABELS: Record<string, string> = {
  doi: "DOI",
  pmid: "PubMed",
  pmc: "PubMed Central",
  isbn: "ISBN",
  issn: "ISSN",
  arxiv: "arXiv",
  eid: "Scopus",
  wosuid: "Web of Science",
  handle: "Handle",
  uri: "Link",
  urn: "URN",
  ssrn: "SSRN",
  osti: "OSTI",
  bibcode: "Bibcode",
  "source-work-id": "Source's ID",
  "other-id": "Other ID",
};

export const SEARCH_TYPES = ["name", "affiliation", "keyword", "doi", "advanced"] as const;
export const WORK_SORTS = ["newest", "oldest", "title", "type"] as const;

// ---------- Finding experts on a topic ----------

/** The parts of a record a topic is looked for in */
export const TOPIC_FIELDS = ["titles", "keywords", "biography", "funding"] as const;

/** ORCID's search field for each part. Titles are the richest by far: "systematic review" is in 441,744 people's work titles and 1,254 people's keywords (December 2026). */
export const TOPIC_FIELD_SOLR: Record<(typeof TOPIC_FIELDS)[number], string> = {
  titles: "work-titles",
  keywords: "keyword",
  biography: "biography",
  funding: "funding-titles",
};

export const TOPIC_FIELD_LABELS: Record<(typeof TOPIC_FIELDS)[number], string> = {
  titles: "work titles",
  keywords: "keywords",
  biography: "biographies",
  funding: "grant titles",
};

/** When someone was at the institution asked for */
export const INSTITUTION_WHEN = ["current", "past", "any"] as const;

export const EXPERT_SORTS = ["relevance", "recently_updated"] as const;

/** Most words or phrases one topic search joins, with its synonyms and requirements together */
export const MAX_TOPIC_TERMS = 12;

/** How a topic search's results can be ordered once their records are read */
export const EXPERT_RANKS = ["relevance", "matching_works", "recent_matching_works"] as const;

/** Candidates read by default when a topic search screens or ranks, and at most. ORCID's pacing makes each about a tenth of a second. */
export const SCREEN_DEFAULT = 100;
export const SCREEN_MAX = 200;
/** Records read at once while screening; ORCID's pacing spaces their sending */
export const SCREEN_WORKERS = 6;
/** Screened candidate lists kept, and for how long, so paging and changing a filter do not read the records again */
export const SCREEN_CACHE_SIZE = 4;
export const SCREEN_CACHE_MS = 10 * 60 * 1000;
/** "Recent" matching works: this year and the four before */
export const RECENT_YEARS = 5;
/** Matching titles kept for each person */
export const SCREEN_TITLES = 5;
/** Countries, departments or roles one search may ask for */
export const MAX_POSITION_TERMS = 10;

/** Works a snowball checks by default, and at most: each with a DOI is one search, about a tenth of a second at ORCID's pace */
export const SNOWBALL_DEFAULT_WORKS = 50;
export const SNOWBALL_MAX_WORKS = 200;
/** A work with more people on ORCID than this is a large team: left out by default, as it would swamp the list */
export const SNOWBALL_DEFAULT_TEAM = 50;
export const SNOWBALL_MAX_TEAM = 500;
/** Searches a snowball runs at once; ORCID's pacing spaces their sending */
export const SNOWBALL_WORKERS = 6;
/** iDs looked up in one search, for people found only in contributor lists */
export const SNOWBALL_ID_BATCH = 50;
/** People drawn in the network, at most: the ones sharing most */
export const NETWORK_NODES = 30;
/** Shared works kept for each person */
export const SHARED_TITLES = 5;
/** Snowballs kept, and for how long, so paging does not search again */
export const SNOWBALL_CACHE_SIZE = 4;
export const SNOWBALL_CACHE_MS = 10 * 60 * 1000;

/** Where a topic search's candidates come from: ORCID's own search, or OpenAlex's ranking of authors by matching works */
export const EXPERT_SOURCES = ["orcid", "openalex"] as const;

export const OPENALEX_URL = "https://api.openalex.org";
export const OPENALEX_TIMEOUT_MS = 30_000;
/** Authors OpenAlex ranks for one search, and reads in two requests of 100 */
export const OPENALEX_AUTHORS = 200;
export const OPENALEX_AUTHOR_BATCH = 100;
/** Works with more authors than this are left out by default: a consortium paper would fill the ranking with its outside coauthors */
export const OPENALEX_DEFAULT_AUTHORS = 20;
export const OPENALEX_MAX_AUTHORS = 500;
/** Authors without an ORCID iD named in a reply, at most */
export const OPENALEX_UNLINKED_NAMED = 5;

/** A conflict check reads every record: up to this many on each side */
export const CONFLICT_MAX_AUTHORS = 20;
export const CONFLICT_MAX_REVIEWERS = 50;
/** Years looked back for shared works and organisations: four, as the NSF's 48 months */
export const CONFLICT_DEFAULT_YEARS = 4;
export const CONFLICT_MAX_YEARS = 20;
export const CONFLICT_WORKERS = 6;
/** An author's works in the window read in full for the coauthors they name, newest first */
export const CONFLICT_NAMED_WORKS = 200;
/** Shared works kept for each pair */
export const CONFLICT_WORKS = 5;
/** Records read for a check, kept for a few minutes so a second check with a changed list reads only the new people */
export const CONFLICT_CACHE_SIZE = 200;
export const CONFLICT_CACHE_MS = 10 * 60 * 1000;
/** A title shorter than this, or of fewer words, is too common ("Editorial") to say two works are one */
export const CONFLICT_TITLE_CHARS = 20;
export const CONFLICT_TITLE_WORDS = 3;

/** People in one CSV file, at most */
export const CSV_MAX_PEOPLE = 1000;
/** iDs looked up in one search, when a CSV is made from iDs */
export const CSV_ID_BATCH = 50;
/** Rows shown in the CSV view's preview */
export const CSV_PREVIEW_ROWS = 10;

/** Ranked candidates checked for conflicts with the authors by the reviewer finder */
export const REVIEWERS_DEFAULT_CANDIDATES = 30;
/** A reviewer should have published on the topic more than once */
export const REVIEWERS_DEFAULT_MIN_WORKS = 2;

/** A panel's size, and the people it is drawn from */
export const PANEL_DEFAULT_SIZE = 5;
export const PANEL_MAX_SIZE = 20;
export const PANEL_MAX_PEOPLE = 50;
/** Alternates named beside a panel, and people passed over listed */
export const PANEL_ALTERNATES = 5;
export const PANEL_PASSED_OVER = 10;
/** Places on the list a person who adds a country or career stage not yet on the panel may jump, for each */
export const PANEL_BALANCE_PLACES = 5;
/** Years since the earliest dated work that mark mid and senior career */
export const CAREER_MID_YEARS = 10;
export const CAREER_SENIOR_YEARS = 20;

/** People whose works one collection reads, and the works it lists per page */
export const COLLECT_MAX_PEOPLE = 50;
/** How a collection of works is ordered: newest first, works most people list first, or by title */
export const COLLECT_SORTS = ["newest", "most_listed", "title"] as const;
/** Collections kept for export by their id */
export const COLLECTIONS_KEPT = 4;
