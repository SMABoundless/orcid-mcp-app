// The shapes the tools return as structured content, and the views read.
// Nothing here is ORCID's own format: every field is one the app has already
// tidied, so a view never has to know how ORCID nests a date or a name.
import type { AFFILIATION_KINDS, COLLECT_SORTS, EXPERT_RANKS, EXPERT_SORTS, EXPERT_SOURCES, INSTITUTION_WHEN, SEARCH_TYPES, TOPIC_FIELDS, WORK_SORTS } from "./constants.js";

export type SearchType = (typeof SEARCH_TYPES)[number];
export type TopicField = (typeof TOPIC_FIELDS)[number];
export type InstitutionWhen = (typeof INSTITUTION_WHEN)[number];
export type ExpertSort = (typeof EXPERT_SORTS)[number];
export type ExpertRank = (typeof EXPERT_RANKS)[number];
export type ExpertSource = (typeof EXPERT_SOURCES)[number];
export type WorkSort = (typeof WORK_SORTS)[number];
export type CollectSort = (typeof COLLECT_SORTS)[number];
export type AffiliationKind = (typeof AFFILIATION_KINDS)[number];

export interface FullTextLink {
  url: string;
  /** What the destination is called, e.g. "LibKey" or "Example University Library" */
  via: string;
}

/** One page of a longer list */
export interface OffsetPage {
  /** How many came before this page */
  offset: number;
  /** How many are on this page */
  count: number;
  /** How many a page was asked to hold */
  rows: number;
  total: number;
  /** The offset of the next page, or null on the last */
  next: number | null;
}

// ---------- Search ----------

/** A researcher as a search finds them */
export interface PersonOutput {
  /** 0000-0002-1825-0097 */
  orcid: string;
  url: string;
  /** The name they publish under when they gave one, else given then family name */
  name: string;
  given: string | null;
  family: string | null;
  credit_name: string | null;
  other_names: string[];
  /** Every organisation on the record, past and present, as ORCID lists them: not in date order */
  institutions: string[];
  /** Only addresses the person made public */
  emails: string[];
}

export interface SearchOutput {
  query: string;
  search_type: SearchType;
  /** The organisation the search was narrowed to, when one was given */
  affiliation: string | null;
  /** The query as it was sent to ORCID, so it can be read, corrected and reused with search_type advanced */
  solr_query: string;
  page: OffsetPage;
  /** True when there are more results than ORCID will page to */
  capped: boolean;
  people: PersonOutput[];
}

/** People found by topic, with the filters that narrowed them */
export interface ExpertsOutput {
  topic: string;
  /** Other words for the topic, any of which may match */
  synonyms: string[];
  /** Words or phrases that must match as well */
  also_require: string[];
  /** The parts of a record searched */
  search_in: TopicField[];
  institution: string | null;
  institution_when: InstitutionWhen;
  exclude_institution: string | null;
  has_funding: boolean;
  /** ISSN of a journal the people review for, as 1234-567X */
  reviews_for: string | null;
  /** Records changed on or after this date, as YYYY-MM-DD */
  active_since: string | null;
  sort: ExpertSort;
  /** The filters as a reader would say them, e.g. "currently at Northwestern University" */
  filters: string[];
  /** Anything about how the search was read that the reader should know */
  notes: string[];
  solr_query: string;
  /** With screening, the page of people who passed it; without, the page of ORCID's results */
  page: OffsetPage;
  capped: boolean;
  people: ExpertPerson[];
  /** How the candidates' records were read, filtered and ranked; null when they were not */
  screening: ScreeningSummary | null;
  /** The source asked for */
  source_asked: ExpertSource;
  /** The source used: orcid when OpenAlex was asked for but could not be used */
  source: ExpertSource;
  /** Why OpenAlex was not used, when it was asked for */
  fallback: string | null;
  /** How OpenAlex ranked the authors; null when it did not */
  openalex: OpenAlexSummary | null;
}

/** An organisation as OpenAlex knows it */
export interface OpenAlexInstitution {
  name: string;
  /** Two-letter code */
  country: string | null;
  /** https://openalex.org/I… */
  id: string;
  ror: string | null;
}

