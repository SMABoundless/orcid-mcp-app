import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { CONFLICT_DEFAULT_YEARS, CONFLICT_MAX_AUTHORS, CONFLICT_MAX_REVIEWERS, CONFLICT_MAX_YEARS } from "../constants.js";
import type { AffiliationKind, ConflictOrganization, ConflictPair, ConflictPerson, ConflictsOutput } from "../output-types.js";
import { checkConflicts } from "../services/conflicts.js";
import { InputError, readOrcid } from "../services/ids.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { lastPeople, rememberPeople, type Cell, type PeopleRow } from "../services/store.js";
import { OrcidIdSchema } from "./schemas.js";
import { num } from "./search.js";

const KIND_WORDS: Record<AffiliationKind, string> = {
  employment: "employment",
  education: "education",
  qualification: "qualification",
  "invited-position": "invited position",
  distinction: "distinction",
  membership: "membership",
  service: "service",
};

const years = (o: ConflictOrganization): string =>
  o.from === null ? (o.to === null ? "both still there" : `up to ${o.to}`) : o.to === null ? `${o.from}–now` : o.from === o.to ? `${o.from}` : `${o.from}–${o.to}`;

const side = (kind: AffiliationKind, role: string | null): string => `${KIND_WORDS[kind]}${role ? `, ${role}` : ""}`;

/** "Northwestern University, 2019–now (author: employment, Professor; reviewer: education)" */
export function organizationText(o: ConflictOrganization): string {
  return `${o.organization}${o.department ? `, ${o.department}` : ""}, ${years(o)} (author: ${side(o.author_kind, o.author_role)}; reviewer: ${side(o.reviewer_kind, o.reviewer_role)})`;
}

/** One pair's evidence as short lines */
function evidence(pair: ConflictPair): string[] {
  const lines: string[] = [];
  if (pair.work_count > 0) {
    lines.push(`${num(pair.work_count)} shared work${pair.work_count === 1 ? "" : "s"}: ${pair.works.slice(0, 3).map(w => `“${w.title}”${w.year ? ` (${w.year})` : ""}`).join("; ")}${pair.work_count > 3 ? "; …" : ""}`);
  }
  for (const o of pair.organizations) lines.push(`Same organisation: ${organizationText(o)}`);
  return lines;
}

const CAVEAT = "A record shows only what its owner, and the services they allow, have added. Works are matched by DOI or by title, among works with a year in the years checked; organisations by their ROR or other identifier, else by name, when both people were there in overlapping years. Advisors and students, family, money and friendships are not on ORCID records, and a clear result is not a clearance: ask the people too.";

/** The reviewers' rows for a spreadsheet: their conflicts, added to the list they came from when they came from one */
function conflictValues(p: ConflictPerson, pairs: ConflictPair[], names: Map<string, string>): Record<string, Cell> {
  if (p.error) return { conflicts: null, conflict_with: null, shared_works_with_authors: null, shared_organisations: null, conflict_check: "record not read" };
  const mine = pairs.filter(x => x.reviewer === p.orcid);
  const orgs = [...new Set(mine.flatMap(x => x.organizations.map(o => o.organization)))];
  return {
    conflicts: mine.length,
    conflict_with: mine.length > 0 ? mine.map(x => names.get(x.author) ?? x.author).join("; ") : null,
    shared_works_with_authors: mine.reduce((n, x) => n + x.work_count, 0),
    shared_organisations: orgs.length > 0 ? orgs.join("; ") : null,
    conflict_check: mine.length > 0 ? "conflict found" : "none found",
  };
}

const CHECKED = ", checked for conflicts";

const CONFLICT_COLUMNS = ["conflict_check", "conflicts", "conflict_with", "shared_works_with_authors", "shared_organisations"];

