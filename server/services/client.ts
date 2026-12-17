// Every request the app makes to ORCID goes through here.
//
// ORCID's Public API answers without credentials. Credentials (a free public
// API client's ID and secret) raise the daily allowance from 25,000 reads for
// an IP address to 100,000 for the client, and nothing else. When both are
// set, the app exchanges them once for a read-only token and sends it with
// each request; when they are refused, it says so once and carries on without.
//
// Requests go one at a time, a little apart, so the app cannot go over ORCID's
// per-second limit however many tools are called together.
import { API_URL, REQUEST_GAP_MS, REQUEST_TIMEOUT_MS, SERVER_NAME, SERVER_VERSION, TOKEN_URL } from "../constants.js";

/** A reply from ORCID with a status outside 200-299. */
export class OrcidError extends Error {
  constructor(
    public readonly status: number,
    /** What ORCID said, when it said anything useful */
    public readonly detail: string,
    /** ORCID's own number for the error, when the reply gave one (9007: the record is a retired duplicate) */
    public readonly code: number | null = null,
  ) {
    super(`ORCID API error (${status}): ${detail}`);
    this.name = "OrcidError";
  }
}

/** A search ORCID could not read: its message says where the query went wrong. */
export class QueryError extends Error {
  constructor(public readonly detail: string) {
    super(`ORCID could not read the query: ${detail}`);
    this.name = "QueryError";
  }
}

/** ORCID could not be reached at all: no reply came back. */
export class ConnectionError extends Error {
  constructor(cause: unknown) {
    // fetch says only "fetch failed"; the reason is in its cause
    const inner = cause instanceof Error && cause.cause instanceof Error ? cause.cause.message : cause instanceof Error ? cause.message : String(cause);
    super(`Could not reach ORCID (${inner || "no reason given"}).`);
    this.name = "ConnectionError";
  }
}

export function userAgent(): string {
  return `${SERVER_NAME}/${SERVER_VERSION} (https://github.com/SMABoundless/orcid-mcp-app)`;
}

/** Pacing and retries. `scale` multiplies every wait; the tests set it to 0. */
export const throttle = { scale: 1, retries: 3, backoffMs: 1000, maxWaitMs: 20_000 };

const sleep = (ms: number): Promise<void> => (ms > 0 ? new Promise(resolve => setTimeout(resolve, ms)) : Promise.resolve());

// One request at a time: two tools called together queue behind each other
let queue: Promise<void> = Promise.resolve();
let lastSent = 0;

function takeTurn(): Promise<void> {
  const turn = queue.then(async () => {
    await sleep(lastSent + REQUEST_GAP_MS * throttle.scale - Date.now());
    lastSent = Date.now();
  });
  queue = turn.catch(() => undefined);
  return turn;
}

// ---------- Credentials ----------

export interface Credentials {
  id: string;
  secret: string;
}

/** The client ID and secret, when both are set. One without the other is no use. */
export function credentials(env: Record<string, string | undefined> = process.env): Credentials | null {
  const id = env.ORCID_CLIENT_ID?.trim();
  const secret = env.ORCID_CLIENT_SECRET?.trim();
  return id && secret ? { id, secret } : null;
}

/** What the startup log says about credentials. */
export function describeCredentials(env: Record<string, string | undefined> = process.env): string {
  if (credentials(env)) return "ORCID credentials are set: requests carry a read-only token, which allows 100,000 reads a day.";
  const one = env.ORCID_CLIENT_ID?.trim() ? "ORCID_CLIENT_ID" : env.ORCID_CLIENT_SECRET?.trim() ? "ORCID_CLIENT_SECRET" : null;
  if (one) return `Warning: only ${one} is set. Both ORCID_CLIENT_ID and ORCID_CLIENT_SECRET are needed, so requests go without credentials (25,000 reads a day).`;
  return "No ORCID credentials are set, and none are needed: ORCID allows 25,000 reads a day without them.";
}

let token: string | null = null;
/** True once the credentials have been refused, so they are not tried on every request */
let refused = false;

/** Forgets the token and any refusal. For the tests. */
export function resetToken(): void {
  token = null;
  refused = false;
}

