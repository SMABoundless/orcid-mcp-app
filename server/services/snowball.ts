// Snowballing from one researcher to the people they work with.
//
// Two ways find a coauthor. ORCID's search finds everyone who lists a DOI on
// their own record, so each of the seed's works with a DOI is one search. And
// a work's full record can name its contributors with their iDs, so the
// seed's works are read in full too (100 to a request). The two together find
// more than either: coauthors who list the work themselves, and coauthors the
// seed's record names.
//
// What was found is kept for a few minutes, so paging does not search again.
import {
  NETWORK_NODES, SHARED_TITLES, SNOWBALL_CACHE_MS, SNOWBALL_CACHE_SIZE, SNOWBALL_ID_BATCH, SNOWBALL_WORKERS,
} from "../constants.js";
import type { FoundBy, NetworkLink, NetworkNode, PersonOutput, SharedWork, SnowballPerson } from "../output-types.js";
import { orcidGet } from "./client.js";
import { arr, obj, type Raw } from "./fields.js";
import { orcidUrl } from "./ids.js";
import { toPerson } from "./people.js";
import { phrase } from "./query.js";
import { displayName, loadRecord } from "./records.js";
import { titleMatcher } from "./screen.js";
import { summaryWorks, withDetails, type WorkRecord } from "./works.js";

export interface SnowballInput {
  orcid: string;
  topic?: string | null;
  synonyms?: string[];
  published_since?: number | null;
  published_until?: number | null;
  max_works: number;
  max_team: number;
}

export interface Snowball {
  seed: { orcid: string; name: string; url: string };
  deprecated_id: string | null;
  works_total: number;
  works_eligible: number;
  works_checked: number;
  dois_searched: number;
  works_with_ids: number;
  large_teams: SharedWork[];
  failed: number;
  /** Everyone found, most shared works first */
  people: SnowballPerson[];
  /** The people on each checked work, by put-code: for the links between coauthors */
  teams: Map<string, Set<string>>;
}

const cache = new Map<string, { at: number; snowball: Snowball }>();

/** Forgets every snowball. For the tests. */
export function clearSnowballs(): void {
  cache.clear();
}

/** Runs `work` over every item, a few at a time. */
async function pool<T, R>(items: T[], workers: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(workers, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await work(items[i]);
    }
  }));
  return out;
}

const shared = (w: WorkRecord): SharedWork => ({ title: w.title, year: w.year, doi: w.doi, url: w.url });

/** The seed's works a snowball may check: those passing the topic and years, newest first. */
export function eligibleWorks(works: WorkRecord[], input: Pick<SnowballInput, "topic" | "synonyms" | "published_since" | "published_until">): WorkRecord[] {
  const terms = [input.topic, ...(input.synonyms ?? [])].filter((t): t is string => Boolean(t && t.trim()));
  const matches = terms.length > 0 ? titleMatcher(terms) : null;
  const since = input.published_since ?? null;
  const until = input.published_until ?? null;
  return works
    .filter(w => !matches || [w.title, w.subtitle, w.translated_title].some(t => t && matches(t)))
    .filter(w => (since == null && until == null) || (w.year != null && (since == null || w.year >= since) && (until == null || w.year <= until)))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
}

interface Found {
  person: PersonOutput | null;
  /** A name from a contributor list, for someone ORCID's search did not return */
  contributorName: string | null;
  works: Map<string, WorkRecord>;
  by: Set<FoundBy>;
}