function rememberReviewers(output: ConflictsOutput, fromList: boolean): void {
  const names = new Map(output.authors.map(a => [a.orcid, a.name]));
  const values = new Map(output.reviewers.map(r => [r.orcid, conflictValues(r, output.pairs, names)]));
  for (const r of output.reviewers) if (r.deprecated_id) values.set(r.deprecated_id, values.get(r.orcid)!);
  const list = lastPeople();
  if (fromList && list) {
    const columns = [...list.columns.filter(c => !CONFLICT_COLUMNS.includes(c)), ...CONFLICT_COLUMNS];
    rememberPeople({
      ...list,
      label: list.label.endsWith(CHECKED) ? list.label : `${list.label}${CHECKED}`,
      columns,
      rows: list.rows.map(row => ({ person: row.person, values: { ...row.values, ...(values.get(row.person.orcid) ?? { conflict_check: "not checked" }) } })),
    });
    return;
  }
  const rows: PeopleRow[] = output.reviewers.map(r => ({
    person: { orcid: r.orcid, url: r.url, name: r.name, given: null, family: null, credit_name: null, other_names: [], institutions: r.organizations, emails: [] },
    values: values.get(r.orcid)!,
  }));
  rememberPeople({ label: "reviewers checked for conflicts", tool: "orcid_check_conflicts", columns: CONFLICT_COLUMNS, rows });
}

/** iDs in their usual form, without repeats; an InputError naming any that are not iDs */
function readIds(values: string[], what: string): string[] {
  const out: string[] = [];
  const bad: string[] = [];
  for (const v of values) {
    const r = readOrcid(v);
    if (r.orcid === null) bad.push(`"${v}" (${r.problem.replace(/\.$/, "")})`);
    else if (!out.includes(r.orcid)) out.push(r.orcid);
  }
  if (bad.length > 0) throw new InputError(`Not ORCID iDs in ${what}: ${bad.join("; ")}.`);
  return out;
}

