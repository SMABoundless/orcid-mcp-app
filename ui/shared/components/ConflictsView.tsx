import type { AffiliationKind, ConflictOrganization, ConflictPair, ConflictPerson, ConflictsOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";
import { formatNumber } from "../utils/format";

const KIND: Record<AffiliationKind, string> = {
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

const side = (kind: AffiliationKind, role: string | null): string => `${KIND[kind]}${role ? `, ${role}` : ""}`;

function PersonName({ p }: { p: ConflictPerson }) {
  return <a href={p.url} target="_blank" rel="noopener noreferrer" title="Open the record at orcid.org">{p.name}</a>;
}

/** What one author and one reviewer have in common */
function Evidence({ pair, author }: { pair: ConflictPair; author: ConflictPerson | undefined }) {
  return (
    <div class="screening">
      <p class="card-meta">
        With <strong>{author ? <PersonName p={author} /> : pair.author}</strong>
        {pair.work_count > 0 && <> · {formatNumber(pair.work_count)} shared work{pair.work_count === 1 ? "" : "s"}</>}
        {pair.organizations.length > 0 && <> · {pair.organizations.length === 1 ? "one organisation" : `${pair.organizations.length} organisations`} in common</>}
      </p>
      {pair.organizations.length > 0 && (
        <ul class="plain-list conflict-orgs">
          {pair.organizations.map((o, i) => (
            <li key={i}>
              {o.id_url ? <a href={o.id_url} target="_blank" rel="noopener noreferrer">{o.organization}</a> : o.organization}
              {o.department && <>, {o.department}</>}
              <span class="muted"> · {years(o)} · author: {side(o.author_kind, o.author_role)}; reviewer: {side(o.reviewer_kind, o.reviewer_role)}</span>
            </li>
          ))}
        </ul>
      )}
      {pair.works.length > 0 && (
        <details class="matching-titles" open={pair.organizations.length === 0}>
          <summary>Shared works</summary>
          <ul>
            {pair.works.map((w, i) => (
              <li key={i}>
                {w.url ? <a href={w.url} target="_blank" rel="noopener noreferrer">{w.title}</a> : w.title}
                {w.year && <span class="muted"> · {w.year}</span>}
              </li>
            ))}
            {pair.work_count > pair.works.length && <li class="muted">and {pair.work_count - pair.works.length} more</li>}
          </ul>
        </details>
      )}
    </div>
  );
}

function ReviewerCard({ r, pairs, authors }: { r: ConflictPerson; pairs: ConflictPair[]; authors: Map<string, ConflictPerson> }) {
  return (
    <div class="card">
      <div class="split-row">
        <div class="card-title"><PersonName p={r} /></div>
        <span class="badge status-warn">Possible conflict</span>
      </div>
      <div class="card-meta id-row">
        <code>{r.orcid}</code>
        <CopyButton text={r.orcid} label="iD" />
      </div>
      {r.organizations.length > 0 && <p class="alt-names">Now at {r.organizations.join("; ")}</p>}
      {pairs.map((p) => <Evidence key={p.author} pair={p} author={authors.get(p.author)} />)}
    </div>
  );
}

/** The reviewers checked against the authors, with what each pair has in common. */
export function ConflictsView({ data }: { data: ConflictsOutput; ctx: ShellContext }) {
  const authors = new Map(data.authors.map((a) => [a.orcid, a]));
  const read = data.reviewers.filter((r) => !r.error);
  const conflicted = read.filter((r) => r.conflicts > 0);
  const clear = read.filter((r) => r.conflicts === 0);
  const unread = [...data.authors, ...data.reviewers].filter((p) => p.error);
  const retired = [...data.authors, ...data.reviewers].filter((p) => p.deprecated_id);

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>
          {conflicted.length === 0 ? "No conflicts found" : `${formatNumber(conflicted.length)} possible conflict${conflicted.length === 1 ? "" : "s"}`}
        </h2>
        <p class="results-subtitle">
          {formatNumber(read.length)} reviewer{read.length === 1 ? "" : "s"} against {data.authors.length === 1 ? "one author" : `${formatNumber(data.authors.length)} authors`} · shared works and organisations since {data.from}
          {data.list_label && <> · reviewers from {data.list_label}</>}
        </p>
      </header>

      <section class="metrics-row">
        <MetricBadge label="Reviewers checked" value={read.length} />
        <MetricBadge label="Possible conflicts" value={conflicted.length} />
        <MetricBadge label="Nothing found" value={clear.length} />
        {unread.length > 0 && <MetricBadge label="Not read" value={unread.length} />}
      </section>

      <section class="detail-section">
        <h3>Authors</h3>
        <div class="tags-container">
          {data.authors.map((a) => (
            <span key={a.orcid} class={`tag${a.error ? " status-bad" : ""}`} title={a.error ?? a.organizations.join("; ")}>
              {a.error ? a.orcid : <PersonName p={a} />}
            </span>
          ))}
        </div>
      </section>

      {data.list_left_out > 0 && (
        <div class="notice" role="note">{formatNumber(data.list_left_out)} more people on that list were not checked: one check takes {formatNumber(data.reviewers.length)}.</div>
      )}
      {data.same_person.length > 0 && <div class="notice" role="note">On both sides, so not compared with themselves: {data.same_person.join(", ")}</div>}
      {retired.map((p) => <div key={p.orcid} class="notice" role="note">{p.deprecated_id} is a retired duplicate; its current record, {p.orcid}, was checked.</div>)}

      {conflicted.length > 0 && (
        <section class="detail-section">
          <h3>Possible conflicts</h3>
          {conflicted.map((r) => <ReviewerCard key={r.orcid} r={r} pairs={data.pairs.filter((p) => p.reviewer === r.orcid)} authors={authors} />)}
        </section>
      )}

      {clear.length > 0 && (
        <section class="detail-section">
          <h3>Nothing in common found</h3>
          <ul class="plain-list">
            {clear.map((r) => (
              <li key={r.orcid} class="split-row">
                <span><PersonName p={r} />{r.organizations.length > 0 && <span class="muted"> · {r.organizations.slice(0, 2).join("; ")}</span>}</span>
                <code class="muted">{r.orcid}</code>
              </li>
            ))}
          </ul>
        </section>
      )}

      {unread.length > 0 && (
        <section class="detail-section">
          <h3>Not read, so not checked</h3>
          <ul class="plain-list">
            {unread.map((p) => <li key={p.orcid}><code>{p.orcid}</code> <span class="muted">· {p.error}</span></li>)}
          </ul>
        </section>
      )}

      <p class="muted table-note">
        Works are matched by DOI or title; organisations by identifier or name, where both people were there in overlapping years. A record shows only what has been added to it, and advisors, family, money and friendships are not on ORCID: a clear result is not a clearance.
      </p>
    </div>
  );
}
