// The shapes the tools return as structured content, and the views read.
// Nothing here is ORCID's own format: every field is one the app has already
// tidied, so a view never has to know how ORCID nests a date or a name.
import type { AFFILIATION_KINDS, EXPERT_SORTS, INSTITUTION_WHEN, SEARCH_TYPES, TOPIC_FIELDS, WORK_SORTS } from "./constants.js";

export type SearchType = (typeof SEARCH_TYPES)[number];
export type TopicField = (typeof TOPIC_FIELDS)[number];
export type InstitutionWhen = (typeof INSTITUTION_WHEN)[number];
export type ExpertSort = (typeof EXPERT_SORTS)[number];
export type WorkSort = (typeof WORK_SORTS)[number];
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
  page: OffsetPage;
  capped: boolean;
  people: PersonOutput[];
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
