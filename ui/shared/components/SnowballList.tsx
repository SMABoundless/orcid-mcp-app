import type { SnowballOutput, SnowballPerson } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { NetworkChart } from "./NetworkChart";
import { PeopleResults } from "./PeopleList";
import { formatNumber } from "../utils/format";

const FOUND_BY: Record<SnowballPerson["found_by"][number], string> = {
  doi: "lists the same DOI",
  contributors: "named in a contributor list",
};

/** How many works someone shares, which, and a way to snowball on from them */
function SharedDetail({ person, onSnowball, busy }: { person: SnowballPerson; onSnowball?: (orcid: string) => void; busy: boolean }) {
  return (
    <div class="screening">
      <p class="card-meta">
        <strong>{formatNumber(person.shared)}</strong> shared work{person.shared === 1 ? "" : "s"}
        {person.last_year && <> · latest {person.last_year}</>}
        {" "}· {person.found_by.map((b) => FOUND_BY[b]).join("; ")}
      </p>
      {person.shared_works.length > 0 && (
        <details class="matching-titles">
          <summary>Shared works</summary>
          <ul>
            {person.shared_works.map((w, i) => (
              <li key={i}>
                {w.url ? <a href={w.url} target="_blank" rel="noopener noreferrer">{w.title}</a> : w.title}
                {w.year && <span class="muted"> · {w.year}</span>}
              </li>
            ))}
            {person.shared > person.shared_works.length && <li class="muted">and {person.shared - person.shared_works.length} more</li>}
          </ul>
        </details>
      )}
      {onSnowball && (
        <button type="button" class="link-button text-link snowball-on" disabled={busy} onClick={() => onSnowball(person.orcid)}>
          Snowball from {person.name}
        </button>
      )}
    </div>
  );
}

/** The people who share a researcher's works, with the network they make. */
export function SnowballList({ data, ctx }: { data: SnowballOutput; ctx: ShellContext }) {
  const onSnowball = ctx.navigate ? (orcid: string) => ctx.navigate!({ orcid_id: orcid, offset: 0 }) : undefined;
  const checked = `${formatNumber(data.works_checked)} of ${formatNumber(data.works_eligible)} works`;
  return (
    <PeopleResults<SnowballPerson>
      page={data.page}
      capped={false}
      people={data.people}
      solrQuery={data.dois_searched > 0 ? `digital-object-ids:"…", once for each of the ${formatNumber(data.dois_searched)} DOIs checked` : "No works with a DOI to search for"}
      ctx={ctx}
      subtitle={
        <>
          Sharing works with <a href={data.seed.url} target="_blank" rel="noopener noreferrer">{data.seed.name}</a> · <code>{data.seed.orcid}</code>
        </>
      }
      empty={data.works_checked === 0 ? "No works to check within these limits." : "Nobody found who shares these works."}
      notice={
        <>
          {data.deprecated_id && <div class="notice" role="note">{data.deprecated_id} is a retired duplicate; ORCID points to {data.seed.orcid}, which is used here.</div>}
          {data.filters.length > 0 && <p class="results-subtitle">Only {data.filters.join(" · ")}</p>}
          <p class="results-subtitle">
            Checked {checked}, newest first: {formatNumber(data.dois_searched)} DOIs searched, {formatNumber(data.works_with_ids)} with contributors named by iD
            {data.works_eligible > data.works_checked && <>; {formatNumber(data.works_eligible - data.works_checked)} older works not checked</>}
          </p>
          {data.large_teams.length > 0 && (
            <div class="notice" role="note">
              Left out {data.large_teams.length === 1 ? "one work" : `${data.large_teams.length} works`} with more than {formatNumber(data.max_team)} people on ORCID: {data.large_teams.slice(0, 3).map((w) => `“${w.title}”`).join("; ")}{data.large_teams.length > 3 && "…"}. Ask for a larger max_team to include them.
            </div>
          )}
          {data.failed > 0 && <div class="notice" role="note">{formatNumber(data.failed)} DOI searches failed; the people on those works may be missing.</div>}
          {data.network.nodes.length > 1 && data.page.offset === 0 && <NetworkChart nodes={data.network.nodes} links={data.network.links} onSnowball={onSnowball} busy={ctx.busy} />}
          {data.people.length > 0 && (
            <p class="results-subtitle">
              Most shared works first. Only coauthors with an ORCID iD who list the work, or whom the record names, are found, so counts are a floor.
            </p>
          )}
        </>
      }
      extra={(p) => <SharedDetail person={p} onSnowball={onSnowball} busy={ctx.busy} />}
    />
  );
}