export function registerConflictTools(server: McpServer): void {
  registerAppTool(server, "orcid_check_conflicts", {
    title: "Check Conflicts of Interest",
    description: `Check possible reviewers against the authors of a manuscript or grant (or panel members against applicants) for conflicts of interest: for each pair, the works both list and the organisations both were at in the same years, within the last few years.

Reads every person's ORCID record. Works are matched by DOI or title; organisations by ROR or other identifier, else name, where both people's years there overlap. Employment, education, qualifications and invited positions count; memberships and service do not.

Use this for "do any of these reviewers have a conflict with the authors", "check this panel against the applicants", and after orcid_find_experts or orcid_snowball to clear the people found. A clear result means only that the records show nothing in common.

Args:
  - authors (string[]): the authors' or applicants' ORCID iDs (1-${CONFLICT_MAX_AUTHORS})
  - reviewers (string[], optional): the possible reviewers' ORCID iDs (1-${CONFLICT_MAX_REVIEWERS}). Leave out to check the people orcid_search, orcid_find_experts, orcid_snowball or orcid_build_panel last listed, the first ${CONFLICT_MAX_REVIEWERS} in their order.
  - years (number): how many years back to look, counting from this year (1-${CONFLICT_MAX_YEARS}, default ${CONFLICT_DEFAULT_YEARS}, as the NSF's 48 months)

Returns: each reviewer with the authors they share works or organisations with, and the evidence: the shared works, and each shared organisation with its years, what each person was there and the department when both name the same one; the reviewers with nothing in common; and any record that could not be read. orcid_export_csv then saves the reviewers, with their conflicts, as a spreadsheet.`,
    inputSchema: z.object({
      authors: z.array(OrcidIdSchema).min(1).max(CONFLICT_MAX_AUTHORS).describe(`The authors' or applicants' ORCID iDs (1-${CONFLICT_MAX_AUTHORS})`),
      reviewers: z.array(OrcidIdSchema).min(1).max(CONFLICT_MAX_REVIEWERS).optional()
        .describe(`The possible reviewers' ORCID iDs (1-${CONFLICT_MAX_REVIEWERS}). Leave out to check the people last listed.`),
      years: z.coerce.number().int().min(1).max(CONFLICT_MAX_YEARS).default(CONFLICT_DEFAULT_YEARS)
        .describe(`Years back to look, counting from this year (default ${CONFLICT_DEFAULT_YEARS})`),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/check-conflicts.html" } },
  }, async args => {
    try {
      const authorIds = readIds(args.authors, "authors");
      const list = args.reviewers ? null : lastPeople();
      if (!args.reviewers && !list) throw new InputError("Give the reviewers' iDs, or list people first with orcid_search, orcid_find_experts or orcid_snowball.");
      const reviewerIds = args.reviewers ? readIds(args.reviewers, "reviewers") : list!.rows.slice(0, CONFLICT_MAX_REVIEWERS).map(r => r.person.orcid);
      const leftOut = list ? Math.max(0, list.rows.length - CONFLICT_MAX_REVIEWERS) : 0;

      const c = await checkConflicts({ authors: authorIds, reviewers: reviewerIds, years: args.years });
      const output: ConflictsOutput = {
        years: args.years,
        from: c.from,
        to: c.to,
        authors: c.authors,
        reviewers: c.reviewers,
        reviewers_from: list ? "list" : "given",
        list_label: list?.label ?? null,
        list_left_out: leftOut,
        pairs: c.pairs,
        pairs_checked: c.pairs_checked,
        same_person: c.same_person,
      };
      rememberReviewers(output, list !== null);

      const read = c.reviewers.filter(r => !r.error);
      const conflicted = read.filter(r => r.conflicts > 0);
      const clear = read.filter(r => r.conflicts === 0);
      const unread = [...c.authors, ...c.reviewers].filter(p => p.error);
      const names = new Map([...c.authors, ...c.reviewers].map(p => [p.orcid, p.name]));

      const lines = [
        `ORCID conflict check: ${num(conflicted.length)} of ${num(read.length)} reviewer${read.length === 1 ? "" : "s"} share${conflicted.length === 1 ? "s" : ""} a work or an organisation with ${c.authors.length === 1 ? "the author" : `one of the ${num(c.authors.length)} authors`} since ${c.from}.`,
        `Authors: ${c.authors.map(a => `${a.name} (${a.orcid})`).join("; ")}.`,
      ];
      if (list) lines.push(`Reviewers: the first ${num(reviewerIds.length)} of the last list, ${list.label}.${leftOut > 0 ? ` ${num(leftOut)} more on it were not checked: pass their iDs as reviewers to check them.` : ""}`);
      if (c.same_person.length > 0) lines.push(`On both sides, so not compared with themselves: ${c.same_person.map(id => `${names.get(id) ?? id} (${id})`).join("; ")}.`);
      for (const p of [...c.authors, ...c.reviewers]) if (p.deprecated_id) lines.push(`${p.deprecated_id} is a retired duplicate: checked its current record, ${p.orcid}.`);

      if (conflicted.length > 0) {
        lines.push("", "Possible conflicts:");
        conflicted.forEach((r, i) => {
          lines.push(`${i + 1}. ${r.name} — ${r.orcid}${r.organizations.length > 0 ? ` (${r.organizations.slice(0, 2).join("; ")})` : ""}`);
          for (const pair of c.pairs.filter(x => x.reviewer === r.orcid)) {
            lines.push(`   With ${names.get(pair.author) ?? pair.author}:`);
            for (const e of evidence(pair)) lines.push(`     ${e}`);
          }
        });
      }
      if (clear.length > 0) lines.push("", `Nothing in common found: ${clear.map(r => `${r.name} (${r.orcid})`).join("; ")}.`);
      if (unread.length > 0) lines.push("", `Not read, so not checked: ${unread.map(p => `${p.orcid}: ${p.error}`).join("; ")}`);
      lines.push("", CAVEAT, "orcid_export_csv saves the reviewers, with these results, as a spreadsheet.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return toolError(error);
    }
  });
}
