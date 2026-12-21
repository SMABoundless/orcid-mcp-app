// Checking two groups of people for conflicts of interest.
//
// The common rules for reviewers (the NSF's, the NIH's, most journals') ask
// about recent coauthors and recent colleagues. Both can be read from ORCID
// records: works both people list, and organisations both were at in the
// same years. Each record is read once; every author is then compared with
// every reviewer.
//
// A record shows what its owner and the services they allow have added, so
// a clear result means only that the records show nothing in common: a
// conflict missing from a record is not found.
import {
  CONFLICT_CACHE_MS, CONFLICT_CACHE_SIZE, CONFLICT_NAMED_WORKS, CONFLICT_TITLE_CHARS, CONFLICT_TITLE_WORDS, CONFLICT_WORKERS, CONFLICT_WORKS,
} from "../constants.js";
import type { AffiliationKind, ConflictOrganization, ConflictPair, ConflictPerson, OrganizationOutput, SharedWork } from "../output-types.js";
import { errorMessage } from "./client.js";
import { doiKey, orcidUrl } from "./ids.js";
import { affiliationSections, displayName, loadRecord } from "./records.js";
import { fold } from "./screen.js";
import { summaryWorks, withDetails, type WorkRecord } from "./works.js";

/** The kinds of affiliation that make two people colleagues: memberships, service and distinctions do not */
const COLLEAGUE_KINDS: AffiliationKind[] = ["employment", "education", "qualification", "invited-position"];

export interface Stint {
  org: OrganizationOutput;
  /** "ror:000e0be47", or the folded name when the record carries no identifier */
  ids: string[];
  name: string;
  kind: AffiliationKind;
  role: string | null;
  department: string | null;
  /** Years, both included; null when the record gives none (start: long ago; end: still there) */
  start: number | null;
  end: number | null;
}

export interface Profile {
  orcid: string;
  deprecatedId: string | null;
  name: string;
  works: WorkRecord[];
  stints: Stint[];
  /** Where they work now: employments with no end */
  current: string[];
  /** The countries of those employments, as two-letter codes */
  countries: string[];
  /** The year of their earliest dated work: a rough guide to career stage */
  firstYear: number | null;
}

const cache = new Map<string, { at: number; profile: Profile }>();