/** What OpenAlex says about one author */
export interface OpenAlexAuthorOutput {
  /** https://openalex.org/A… */
  id: string;
  /** Works matching the topic and limits */
  matching_works: number;
  works_count: number;
  cited_by_count: number;
  h_index: number | null;
  /** Where OpenAlex last saw them publish */
  institutions: OpenAlexInstitution[];
}

export interface OpenAlexSummary {
  /** Works OpenAlex matched: topic in title or abstract, with the limits */
  works_matched: number;
  /** Authors of those works OpenAlex ranked and the app read, most matching works first */
  authors_read: number;
  /** Authors read who passed the institution, country and count limits */
  kept: number;
  /** Of those, how many have no ORCID iD in OpenAlex, and the first of them */
  unlinked: number;
  unlinked_named: { name: string; matching_works: number; url: string }[];
  /** Linked to ORCID but left out by ORCID's own filters (grants, peer reviews, recent change) */
  orcid_filtered: number;
  institution: OpenAlexInstitution | null;
  excluded_institution: OpenAlexInstitution | null;
  max_authors: number;
  /** Why the others were left out, the first reason for each */
  excluded: { reason: string; count: number }[];
  /** The limits as a reader would say them */
  filters: string[];
  /** What OpenAlex charged for this search, in US dollars */
  cost_usd: number;
  /** True when an OpenAlex key was sent: a key has its own daily budget */
  key: boolean;
  /** The ranking request, without the key, to rerun or check it */
  query_url: string;
}

/** A position someone holds now: an employment on their record with no end date, or one still to end */
export interface CurrentPosition {
  organization: string;
  department: string | null;
  role: string | null;
  /** Two-letter code */
  country: string | null;
  /** "2019-08-01", "2019-08" or "2019" */
  start: string | null;
}

/** A work whose title matched the topic */
export interface MatchedWork {
  title: string;
  year: number | null;
  type_label: string;
  url: string | null;
}

export interface YearCount {
  year: number;
  count: number;
}

/** What reading one candidate's record found */
export interface PersonScreening {
  /** Works on the record, each counted once however many sources list it */
  works: number;
  /** Works whose title matches the topic or a synonym, in any year */
  matching_works: number;
  /** Matching works published in the years asked for; null when none were */
  in_range: number | null;
  /** Matching works from this year and the four before */
  recent_matching_works: number;
  first_year: number | null;
  last_year: number | null;
  /** Matching works with a year, counted by year, oldest first */
  by_year: YearCount[];
  /** The most recent matching works */
  matching_titles: MatchedWork[];
  positions: CurrentPosition[];
}

export interface ExpertPerson extends PersonOutput {
  /** Null when the records were not read */
  screening: PersonScreening | null;
  /** Null when OpenAlex did not rank the list */
  openalex: OpenAlexAuthorOutput | null;
}

export interface ScreeningSummary {
  rank_by: ExpertRank;
  published_since: number | null;
  published_until: number | null;
  /** Matching works a person needed, in the years asked for when there were any */
  min_matching_works: number;
  countries: { code: string; name: string }[];
  departments: string[];
  roles: string[];
  /** The first year counted as recent */
  recent_from: number;
  /** Most candidates read */
  limit: number;
  /** Everyone ORCID's search found */
  candidates: number;
  /** Candidates whose records were read */
  screened: number;
  /** Candidates whose records could not be read: left out */
  unreadable: number;
  passed: number;
  /** Why the others were left out, the first reason for each */
  excluded: { reason: string; count: number }[];
  /** True when every candidate was read */
  complete: boolean;
  /** The screening as a reader would say it, e.g. "with at least 2 matching works from 2020 on" */
  filters: string[];
}

// ---------- A record ----------

export interface LinkOutput {
  name: string | null;
  url: string;
}

/** One of a person's other identifiers: Scopus Author ID, ResearcherID, ISNI… */
export interface PersonIdOutput {
  /** As ORCID names it, e.g. "Scopus Author ID" */
  type: string;
  value: string;
  url: string | null;
}

export interface OrganizationOutput {
  name: string;
  city: string | null;
  region: string | null;
  /** Two-letter code */
  country: string | null;
  /** The organisation's identifier, when the record carries one: a ROR address in most new records */
  id: string | null;
  /** ROR, GRID, RINGGOLD, FUNDREF… */
  id_source: string | null;
  /** Where that identifier leads, when it is an address */
  id_url: string | null;
}

