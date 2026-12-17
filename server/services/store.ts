// The works most recently listed, kept so "export those" needs no arguments.
//
// In memory only, and gone when the server stops. Module-level state like
// this is shared by everyone using one server process over HTTP, so it holds
// public records only.
import type { WorkRecord } from "./works.js";

let last: { orcid: string; works: WorkRecord[] } | null = null;

/** Records a list as the most recent one. An empty list leaves the last one in place. */
export function remember(orcid: string, works: WorkRecord[]): void {
  if (works.length > 0) last = { orcid, works };
}

export function lastWorks(): { orcid: string; works: WorkRecord[] } | null {
  return last;
}

/** Forgets the list. For the tests. */
export function clearStore(): void {
  last = null;
}
