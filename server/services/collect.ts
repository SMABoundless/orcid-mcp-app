// Collecting the works of many people on a topic into one list.
//
// Each person's record lists their works. Coauthors on one list often list
// the same work, so the works are merged: the same DOI, or the same title in
// the same year, is one work, listed by everyone who has it. The copy kept is
// the one on the record of the first person on the list who lists it, since a
// work's put-code is read on its own record.
import type { CollectSort, TypeCount } from "../output-types.js";
import { titleKey, type Profile } from "./conflicts.js";
import { doiKey } from "./ids.js";
import { titleMatcher } from "./screen.js";
import { typeCounts, type WorkRecord } from "./works.js";

export interface CollectInput {
  /** The topic and its synonyms, matched in titles; none keeps every work */
  terms: string[];
  published_since: number | null;
  published_until: number | null;
  /** ORCID work types, as normalizeType gives them; none keeps every type */
  work_types: string[];
}

export interface Collected {
  work: WorkRecord;
  record: string;
  listed_by: { orcid: string; name: string }[];
}

export interface Collection {
  /** Merged and narrowed by type, in no particular order */
  works: Collected[];
  /** Matching entries across the records, before merging */
  entries: number;
  repeats_merged: number;
  /** By type, before the type filter */
  types: TypeCount[];
  by_person: { orcid: string; name: string; works: number }[];
}

/** An ORCID work type from what a person might write: "Journal article" is journal-article. */
export function normalizeType(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

/** What makes two entries one work: the DOI, else a title long enough to tell apart with its year, else nothing */
function mergeKey(w: WorkRecord, record: string): string {
  if (w.doi) return `d:${doiKey(w.doi)}`;
  const t = titleKey(w.title);
  return t ? `t:${t}|${w.year ?? ""}` : `p:${record}/${w.put_code}`;
}

/** The works on these records that match, merged across records. Profiles are in list order. */
export function collectWorks(profiles: Profile[], input: CollectInput): Collection {
  const matches = input.terms.length > 0 ? titleMatcher(input.terms) : null;
  const since = input.published_since;
  const until = input.published_until;
  const inYears = (w: WorkRecord) => (since == null && until == null) || (w.year != null && (since == null || w.year >= since) && (until == null || w.year <= until));

  const merged = new Map<string, Collected>();
  const byPerson: Collection["by_person"] = [];
  let entries = 0;
  for (const p of profiles) {
    const mine = p.works.filter(w => (!matches || [w.title, w.subtitle, w.translated_title].some(t => t && matches(t))) && inYears(w));
    byPerson.push({ orcid: p.orcid, name: p.name, works: mine.length });
    for (const w of mine) {
      entries++;
      const key = mergeKey(w, p.orcid);
      const had = merged.get(key);
      if (!had) merged.set(key, { work: w, record: p.orcid, listed_by: [{ orcid: p.orcid, name: p.name }] });
      else if (!had.listed_by.some(l => l.orcid === p.orcid)) had.listed_by.push({ orcid: p.orcid, name: p.name });
    }
  }
  const all = [...merged.values()];
  const types = input.work_types;
  return {
    works: types.length > 0 ? all.filter(c => types.includes(c.work.type)) : all,
    entries,
    repeats_merged: entries - all.length,
    types: typeCounts(all.map(c => c.work)),
    by_person: byPerson.filter(b => b.works > 0).sort((a, b) => b.works - a.works),
  };
}

const byTitle = (a: Collected, b: Collected): number => a.work.title.localeCompare(b.work.title, "en", { sensitivity: "base" });
const byYear = (a: Collected, b: Collected): number => (b.work.year ?? 0) - (a.work.year ?? 0);
const byListed = (a: Collected, b: Collected): number => b.listed_by.length - a.listed_by.length;

export function sortCollected(works: Collected[], sort: CollectSort): Collected[] {
  const order = sort === "title" ? [byTitle, byYear] : sort === "most_listed" ? [byListed, byYear, byTitle] : [byYear, byListed, byTitle];
  return [...works].sort((a, b) => {
    for (const f of order) {
      const d = f(a, b);
      if (d !== 0) return d;
    }
    return 0;
  });
}
