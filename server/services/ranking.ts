// Ranking a topic's experts with a second source.
//
// ORCID's search finds people but cannot rank them by how much they have
// published on a topic. A bibliographic source can: it matches the topic in
// works and counts each author's matching works. The app asks one source,
// keeps the authors it can link to an ORCID iD, and gets their profiles from
// ORCID. Everything the tools need from a source is in RankingSource, so
// another could take OpenAlex's place. When the source is off or fails, the
// tool ranks from ORCID records instead.
import { RECORD_CACHE_MS, SNOWBALL_CACHE_SIZE } from "../constants.js";
import type { ExpertPerson, InstitutionWhen, OpenAlexAuthorOutput, OpenAlexInstitution, PersonOutput } from "../output-types.js";
import { orcidGet } from "./client.js";
import { arr, obj, type Raw } from "./fields.js";
import { orcidUrl } from "./ids.js";
import { toPerson } from "./people.js";

export interface RankQuery {
  /** The topic and its synonyms, any of which may match */
  terms: string[];
  /** Words or phrases that must match as well */
  also_require: string[];
  published_since: number | null;
  published_until: number | null;
  /** By name, ROR ID or the source's own ID */
  institution: string | null;
  institution_when: InstitutionWhen;
  exclude_institution: string | null;
  /** Two-letter codes */
  countries: string[];
  min_matching_works: number;
  /** Works with more authors than this are left out */
  max_authors: number;
}

export interface RankedAuthor {
  orcid: string;
  name: string;
  openalex: OpenAlexAuthorOutput;
}

export interface AuthorRanking {
  works_matched: number;
  authors_read: number;
  /** Authors who passed the limits and have an ORCID iD, most matching works first */
  authors: RankedAuthor[];
  /** Authors who passed the limits but have no ORCID iD */
  unlinked: { name: string; matching_works: number; url: string }[];
  institution: OpenAlexInstitution | null;
  excluded_institution: OpenAlexInstitution | null;
  excluded: { reason: string; count: number }[];
  filters: string[];
  /** Anything about how the search was read that the reader should know */
  notes: string[];
  cost_usd: number;
  key: boolean;
  query_url: string;
}

export interface RankingSource {
  /** "OpenAlex" */
  name: string;
  /** Why the source cannot be used at all, or null when it can */
  unavailable(): string | null;
  rankAuthors(query: RankQuery): Promise<AuthorRanking>;
}

/** The source cannot rank: off, out of budget or unreachable. The tool falls back to ORCID. */
export class SourceUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SourceUnavailable";
  }
}

/** iDs looked up in one ORCID search */
const ID_BATCH = 50;

export interface RankedExperts {
  ranking: AuthorRanking;
  /** The ranked authors ORCID's own filters kept, as people, in the ranking's order */
  people: ExpertPerson[];
  /** Ranked authors ORCID's own filters left out */
  orcid_filtered: number;
}

const cache = new Map<string, { at: number; ranked: RankedExperts }>();

/** Forgets every ranking. For the tests. */
export function clearRankings(): void {
  cache.clear();
}

/**
 * The source's ranking, with each author's ORCID profile. `orcidFilters` are
 * parts of an ORCID query (grants, peer reviews, recent change) that the
 * people must also match: ORCID applies them while it looks the iDs up.
 */
export async function rankExperts(source: RankingSource, query: RankQuery, orcidFilters: string[]): Promise<RankedExperts> {
  const key = JSON.stringify([source.name, query, orcidFilters]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < RECORD_CACHE_MS) return hit.ranked;

  const ranking = await source.rankAuthors(query);
  const profiles = new Map<string, PersonOutput>();
  for (let i = 0; i < ranking.authors.length; i += ID_BATCH) {
    const batch = ranking.authors.slice(i, i + ID_BATCH).map(a => a.orcid);
    const solr = [`orcid:(${batch.map(id => `"${id}"`).join(" OR ")})`, ...orcidFilters].join(" AND ");
    const data = await orcidGet<Raw>("/expanded-search/", { q: solr, rows: batch.length });
    for (const p of arr(data["expanded-result"]).map(r => toPerson(obj(r))).filter((p): p is PersonOutput => p !== null)) profiles.set(p.orcid, p);
  }

  const people: ExpertPerson[] = [];
  let filtered = 0;
  for (const a of ranking.authors) {
    const p = profiles.get(a.orcid);
    if (p) people.push({ ...p, screening: null, openalex: a.openalex });
    else if (orcidFilters.length > 0) filtered++;
    // Without ORCID filters, an iD ORCID's search does not return (a private or retired record) keeps the source's name
    else people.push({ orcid: a.orcid, url: orcidUrl(a.orcid), name: a.name, given: null, family: null, credit_name: null, other_names: [], institutions: [], emails: [], screening: null, openalex: a.openalex });
  }

  const ranked: RankedExperts = { ranking, people, orcid_filtered: filtered };
  cache.delete(key);
  cache.set(key, { at: Date.now(), ranked });
  for (const k of cache.keys()) {
    if (cache.size <= SNOWBALL_CACHE_SIZE) break;
    cache.delete(k);
  }
  return ranked;
}
