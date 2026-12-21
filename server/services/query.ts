// Turning what was asked for into the query ORCID's search takes.
//
// ORCID's search is Solr. A field name applies only to the word straight
// after it, so `given-and-family-names:Laurel Haak` looks for Laurel in the
// name and Haak anywhere in the record (1,166 people instead of one), and
// `affiliation-org-name:Northwestern University` matches every record with
// "university" in it (8.7 million). So words are grouped, and organisation
// names and keywords are sent as phrases.
import { MAX_TOPIC_TERMS, TOPIC_FIELD_SOLR } from "../constants.js";
import type { InstitutionWhen, SearchType, TopicField } from "../output-types.js";
import { looksLikeOrcid, normalizeDoi, readOrcid } from "./ids.js";

/** A word as Solr takes it: its special characters escaped. */
export function escapeWord(word: string): string {
  return word.replace(/[+\-!(){}[\]^"~*?:\\/]|&&|\|\|/g, "\\$&");
}

/** Text as one Solr phrase. */
export function phrase(value: string): string {
  return `"${value.trim().replace(/\s+/g, " ").replace(/[\\"]/g, "\\$&")}"`;
}

/** The words of a name: "Haak, Laurel L." gives Haak, Laurel, L. AND, OR and NOT are words here, not operators. */
export function nameWords(value: string): string[] {
  return value
    .split(/[\s,;]+/)
    .map(w => w.replace(/\.+$/, ""))
    .filter(Boolean)
    .map(w => (/^(AND|OR|NOT)$/.test(w) ? w.toLowerCase() : w));
}

/**
 * A search by name. Every word must be in the name, in any order, so
 * "Haak, Laurel" finds Laurel Haak. The name people publish under and their
 * other names are searched too: a middle initial is often only there.
 */
export function nameQuery(value: string): string {
  const group = `(${nameWords(value).map(escapeWord).join(" AND ")})`;
  return `given-and-family-names:${group} OR credit-name:${group} OR other-names:${group}`;
}

const ROR = /^(?:https?:\/\/)?(?:www\.)?ror\.org\/(0[a-z0-9]{6}\d{2})\/?$/i;
const ROR_BARE = /^0[a-hj-km-np-tv-z0-9]{6}\d{2}$/i;
const GRID = /^grid\.\d+\.[0-9a-f]+$/i;

/**
 * An organisation: by its ROR or GRID identifier when that is what was given
 * (exact, where a name matches every spelling and every namesake), else by
 * its name as a phrase.
 */
export function affiliationQuery(value: string): string {
  return organizationIdQuery(value) ?? `affiliation-org-name:${phrase(value.trim())}`;
}

/** The nine characters of a ROR ID (000e0be47), from the ID or its address, or null when the value is neither. */
export function readRor(value: string): string | null {
  const v = value.trim();
  const ror = v.match(ROR)?.[1] ?? (ROR_BARE.test(v) ? v : null);
  return ror ? ror.toLowerCase() : null;
}

/** An organisation by its ROR or GRID identifier, or null when what was given is a name. */
export function organizationIdQuery(value: string): string | null {
  const v = value.trim();
  const ror = v.match(ROR)?.[1] ?? (ROR_BARE.test(v) ? v : null);
  if (ror) return `ror-org-id:"https://ror.org/${ror.toLowerCase()}"`;
  if (GRID.test(v)) return `grid-org-id:"${v.toLowerCase()}"`;
  return null;
}

export type BuiltQuery = { solr: string; problem: null } | { solr: null; problem: string };

/** The Solr query for a search, or why one cannot be made. */
export function buildQuery(query: string, type: SearchType, affiliation?: string | null): BuiltQuery {
  const q = query.trim();
  let solr: string;
  if (type === "advanced") {
    solr = q;
  } else if (type === "doi") {
    const doi = normalizeDoi(q);
    if (!doi) return { solr: null, problem: `"${q}" is not a DOI. A DOI starts with 10. and has a slash, such as 10.1087/20120404.` };
    solr = `doi-self:${phrase(doi)}`;
  } else if (type === "affiliation") {
    solr = affiliationQuery(q);
  } else if (type === "keyword") {
    solr = `keyword:${phrase(q)}`;
  } else if (looksLikeOrcid(q)) {
    // An iD typed into a name search: find that record
    solr = `orcid:${readOrcid(q).orcid}`;
  } else {
    if (nameWords(q).length === 0) return { solr: null, problem: "The name to search for is empty." };
    solr = nameQuery(q);
  }
  const org = affiliation?.trim();
  if (org) solr = `(${solr}) AND ${affiliationQuery(org)}`;
  return { solr, problem: null };
}

// ---------- Finding experts on a topic ----------
//
// A topic is looked for in the parts of a record people fill in about their
// work: the titles of their works, the keywords they chose, their biography
// and the titles of their grants. Titles are where most of it is.

const ISSN = /^(?:issn:?\s*)?(\d{4})\s*-?\s*(\d{3}[\dX])$/i;
const DAY = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/;

/** One word or phrase of a topic as Solr takes it. A phrase stays a phrase; one word may end in * to match its endings (librar*). */
export function topicTerm(raw: string): string | null {
  const t = raw.trim().replace(/^"(.*)"$/, "$1").replace(/\s+/g, " ").trim();
  if (!t) return null;
  if (t.includes(" ")) return phrase(t);
  const stem = t.match(/^([^*]{3,})\*$/)?.[1];
  if (stem) return `${escapeWord(stem)}*`;
  return escapeWord(/^(AND|OR|NOT)$/.test(t) ? t.toLowerCase() : t);
}

/** An ISSN as 1234-567X when its check digit is right, else null. */
export function readIssn(value: string): string | null {
  const m = value.trim().match(ISSN);
  if (!m) return null;
  const digits = `${m[1]}${m[2]}`.toUpperCase();
  const sum = [...digits.slice(0, 7)].reduce((s, d, i) => s + Number(d) * (8 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  if (digits[7] !== (check === 10 ? "X" : String(check))) return null;
  return `${digits.slice(0, 4)}-${digits.slice(4)}`;
}

/** A year, year and month, or day as YYYY-MM-DD, or null when it is not a real date or is in the future. */
export function readDay(value: string, today: Date = new Date()): string | null {
  const m = value.trim().match(DAY);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2] ?? 1), Number(m[3] ?? 1)];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  if (date.getTime() > today.getTime()) return null;
  return date.toISOString().slice(0, 10);
}

export interface ExpertQueryInput {
  topic: string;
  synonyms?: string[];
  also_require?: string[];
  search_in: TopicField[];
  institution?: string | null;
  institution_when: InstitutionWhen;
  exclude_institution?: string | null;
  has_funding?: boolean;
  reviews_for?: string | null;
  active_since?: string | null;
}

export type BuiltExpertQuery =
  | {
    solr: string; filters: string[]; notes: string[]; reviews_for: string | null; active_since: string | null;
    /** The parts for grants, peer reviews and recent change, which only ORCID can apply, with their reader's words */
    orcid_only: string[]; orcid_only_filters: string[];
    problem: null;
  }
  | { problem: string };

/** The words or phrases looked for in each chosen part of a record, any of them matching. */
function inFields(terms: string[], fields: TopicField[]): string {
  return `(${fields.map(f => `${TOPIC_FIELD_SOLR[f]}:(${terms.join(" OR ")})`).join(" OR ")})`;
}

/** The Solr query for a topic search with its filters, or why one cannot be made. */
export function buildExpertQuery(input: ExpertQueryInput, today: Date = new Date()): BuiltExpertQuery {
  const fields = [...new Set(input.search_in)];
  if (fields.length === 0) return { problem: "Choose at least one part of the record to search: titles, keywords, biography or funding." };
  const wanted = [input.topic, ...(input.synonyms ?? [])].map(topicTerm).filter((t): t is string => t !== null);
  if (wanted.length === 0) return { problem: "The topic to search for is empty." };
  const required = (input.also_require ?? []).map(topicTerm).filter((t): t is string => t !== null);
  if (wanted.length + required.length > MAX_TOPIC_TERMS) {
    return { problem: `A topic search takes at most ${MAX_TOPIC_TERMS} words or phrases in all, counting synonyms and also_require; this one has ${wanted.length + required.length}.` };
  }

  const parts = [inFields(wanted, fields), ...required.map(r => inFields([r], fields))];
  const filters: string[] = [];
  const notes: string[] = [];

  const org = input.institution?.trim();
  if (org) {
    const byId = organizationIdQuery(org);
    if (byId) {
      parts.push(byId);
      filters.push(`at ${org}, now or in the past`);
      if (input.institution_when !== "any") {
        notes.push("ORCID cannot tell current from past affiliations for a ROR or GRID ID, so this matches anyone with the organisation on their record at any time. Give the organisation's name instead to search only current or only past affiliations.");
      }
    } else if (input.institution_when === "current") {
      parts.push(`current-institution-affiliation-name:${phrase(org)}`);
      filters.push(`currently at ${org}`);
    } else if (input.institution_when === "past") {
      parts.push(`past-institution-affiliation-name:${phrase(org)}`);
      filters.push(`formerly at ${org}`);
    } else {
      parts.push(`affiliation-org-name:${phrase(org)}`);
      filters.push(`at ${org}, now or in the past`);
    }
  }

  const not = input.exclude_institution?.trim();
  if (not) {
    parts.push(`NOT ${affiliationQuery(not)}`);
    filters.push(`never at ${not}`);
  }

  const orcidOnly: string[] = [];
  const orcidOnlyFilters: string[] = [];
  const only = (part: string, words: string) => {
    parts.push(part);
    filters.push(words);
    orcidOnly.push(part);
    orcidOnlyFilters.push(words);
  };

  if (input.has_funding) only("funding-titles:[* TO *]", "with grants on their record");

  let reviewsFor: string | null = null;
  if (input.reviews_for?.trim()) {
    reviewsFor = readIssn(input.reviews_for);
    if (!reviewsFor) return { problem: `"${input.reviews_for.trim()}" is not an ISSN. An ISSN is eight characters, such as 2046-4053, the last a check digit that may be X.` };
    only(`peer-review-group-id:"issn:${reviewsFor}"`, `reviewing for the journal with ISSN ${reviewsFor}`);
  }

  let since: string | null = null;
  if (input.active_since?.trim()) {
    since = readDay(input.active_since, today);
    if (!since) return { problem: `"${input.active_since.trim()}" is not a past date. Give a year (2025), a month (2025-06) or a day (2025-06-30).` };
    only(`profile-last-modified-date:[${since}T00:00:00Z TO NOW]`, `whose record changed since ${since}`);
  }

  return { solr: parts.join(" AND ").replace(/ AND NOT /g, " NOT "), filters, notes, reviews_for: reviewsFor, active_since: since, orcid_only: orcidOnly, orcid_only_filters: orcidOnlyFilters, problem: null };
}
