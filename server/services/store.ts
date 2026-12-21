// The works and the people most recently listed, kept so "export those" and
// "check those for conflicts" need no arguments.
//
// In memory only, and gone when the server stops. Module-level state like
// this is shared by everyone using one server process over HTTP, so it holds
// public records only.
import type { PersonOutput } from "../output-types.js";
import type { WorkRecord } from "./works.js";

let last: { orcid: string; works: WorkRecord[] } | null = null;

/** Records a list as the most recent one. An empty list leaves the last one in place. */
export function remember(orcid: string, works: WorkRecord[]): void {
  if (works.length > 0) last = { orcid, works };
}

export function lastWorks(): { orcid: string; works: WorkRecord[] } | null {
  return last;
}

// ---------- People ----------

export type Cell = string | number | null;

/** One person on a list, with the figures that list gives each person, by column name */
export interface PeopleRow {
  person: PersonOutput;
  values: Record<string, Cell>;
}

export interface PeopleList {
  /** What the list is, for a heading: "experts on “scoping review”" */
  label: string;
  /** The tool that made it */
  tool: string;
  /** The list's own columns, in order, after the ones every person has */
  columns: string[];
  /** Everyone on the list, in its order: the whole list, not only the page shown */
  rows: PeopleRow[];
}

let lastList: PeopleList | null = null;

/** Records a list of people as the most recent one. An empty list leaves the last one in place. */
export function rememberPeople(list: PeopleList): void {
  if (list.rows.length > 0) lastList = list;
}

export function lastPeople(): PeopleList | null {
  return lastList;
}

/** Forgets both lists. For the tests. */
export function clearStore(): void {
  last = null;
  lastList = null;
}
