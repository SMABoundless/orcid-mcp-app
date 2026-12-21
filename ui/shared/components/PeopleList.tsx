import type { ComponentChildren } from "preact";
import { useState } from "preact/hooks";
import type { OffsetPage, PersonOutput, RecordOutput, SearchOutput, WorksOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { Pager } from "./Pager";
import { Profile } from "./Profile";
import { WorksPanel } from "./WorksPanel";
import { formatNumber } from "../utils/format";
import { useLoader } from "../utils/loader";

/** Organisations shown on a card before "and N more" */
const SHOWN_ORGS = 6;

type Panel = "profile" | "works";

function PersonCard({ person, ctx, extra }: { person: PersonOutput; ctx: ShellContext; extra?: ComponentChildren }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [allOrgs, setAllOrgs] = useState(false);
  const profile = useLoader<RecordOutput>(ctx, "orcid_read_record");
  const works = useLoader<WorksOutput>(ctx, "orcid_read_works");
  const can = Boolean(ctx.callTool);
  const open = (which: Panel) => {
    if (panel === which) {
      setPanel(null);
      return;
    }
    setPanel(which);
    if (which === "profile" && !profile.data) void profile.load({ orcid_id: person.orcid });
    if (which === "works" && !works.data) void works.load({ orcid_id: person.orcid, count: 10 });
  };
  const registered = [person.given, person.family].filter(Boolean).join(" ");
  const orgs = allOrgs ? person.institutions : person.institutions.slice(0, SHOWN_ORGS);
  const more = person.institutions.length - orgs.length;
  return (
    <div class="card">
      <div class="card-title">
        <a href={person.url} target="_blank" rel="noopener noreferrer" title="Open the record at orcid.org">{person.name}</a>
      </div>
      <div class="card-meta id-row">
        <code>{person.orcid}</code>
        <CopyButton text={person.orcid} label="iD" />
      </div>
      {person.credit_name && registered && registered !== person.name && <p class="alt-names">Registered as {registered}</p>}
      {person.other_names.length > 0 && <p class="alt-names">Also known as {person.other_names.join("; ")}</p>}
      {person.institutions.length > 0 ? (
        <div class="tags-container" aria-label="Organisations on the record">
          {orgs.map((o) => <span key={o} class="tag">{o}</span>)}
          {more > 0 && (
            <button type="button" class="link-button text-link" onClick={() => setAllOrgs(true)}>
              and {more} more
            </button>
          )}
        </div>
      ) : (
        <p class="alt-names">No organisations on the record</p>
      )}
      {person.emails.length > 0 && <p class="alt-names">{person.emails.join("; ")}</p>}
      {extra}
      {can && (
        <div class="metric-row">
          <button type="button" class={`link-button text-link${panel === "profile" ? " is-open" : ""}`} aria-expanded={panel === "profile"} onClick={() => open("profile")}>
            {panel === "profile" ? "Hide profile" : "Profile"}
          </button>
          <button type="button" class={`link-button text-link${panel === "works" ? " is-open" : ""}`} aria-expanded={panel === "works"} onClick={() => open("works")}>
            {panel === "works" ? "Hide works" : "Works"}
          </button>
        </div>
      )}
      {panel && (
        <div class="inline-panel">
          {panel === "profile" && (
            <>
              {profile.loading && <p class="muted" role="status">Fetching the record…</p>}
              {profile.error && <div class="notice" role="alert">The record could not be fetched: {profile.error}</div>}
              {profile.data && <Profile data={profile.data} nested onClose={() => setPanel(null)} />}
            </>
          )}
          {panel === "works" && (
            <>
              {works.loading && !works.data && <p class="muted" role="status">Fetching the works…</p>}
              {works.error && <div class="notice" role="alert">The works could not be fetched: {works.error}</div>}
              {works.data && <WorksPanel data={works.data} ctx={ctx} nested busy={works.loading} onNavigate={(c) => void works.load(c, true)} onClose={() => setPanel(null)} />}
            </>
          )}
        </div>
      )}
    </div>
  );
}

const WHAT: Record<SearchOutput["search_type"], string> = {
  name: "Name",
  affiliation: "Organisation",
  keyword: "Keyword",
  doi: "DOI",
  advanced: "Advanced search",
};

interface PeopleResultsProps<P extends PersonOutput> {
  page: OffsetPage;
  capped: boolean;
  people: P[];
  solrQuery: string;
  ctx: ShellContext;
  /** The heading's subtitle: what was searched for */
  subtitle: ComponentChildren;
  /** Shown above the list, e.g. a warning that many people share a name */
  notice?: ComponentChildren;
  /** What the folded note under the list is called; "The query sent to ORCID" by default */
  queryLabel?: string;
  /** What an empty first page says, in place of "No researchers found." */
  empty?: string;
  /** More to show on a person's card, under their organisations */
  extra?: (person: P) => ComponentChildren;
  /** The heading, in place of "N researchers" */
  heading?: ComponentChildren;
  /** Shown under the list, above the query */
  footer?: ComponentChildren;
}

/** A page of researchers, each card able to open the person's profile or works in place. Shared by the name and topic searches. */
export function PeopleResults<P extends PersonOutput>({ page, capped, people, solrQuery, ctx, subtitle, notice, queryLabel, empty, extra, heading, footer }: PeopleResultsProps<P>) {
  const total = page.total;
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{heading ?? <>{formatNumber(total)} researcher{total === 1 ? "" : "s"}</>}</h2>
        <p class="results-subtitle">{subtitle}</p>
        {capped && <p class="results-subtitle">ORCID pages only to result 10,000: narrow the search to reach people past that.</p>}
      </header>
      {notice}
      {people.length === 0 ? (
        <div class="empty-state">
          <p>{page.offset > 0 ? "No researchers on this page." : empty ?? "No researchers found."}</p>
        </div>
      ) : (
        <ol class="results-list numbered-list" start={page.offset + 1}>
          {people.map((p) => (
            <li key={p.orcid} class="numbered-item">
              <PersonCard person={p} ctx={ctx} extra={extra?.(p)} />
            </li>
          ))}
        </ol>
      )}
      <Pager page={page} onNavigate={ctx.navigate} busy={ctx.busy} />
      {footer}
      <details class="query-note">
        <summary>{queryLabel ?? "The query sent to ORCID"}</summary>
        <code>{solrQuery}</code>
        <p>Organisations are every one on a record, past and present, in no order. The profile gives dates and roles.</p>
      </details>
    </div>
  );
}

/** A page of researchers a name, organisation, keyword, DOI or advanced search found. */
export function PeopleList({ data, ctx }: { data: SearchOutput; ctx: ShellContext }) {
  const total = data.page.total;
  const shared = data.search_type === "name" && total > 1 && !data.affiliation;
  return (
    <PeopleResults
      page={data.page}
      capped={data.capped}
      people={data.people}
      solrQuery={data.solr_query}
      ctx={ctx}
      subtitle={<>{WHAT[data.search_type]}: {data.query}{data.affiliation && <> · at {data.affiliation}</>}</>}
      notice={shared && (
        <div class="notice" role="note">
          {formatNumber(total)} people match this name. Check the organisations on each record, or search again with an organisation to narrow it.
        </div>
      )}
    />
  );
}
