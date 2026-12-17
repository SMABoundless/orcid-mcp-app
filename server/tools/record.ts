import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import type { AffiliationOutput, FundingListOutput, FundingOutput, OrganizationOutput, RecordOutput } from "../output-types.js";
import { fundingsOf } from "../services/funding.js";
import { orcidUrl } from "../services/ids.js";
import { displayName, loadRecord, toRecord } from "../services/records.js";
import { READ_ONLY_ANNOTATIONS, toolError, toolResult } from "../services/result.js";
import { OrcidIdSchema } from "./schemas.js";
import { num } from "./search.js";

/** "2019-08 to 2023", "since 2019-08", "until 2023", or nothing. */
export function period(start: string | null, end: string | null): string {
  if (start && end) return start === end ? start : `${start} to ${end}`;
  if (start) return `since ${start}`;
  if (end) return `until ${end}`;
  return "";
}

export function place(org: OrganizationOutput): string {
  return [org.city, org.region, org.country].filter(Boolean).join(", ");
}

function affiliationLine(a: AffiliationOutput): string {
  const where = place(a.organization);
  const what = [a.role, a.department].filter(Boolean).join(", ");
  const when = period(a.start, a.end);
  let line = `  - ${a.organization.name}${where ? ` (${where})` : ""}`;
  if (what) line += `: ${what}`;
  if (when) line += ` [${when}]`;
  if (a.organization.id_source === "ROR" && a.organization.id) line += ` ${a.organization.id}`;
  return line;
}

/** What a retired duplicate's reader is told: which record they are looking at instead. */
export function deprecatedNote(deprecatedId: string | null, orcid: string): string | null {
  return deprecatedId ? `${deprecatedId} is a retired duplicate; ORCID points to ${orcid}, which is shown here.` : null;
}

function recordText(r: RecordOutput): string {
  const lines: string[] = [];
  const note = deprecatedNote(r.deprecated_id, r.orcid);
  if (note) lines.push(note, "");
  lines.push(`Name: ${r.name}`, `ORCID iD: ${r.orcid} (${r.url})`);
  if (r.credit_name && (r.given || r.family)) lines.push(`Registered as: ${[r.given, r.family].filter(Boolean).join(" ")}`);
  if (r.other_names.length > 0) lines.push(`Also known as: ${r.other_names.join("; ")}`);
  if (r.countries.length > 0) lines.push(`Country: ${r.countries.join(", ")}`);
  if (r.emails.length > 0) lines.push(`Email: ${r.emails.join("; ")}`);
  if (r.last_modified) lines.push(`Record last changed: ${r.last_modified}`);
  if (r.biography) lines.push("", "Biography:", r.biography);
  if (r.keywords.length > 0) lines.push("", `Keywords: ${r.keywords.join("; ")}`);
  if (r.identifiers.length > 0) {
    lines.push("", "Other identifiers:");
    for (const id of r.identifiers) lines.push(`  - ${id.type}: ${id.value}${id.url ? ` (${id.url})` : ""}`);
  }
  if (r.links.length > 0) {
    lines.push("", "Links:");
    for (const l of r.links) lines.push(`  - ${l.name ? `${l.name}: ` : ""}${l.url}`);
  }
  for (const s of r.sections) {
    lines.push("", `${s.label} (${s.items.length}):`);
    for (const a of s.items) lines.push(affiliationLine(a));
  }
  lines.push("", `Works: ${num(r.counts.works)}${r.counts.works > 0 ? " (orcid_read_works lists them)" : ""}`);
  lines.push(`Funding: ${num(r.counts.fundings)}${r.counts.fundings > 0 ? " (orcid_read_funding lists it)" : ""}`);
  lines.push(`Peer reviews: ${num(r.counts.peer_reviews)}`);
  const empty = !r.biography && r.keywords.length === 0 && r.sections.length === 0 && r.counts.works === 0 && r.counts.fundings === 0;
  if (empty) lines.push("", "This record makes little or nothing public beyond the name. That is common: a record shows only what its owner chose to add and to make visible.");
  return lines.join("\n");
}

function fundingEntry(f: FundingOutput, i: number): string {
  const lines = [`${i}. ${f.title}`];
  if (f.funder) lines.push(`   Funder: ${f.funder.name}${place(f.funder) ? ` (${place(f.funder)})` : ""}`);
  const facts = [f.type_label, period(f.start, f.end)].filter(Boolean);
  if (facts.length > 0) lines.push(`   ${facts.join(" · ")}`);
  if (f.grant_numbers.length > 0) lines.push(`   Grant number: ${f.grant_numbers.map(g => g.value).join(", ")}`);
  const link = f.grant_numbers.find(g => g.url)?.url ?? f.url;
  if (link) lines.push(`   ${link}`);
  if (f.source) lines.push(`   Added by: ${f.source}`);
  return lines.join("\n");
}

export function registerRecordTools(server: McpServer): void {
  registerAppTool(server, "orcid_read_record", {
    title: "Read a Researcher's Profile",
    description: `Read a researcher's ORCID record: names, biography, keywords, other identifiers (Scopus Author ID, ResearcherID…), links, and their employment, education, qualifications, invited positions, distinctions, memberships and service, each with organisation, role and dates. Gives counts of their works, funding and peer reviews.

Args:
  - orcid_id (string): the ORCID iD, e.g. "0000-0002-1825-0097", or its orcid.org address

Returns: the profile. A record shows only what its owner added and made public, so an empty section means "not shown", not "none". An iD with a mistyped character is caught before ORCID is asked.`,
    inputSchema: z.object({ orcid_id: OrcidIdSchema }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/record.html" } },
  }, async ({ orcid_id }) => {
    try {
      const output = toRecord(await loadRecord(orcid_id));
      return toolResult(recordText(output), output);
    } catch (error) {
      return toolError(error, `ORCID iD ${orcid_id}`);
    }
  });

  registerAppTool(server, "orcid_read_funding", {
    title: "Read a Researcher's Funding",
    description: `List the grants, contracts and awards on a researcher's ORCID record: title, funder, dates, grant number and a link to the funder's page for it where the record has one.

Args:
  - orcid_id (string): the ORCID iD, e.g. "0000-0002-1825-0097", or its orcid.org address

Returns: the funding, the most recently begun first. Only what the person or a funder added to the record: it is seldom a complete list of someone's grants.`,
    inputSchema: z.object({ orcid_id: OrcidIdSchema }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/funding.html" } },
  }, async ({ orcid_id }) => {
    try {
      const loaded = await loadRecord(orcid_id);
      const fundings = fundingsOf(loaded.raw);
      const name = displayName(loaded.raw);
      const output: FundingListOutput = { orcid: loaded.orcid, url: orcidUrl(loaded.orcid), name, total: fundings.length, fundings, deprecated_id: loaded.deprecatedId };
      const who = name ? `${name} (${loaded.orcid})` : loaded.orcid;
      const note = deprecatedNote(loaded.deprecatedId, loaded.orcid);
      if (fundings.length === 0) return toolResult(`${note ? `${note}\n` : ""}No funding is public on the record of ${who}.`, output);
      const head = `Funding on the record of ${who}: ${num(fundings.length)} item${fundings.length === 1 ? "" : "s"}, the most recently begun first.`;
      return toolResult(`${note ? `${note}\n` : ""}${head}\n\n${fundings.map((f, i) => fundingEntry(f, i + 1)).join("\n\n")}`, output);
    } catch (error) {
      return toolError(error, `ORCID iD ${orcid_id}`);
    }
  });
}
