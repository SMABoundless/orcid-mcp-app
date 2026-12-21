// Screening a topic search's candidates by reading their records.
//
// ORCID's search says only that a record mentions a topic somewhere. Reading
// each candidate's activities shows how many of their works have the topic in
// the title and when, and where they work now, so the list can be filtered by
// publication years, country, department and role, and ranked by how much
// each person has published on the topic. ORCID's search can do none of that.
//
// One record takes about a tenth of a second at ORCID's pace, so only the
// first candidates are read. What was read is kept for a few minutes, so the
// next page or a changed filter does not read it again.
import { MAX_POSITION_TERMS, RECENT_YEARS, SCREEN_CACHE_MS, SCREEN_CACHE_SIZE, SCREEN_TITLES, SCREEN_WORKERS } from "../constants.js";
import type { CurrentPosition, ExpertPerson, ExpertRank, MatchedWork, PersonOutput, PersonScreening, ScreeningSummary, YearCount } from "../output-types.js";
import { orcidGet } from "./client.js";
import type { Raw } from "./fields.js";
import { searchPeople } from "./people.js";
import { affiliationSections } from "./records.js";
import { summaryWorks } from "./works.js";

// ---------- Matching titles ----------

/** Lower case, without accents, so "Revisión" matches "revision" */
export const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const WORD_CHAR = "[\\p{L}\\p{N}]";
const NOT_WORD = "[^\\p{L}\\p{N}]+";

/** One word, tolerant of the common English plural: review(s), analysis/analyses, study/studies. */
function wordPattern(word: string): string {
  if (word.length > 3 && /(?:ies|y)$/.test(word)) return `${escapeRe(word.replace(/(?:ies|y)$/, ""))}(?:y|ies)`;
  if (word.length > 4 && word.endsWith("is")) return `${escapeRe(word.slice(0, -2))}(?:is|es)`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss")) return `${escapeRe(word.slice(0, -1))}(?:s|es)?`;
  return `${escapeRe(word)}(?:s|es)?`;
}

/** A test for a title: true when it holds any of the words or phrases, the way the topic search reads them. */
export function titleMatcher(terms: string[]): (title: string) => boolean {
  const patterns: RegExp[] = [];
  for (const raw of terms) {
    const t = fold(raw.trim().replace(/^"(.*)"$/, "$1"));
    const stem = t.match(/^([\p{L}\p{N}]{3,})\*$/u)?.[1];
    if (stem) {
      patterns.push(new RegExp(`(?<!${WORD_CHAR})${escapeRe(stem)}`, "u"));
      continue;
    }
    const words = t.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    if (words.length === 0) continue;
    patterns.push(new RegExp(`(?<!${WORD_CHAR})${words.map(wordPattern).join(NOT_WORD)}(?!${WORD_CHAR})`, "u"));
  }
  return (title: string) => {
    const t = fold(title);
    return patterns.some(p => p.test(t));
  };
}

// ---------- Countries ----------

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/** Names people use that are not the English name Intl gives */
const COUNTRY_ALIASES: Record<string, string> = {
  usa: "US", "u.s.": "US", "u.s.a.": "US", "united states of america": "US", america: "US",
  uk: "GB", "u.k.": "GB", britain: "GB", "great britain": "GB", england: "GB", scotland: "GB", wales: "GB", "northern ireland": "GB",
  "south korea": "KR", korea: "KR", "republic of korea": "KR", russia: "RU", "czech republic": "CZ", turkey: "TR", holland: "NL",
  "the netherlands": "NL", "ivory coast": "CI", "hong kong": "HK", "mainland china": "CN", "people's republic of china": "CN",
};

let byName: Map<string, string> | null = null;

/** Every two-letter region code Intl knows, keyed by its folded English name */
function countryNames(): Map<string, string> {
  if (byName) return byName;
  byName = new Map();
  for (let a = 65; a <= 90; a++) {
    for (let b = 65; b <= 90; b++) {
      const code = String.fromCharCode(a, b);
      const name = regionNames.of(code);
      if (name && name !== code) byName.set(fold(name), code);
    }
  }
  return byName;
}

export function countryName(code: string): string {
  const name = regionNames.of(code.toUpperCase());
  return name && name !== code.toUpperCase() ? name : code.toUpperCase();
}

/** A country's two-letter code from the code itself or its English name, or null when it is neither. */
export function readCountry(value: string): string | null {
  const t = value.trim();
  if (/^[A-Za-z]{2}$/.test(t)) {
    const code = t.toUpperCase();
    return countryName(code) !== code ? code : null;
  }
  const key = fold(t).replace(/\s+/g, " ");
  return COUNTRY_ALIASES[key] ?? countryNames().get(key) ?? countryNames().get(key.replace(/^the /, "")) ?? null;
}

