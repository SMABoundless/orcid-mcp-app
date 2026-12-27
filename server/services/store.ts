// The works and the people most recently listed, kept so "export those" and
// "check those for conflicts" need no arguments.
//
// In memory only, and gone when the server stops. Module-level state like
// this is shared by everyone using one server process over HTTP, so it holds
// public records only.
import type { PersonOutput } from "../output-types.js";
import { COLLECTIONS_KEPT } from "../constants.js";
import type { WorkRecord } from "./works.js";

/**
 * A list of works. One person's list has their iD; a collection from many
 * records has none, and names each work's record in `owners` instead, since
 * a work's put-code is read on its own record.
 */
export interface WorksList {
  orcid: string | null;
  works: WorkRecord[];
  /** For a collection: whose record each work is on, in the same order */
  owners: string[] | null;
}

let last: WorksList | null = null;

/** Records a list as the most recent one. An empty list leaves the last one in place. */
export function remember(orcid: string, works: WorkRecord[]): void {
  if (works.length > 0) last = { orcid, works, owners: null };
}

/** Forgets the most recent list of works, when the call that would have replaced it failed. Collections stay, by their ids. */
export function forgetWorks(): void {
  last = null;
}

export function lastWorks(): WorksList | null {
  return last;
}

const collections = new Map<string, { label: string; list: WorksList }>();
let collected = 0;

/** Keeps a collection of works from many records, as the last list and under an id the view can export it by. */
export function rememberCollection(label: string, items: { owner: string; work: WorkRecord }[]): string {
  const id = `c${++collected}`;
  const list: WorksList = { orcid: null, works: items.map(i => i.work), owners: items.map(i => i.owner) };
  collections.set(id, { label, list });
  for (const k of collections.keys()) {
    if (collections.size <= COLLECTIONS_KEPT) break;
    collections.delete(k);
  }
  if (items.length > 0) last = list;
  return id;
}

/** A collection kept a moment ago, by its id */
export function collection(id: string): { label: string; list: WorksList } | null {
  return collections.get(id) ?? null;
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

/** Forgets the most recent list of people, when the call that would have replaced it failed. */
export function forgetPeople(): void {
  lastList = null;
}

export function lastPeople(): PeopleList | null {
  return lastList;
}

/** Forgets both lists. For the tests. */
export function clearStore(): void {
  last = null;
  lastList = null;
  collections.clear();
  collected = 0;
}
