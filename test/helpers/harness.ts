// A real MCP client connected to the real server in memory, with the network replaced.
//
// Every request the server makes goes through `globalThis.fetch`, so swapping
// that for a table of canned replies exercises the whole path a host uses:
// tool lookup, input validation, the handler, formatting and the result shape.
// Nothing here touches the network.
import { Client } from "@modelcontextprotocol/client";
import { InMemoryTransport } from "@modelcontextprotocol/client";
import { createServer } from "../../server/create-server.js";
import { resetToken, throttle } from "../../server/services/client.js";
import { clearRecords } from "../../server/services/records.js";
import { clearScreening } from "../../server/services/screen.js";
import { clearSnowballs } from "../../server/services/snowball.js";
import { clearRankings } from "../../server/services/ranking.js";
import { clearStore } from "../../server/services/store.js";
import { clearConflicts } from "../../server/services/conflicts.js";
import { clearWorks } from "../../server/services/works.js";

export interface Call {
  method: string;
  url: URL;
  headers: Record<string, string>;
  /** The body of a POST, as sent */
  body: string;
}

export interface Route {
  /** Describes the route in failure messages */
  name: string;
  match: (call: Call) => boolean;
  /** The reply: JSON, a string sent as it is, or a function of the request */
  reply: unknown | ((call: Call) => unknown);
  /** A status, or one per time the route is used (the last repeats) */
  status?: number | number[];
  /** How many times the connection drops before a reply comes */
  drops?: number;
  /** Headers of the reply, or a function of the request */
  headers?: Record<string, string> | ((call: Call) => Record<string, string>);
}

export interface Harness {
  client: Client;
  /** Every request the server made, in order */
  calls: Call[];
  /** Requests no route matched. A test should end with none. */
  unmatched: Call[];
  close: () => Promise<void>;
}

/** Settings cleared for each test, so the machine running the tests does not change what they see */
const CREDENTIALS = ["ORCID_CLIENT_ID", "ORCID_CLIENT_SECRET", "OPENALEX_API_KEY", "OPENALEX"];

/** Forgets everything the server keeps between calls: the token, records, full works and the last list. */
function forget(): void {
  resetToken();
  clearRecords();
  clearScreening();
  clearSnowballs();
  clearRankings();
  clearWorks();
  clearStore();
  clearConflicts();
}

/**
 * Starts a server and client, with `fetch` answering from `routes` (first
 * match wins). The server runs without ORCID credentials unless `env` gives
 * them, whatever the machine running the tests has set.
 */
export async function startHarness(routes: Route[], env: Record<string, string> = {}): Promise<Harness> {
  const calls: Call[] = [];
  const unmatched: Call[] = [];
  const used = new Map<Route, number>();
  const realFetch = globalThis.fetch;
  const realThrottle = { ...throttle };
  const realEnv = CREDENTIALS.map(key => [key, process.env[key]] as const);
  for (const key of CREDENTIALS) delete process.env[key];
  Object.assign(process.env, env);
  // No waiting between requests or before a retry
  Object.assign(throttle, { scale: 0 });
  forget();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" || input instanceof URL ? input.toString() : input.url);
    const call: Call = {
      method: init?.method ?? "GET",
      url,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body: typeof init?.body === "string" ? init.body : "",
    };
    calls.push(call);
    const route = routes.find(r => r.match(call));
    if (!route) {
      unmatched.push(call);
      return new Response(JSON.stringify({ error: "no canned reply for this request" }), { status: 599 });
    }
    const n = used.get(route) ?? 0;
    used.set(route, n + 1);
    // What fetch does when the connection fails: its message says nothing, the cause says why
    if (n < (route.drops ?? 0)) throw Object.assign(new TypeError("fetch failed"), { cause: new Error("read ECONNRESET") });
    const status = Array.isArray(route.status) ? route.status[Math.min(n, route.status.length - 1)] : route.status ?? 200;
    const payload = typeof route.reply === "function" ? (route.reply as (c: Call) => unknown)(call) : route.reply;
    const response = new Response(typeof payload === "string" ? payload : JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json", ...(typeof route.headers === "function" ? route.headers(call) : route.headers) },
    });
    // fetch's Response.url is read-only and empty for a made Response: give it the address asked for
    Object.defineProperty(response, "url", { value: url.toString() });
    return response;
  }) as typeof fetch;

  const server = createServer();
  const client = new Client({ name: "test-client", version: "1.0.0" });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);

  return {
    client,
    calls,
    unmatched,
    close: async () => {
      await client.close();
      await server.close();
      globalThis.fetch = realFetch;
      Object.assign(throttle, realThrottle);
      for (const [key, value] of realEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      forget();
    },
  };
}

/** The text of a tool result. */
export function textOf(result: { content?: unknown }): string {
  const content = (result.content ?? []) as { type: string; text?: string }[];
  return content.filter(c => c.type === "text").map(c => c.text ?? "").join("\n");
}