export interface AffiliationOutput {
  kind: AffiliationKind;
  organization: OrganizationOutput;
  role: string | null;
  department: string | null;
  /** "2019-08-01", "2019-08" or "2019" */
  start: string | null;
  end: string | null;
  url: string | null;
  /** Who added it to the record: the person, or an organisation such as their employer */
  source: string | null;
}

export interface AffiliationSection {
  kind: AffiliationKind;
  label: string;
  items: AffiliationOutput[];
}

export interface RecordOutput {
  orcid: string;
  url: string;
  name: string;
  given: string | null;
  family: string | null;
  credit_name: string | null;
  other_names: string[];
  biography: string | null;
  keywords: string[];
  links: LinkOutput[];
  emails: string[];
  countries: string[];
  identifiers: PersonIdOutput[];
  /** Only the sections that have entries */
  sections: AffiliationSection[];
  counts: {
    works: number;
    fundings: number;
    /** Reviews, counted one by one */
    peer_reviews: number;
  };
  /** When the record last changed, as a date */
  last_modified: string | null;
  /** The iD that was asked for, when it is a retired duplicate that ORCID points on to this record */
  deprecated_id: string | null;
}

// ---------- Works ----------

export interface ContributorOutput {
  name: string;
  orcid: string | null;
  /** author, editor, chair or co-chair… as the record gives it */
  role: string | null;
}

export interface WorkIdOutput {
  /** doi, pmid, isbn… as ORCID types it */
  type: string;
  label: string;
  value: string;
  url: string | null;
  /** self: the work itself. part-of: what it is part of (a journal's ISSN, a book's ISBN). version-of, funded-by */
  relationship: string | null;
}

export interface WorkOutput {
  /** ORCID's number for this entry on this person's record */
  put_code: string;
  title: string;
  subtitle: string | null;
  translated_title: string | null;
  type: string;
  type_label: string;
  year: number | null;
  /** "2015-05-28", "2015-05" or "2015" */
  date: string | null;
  /** The journal, book or conference, when the record names one */
  container: string | null;
  /** Read from the citation the record carries, when it has one: ORCID has no fields of its own for these */
  volume: string | null;
  issue: string | null;
  pages: string | null;
  publisher: string | null;
  doi: string | null;
  /** Where the work is: its DOI's address, else the link on the record */
  url: string | null;
  ids: WorkIdOutput[];
  /** Filled only when `detailed` is true: ORCID's lists of works do not carry them */
  contributors: ContributorOutput[];
  contributor_count: number;
  /** Where the contributors came from: the record's own list, or the authors named in its citation */
  contributors_from: "record" | "citation" | null;
  abstract: string | null;
  abstract_truncated: boolean;
  /** True when the full record was read, so contributors and abstract are what the record holds */
  detailed: boolean;
  /** Who added it: the person, or a service such as Crossref or Scopus */
  source: string | null;
  /** How many entries of this same work the record holds, from different sources; the preferred one is shown */
  versions: number;
  full_text: FullTextLink | null;
}

export interface TypeCount {
  type: string;
  label: string;
  count: number;
}

export interface WorksOutput {
  orcid: string;
  url: string;
  /** The person's name, when the record gives one */
  name: string | null;
  page: OffsetPage;
  /** Works on the record before any filter */
  total_all: number;
  sort: WorkSort;
  /** The filters in force, in words */
  filters: string[];
  /** Counts by type across the whole record, most common first */
  types: TypeCount[];
  /** The earliest and latest publication years on the record */
  years: { first: number; last: number } | null;
  works: WorkOutput[];
  deprecated_id: string | null;
}

// ---------- Funding ----------

export interface FundingOutput {
  put_code: string;
  title: string;
  type: string;
  type_label: string;
  funder: OrganizationOutput | null;
  start: string | null;
  end: string | null;
  grant_numbers: { value: string; url: string | null }[];
  url: string | null;
  source: string | null;
}

export interface FundingListOutput {
  orcid: string;
  url: string;
  name: string | null;
  total: number;
  fundings: FundingOutput[];
  deprecated_id: string | null;
}

// ---------- Export ----------

