import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/server";
import { registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { DEFAULT_ROWS, SNOWBALL_DEFAULT_TEAM, SNOWBALL_DEFAULT_WORKS, SNOWBALL_MAX_TEAM, SNOWBALL_MAX_WORKS } from "../constants.js";
import type { SnowballOutput, SnowballPerson } from "../output-types.js";
import { InputError } from "../services/ids.js";
import { READ_ONLY_ANNOTATIONS, peopleListError, toolResult } from "../services/result.js";
import { network, snowball } from "../services/snowball.js";
import { snowballRows } from "../services/people-csv.js";
import { rememberPeople } from "../services/store.js";
import { deprecatedNote } from "./record.js";
import { CountSchema, OrcidIdSchema, YearSchema } from "./schemas.js";
import { num, personEntry } from "./search.js";

const TermSchema = z.string().trim().min(1).max(200);

const FOUND_BY: Record<SnowballPerson["found_by"][number], string> = {
  doi: "lists the same DOI",
  contributors: "named with their iD in a contributor list",
};

/** A person's shared works in a text reply, indented under their entry */
function sharedLines(p: SnowballPerson): string[] {
  const lines = [`   Shared works: ${num(p.shared)}${p.last_year ? `, latest ${p.last_year}` : ""} (${p.found_by.map(b => FOUND_BY[b]).join("; ")})`];
  if (p.shared_works.length > 0) lines.push(`   For example: ${p.shared_works.slice(0, 3).map(w => `“${w.title}”${w.year ? ` (${w.year})` : ""}`).join("; ")}`);
  return lines;
}

const CAVEAT = "People are found through the seed's works: everyone who lists one of the work's DOIs on their own ORCID record, and everyone the seed's record names as a contributor with an iD. Coauthors without an ORCID iD, or who do not list the work, are missed, so a count is a floor, not the whole team.";

export function registerSnowballTools(server: McpServer): void {
  registerAppTool(server, "orcid_snowball", {
    title: "Snowball from a Researcher",
    description: `Find the people a researcher works with: everyone who shares one of their works, ranked by how many they share, with a network of who works with whom.

Starts from one person (the seed). For each of the seed's works with a DOI, ORCID's search finds everyone who lists that DOI on their own record; the seed's full works add the contributors they name with an iD. Limit the seed's works by topic or years to snowball within one subject. Each person found can be the next seed.

Use this for "who does X work with", "find more experts like X", "X's collaborators on Y", and to grow a list of experts from one known name. For people by topic use orcid_find_experts.

Args:
  - orcid_id (string): the seed's ORCID iD
  - topic (string, optional): only the seed's works whose titles hold this word or phrase (one word may end in *)
  - synonyms (string[], optional): other words for the topic, any of which may match
  - published_since, published_until (number, optional): only the seed's works published in these years
  - max_works (number): the seed's works to check, newest first (1-${SNOWBALL_MAX_WORKS}, default ${SNOWBALL_DEFAULT_WORKS}). Each with a DOI is one search, about a tenth of a second.
  - max_team (number): leave out works with more people on ORCID than this (2-${SNOWBALL_MAX_TEAM}, default ${SNOWBALL_DEFAULT_TEAM}), so a consortium paper does not swamp the list. The reply lists the works left out.
  - min_shared (number): only people sharing at least this many works (default 1)
  - count (number): people per page (1-100, default 25)
  - offset (number): people to skip, for the next page

Returns: the people found, most shared works first, each with their names and organisations, how many works they share and which, and how they were found; a network of the seed and the people sharing most, with links between people who share works with each other; and how many of the seed's works were checked.`,
    inputSchema: z.object({
      orcid_id: OrcidIdSchema,
      topic: TermSchema.optional().describe("Only the seed's works whose titles hold this word or phrase"),
      synonyms: z.array(TermSchema).max(10).default([]).describe("Other words for the topic, any of which may match"),
      published_since: YearSchema.optional().describe("Only the seed's works published in or after this year"),
      published_until: YearSchema.optional().describe("Only the seed's works published in or before this year"),
      max_works: z.number().int().min(1).max(SNOWBALL_MAX_WORKS).default(SNOWBALL_DEFAULT_WORKS).describe(`The seed's works to check, newest first (1-${SNOWBALL_MAX_WORKS}, default ${SNOWBALL_DEFAULT_WORKS})`),
      max_team: z.number().int().min(2).max(SNOWBALL_MAX_TEAM).default(SNOWBALL_DEFAULT_TEAM).describe(`Leave out works with more people on ORCID than this (default ${SNOWBALL_DEFAULT_TEAM})`),
      min_shared: z.number().int().min(1).max(1000).default(1).describe("Only people sharing at least this many works"),
      count: CountSchema("People", DEFAULT_ROWS),
      offset: z.number().int().min(0).max(10_000).default(0).describe("People to skip, for the next page: the reply says which offset to use"),
    }),
    annotations: READ_ONLY_ANNOTATIONS,
    _meta: { ui: { resourceUri: "ui://orcid/snowball.html" } },
  }, async (args) => {
    try {
      if (args.synonyms.length > 0 && !args.topic) throw new InputError("synonyms are other words for a topic: give the topic too.");
      if (args.published_since != null && args.published_until != null && args.published_since > args.published_until) {
        throw new InputError(`published_since (${args.published_since}) is after published_until (${args.published_until}).`);
      }
      const s = await snowball({
        orcid: args.orcid_id,
        topic: args.topic,
        synonyms: args.synonyms,
        published_since: args.published_since,
        published_until: args.published_until,
        max_works: args.max_works,
        max_team: args.max_team,
      });
      const kept = s.people.filter(p => p.shared >= args.min_shared);
      rememberPeople({ label: `people who share works with ${s.seed.name}`, tool: "orcid_snowball", ...snowballRows(kept) });
      const people = kept.slice(args.offset, args.offset + args.count);
      const end = args.offset + people.length;

      const filters: string[] = [];
      if (args.topic) filters.push(`works whose titles hold ${[args.topic, ...args.synonyms].map(t => `“${t}”`).join(" or ")}`);
      if (args.published_since != null || args.published_until != null) {
        const [a, b] = [args.published_since, args.published_until];
        filters.push(a != null && b != null ? (a === b ? `published in ${a}` : `published ${a}–${b}`) : a != null ? `published since ${a}` : `published up to ${b}`);
      }
      if (args.min_shared > 1) filters.push(`people sharing at least ${args.min_shared} works`);

      const output: SnowballOutput = {
        seed: s.seed,
        deprecated_id: s.deprecated_id,
        topic: args.topic ?? null,
        synonyms: args.synonyms,
        published_since: args.published_since ?? null,
        published_until: args.published_until ?? null,
        max_works: args.max_works,
        max_team: args.max_team,
        min_shared: args.min_shared,
        filters,
        works_total: s.works_total,
        works_eligible: s.works_eligible,
        works_checked: s.works_checked,
        dois_searched: s.dois_searched,
        works_with_ids: s.works_with_ids,
        large_teams: s.large_teams,
        failed: s.failed,
        page: { offset: args.offset, count: people.length, rows: args.count, total: kept.length, next: people.length > 0 && end < kept.length ? end : null },
        people,
        network: network(s, kept),
      };

      const about = [
        ...(deprecatedNote(s.deprecated_id, s.seed.orcid) ? [deprecatedNote(s.deprecated_id, s.seed.orcid)!] : []),
        ...(filters.length > 0 ? [`Limited to: ${filters.join("; ")}.`] : []),
        `Works checked: ${num(s.works_checked)} of ${num(s.works_eligible)}${s.works_eligible !== s.works_total ? ` eligible (${num(s.works_total)} on the record)` : " on the record"}, newest first; ${num(s.dois_searched)} with a DOI searched; ${num(s.works_with_ids)} with contributors named by iD.`,
      ];
      if (s.works_eligible > s.works_checked) about.push(`${num(s.works_eligible - s.works_checked)} older works were not checked: raise max_works (up to ${SNOWBALL_MAX_WORKS}) to include them.`);
      if (s.large_teams.length > 0) {
        about.push(`Left out as large teams (more than ${num(args.max_team)} people on ORCID): ${s.large_teams.slice(0, 5).map(w => `“${w.title}”${w.year ? ` (${w.year})` : ""}`).join("; ")}${s.large_teams.length > 5 ? `; and ${s.large_teams.length - 5} more` : ""}. Raise max_team to include them.`);
      }
      if (s.failed > 0) about.push(`${num(s.failed)} of the DOI searches failed; the people on those works may be missing.`);

      const who = `${s.seed.name} (${s.seed.orcid})`;
      if (people.length === 0) {
        const none = args.offset > 0
          ? `No people on this page (${num(kept.length)} in all).`
          : s.works_checked === 0
            ? `No works of ${who} to check${filters.length > 0 ? " within these limits" : ""}.`
            : `Nobody found who shares ${filters.length > 0 ? "these works" : "works"} with ${who}.`;
        return toolResult([none, ...about, CAVEAT].join("\n"), output);
      }

      const lines = [
        `ORCID snowball from ${who}: ${num(kept.length)} ${kept.length === 1 ? "person shares" : "people share"} works with them; showing ${num(args.offset + 1)}–${num(end)}, most shared works first.`,
        ...about,
        "",
        people.map((p, i) => [personEntry(p, args.offset + i + 1), ...sharedLines(p)].join("\n")).join("\n\n"),
        "",
      ];
      if (output.page.next !== null) lines.push(`More results: call again with offset=${output.page.next}; the search is not run again.`);
      lines.push(CAVEAT);
      lines.push("orcid_snowball from any of these people goes a step further; orcid_read_works gives their works.");
      return toolResult(lines.join("\n"), output);
    } catch (error) {
      return peopleListError(error);
    }
  });
}