/** Searches out the people who share the seed's works. */
export async function snowball(input: SnowballInput): Promise<Snowball> {
  const key = JSON.stringify([input.orcid, input.topic ?? null, input.synonyms ?? [], input.published_since ?? null, input.published_until ?? null, input.max_works, input.max_team]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < SNOWBALL_CACHE_MS) return hit.snowball;

  const loaded = await loadRecord(input.orcid);
  const seedId = loaded.orcid;
  const all = summaryWorks(loaded.raw);
  const eligible = eligibleWorks(all, input);
  const chosen = eligible.slice(0, input.max_works);
  // Without the full works there are no contributor lists, but the DOIs still find people
  const checked = await withDetails(seedId, chosen).catch(() => chosen);

  const found = new Map<string, Found>();
  const teams = new Map<string, Set<string>>();
  const add = (orcid: string, work: WorkRecord, by: FoundBy, person: PersonOutput | null, name: string | null) => {
    if (orcid === seedId || orcid === loaded.deprecatedId) return;
    const f = found.get(orcid) ?? { person: null, contributorName: null, works: new Map(), by: new Set() };
    f.person ??= person;
    f.contributorName ??= name;
    f.works.set(work.put_code, work);
    f.by.add(by);
    found.set(orcid, f);
    const team = teams.get(work.put_code) ?? new Set<string>();
    team.add(orcid);
    teams.set(work.put_code, team);
  };

  // Everyone who lists each DOI on their own record
  const withDoi = checked.filter(w => w.doi);
  const large: SharedWork[] = [];
  const largeCodes = new Set<string>();
  let failed = 0;
  let firstError: unknown = null;
  const results = await pool(withDoi, SNOWBALL_WORKERS, async w => {
    try {
      return await orcidGet<Raw>("/expanded-search/", { q: `digital-object-ids:${phrase(w.doi!)}`, rows: input.max_team + 1 });
    } catch (e) {
      failed++;
      firstError ??= e;
      return null;
    }
  });
  // None answered: ORCID is not answering, and an empty list would say otherwise
  if (withDoi.length > 0 && failed === withDoi.length) throw firstError;
  withDoi.forEach((w, i) => {
    const data = results[i];
    if (!data) return;
    const people = arr(data["expanded-result"]).map(r => toPerson(obj(r))).filter((p): p is PersonOutput => p !== null);
    const total = typeof data["num-found"] === "number" ? (data["num-found"] as number) : people.length;
    if (total > input.max_team) {
      large.push(shared(w));
      largeCodes.add(w.put_code);
      return;
    }
    for (const p of people) add(p.orcid, w, "doi", p, null);
  });

  // People the seed's works name as contributors, with their iDs
  let worksWithIds = 0;
  for (const w of checked) {
    if (largeCodes.has(w.put_code) || w.contributor_count > input.max_team) continue;
    const named = w.contributors.filter(c => c.orcid);
    if (named.some(c => c.orcid !== seedId)) worksWithIds++;
    for (const c of named) add(c.orcid!, w, "contributors", null, c.name);
  }

  // Names and organisations for people only a contributor list named
  const unnamed = [...found].filter(([, f]) => !f.person).map(([id]) => id);
  for (let i = 0; i < unnamed.length; i += SNOWBALL_ID_BATCH) {
    const batch = unnamed.slice(i, i + SNOWBALL_ID_BATCH);
    try {
      const data = await orcidGet<Raw>("/expanded-search/", { q: `orcid:(${batch.map(id => `"${id}"`).join(" OR ")})`, rows: batch.length });
      for (const p of arr(data["expanded-result"]).map(r => toPerson(obj(r))).filter((p): p is PersonOutput => p !== null)) {
        const f = found.get(p.orcid);
        if (f) f.person = p;
      }
    } catch {
      // The contributor list's names stand in
    }
  }

  const people: SnowballPerson[] = [...found].map(([orcid, f]) => {
    const works = [...f.works.values()].sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
    const person: PersonOutput = f.person ?? {
      orcid, url: orcidUrl(orcid), name: f.contributorName ?? "Name not public", given: null, family: null, credit_name: null, other_names: [], institutions: [], emails: [],
    };
    return {
      ...person,
      shared: works.length,
      last_year: works.find(w => w.year != null)?.year ?? null,
      found_by: (["doi", "contributors"] as FoundBy[]).filter(b => f.by.has(b)),
      shared_works: works.slice(0, SHARED_TITLES).map(shared),
    };
  }).sort((a, b) => b.shared - a.shared || (b.last_year ?? 0) - (a.last_year ?? 0) || a.name.localeCompare(b.name));

  const result: Snowball = {
    seed: { orcid: seedId, name: displayName(loaded.raw) ?? "Name not public", url: orcidUrl(seedId) },
    deprecated_id: loaded.deprecatedId,
    works_total: all.length,
    works_eligible: eligible.length,
    works_checked: checked.length,
    dois_searched: withDoi.length,
    works_with_ids: worksWithIds,
    large_teams: large,
    failed,
    people,
    teams,
  };
  cache.delete(key);
  cache.set(key, { at: Date.now(), snowball: result });
  for (const k of cache.keys()) {
    if (cache.size <= SNOWBALL_CACHE_SIZE) break;
    cache.delete(k);
  }
  return result;
}

/** The seed and the people sharing most with them, linked to the seed and to each other by the works they share. */
export function network(s: Snowball, people: SnowballPerson[]): { nodes: NetworkNode[]; links: NetworkLink[] } {
  const top = people.slice(0, NETWORK_NODES);
  const ids = new Set(top.map(p => p.orcid));
  const nodes: NetworkNode[] = [
    { orcid: s.seed.orcid, name: s.seed.name, shared: s.works_checked, seed: true },
    ...top.map(p => ({ orcid: p.orcid, name: p.name, shared: p.shared, seed: false })),
  ];
  const links: NetworkLink[] = top.map(p => ({ source: s.seed.orcid, target: p.orcid, weight: p.shared }));
  const between = new Map<string, number>();
  for (const team of s.teams.values()) {
    const members = [...team].filter(id => ids.has(id)).sort();
    for (let i = 0; i < members.length; i++) {
      for (let j = i + 1; j < members.length; j++) {
        const k = `${members[i]} ${members[j]}`;
        between.set(k, (between.get(k) ?? 0) + 1);
      }
    }
  }
  for (const [k, weight] of between) {
    const [source, target] = k.split(" ");
    links.push({ source, target, weight });
  }
  return { nodes, links };
}