// ---------- Reading one record ----------

/** What a record holds that screening needs: kept for a few minutes, whatever the filters. */
export interface Screened {
  works: number;
  matched: MatchedWork[];
  positions: CurrentPosition[];
}

/** "2026-12-20" as ORCID writes partial dates, so ends can be compared with today as text */
const todayText = (today: Date): string => today.toISOString().slice(0, 10);

/** Employments with no end, or one still to come. */
export function currentPositions(activities: Raw, today: Date = new Date()): CurrentPosition[] {
  const now = todayText(today);
  const employment = affiliationSections({ "activities-summary": activities }).find(s => s.kind === "employment");
  return (employment?.items ?? [])
    .filter(a => a.end === null || a.end >= now.slice(0, a.end.length))
    .map(a => ({ organization: a.organization.name, department: a.department, role: a.role, country: a.organization.country?.toUpperCase() ?? null, start: a.start }));
}

/** The works, matching works and current positions on one person's activities. */
export function screenActivities(activities: Raw, matches: (title: string) => boolean, today: Date = new Date()): Screened {
  const works = summaryWorks({ "activities-summary": activities });
  const matched = works
    .filter(w => [w.title, w.subtitle, w.translated_title].some(t => t && matches(t)))
    .map(w => ({ title: w.title, year: w.year, type_label: w.type_label, url: w.url }))
    .sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
  return { works: works.length, matched, positions: currentPositions(activities, today) };
}

// ---------- Screening a search ----------

export interface ScreenInput {
  solr: string;
  sort?: string;
  /** The topic and its synonyms, as the person gave them */
  terms: string[];
  limit: number;
  rank_by: ExpertRank;
  published_since?: number | null;
  published_until?: number | null;
  min_matching_works?: number | null;
  countries?: string[];
  departments?: string[];
  roles?: string[];
}

interface Candidates {
  at: number;
  total: number;
  people: { person: PersonOutput; screened: Screened | null }[];
}

const cache = new Map<string, Candidates>();

