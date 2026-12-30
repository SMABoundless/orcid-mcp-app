// OpenAlex as the source that ranks a topic's experts.
//
// One request finds the works whose titles or abstracts hold the topic, within
// the years, institution and countries asked for, and counts the works of each
// author (group_by=authorships.author.id): the 200 with most come back. One or
// two more read those authors, for their ORCID iDs, where they publish now and
// where they have been. An organisation given by name costs one search more;
// by ROR ID it is a free lookup.
//
// OpenAlex charges each request against a daily budget: $0.10 a day without a
// key, shared by everyone on the same IP address, and $1 a day with a free
// key (OPENALEX_API_KEY). A search here costs about $0.001 to $0.002.
// OPENALEX=off turns it off, for anyone who wants the app to ask only ORCID.
import {
  OPENALEX_AUTHOR_BATCH, OPENALEX_AUTHORS, OPENALEX_TIMEOUT_MS, OPENALEX_URL,
} from "../constants.js";
import type { OpenAlexAuthorOutput, OpenAlexInstitution } from "../output-types.js";
import { userAgent } from "./client.js";
import { arr, obj, text, type Raw } from "./fields.js";
import { readOrcid } from "./ids.js";
import { readRor } from "./query.js";
import { type AuthorRanking, type RankedAuthor, type RankingSource, type RankQuery, SourceUnavailable } from "./ranking.js";
import { countryName, fold } from "./screen.js";

/** The key, when one is set. Never written to a reply or a log. */
const apiKey = (env: Record<string, string | undefined> = process.env): string | null => env.OPENALEX_API_KEY?.trim() || null;

/** True when OPENALEX is set to off (or false, no, 0). */
export const openalexOff = (env: Record<string, string | undefined> = process.env): boolean => /^(?:off|false|no|0)$/i.test(env.OPENALEX?.trim() ?? "");

/** What the startup log says about OpenAlex. */
export function describeOpenAlex(env: Record<string, string | undefined> = process.env): string {
  if (openalexOff(env)) return "OpenAlex is turned off (OPENALEX=off): topic searches asking for it rank from ORCID records instead.";
  if (apiKey(env)) return "OpenAlex key is set: ranking topic searches by OpenAlex draws on the key's own budget of $1 a day.";
  return "No OpenAlex key is set, and none is needed: ranking by OpenAlex uses the free budget of $0.10 a day, shared by this IP address.";
}

