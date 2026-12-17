// Turning what was asked for into the query ORCID's search takes.
//
// ORCID's search is Solr. A field name applies only to the word straight
// after it, so `given-and-family-names:Laurel Haak` looks for Laurel in the
// name and Haak anywhere in the record (1,166 people instead of one), and
// `affiliation-org-name:Northwestern University` matches every record with
// "university" in it (8.7 million). So words are grouped, and organisation
// names and keywords are sent as phrases.
import type { SearchType } from "../output-types.js";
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
  const v = value.trim();
  const ror = v.match(ROR)?.[1] ?? (ROR_BARE.test(v) ? v : null);
  if (ror) return `ror-org-id:"https://ror.org/${ror.toLowerCase()}"`;
  if (GRID.test(v)) return `grid-org-id:"${v.toLowerCase()}"`;
  return `affiliation-org-name:${phrase(v)}`;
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