/** Forgets every screened list. For the tests. */
export function clearScreening(): void {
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

/** The first `limit` candidates with their records read, from the cache when they were read a moment ago. */
async function candidates(input: ScreenInput, today: Date): Promise<Candidates> {
  const key = JSON.stringify([input.solr, input.sort ?? null, input.limit, input.terms]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < SCREEN_CACHE_MS) return hit;

  const found = await searchPeople(input.solr, input.limit, 0, input.sort);
  const matches = titleMatcher(input.terms);
  let firstError: unknown = null;
  const screened = await pool(found.people, SCREEN_WORKERS, async person => {
    try {
      return screenActivities(await orcidGet<Raw>(`/${person.orcid}/activities`), matches, today);
    } catch (e) {
      firstError ??= e;
      return null;
    }
  });
  // One unreadable record is worth reporting; none readable means ORCID is not answering
  if (found.people.length > 0 && screened.every(s => s === null)) throw firstError;

  const result: Candidates = { at: Date.now(), total: found.page.total, people: found.people.map((person, i) => ({ person, screened: screened[i] })) };
  cache.delete(key);
  cache.set(key, result);
  for (const k of cache.keys()) {
    if (cache.size <= SCREEN_CACHE_SIZE) break;
    cache.delete(k);
  }
  return result;
}

/** Matching works by year, oldest first */
function byYear(matched: MatchedWork[]): YearCount[] {
  const counts = new Map<number, number>();
  for (const w of matched) if (w.year != null) counts.set(w.year, (counts.get(w.year) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0] - b[0]).map(([year, count]) => ({ year, count }));
}

const contains = (value: string | null, wanted: string[]): boolean => {
  if (wanted.length === 0) return true;
  const v = value ? fold(value) : "";
  return wanted.some(w => v.includes(fold(w)));
};

const yearsText = (since: number | null, until: number | null): string =>
  since != null && until != null ? (since === until ? `in ${since}` : `from ${since} to ${until}`) : since != null ? `from ${since} on` : `up to ${until}`;

export interface ScreenResult {
  summary: ScreeningSummary;
  /** Everyone who passed, in the order asked for */
  people: ExpertPerson[];
}

/** Why the screening cannot be done as asked, or null. */
export function screenProblem(input: Pick<ScreenInput, "published_since" | "published_until" | "countries">, today: Date = new Date()): string | null {
  const year = today.getUTCFullYear();
  for (const y of [input.published_since, input.published_until]) {
    if (y != null && (y < 1900 || y > year + 1)) return `${y} is not a year works could be published in: give one from 1900 to ${year + 1}.`;
  }
  if (input.published_since != null && input.published_until != null && input.published_since > input.published_until) {
    return `published_since (${input.published_since}) is after published_until (${input.published_until}).`;
  }
  const unknown = (input.countries ?? []).filter(c => readCountry(c) === null);
  if (unknown.length > 0) return `Not a country this app knows: ${unknown.map(c => `"${c}"`).join(", ")}. Give a two-letter code (US, GB, DE) or the English name.`;
  if ((input.countries?.length ?? 0) > MAX_POSITION_TERMS) return `At most ${MAX_POSITION_TERMS} countries.`;
  return null;
}

/** Reads the first candidates' records, keeps those who pass the filters and orders them. */
export async function screenCandidates(input: ScreenInput, today: Date = new Date()): Promise<ScreenResult> {
  const found = await candidates(input, today);
  const since = input.published_since ?? null;
  const until = input.published_until ?? null;
  const ranged = since != null || until != null;
  const minimum = Math.max(input.min_matching_works ?? 0, ranged ? 1 : 0);
  const recentFrom = today.getUTCFullYear() - RECENT_YEARS + 1;
  const codes = [...new Set((input.countries ?? []).map(c => readCountry(c)).filter((c): c is string => c !== null))];
  const departments = input.departments ?? [];
  const roles = input.roles ?? [];
  const positional = codes.length > 0 || departments.length > 0 || roles.length > 0;

  const passed: { person: ExpertPerson; order: number }[] = [];
  const excluded = new Map<string, number>();
  const leaveOut = (reason: string) => excluded.set(reason, (excluded.get(reason) ?? 0) + 1);
  let unreadable = 0;

  const tooFew = ranged
    ? minimum > 1 ? `fewer than ${minimum} matching works ${yearsText(since, until)}` : `no matching work ${yearsText(since, until)}`
    : `fewer than ${minimum} matching works`;

  found.people.forEach(({ person, screened }, order) => {
    if (!screened) {
      unreadable++;
      return;
    }
    const inRange = ranged ? screened.matched.filter(w => w.year != null && (since == null || w.year >= since) && (until == null || w.year <= until)).length : null;
    if ((inRange ?? screened.matched.length) < minimum) return leaveOut(tooFew);
    if (positional) {
      if (screened.positions.length === 0) return leaveOut("no current position on the record");
      const fits = screened.positions.some(p => (codes.length === 0 || (p.country !== null && codes.includes(p.country))) && contains(p.department, departments) && contains(p.role, roles));
      if (!fits) return leaveOut("no current position in the country, department or role asked for");
    }
    const years = byYear(screened.matched);
    const screening: PersonScreening = {
      works: screened.works,
      matching_works: screened.matched.length,
      in_range: inRange,
      recent_matching_works: screened.matched.filter(w => w.year != null && w.year >= recentFrom).length,
      first_year: years[0]?.year ?? null,
      last_year: years.at(-1)?.year ?? null,
      by_year: years,
      matching_titles: screened.matched.slice(0, SCREEN_TITLES),
      positions: screened.positions,
    };
    passed.push({ person: { ...person, screening, openalex: null }, order });
  });

  const score = (p: PersonScreening): number[] =>
    input.rank_by === "matching_works" ? [p.in_range ?? p.matching_works, p.matching_works]
      : input.rank_by === "recent_matching_works" ? [p.recent_matching_works, p.in_range ?? p.matching_works]
        : [];
  passed.sort((a, b) => {
    const sa = score(a.person.screening!);
    const sb = score(b.person.screening!);
    for (let i = 0; i < sa.length; i++) if (sb[i] !== sa[i]) return sb[i] - sa[i];
    return a.order - b.order;
  });

  const filters: string[] = [];
  if (minimum > 0) filters.push(ranged ? `with ${minimum > 1 ? `at least ${minimum} matching works` : "a matching work"} ${yearsText(since, until)}` : `with at least ${minimum} matching work${minimum === 1 ? "" : "s"}`);
  if (codes.length > 0) filters.push(`working now in ${codes.map(countryName).join(" or ")}`);
  if (departments.length > 0) filters.push(`in a department named ${departments.map(d => `“${d}”`).join(" or ")}`);
  if (roles.length > 0) filters.push(`with a role named ${roles.map(r => `“${r}”`).join(" or ")}`);

  return {
    summary: {
      rank_by: input.rank_by,
      published_since: since,
      published_until: until,
      min_matching_works: minimum,
      countries: codes.map(code => ({ code, name: countryName(code) })),
      departments,
      roles,
      recent_from: recentFrom,
      limit: input.limit,
      candidates: found.total,
      screened: found.people.length - unreadable,
      unreadable,
      passed: passed.length,
      excluded: [...excluded].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      complete: found.people.length >= found.total,
      filters,
    },
    people: passed.map(p => p.person),
  };
}
