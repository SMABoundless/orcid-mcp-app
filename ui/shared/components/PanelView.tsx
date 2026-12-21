import type { CareerStage, PanelMember, PanelOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";
import { formatNumber } from "../utils/format";

const STAGE: Record<CareerStage, string> = { early: "Early career", mid: "Mid career", senior: "Senior" };

const regions = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
const countryName = (code: string): string => regions?.of(code) ?? code;

function MemberCard({ m }: { m: PanelMember }) {
  return (
    <div class="card">
      <div class="split-row">
        <div class="card-title">
          <a href={m.url} target="_blank" rel="noopener noreferrer" title="Open the record at orcid.org">{m.name}</a>
        </div>
        <span class="badge">#{m.rank} on the list</span>
      </div>
      <div class="card-meta id-row">
        <code>{m.orcid}</code>
        <CopyButton text={m.orcid} label="iD" />
      </div>
      <div class="tags-container">
        {m.organizations.length > 0 ? m.organizations.slice(0, 3).map((o) => <span key={o} class="tag">{o}</span>) : <span class="tag status-warn">No current employment on the record</span>}
        {m.country && <span class="tag">{countryName(m.country)}</span>}
        {m.career_stage ? <span class="tag">{STAGE[m.career_stage]} · since {m.first_year}</span> : <span class="tag status-warn">Career stage unknown</span>}
      </div>
      <p class="alt-names">Why: {m.note}</p>
    </div>
  );
}

function PersonLine({ m }: { m: PanelMember }) {
  return (
    <li>
      <a href={m.url} target="_blank" rel="noopener noreferrer">{m.name}</a>
      <span class="muted"> · #{m.rank}{m.organizations[0] && <> · {m.organizations[0]}</>} · {m.note}</span>
    </li>
  );
}

/** A panel picked from a ranked list, with its mix, gaps and alternates. */
export function PanelView({ data }: { data: PanelOutput; ctx: ShellContext }) {
  const limits = [
    `at most ${data.max_per_institution} per institution`,
    ...(data.max_per_country ? [`at most ${data.max_per_country} per country`] : []),
    ...(data.avoid_coauthors ? ["no two who published together lately"] : []),
    data.balance ? "balanced for country and career stage" : "strict list order",
  ];
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>Panel of {formatNumber(data.members.length)}{data.members.length < data.size && <> (of {formatNumber(data.size)} wanted)</>}</h2>
        <p class="results-subtitle">From {data.list_label} · {formatNumber(data.considered)} considered · {limits.join(" · ")}</p>
      </header>

      <section class="metrics-row">
        <MetricBadge label="Members" value={data.members.length} />
        <MetricBadge label="Countries" value={data.countries.length} />
        <MetricBadge label="Career stages" value={data.stages.length} />
        {data.alternates.length > 0 && <MetricBadge label="Alternates" value={data.alternates.length} />}
      </section>

      {(data.countries.length > 0 || data.stages.length > 0) && (
        <div class="tags-container panel-mix" aria-label="The panel's mix">
          {data.countries.map((c) => <span key={c.code} class="tag">{c.name} {c.count}</span>)}
          {data.stages.map((s) => <span key={s.stage} class="tag">{STAGE[s.stage]} {s.count}</span>)}
        </div>
      )}

      {data.gaps.map((g) => <div key={g} class="notice" role="note">{g}</div>)}

      {data.members.length === 0 ? (
        <div class="empty-state"><p>No one could be picked within these limits.</p></div>
      ) : (
        <ol class="results-list numbered-list">
          {data.members.map((m) => <li key={m.orcid} class="numbered-item"><MemberCard m={m} /></li>)}
        </ol>
      )}

      {data.alternates.length > 0 && (
        <section class="detail-section">
          <h3>Alternates, should a member decline</h3>
          <ul class="plain-list">{data.alternates.map((m) => <PersonLine key={m.orcid} m={m} />)}</ul>
        </section>
      )}
      {data.passed_over.length > 0 && (
        <details class="expandable detail-section">
          <summary>Passed over ({formatNumber(data.passed_over.length)})</summary>
          <ul class="plain-list">{data.passed_over.map((m) => <PersonLine key={m.orcid} m={m} />)}</ul>
        </details>
      )}
      {data.unread.length > 0 && <p class="muted">Not read, so not considered: {data.unread.map((u) => u.orcid).join(", ")}</p>}

      <p class="muted table-note">
        Career stage is read from the year of the earliest dated work on the record; institution and country from current employment. Check each choice before inviting anyone.
      </p>
    </div>
  );
}