type Params = Record<string, string | RegExp | null>;

const paramsMatch = (url: URL, params: Params): boolean =>
  Object.entries(params).every(([key, want]) => {
    const have = url.searchParams.get(key);
    if (want === null) return have === null;
    return have != null && (typeof want === "string" ? have === want : want.test(have));
  });

/**
 * Matches a GET to ORCID's Public API. The path is what follows /v3.0, so
 * "/0000-0002-1825-0097/record" matches the request for that record. A
 * parameter given as null must be absent.
 */
export function api(path: string, params: Params = {}): Route["match"] {
  return call =>
    call.method === "GET" && call.url.hostname === "pub.orcid.org" && decodeURIComponent(call.url.pathname) === `/v3.0${path}` && paramsMatch(call.url, params);
}

/** Matches a GET to OpenAlex's API, by path and parameters. */
export function openalexApi(path: string, params: Params = {}): Route["match"] {
  return call => call.method === "GET" && call.url.hostname === "api.openalex.org" && decodeURIComponent(call.url.pathname) === path && paramsMatch(call.url, params);
}

/** Matches the exchange of credentials for a token. */
export function tokenRequest(): Route["match"] {
  return call => call.method === "POST" && call.url.hostname === "orcid.org" && call.url.pathname === "/oauth/token";
}

// ---------- ORCID's JSON, as the Public API sends it ----------

const value = (v: string | null) => (v === null ? null : { value: v });

/** ORCID's {year, month, day} from "2015-05-28", "2015-05" or "2015". */
export function date(d: string | null) {
  if (!d) return null;
  const [year, month, day] = d.split("-");
  return { year: value(year), month: value(month ?? null), day: value(day ?? null) };
}

/** Who added an item: a person by default, or a service. */
export const source = (name = "Ada Example") => ({ "source-orcid": null, "source-client-id": null, "source-name": { value: name }, "assertion-origin-name": null });

const externalId = (type: string, v: string, relationship: string | null = "self", url: string | null = null) => ({
  "external-id-type": type,
  "external-id-value": v,
  "external-id-url": url ? { value: url } : null,
  "external-id-relationship": relationship,
});

/** One person in a search's results. */
export function found(orcid: string, given: string | null, family: string | null, more: Record<string, unknown> = {}) {
  return { "orcid-id": orcid, "given-names": given, "family-names": family, "credit-name": null, "other-name": [], email: [], "institution-name": [], ...more };
}

/** A search's reply. */
export const results = (people: unknown[], total = people.length) => ({ "expanded-result": people.length > 0 ? people : null, "num-found": total });

export interface WorkSpec {
  code: number;
  title?: string;
  subtitle?: string | null;
  type?: string;
  date?: string | null;
  journal?: string | null;
  doi?: string | null;
  /** Other identifiers, as [type, value, relationship] */
  ids?: [string, string, string?][];
  source?: string;
  url?: string | null;
  displayIndex?: string;
}

/** A work's summary, as a record lists it. */
export function workSummary(w: WorkSpec) {
  const ids = [...(w.doi ? [externalId("doi", w.doi, "self", `https://doi.org/${w.doi}`)] : []), ...(w.ids ?? []).map(([t, v, r]) => externalId(t, v, r ?? "self"))];
  return {
    "put-code": w.code,
    source: source(w.source),
    title: { title: { value: w.title ?? `Example work ${w.code}` }, subtitle: value(w.subtitle ?? null), "translated-title": null },
    "external-ids": { "external-id": ids },
    url: w.url ? { value: w.url } : null,
    type: w.type ?? "journal-article",
    "publication-date": date(w.date === undefined ? "2021-03-04" : w.date),
    "journal-title": w.journal === undefined ? { value: "Journal of Examples" } : value(w.journal),
    "display-index": w.displayIndex ?? "1",
  };
}

/** A group of summaries of one work, as each source added it. */
export const workGroup = (...summaries: ReturnType<typeof workSummary>[]) => ({ "external-ids": summaries[0]["external-ids"], "work-summary": summaries });

export interface FullWorkSpec extends WorkSpec {
  /** Contributors, as a name, or [name, role, iD] */
  contributors?: (string | [string, string?, string?])[];
  abstract?: string | null;
  /** A BibTeX citation */
  bibtex?: string | null;
}

/** A work in full, as the bulk request returns it. */
export function fullWork(w: FullWorkSpec) {
  return {
    work: {
      ...workSummary(w),
      "short-description": w.abstract ?? null,
      citation: w.bibtex ? { "citation-type": "bibtex", "citation-value": w.bibtex } : null,
      contributors: {
        contributor: (w.contributors ?? []).map(c => {
          const [name, role, orcid] = typeof c === "string" ? [c] : c;
          return {
            "contributor-orcid": orcid ? { uri: `https://orcid.org/${orcid}`, path: orcid, host: "orcid.org" } : null,
            "credit-name": { value: name },
            "contributor-attributes": { "contributor-sequence": null, "contributor-role": role ?? null },
          };
        }),
      },
    },
  };
}

