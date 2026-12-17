// Reading one person's record.
//
// ORCID's /record holds everything public about a person: who they are, where
// they have worked and studied, and a summary of every work, grant and review.
// It is fetched once and kept for a few minutes, so reading a profile and then
// listing its works asks ORCID once, not twice.
import { AFFILIATION_KINDS, AFFILIATION_LABELS, RECORD_CACHE_MS, RECORD_CACHE_SIZE } from "../constants.js";
import type { AffiliationKind, AffiliationOutput, AffiliationSection, LinkOutput, PersonIdOutput, RecordOutput } from "../output-types.js";
import { OrcidError, orcidGet } from "./client.js";
import { arr, fuzzyDate, obj, organization, sourceName, stampDate, text, webUrl, type Raw } from "./fields.js";
import { InputError, orcidUrl, readOrcid } from "./ids.js";
import { paragraphs } from "./text.js";

export interface Loaded {
  /** The record's own iD */
  orcid: string;
  /** The iD asked for, when it is a retired duplicate ORCID points on from */
  deprecatedId: string | null;
  raw: Raw;
}

const cache = new Map<string, { at: number; loaded: Loaded }>();

/** Forgets every record. For the tests. */
export function clearRecords(): void {
  cache.clear();
}

/** The iD in its usual form, or an InputError saying what is wrong with it. */
export function requireOrcid(input: string): string {
  const reading = readOrcid(input);
  if (reading.orcid === null) throw new InputError(reading.problem);
  return reading.orcid;
}

/**
 * The record for an iD. A retired duplicate (ORCID's error 9007, "301 Moved
 * Permanently: This account is deprecated. Please refer to account: …", which
 * names the record that replaced it) is followed once to that record.
 */
export async function loadRecord(input: string): Promise<Loaded> {
  const orcid = requireOrcid(input);
  const hit = cache.get(orcid);
  if (hit && Date.now() - hit.at < RECORD_CACHE_MS) return hit.loaded;
  let loaded: Loaded;
  try {
    const raw = await orcidGet<Raw>(`/${orcid}/record`);
    // Should ORCID answer for a retired duplicate by sending the record that replaced it, the record says whose it is
    const own = readOrcid(text(obj(raw["orcid-identifier"]).path) ?? "").orcid;
    loaded = own && own !== orcid ? { orcid: own, deprecatedId: orcid, raw } : { orcid, deprecatedId: null, raw };
  } catch (e) {
    const primary = e instanceof OrcidError ? primaryOf(e, orcid) : null;
    if (!primary) throw e;
    loaded = { orcid: primary, deprecatedId: orcid, raw: await orcidGet<Raw>(`/${primary}/record`) };
  }
  cache.delete(orcid);
  cache.set(orcid, { at: Date.now(), loaded });
  for (const key of cache.keys()) {
    if (cache.size <= RECORD_CACHE_SIZE) break;
    cache.delete(key);
  }
  return loaded;
}

/** The record a retired duplicate was merged into, when ORCID's refusal names it. */
export function primaryOf(e: OrcidError, asked: string): string | null {
  if (e.code !== 9007 && !/deprecat/i.test(e.detail)) return null;
  for (const m of e.detail.matchAll(/\d{4}-\d{4}-\d{4}-\d{3}[\dX]/g)) {
    if (m[0] !== asked && readOrcid(m[0]).orcid) return m[0];
  }
  return null;
}

// ---------- The person ----------

/** A list ORCID nests as {"keyword": [...]}: its entries. */
function entries(container: unknown, key: string): Raw[] {
  return arr(obj(container)[key]).map(obj);
}

function unique(values: (string | null)[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    if (!v || seen.has(v.toLowerCase())) continue;
    seen.add(v.toLowerCase());
    out.push(v);
  }
  return out;
}

export interface Names {
  name: string;
  given: string | null;
  family: string | null;
  credit: string | null;
}

/** A person's name: the one they publish under when they gave one, else given then family name. */
export function namesOf(raw: Raw): Names {
  const n = obj(obj(raw.person).name);
  const given = text(n["given-names"]);
  const family = text(n["family-name"]);
  const credit = text(n["credit-name"]);
  return { name: credit ?? ([given, family].filter(Boolean).join(" ") || "Name not public"), given, family, credit };
}