/** The address of a request, with the key when there is one and `withKey` asks for it. */
function address(path: string, params: Record<string, string>, withKey: boolean): string {
  const url = new URL(OPENALEX_URL + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const key = apiKey();
  if (withKey && key) url.searchParams.set("api_key", key);
  return url.toString();
}

interface Reply {
  data: Raw;
  cost: number;
}

/** One request to OpenAlex. Any failure becomes SourceUnavailable, saying why in words. */
async function openalexGet(path: string, params: Record<string, string>): Promise<Reply> {
  let resp: Response;
  let body: string;
  try {
    resp = await fetch(address(path, params, true), { headers: { Accept: "application/json", "User-Agent": userAgent() }, signal: AbortSignal.timeout(OPENALEX_TIMEOUT_MS) });
    // Read here, because the connection can also fail partway through the reply
    body = await resp.text();
  } catch (e) {
    const inner = e instanceof Error && e.cause instanceof Error ? e.cause.message : e instanceof Error ? e.message : String(e);
    throw new SourceUnavailable(`OpenAlex could not be reached (${inner || "no reason given"}).`);
  }
  let data: Raw = {};
  try {
    data = obj(JSON.parse(body));
  } catch {
    // Taken as an empty reply, a page sent in place of the JSON would read as "nobody found"
    if (resp.ok) throw new SourceUnavailable("OpenAlex sent a reply that could not be read.");
    // An error page; the status says enough
  }
  if (!resp.ok) {
    const said = (text(data.message) ?? text(data.error))?.replace(/\.+$/, "") ?? null;
    if (resp.status === 429) {
      throw new SourceUnavailable(`OpenAlex's daily budget is spent${apiKey() ? " for this key" : " for this IP address (a free OPENALEX_API_KEY gives $1 a day of its own)"}${said ? `: ${said}` : ""}.`);
    }
    throw new SourceUnavailable(`OpenAlex answered with HTTP ${resp.status}${said ? `: ${said}` : ""}.`);
  }
  const header = Number(resp.headers.get("x-ratelimit-cost-usd"));
  const meta = Number(obj(data.meta).cost_usd);
  return { data, cost: Number.isFinite(header) && header > 0 ? header : Number.isFinite(meta) ? meta : 0 };
}

const shortId = (url: string): string => url.replace(/^https?:\/\/openalex\.org\//i, "");

function institutionOf(value: unknown): OpenAlexInstitution | null {
  const o = obj(value);
  const id = text(o.id);
  const name = text(o.display_name);
  if (!id || !name) return null;
  return { name, country: text(o.country_code)?.toUpperCase() ?? null, id, ror: text(o.ror) };
}

/** True when the organisation, or one it belongs to, is `id`: a medical school counts as its university. */
function within(value: unknown, id: string): boolean {
  const o = obj(value);
  const lineage = arr(o.lineage).map(v => text(v)).filter((v): v is string => v !== null);
  return text(o.id) === id || lineage.includes(id);
}

/** An organisation by ROR ID or OpenAlex ID (a free lookup), or by name (a search: the closest name, else the one with most works). */
async function resolveInstitution(value: string, notes: string[]): Promise<{ institution: OpenAlexInstitution; cost: number }> {
  const v = value.trim();
  const ror = readRor(v);
  const own = v.match(/^(?:https?:\/\/openalex\.org\/)?(I\d+)$/i)?.[1];
  if (ror || own) {
    const { data, cost } = await openalexGet(ror ? `/institutions/ror:${ror}` : `/institutions/${own!.toUpperCase()}`, {});
    const found = institutionOf(data);
    if (!found) throw new SourceUnavailable(`OpenAlex has no organisation with the ID ${v}.`);
    return { institution: found, cost };
  }
  const { data, cost } = await openalexGet("/institutions", { search: v, per_page: "5", select: "id,display_name,ror,country_code,works_count" });
  const results = arr(data.results).map(r => ({ inst: institutionOf(r), works: Number(obj(r).works_count) || 0 })).filter((r): r is { inst: OpenAlexInstitution; works: number } => r.inst !== null);
  if (results.length === 0) throw new SourceUnavailable(`OpenAlex knows no organisation called “${v}”.`);
  const exact = results.filter(r => fold(r.inst.name) === fold(v)).sort((a, b) => b.works - a.works);
  const chosen = exact[0] ?? results[0];
  if (exact.length > 1 || (exact.length === 0 && results.length > 1)) {
    notes.push(`OpenAlex has several organisations matching “${v}”; this search used ${chosen.inst.name}${chosen.inst.country ? ` (${countryName(chosen.inst.country)})` : ""}${chosen.inst.ror ? `, ${chosen.inst.ror}` : ""}. Give a ROR ID to choose another.`);
  }
  return { institution: chosen.inst, cost: cost };
}

/** A word or phrase as OpenAlex's title-and-abstract search takes it: quoted when it is a phrase, without commas (they separate filters). */
function term(value: string): string {
  const t = value.trim().replace(/^"(.*)"$/, "$1").replace(/[",]/g, " ").replace(/\s+/g, " ").trim();
  return /\s/.test(t) ? `"${t}"` : t;
}

/** The title-and-abstract search: any of the topic's words, and each required one. */
export function searchExpression(terms: string[], required: string[]): string {
  const any = terms.map(term).filter(Boolean);
  const anyPart = any.length > 1 ? `(${any.join(" OR ")})` : any[0];
  const all = required.map(term).filter(Boolean);
  if (all.length === 0) return any.length > 1 ? any.join(" OR ") : any[0];
  return [anyPart, ...all].join(" AND ");
}

const yearsFilter = (since: number | null, until: number | null): string | null =>
  since == null && until == null ? null : since === until ? `publication_year:${since}` : `publication_year:${since ?? ""}-${until ?? ""}`;

const yearsWords = (since: number | null, until: number | null): string =>
  since != null && until != null ? (since === until ? `in ${since}` : `in ${since}–${until}`) : since != null ? `since ${since}` : `up to ${until}`;

/** OpenAlex, as a ranking source. */
export const openalexSource: RankingSource = {
  name: "OpenAlex",

  unavailable(): string | null {
    return openalexOff() ? "OpenAlex is turned off in this app's settings (OPENALEX=off)." : null;
  },

  async rankAuthors(q: RankQuery): Promise<AuthorRanking> {
    const notes: string[] = [];
    let cost = 0;
    const institution = q.institution ? await resolveInstitution(q.institution, notes) : null;
    const excluded = q.exclude_institution ? await resolveInstitution(q.exclude_institution, notes) : null;
    if (institution) cost += institution.cost;
    if (excluded) cost += excluded.cost;

    const filter = [
      `title_and_abstract.search:${searchExpression(q.terms, q.also_require)}`,
      yearsFilter(q.published_since, q.published_until),
      institution ? `authorships.institutions.lineage:${shortId(institution.institution.id)}` : null,
      q.countries.length > 0 ? `authorships.countries:${q.countries.join("|")}` : null,
      `authors_count:<${q.max_authors + 1}`,
    ].filter((f): f is string => f !== null).join(",");
    const params = { filter, group_by: "authorships.author.id", per_page: String(OPENALEX_AUTHORS) };
    const grouped = await openalexGet("/works", params);
    cost += grouped.cost;
    const groups = arr(grouped.data.group_by).map(obj)
      .map(g => ({ id: text(g.key), name: text(g.key_display_name), count: Number(g.count) || 0 }))
      .filter((g): g is { id: string; name: string; count: number } => g.id !== null && /\/A\d+$/.test(g.id) && g.name !== null);

    const authors = new Map<string, Raw>();
    for (let i = 0; i < groups.length; i += OPENALEX_AUTHOR_BATCH) {
      const batch = groups.slice(i, i + OPENALEX_AUTHOR_BATCH);
      const read = await openalexGet("/authors", {
        filter: `openalex:${batch.map(g => shortId(g.id)).join("|")}`,
        per_page: String(OPENALEX_AUTHOR_BATCH),
        select: "id,display_name,orcid,works_count,cited_by_count,summary_stats,last_known_institutions,affiliations",
      });
      cost += read.cost;
      for (const a of arr(read.data.results).map(obj)) {
        const id = text(a.id);
        if (id) authors.set(id, a);
      }
    }

    const left = new Map<string, number>();
    const leaveOut = (reason: string) => left.set(reason, (left.get(reason) ?? 0) + 1);
    const ranked: RankedAuthor[] = [];
    const unlinked: AuthorRanking["unlinked"] = [];
    const instName = institution?.institution.name;
    for (const g of groups) {
      const a = authors.get(g.id);
      if (!a) {
        leaveOut("with no OpenAlex profile to read");
        continue;
      }
      if (g.count < q.min_matching_works) {
        leaveOut(`with fewer than ${q.min_matching_works} matching works`);
        continue;
      }
      const current = arr(a.last_known_institutions);
      const ever = [...current, ...arr(a.affiliations).map(f => obj(f).institution)];
      if (institution) {
        const id = institution.institution.id;
        const now = current.some(i => within(i, id));
        const before = ever.some(i => within(i, id));
        if (q.institution_when === "current" && !now) { leaveOut(`not at ${instName} now`); continue; }
        if (q.institution_when === "past" && !(before && !now)) { leaveOut(now ? `still at ${instName}` : `never at ${instName}`); continue; }
        if (q.institution_when === "any" && !before) { leaveOut(`never at ${instName}`); continue; }
      }
      if (excluded && ever.some(i => within(i, excluded.institution.id))) { leaveOut(`at ${excluded.institution.name} at some time`); continue; }
      const places = current.map(institutionOf).filter((i): i is OpenAlexInstitution => i !== null);
      if (q.countries.length > 0 && !places.some(p => p.country && q.countries.includes(p.country))) { leaveOut("not working now in the countries asked for"); continue; }

      const stats = obj(a.summary_stats);
      const info: OpenAlexAuthorOutput = {
        id: g.id,
        matching_works: g.count,
        works_count: Number(a.works_count) || 0,
        cited_by_count: Number(a.cited_by_count) || 0,
        h_index: typeof stats.h_index === "number" ? stats.h_index : null,
        institutions: places,
      };
      const orcid = readOrcid(text(a.orcid) ?? "").orcid;
      if (orcid) ranked.push({ orcid, name: text(a.display_name) ?? g.name, openalex: info });
      else unlinked.push({ name: text(a.display_name) ?? g.name, matching_works: g.count, url: g.id });
    }

    const filters: string[] = [];
    if (q.published_since != null || q.published_until != null) filters.push(`with matching works published ${yearsWords(q.published_since, q.published_until)}`);
    if (institution) filters.push(q.institution_when === "current" ? `at ${instName} now` : q.institution_when === "past" ? `formerly at ${instName}` : `at ${instName}, now or in the past`);
    if (excluded) filters.push(`never at ${excluded.institution.name}`);
    if (q.countries.length > 0) filters.push(`working now in ${q.countries.map(countryName).join(" or ")}`);
    if (q.min_matching_works > 1) filters.push(`with at least ${q.min_matching_works} matching works`);

    return {
      works_matched: Number(obj(grouped.data.meta).count) || 0,
      authors_read: groups.length,
      authors: ranked,
      unlinked,
      institution: institution?.institution ?? null,
      excluded_institution: excluded?.institution ?? null,
      excluded: [...left].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
      filters,
      notes,
      cost_usd: Math.round(cost * 1e6) / 1e6,
      key: apiKey() !== null,
      query_url: address("/works", params, false),
    };
  },
};