/** The read-only token for the credentials, or null when there are none or ORCID refused them. */
async function accessToken(): Promise<string | null> {
  if (token) return token;
  const creds = credentials();
  if (!creds || refused) return null;
  try {
    await takeTurn();
    const resp = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded", "User-Agent": userAgent() },
      body: new URLSearchParams({ client_id: creds.id, client_secret: creds.secret, grant_type: "client_credentials", scope: "/read-public" }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    const body = await resp.text();
    const data = resp.ok ? (JSON.parse(body) as { access_token?: unknown }) : null;
    if (data && typeof data.access_token === "string" && data.access_token) {
      token = data.access_token;
      return token;
    }
    refused = true;
    console.error(`Warning: ORCID did not accept ORCID_CLIENT_ID and ORCID_CLIENT_SECRET (HTTP ${resp.status}). Requests go without credentials, which ORCID allows.`);
  } catch (e) {
    // The token service being unreachable should not stop a read that needs no token
    console.error(`Warning: could not get an ORCID token (${e instanceof Error ? e.message : String(e)}). This request goes without credentials.`);
  }
  return null;
}

// ---------- Requests ----------

/** Statuses worth asking again for: busy (503 is what going over the burst limit gets) or a passing fault. */
const RETRY_STATUS = new Set([429, 500, 502, 503, 504]);

/** How long to wait before trying again: what the server asks for, or a doubling wait. */
export function retryWait(attempt: number, retryAfter: string | null): number {
  if (throttle.scale === 0) return 0;
  const asked = Number(retryAfter);
  const wait = retryAfter && Number.isFinite(asked) && asked >= 0 ? asked * 1000 : throttle.backoffMs * 2 ** attempt;
  return Math.min(wait, throttle.maxWaitMs);
}

interface Failure {
  detail: string;
  code: number | null;
  /** The part of a search ORCID's parser complained about, when the failure is a query it could not read */
  syntax: string | null;
}

/**
 * What a failed reply said. ORCID sends {"user-message", "developer-message",
 * "error-code"}; the developer message is the fuller one. A search it cannot
 * parse comes back as a 500 that names the parser's complaint.
 */
export function readFailure(body: string, statusText: string): Failure {
  let detail = "";
  let code: number | null = null;
  try {
    const data = JSON.parse(body) as Record<string, unknown>;
    const dev = typeof data["developer-message"] === "string" ? (data["developer-message"] as string) : "";
    const user = typeof data["user-message"] === "string" ? (data["user-message"] as string) : "";
    detail = dev || user;
    code = typeof data["error-code"] === "number" ? (data["error-code"] as number) : null;
  } catch {
    detail = body.trim();
  }
  // "…SyntaxError: Cannot parse 'family-name:(': Encountered "<EOF>" at line 1, column 13. Was expecting…"
  const parse = detail.match(/(Cannot parse '[\s\S]*?': [^\n]*?(?:line \d+, column \d+|\.))/);
  const undefinedField = detail.match(/undefined field:? ?"?([\w-]+)"?/i);
  const syntax = parse ? parse[1] : undefinedField ? `there is no field called ${undefinedField[1]}` : /SyntaxError|ParseException/.test(detail) ? "its syntax is not valid" : null;
  // ORCID repeats itself: "X Full validation error: X"
  detail = detail.replace(/^(.{10,}?)\s*Full validation error: \1$/s, "$1").trim();
  if (!detail) detail = statusText || "no reason given";
  return { detail: detail.length > 400 ? `${detail.slice(0, 400)}…` : detail, code, syntax };
}

type ParamValue = string | number | boolean | undefined | null;

/**
 * Asks ORCID's Public API and returns the reply as JSON. Waits its turn,
 * retries when ORCID is busy, and drops a token ORCID no longer accepts.
 */
export async function orcidGet<T>(path: string, params: Record<string, ParamValue> = {}): Promise<T> {
  const url = new URL(`${API_URL}${path}`);
  for (const [name, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    url.searchParams.set(name, String(value));
  }
  for (let attempt = 0; ; attempt++) {
    const bearer = await accessToken();
    const headers: Record<string, string> = { Accept: "application/json", "User-Agent": userAgent() };
    if (bearer) headers.Authorization = `Bearer ${bearer}`;
    await takeTurn();
    let resp: Response;
    let body: string;
    try {
      resp = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      body = await resp.text();
    } catch (e) {
      // A dropped connection is worth another try; running out of time is not, since the wait was already long
      if (e instanceof Error && e.name === "TimeoutError") throw e;
      if (attempt < throttle.retries) {
        await sleep(retryWait(attempt, null));
        continue;
      }
      throw new ConnectionError(e);
    }
    if (resp.ok) {
      try {
        return JSON.parse(body) as T;
      } catch {
        throw new OrcidError(resp.status, "The reply was not the JSON ORCID sends.");
      }
    }
    // A token ORCID has stopped accepting: ask once more without it
    if (resp.status === 401 && bearer && attempt < throttle.retries) {
      token = null;
      refused = true;
      console.error("Warning: ORCID no longer accepts the token. Requests go without credentials, which ORCID allows.");
      continue;
    }
    const failure = readFailure(body, resp.statusText);
    // A query ORCID cannot parse is a 500, and asking again would only get the same answer
    if (failure.syntax) throw new QueryError(failure.syntax);
    if (RETRY_STATUS.has(resp.status) && attempt < throttle.retries) {
      await sleep(retryWait(attempt, resp.headers.get("retry-after")));
      continue;
    }
    throw new OrcidError(resp.status, failure.detail, failure.code);
  }
}

/** What to tell the user when a request failed. `what` names the thing asked for, e.g. "ORCID iD 0000-0002-1825-0097". */
export function errorMessage(e: unknown, what?: string): string {
  if (e instanceof QueryError) {
    return `${e.message}. In search_type advanced the query is Solr syntax: field:value, with AND, OR, NOT, quotes round a phrase and brackets round a group.`;
  }
  if (e instanceof OrcidError) {
    if (e.status === 404) return `ORCID has no record of ${what ?? "that"}.`;
    // The record is locked, deactivated, or a retired duplicate that names no replacement. ORCID's sentence says which.
    if (e.status === 409 || e.code === 9007) return `ORCID will not show ${what ?? "that record"}: ${e.detail}`;
    if (e.status === 400) return `ORCID could not use this request: ${e.detail}`;
    if (e.status === 429) return "ORCID is refusing requests because the day's allowance is used up. Try again tomorrow. Setting ORCID_CLIENT_ID and ORCID_CLIENT_SECRET (free public API credentials) raises the allowance from 25,000 reads a day to 100,000.";
    if (e.status >= 500) return `ORCID is not answering at the moment (HTTP ${e.status}). Try again shortly.`;
    return `ORCID API error (HTTP ${e.status}): ${e.detail}`;
  }
  if (e instanceof ConnectionError) return `${e.message} Check the network connection and try again.`;
  // What was asked for was wrong, and the message already says how
  if (e instanceof Error && e.name === "InputError") return e.message;
  if (e instanceof Error && e.name === "TimeoutError") {
    return `ORCID did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds. Try again shortly.`;
  }
  return `Error: ${e instanceof Error ? e.message : String(e)}`;
}