/** The name for a heading, or null when the record makes none public. */
export function displayName(raw: Raw): string | null {
  const names = namesOf(raw);
  return names.given || names.family || names.credit ? names.name : null;
}

const SUMMARY_KEY: Record<AffiliationKind, [string, string]> = {
  employment: ["employments", "employment-summary"],
  education: ["educations", "education-summary"],
  qualification: ["qualifications", "qualification-summary"],
  "invited-position": ["invited-positions", "invited-position-summary"],
  distinction: ["distinctions", "distinction-summary"],
  membership: ["memberships", "membership-summary"],
  service: ["services", "service-summary"],
};

function toAffiliation(kind: AffiliationKind, raw: Raw): AffiliationOutput | null {
  const org = organization(raw.organization);
  if (!org) return null;
  return {
    kind,
    organization: org,
    role: text(raw["role-title"]),
    department: text(raw["department-name"]),
    start: fuzzyDate(raw["start-date"]),
    end: fuzzyDate(raw["end-date"]),
    url: webUrl(raw.url),
    source: sourceName(raw.source),
  };
}

/** Ongoing first, then the most recently ended, then the most recently begun. */
function byRecency(a: AffiliationOutput, b: AffiliationOutput): number {
  const ongoing = Number(b.end === null && b.start !== null) - Number(a.end === null && a.start !== null);
  if (ongoing !== 0) return ongoing;
  return (b.end ?? "").localeCompare(a.end ?? "") || (b.start ?? "").localeCompare(a.start ?? "");
}

export function affiliationSections(raw: Raw): AffiliationSection[] {
  const activities = obj(raw["activities-summary"]);
  const sections: AffiliationSection[] = [];
  for (const kind of AFFILIATION_KINDS) {
    const [plural, summaryKey] = SUMMARY_KEY[kind];
    const items: AffiliationOutput[] = [];
    for (const group of entries(activities[plural], "affiliation-group")) {
      // A group holds one affiliation as each source recorded it; the first is the one ORCID shows
      const first = arr(group.summaries).map(s => obj(obj(s)[summaryKey]))[0];
      const item = first ? toAffiliation(kind, first) : null;
      if (item) items.push(item);
    }
    if (items.length > 0) sections.push({ kind, label: AFFILIATION_LABELS[kind], items: items.sort(byRecency) });
  }
  return sections;
}

/** How many reviews the record holds: they are grouped by journal, then by review. */
function peerReviewCount(activities: Raw): number {
  let n = 0;
  for (const group of entries(activities["peer-reviews"], "group")) n += arr(group["peer-review-group"]).length;
  return n;
}

export function toRecord(loaded: Loaded): RecordOutput {
  const { raw, orcid } = loaded;
  const person = obj(raw.person);
  const activities = obj(raw["activities-summary"]);
  const names = namesOf(raw);
  const links: LinkOutput[] = [];
  for (const u of entries(person["researcher-urls"], "researcher-url")) {
    const url = webUrl(u.url);
    if (url) links.push({ name: text(u["url-name"]), url });
  }
  const identifiers: PersonIdOutput[] = [];
  for (const id of entries(person["external-identifiers"], "external-identifier")) {
    const type = text(id["external-id-type"]);
    const value = text(id["external-id-value"]);
    if (type && value) identifiers.push({ type, value, url: webUrl(id["external-id-url"]) });
  }
  const bio = paragraphs(obj(person.biography).content);
  return {
    orcid,
    url: orcidUrl(orcid),
    name: names.name,
    given: names.given,
    family: names.family,
    credit_name: names.credit,
    other_names: unique(entries(person["other-names"], "other-name").map(n => text(n.content))),
    biography: bio || null,
    keywords: unique(entries(person.keywords, "keyword").map(k => text(k.content))),
    links,
    emails: unique(entries(person.emails, "email").map(e => text(e.email))),
    countries: unique(entries(person.addresses, "address").map(a => text(a.country))),
    identifiers,
    sections: affiliationSections(raw),
    counts: {
      works: arr(obj(activities.works).group).length,
      fundings: arr(obj(activities.fundings).group).length,
      peer_reviews: peerReviewCount(activities),
    },
    last_modified: stampDate(obj(raw.history)["last-modified-date"]) ?? stampDate(person["last-modified-date"]),
    deprecated_id: loaded.deprecatedId,
  };
}