/** The reply to a request for several works in full. */
export const bulk = (...works: ReturnType<typeof fullWork>[]) => ({ bulk: works });

export interface AffiliationSpec {
  org: string;
  role?: string | null;
  department?: string | null;
  start?: string | null;
  end?: string | null;
  city?: string | null;
  country?: string | null;
  ror?: string | null;
}

/** A section of affiliations: "employment", "education" and so on. */
export function affiliations(kind: string, items: AffiliationSpec[]) {
  return {
    "affiliation-group": items.map((a, i) => ({
      summaries: [{
        [`${kind}-summary`]: {
          "put-code": 9000 + i,
          source: source(),
          "department-name": a.department ?? null,
          "role-title": a.role ?? null,
          "start-date": date(a.start ?? null),
          "end-date": date(a.end ?? null),
          organization: {
            name: a.org,
            address: { city: a.city ?? null, region: null, country: a.country ?? null },
            "disambiguated-organization": a.ror ? { "disambiguated-organization-identifier": a.ror, "disambiguation-source": "ROR" } : null,
          },
          url: null,
        },
      }],
    })),
  };
}

export interface FundingSpec {
  code: number;
  title: string;
  funder?: string;
  start?: string | null;
  end?: string | null;
  type?: string;
  /** Grant numbers, as [number, address] */
  grants?: [string, string?][];
}

export function fundingGroup(f: FundingSpec) {
  return {
    "funding-summary": [{
      "put-code": f.code,
      source: source("Example Funder Wizard"),
      title: { title: { value: f.title }, "translated-title": null },
      "external-ids": { "external-id": (f.grants ?? []).map(([n, url]) => externalId("grant_number", n, "self", url ?? null)) },
      url: null,
      type: f.type ?? "grant",
      "start-date": date(f.start ?? null),
      "end-date": date(f.end ?? null),
      organization: { name: f.funder ?? "Example Science Foundation", address: { city: "n/a", region: null, country: "US" }, "disambiguated-organization": null },
    }],
  };
}

export interface RecordSpec {
  given?: string | null;
  family?: string | null;
  credit?: string | null;
  otherNames?: string[];
  biography?: string | null;
  keywords?: string[];
  countries?: string[];
  emails?: string[];
  /** Links, as [name, address] */
  links?: [string | null, string][];
  /** Other identifiers, as [type, value, address] */
  identifiers?: [string, string, string?][];
  employment?: AffiliationSpec[];
  education?: AffiliationSpec[];
  works?: ReturnType<typeof workGroup>[];
  fundings?: ReturnType<typeof fundingGroup>[];
  /** How many peer reviews, all for one journal */
  peerReviews?: number;
  /** When the record last changed, in milliseconds */
  modified?: number;
}

/** A whole record, as /record returns it. */
export function record(orcid: string, r: RecordSpec = {}) {
  const given = r.given === undefined ? "Ada" : r.given;
  const family = r.family === undefined ? "Example" : r.family;
  return {
    "orcid-identifier": { uri: `https://orcid.org/${orcid}`, path: orcid, host: "orcid.org" },
    history: { "last-modified-date": { value: r.modified ?? Date.UTC(2026, 10, 14) } },
    person: {
      name: given || family || r.credit ? { "given-names": value(given), "family-name": value(family), "credit-name": value(r.credit ?? null) } : null,
      "other-names": { "other-name": (r.otherNames ?? []).map(content => ({ content })) },
      biography: r.biography ? { content: r.biography } : null,
      "researcher-urls": { "researcher-url": (r.links ?? []).map(([name, url]) => ({ "url-name": name, url: { value: url } })) },
      emails: { email: (r.emails ?? []).map(email => ({ email })) },
      addresses: { address: (r.countries ?? []).map(country => ({ country: { value: country } })) },
      keywords: { keyword: (r.keywords ?? []).map(content => ({ content })) },
      "external-identifiers": {
        "external-identifier": (r.identifiers ?? []).map(([type, v, url]) => ({ "external-id-type": type, "external-id-value": v, "external-id-url": url ? { value: url } : null })),
      },
    },
    "activities-summary": {
      employments: affiliations("employment", r.employment ?? []),
      educations: affiliations("education", r.education ?? []),
      fundings: { group: r.fundings ?? [] },
      "peer-reviews": { group: r.peerReviews ? [{ "peer-review-group": Array.from({ length: r.peerReviews }, (_v, i) => ({ "peer-review-summary": [{ "put-code": i }] })) }] : [] },
      works: { group: r.works ?? [] },
    },
    path: `/${orcid}`,
  };
}

/** A refusal, as ORCID words it. */
export const refusal = (code: number, message: string) => ({ "response-code": 0, "developer-message": message, "user-message": message, "error-code": code, "more-info": "https://members.orcid.org/api/resources/troubleshooting" });
