// Searching the registry. ORCID's "expanded" search returns names and
// organisations with each iD, so a list can be shown without reading every
// record.
import { MAX_OFFSET } from "../constants.js";
import type { OffsetPage, PersonOutput } from "../output-types.js";
import { orcidGet } from "./client.js";
import { arr, obj, text, type Raw } from "./fields.js";
import { orcidUrl } from "./ids.js";

/** Every entry of a list of strings as plain text, without repeats (compared whatever their case). */
function strings(value: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of typeof value === "string" ? [value] : arr(value)) {
    const s = text(v);
    if (!s || seen.has(s.toLowerCase())) continue;
    seen.add(s.toLowerCase());
    out.push(s);
  }
  return out;
}

export function toPerson(raw: Raw): PersonOutput | null {
  const orcid = text(raw["orcid-id"]);
  if (!orcid) return null;
  const given = text(raw["given-names"]);
  const family = text(raw["family-names"]);
  const credit = text(raw["credit-name"]);
  return {
    orcid,
    url: orcidUrl(orcid),
    name: credit ?? ([given, family].filter(Boolean).join(" ") || "Name not public"),
    given,
    family,
    credit_name: credit,
    other_names: strings(raw["other-name"]),
    institutions: strings(raw["institution-name"]),
    emails: strings(raw.email),
  };
}

export interface PeoplePage {
  people: PersonOutput[];
  page: OffsetPage;
  /** True when there are more results than ORCID's Public API pages to */
  capped: boolean;
}

/** ORCID's sort for "most recently updated first". Without a sort, results come most relevant first. */
export const RECENTLY_UPDATED = "profile-last-modified-date desc";

export async function searchPeople(solr: string, rows: number, offset: number, sort?: string): Promise<PeoplePage> {
  const data = await orcidGet<Raw>("/expanded-search/", { q: solr, rows, start: offset, sort });
  const people = arr(data["expanded-result"]).map(r => toPerson(obj(r))).filter((p): p is PersonOutput => p !== null);
  const total = typeof data["num-found"] === "number" ? (data["num-found"] as number) : people.length;
  const end = offset + people.length;
  const reachable = Math.min(total, MAX_OFFSET);
  return {
    people,
    page: { offset, count: people.length, rows, total, next: people.length > 0 && end < reachable ? end : null },
    capped: total > MAX_OFFSET,
  };
}