export interface ExportOutput {
  format: "ris" | "bibtex";
  filename: string;
  mime_type: string;
  content: string;
  records: number;
  abstracts: boolean;
  duplicates_removed: number;
  /** Put-codes asked for that the record does not hold */
  not_found: string[];
  /** Whose works they are, when all come from one record */
  orcid: string | null;
  exported_at: string;
}

// ---------- Snowball ----------

/** A work the seed shares with someone */
export interface SharedWork {
  title: string;
  year: number | null;
  doi: string | null;
  url: string | null;
}

/** How someone was found: they list one of the seed's DOIs on their own record, or the seed's work names them as a contributor with their iD */
export type FoundBy = "doi" | "contributors";

export interface SnowballPerson extends PersonOutput {
  /** Works of the seed's that this person shares */
  shared: number;
  /** The most recent year of a shared work */
  last_year: number | null;
  found_by: FoundBy[];
  /** The most recent shared works */
  shared_works: SharedWork[];
}

export interface NetworkNode {
  orcid: string;
  name: string;
  /** Works shared with the seed; the seed's own node has its works checked */
  shared: number;
  seed: boolean;
}

export interface NetworkLink {
  source: string;
  target: string;
  /** Works the two share among those checked */
  weight: number;
}

export interface SnowballOutput {
  seed: { orcid: string; name: string; url: string };
  /** The iD asked for, when it is a retired duplicate ORCID points on from */
  deprecated_id: string | null;
  /** Only the seed's works whose titles hold these words or phrases */
  topic: string | null;
  synonyms: string[];
  published_since: number | null;
  published_until: number | null;
  max_works: number;
  max_team: number;
  min_shared: number;
  /** The limits as a reader would say them */
  filters: string[];
  /** Works on the seed's record */
  works_total: number;
  /** Works that pass the topic and year limits */
  works_eligible: number;
  /** Works checked: the newest eligible ones, up to max_works */
  works_checked: number;
  /** Checked works with a DOI, each searched for */
  dois_searched: number;
  /** Checked works whose contributor lists name people by iD */
  works_with_ids: number;
  /** Works left out for having more people on ORCID than max_team */
  large_teams: SharedWork[];
  /** Searches that failed */
  failed: number;
  page: OffsetPage;
  people: SnowballPerson[];
  network: { nodes: NetworkNode[]; links: NetworkLink[] };
}

// ---------- Conflicts of interest ----------

/** One person in a conflict check */
export interface ConflictPerson {
  orcid: string;
  /** The iD as given, when it is a retired duplicate of `orcid` */
  deprecated_id: string | null;
  url: string;
  name: string;
  /** Where they work now, by their record */
  organizations: string[];
  /** Their works published in the years checked */
  works_in_window: number;
  /** How many people on the other side they share a work or an organisation with */
  conflicts: number;
  /** Why the record could not be read; null when it was */
  error: string | null;
}

/** An organisation two people were at in the same years */
export interface ConflictOrganization {
  organization: string;
  /** The organisation's ROR or other identifier address, when the records carry one */
  id_url: string | null;
  /** First and last year both were there; to is null when both still are */
  from: number | null;
  to: number | null;
  /** What each was there: employment, education, qualification or invited-position, and the role when given */
  author_kind: AffiliationKind;
  author_role: string | null;
  reviewer_kind: AffiliationKind;
  reviewer_role: string | null;
  /** The department, when both records name the same one */
  department: string | null;
}

/** An author and a reviewer with something in common in the years checked */
export interface ConflictPair {
  author: string;
  reviewer: string;
  /** Works both list, newest first, the first few */
  works: SharedWork[];
  work_count: number;
  organizations: ConflictOrganization[];
}

export interface ConflictsOutput {
  years: number;
  /** The years checked, from and to, both included */
  from: number;
  to: number;
  authors: ConflictPerson[];
  reviewers: ConflictPerson[];
  /** Where the reviewers came from: the iDs given, or the people list last shown */
  reviewers_from: "given" | "list";
  /** What that list was, when reviewers came from one */
  list_label: string | null;
  /** People on that list past the most one check takes */
  list_left_out: number;
  /** Pairs with a shared work or organisation, in the reviewers' order */
  pairs: ConflictPair[];
  /** Pairs compared: both records read, and not the same person */
  pairs_checked: number;
  /** iDs given on both sides, not compared with themselves */
  same_person: string[];
}