/** Forgets every record read for a check. For the tests. */
export function clearConflicts(): void {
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

/** An organisation's name as compared: folded, without punctuation or a leading "The" */
export function orgName(name: string): string {
  return fold(name).replace(/&/g, " and ").replace(/[^\p{L}\p{N}]+/gu, " ").trim().replace(/^the /, "");
}

/** The keys an organisation is known by: its identifier, when the record carries one, and its name */
function orgKeys(org: OrganizationOutput): string[] {
  const keys: string[] = [];
  if (org.id) {
    const source = (org.id_source ?? "").toUpperCase();
    const id = source === "ROR" || /ror\.org\//i.test(org.id) ? `ror:${org.id.replace(/^https?:\/\/ror\.org\//i, "").toLowerCase()}` : `${source.toLowerCase()}:${org.id.toLowerCase()}`;
    keys.push(id);
  }
  return keys;
}

const yearOf = (date: string | null): number | null => (date ? Number(date.slice(0, 4)) : null);

/** A work's title as compared, or null when it is too short or common to say two works are one */
export function titleKey(title: string): string | null {
  const t = fold(title).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  return t.length >= CONFLICT_TITLE_CHARS && t.split(" ").length >= CONFLICT_TITLE_WORDS ? t : null;
}

/** What a check needs from one record: its works, and the organisations with their years. */
export function profileOf(orcid: string, deprecatedId: string | null, raw: Record<string, unknown>): Profile {
  const sections = affiliationSections(raw);
  const stints: Stint[] = [];
  const current: string[] = [];
  const countries: string[] = [];
  for (const section of sections) {
    if (!COLLEAGUE_KINDS.includes(section.kind)) continue;
    for (const a of section.items) {
      stints.push({
        org: a.organization,
        ids: orgKeys(a.organization),
        name: orgName(a.organization.name),
        kind: section.kind,
        role: a.role,
        department: a.department,
        start: yearOf(a.start),
        end: yearOf(a.end),
      });
      if (section.kind === "employment" && a.end === null) {
        if (!current.includes(a.organization.name)) current.push(a.organization.name);
        const country = a.organization.country?.toUpperCase();
        if (country && !countries.includes(country)) countries.push(country);
      }
    }
  }
  const works = summaryWorks(raw);
  const years = works.map(w => w.year).filter((y): y is number => y != null && y >= 1900);
  return { orcid, deprecatedId, name: displayName(raw) ?? "Name not public", works, stints, current, countries, firstYear: years.length > 0 ? Math.min(...years) : null };
}

/** The profiles for some iDs, each read once, from the cache when read a moment ago */
export async function readProfiles(ids: string[]): Promise<Map<string, Profile | { error: string }>> {
  const out = new Map<string, Profile | { error: string }>();
  let firstError: unknown = null;
  let failed = 0;
  await pool(ids, CONFLICT_WORKERS, async id => {
    const hit = cache.get(id);
    if (hit && Date.now() - hit.at < CONFLICT_CACHE_MS) {
      out.set(id, hit.profile);
      return;
    }
    try {
      const loaded = await loadRecord(id);
      const profile = profileOf(loaded.orcid, loaded.deprecatedId, loaded.raw);
      out.set(id, profile);
      cache.delete(id);
      cache.set(id, { at: Date.now(), profile });
    } catch (e) {
      failed++;
      firstError ??= e;
      out.set(id, { error: errorMessage(e, `ORCID iD ${id}`) });
    }
  });
  for (const k of cache.keys()) {
    if (cache.size <= CONFLICT_CACHE_SIZE) break;
    cache.delete(k);
  }
  // None readable: ORCID is not answering, and "no conflicts" would say otherwise
  if (ids.length > 0 && failed === ids.length) throw firstError;
  return out;
}

const sameOrg = (a: Stint, b: Stint): boolean =>
  a.ids.length > 0 && b.ids.length > 0 ? a.ids.some(k => b.ids.includes(k)) : a.name !== "" && a.name === b.name;

/** The years two stints overlap within the window, or null when they do not */
function overlap(a: Stint, b: Stint, from: number, to: number): { from: number; to: number } | null {
  const start = Math.max(a.start ?? -Infinity, b.start ?? -Infinity, from);
  const end = Math.min(a.end ?? Infinity, b.end ?? Infinity, to);
  return start <= end ? { from: start, to: end } : null;
}

const shared = (w: WorkRecord): SharedWork => ({ title: w.title, year: w.year, doi: w.doi, url: w.url });

/** Works both list, published in the window: the same DOI, or the same title within a year. Newest first. */
export function sharedWorks(a: WorkRecord[], b: WorkRecord[], from: number, to: number): WorkRecord[] {
  const inWindow = (w: WorkRecord) => w.year != null && w.year >= from && w.year <= to;
  const byDoi = new Map<string, WorkRecord>();
  const byTitle = new Map<string, WorkRecord[]>();
  for (const w of b.filter(inWindow)) {
    if (w.doi) byDoi.set(doiKey(w.doi), w);
    const t = titleKey(w.title);
    if (t) byTitle.set(t, [...(byTitle.get(t) ?? []), w]);
  }
  const found: WorkRecord[] = [];
  const seen = new Set<string>();
  for (const w of a.filter(inWindow)) {
    const t = titleKey(w.title);
    const match = (w.doi ? byDoi.get(doiKey(w.doi)) : undefined)
      ?? (t ? byTitle.get(t)?.find(o => Math.abs((o.year ?? 0) - (w.year ?? 0)) <= 1) : undefined);
    if (!match) continue;
    const key = w.doi ? doiKey(w.doi) : t!;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push(w);
  }
  return found.sort((x, y) => (y.year ?? 0) - (x.year ?? 0));
}

/** Organisations both were at in the same years within the window, one entry for each, longest overlap first. */
export function sharedOrganizations(a: Stint[], b: Stint[], from: number, to: number): ConflictOrganization[] {
  const byOrg = new Map<string, ConflictOrganization & { span: number }>();
  for (const x of a) {
    for (const y of b) {
      if (!sameOrg(x, y)) continue;
      const o = overlap(x, y, from, to);
      if (!o) continue;
      const key = x.ids[0] ?? x.name;
      const department = x.department && y.department && orgName(x.department) === orgName(y.department) ? x.department : null;
      const stillThere = x.end === null && y.end === null;
      const entry = {
        organization: x.org.name,
        id_url: x.org.id_url ?? y.org.id_url,
        from: Number.isFinite(o.from) ? o.from : null,
        to: stillThere ? null : o.to,
        author_kind: x.kind,
        author_role: x.role,
        reviewer_kind: y.kind,
        reviewer_role: y.role,
        department,
        span: o.to - o.from + (department ? 0.5 : 0) + (x.kind === "employment" && y.kind === "employment" ? 0.25 : 0),
      };
      const had = byOrg.get(key);
      if (!had || entry.span > had.span || (entry.department && !had.department)) byOrg.set(key, entry);
    }
  }
  return [...byOrg.values()].sort((p, q) => q.span - p.span).map(({ span: _span, ...rest }) => rest);
}

export interface ConflictInput {
  authors: string[];
  reviewers: string[];
  years: number;
}

export interface Conflicts {
  from: number;
  to: number;
  authors: ConflictPerson[];
  reviewers: ConflictPerson[];
  pairs: ConflictPair[];
  pairs_checked: number;
  same_person: string[];
}

function personOf(asked: string, p: Profile | { error: string } | undefined, from: number, to: number): ConflictPerson {
  if (!p || "error" in p) {
    return { orcid: asked, deprecated_id: null, url: orcidUrl(asked), name: "Record not read", organizations: [], works_in_window: 0, conflicts: 0, error: p?.error ?? "Not read." };
  }
  return {
    orcid: p.orcid,
    deprecated_id: p.deprecatedId,
    url: orcidUrl(p.orcid),
    name: p.name,
    organizations: p.current,
    works_in_window: p.works.filter(w => w.year != null && w.year >= from && w.year <= to).length,
    conflicts: 0,
    error: null,
  };
}

/** Works an author published in the window that name other people as contributors with an iD, by those people's iDs */
async function namedOn(author: Profile, from: number, to: number): Promise<Map<string, WorkRecord[]>> {
  const inWindow = author.works.filter(w => w.year != null && w.year >= from && w.year <= to).sort((a, b) => (b.year ?? 0) - (a.year ?? 0)).slice(0, CONFLICT_NAMED_WORKS);
  const full = await withDetails(author.orcid, inWindow).catch(() => inWindow);
  const named = new Map<string, WorkRecord[]>();
  for (const w of full) {
    for (const c of w.contributors) {
      if (!c.orcid || c.orcid === author.orcid) continue;
      const list = named.get(c.orcid) ?? [];
      if (!list.some(x => x.put_code === w.put_code)) list.push(w);
      named.set(c.orcid, list);
    }
  }
  return named;
}

/** Reads every record and compares each author with each reviewer. iDs must already be in their usual form. */
export async function checkConflicts(input: ConflictInput, today: Date = new Date()): Promise<Conflicts> {
  const to = today.getUTCFullYear();
  const from = to - input.years;
  const profiles = await readProfiles([...new Set([...input.authors, ...input.reviewers])]);
  const authors = input.authors.map(id => personOf(id, profiles.get(id), from, to));
  const reviewers = input.reviewers.map(id => personOf(id, profiles.get(id), from, to));

  // Coauthors the authors' own works name, whether or not their records list the work
  const named = new Map<string, Map<string, WorkRecord[]>>();
  for (const id of new Set(input.authors)) {
    const a = profiles.get(id);
    if (a && !("error" in a)) named.set(a.orcid, await namedOn(a, from, to));
  }

  const pairs: ConflictPair[] = [];
  const same = new Set<string>();
  let checked = 0;
  for (const [ri, rid] of input.reviewers.entries()) {
    const r = profiles.get(rid);
    if (!r || "error" in r) continue;
    for (const [ai, aid] of input.authors.entries()) {
      const a = profiles.get(aid);
      if (!a || "error" in a) continue;
      if (a.orcid === r.orcid) {
        same.add(a.orcid);
        continue;
      }
      checked++;
      const works = sharedWorks(a.works, r.works, from, to);
      for (const w of [r.orcid, r.deprecatedId].flatMap(id => (id ? named.get(a.orcid)?.get(id) ?? [] : []))) {
        if (!works.some(x => x.put_code === w.put_code || (x.doi && w.doi && doiKey(x.doi) === doiKey(w.doi)))) works.push(w);
      }
      works.sort((x, y) => (y.year ?? 0) - (x.year ?? 0));
      const organizations = sharedOrganizations(a.stints, r.stints, from, to);
      if (works.length === 0 && organizations.length === 0) continue;
      pairs.push({ author: a.orcid, reviewer: r.orcid, works: works.slice(0, CONFLICT_WORKS).map(shared), work_count: works.length, organizations });
      authors[ai].conflicts++;
      reviewers[ri].conflicts++;
    }
  }
  return { from, to, authors, reviewers, pairs, pairs_checked: checked, same_person: [...same] };
}