// ---------- CSV export ----------

export interface CsvOutput {
  format: "csv";
  filename: string;
  mime_type: string;
  content: string;
  /** People in the file */
  records: number;
  columns: string[];
  /** What the list was: "experts on “scoping review”", or "the iDs given" */
  list_label: string;
  /** The tool that made the list, when the file is the last list shown */
  list_tool: string | null;
  /** iDs given that ORCID's search did not find */
  not_found: string[];
  duplicates_removed: number;
  exported_at: string;
}

// ---------- Reviewers ----------

export interface ReviewersOutput {
  topic: string;
  synonyms: string[];
  /** The manuscript's or grant's authors, as read */
  authors: ConflictPerson[];
  /** The years conflicts were looked for in */
  years: number;
  from: number;
  to: number;
  source_asked: ExpertSource;
  source: ExpertSource;
  /** Why OpenAlex was asked for but not used; null when it was used or not asked for */
  fallback: string | null;
  openalex: OpenAlexSummary | null;
  screening: ScreeningSummary | null;
  /** The limits as a reader would say them */
  filters: string[];
  notes: string[];
  /** The ranking request sent to OpenAlex, or the search sent to ORCID */
  query: string;
  /** Ranked candidates found, the authors themselves left out */
  candidates_found: number;
  /** Of those, the first ones checked for conflicts */
  candidates_checked: number;
  /** Checked and clear, in rank order */
  suggested: ExpertPerson[];
  /** Checked and left out, with what they share with an author */
  left_out: { person: ConflictPerson; pairs: ConflictPair[] }[];
  /** Candidates whose records could not be read, so were not checked */
  unread: ConflictPerson[];
}

// ---------- Panels ----------

export type CareerStage = "early" | "mid" | "senior";

export interface PanelMember {
  orcid: string;
  url: string;
  name: string;
  /** Place on the list the panel was drawn from, from 1 */
  rank: number;
  /** Where they work now, by their record */
  organizations: string[];
  /** Country of their current position, as a two-letter code */
  country: string | null;
  /** Read from the year of their earliest dated work: early under 10 years ago, mid 10-19, senior 20 or more */
  career_stage: CareerStage | null;
  first_year: number | null;
  works: number;
  /** Why they were picked, or why an alternate was not */
  note: string;
}

export interface PanelOutput {
  size: number;
  list_label: string;
  /** Where the people came from: the iDs given, or the people list last shown */
  people_from: "given" | "list";
  /** People considered, records read */
  considered: number;
  max_per_institution: number;
  max_per_country: number | null;
  avoid_coauthors: boolean;
  balance: boolean;
  years: number;
  members: PanelMember[];
  /** People who would fit beside the panel, should a member decline */
  alternates: PanelMember[];
  /** People ranked above the last member but passed over, with why */
  passed_over: PanelMember[];
  /** The panel's mix */
  countries: { code: string; name: string; count: number }[];
  stages: { stage: CareerStage; count: number }[];
  /** What the panel lacks, in words */
  gaps: string[];
  /** Records that could not be read */
  unread: { orcid: string; error: string }[];
}

// ---------- Works collected from many records ----------

/** A work as one person's record has it, with everyone on the list who lists it too */
export interface CollectedWork extends WorkOutput {
  /** Whose record this copy is from: the first person on the list who lists it */
  record: string;
  listed_by: { orcid: string; name: string }[];
}

export interface CollectedWorksOutput {
  /** The id to export the whole collection by */
  collection: string;
  list_label: string;
  people_from: "given" | "list";
  /** People whose records were read */
  people_read: number;
  unread: { orcid: string; error: string }[];
  topic: string | null;
  synonyms: string[];
  published_since: number | null;
  published_until: number | null;
  work_types: string[];
  /** The limits in words */
  filters: string[];
  sort: CollectSort;
  /** Matching entries across all the records, before repeats were merged */
  entries: number;
  /** Entries merged into another person's copy of the same work */
  repeats_merged: number;
  /** Counts by type, before work_types narrowed them, most common first */
  types: TypeCount[];
  /** Matching works on each person's record, most first */
  by_person: { orcid: string; name: string; works: number }[];
  page: OffsetPage;
  works: CollectedWork[];
}
