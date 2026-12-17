import { useState } from "preact/hooks";
import type { AffiliationOutput, FundingListOutput, RecordOutput, WorksOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { FundingList } from "./FundingList";
import { MetricBadge } from "./MetricBadge";
import { WorksPanel } from "./WorksPanel";
import { period, place } from "../utils/format";
import { useLoader } from "../utils/loader";

/** A biography longer than this is shown by its first paragraph, with the rest a click away */
const BIO_FOLD_CHARS = 700;

function AffiliationItem({ a }: { a: AffiliationOutput }) {
  const org = a.organization;
  const what = [a.role, a.department].filter(Boolean).join(", ");
  // Education and awards without an end date are not "to the present": only say so for posts
  const ongoing = a.kind === "employment" || a.kind === "membership" || a.kind === "service" || a.kind === "invited-position";
  const when = a.start && !a.end && !ongoing ? period(a.start, a.start) : period(a.start, a.end);
  return (
    <li class="timeline-item">
      <div class="timeline-when">{when || "No dates"}</div>
      <div class="timeline-what">
        <div class="timeline-org">
          {org.id_url ? <a href={org.id_url} target="_blank" rel="noopener noreferrer" title={org.id_source ? `${org.id_source} record` : undefined}>{org.name}</a> : org.name}
          {place(org) && <span class="muted"> · {place(org)}</span>}
        </div>
        {what && <div class="timeline-role">{what}</div>}
        {a.source && <div class="muted timeline-source" title="Who added this to the record">added by {a.source}</div>}
      </div>
    </li>
  );
}

interface ProfileProps {
  data: RecordOutput;
  /** Given when the view may list the person's works and funding in place */
  ctx?: ShellContext;
  /** Inside another view: a smaller heading, and counts that are not buttons */
  nested?: boolean;
  onClose?: () => void;
}

type Panel = "works" | "funding";

/** A researcher's ORCID record: who they are, where they have been, and what else identifies them. */
export function Profile({ data, ctx, nested, onClose }: ProfileProps) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [bioOpen, setBioOpen] = useState(false);
  const works = useLoader<WorksOutput>(ctx, "orcid_read_works");
  const funding = useLoader<FundingListOutput>(ctx, "orcid_read_funding");
  const can = Boolean(ctx?.callTool) && !nested;
  const open = (which: Panel) => {
    if (panel === which) {
      setPanel(null);
      return;
    }
    setPanel(which);
    if (which === "works" && !works.data) void works.load({ orcid_id: data.orcid, count: 10 });
    if (which === "funding" && !funding.data) void funding.load({ orcid_id: data.orcid });
  };
  const registered = [data.given, data.family].filter(Boolean).join(" ");
  const paragraphs = data.biography ? data.biography.split(/\n\n+/) : [];
  const longBio = (data.biography?.length ?? 0) > BIO_FOLD_CHARS && paragraphs.length > 1;
  const shownBio = longBio && !bioOpen ? paragraphs.slice(0, 1) : paragraphs;
  const empty = !data.biography && data.keywords.length === 0 && data.sections.length === 0 && data.identifiers.length === 0 && data.links.length === 0 && data.counts.works === 0 && data.counts.fundings === 0;
  const Heading = nested ? "h2" : "h1";
  return (
    <div class={`profile${nested ? " nested-detail" : ""}`}>
      <header class="header-section">
        <div class="split-row">
          <Heading class="detail-title">{data.name}</Heading>
          {onClose && (
            <button type="button" class="copy-button" onClick={onClose}>
              Close
            </button>
          )}
        </div>
        <div class="detail-subtitle-row">
          <a href={data.url} target="_blank" rel="noopener noreferrer" title="Open the record at orcid.org"><code>{data.orcid}</code></a>
          <CopyButton text={data.orcid} label="iD" />
          {data.countries.length > 0 && <span>{data.countries.join(", ")}</span>}
          {data.last_modified && <span>record changed {data.last_modified}</span>}
        </div>
        {data.credit_name && registered && registered !== data.name && <p class="alt-names">Registered as {registered}</p>}
        {data.other_names.length > 0 && <p class="alt-names">Also known as {data.other_names.join("; ")}</p>}
        {data.deprecated_id && (
          <div class="notice" role="note">
            <code>{data.deprecated_id}</code> is a retired duplicate. This is the record ORCID points to in its place.
          </div>
        )}
      </header>

      <section class="metrics-row">
        <MetricBadge label="Works" value={data.counts.works} onClick={can && data.counts.works > 0 ? () => open("works") : undefined} open={panel === "works"} title={can ? "List the works on this record" : undefined} />
        <MetricBadge label="Funding" value={data.counts.fundings} onClick={can && data.counts.fundings > 0 ? () => open("funding") : undefined} open={panel === "funding"} title={can ? "List the funding on this record" : undefined} />
        <MetricBadge label="Peer reviews" value={data.counts.peer_reviews} title="Reviews that journals and funders have recorded for this person" />
      </section>
      {panel && ctx && (
        <div class="inline-panel">
          {panel === "works" && (
            <>
              {works.loading && !works.data && <p class="muted" role="status">Fetching the works…</p>}
              {works.error && <div class="notice" role="alert">The works could not be fetched: {works.error}</div>}
              {works.data && <WorksPanel data={works.data} ctx={ctx} nested busy={works.loading} onNavigate={(c) => void works.load(c, true)} onClose={() => setPanel(null)} />}
            </>
          )}
          {panel === "funding" && (
            <>
              {funding.loading && <p class="muted" role="status">Fetching the funding…</p>}
              {funding.error && <div class="notice" role="alert">The funding could not be fetched: {funding.error}</div>}
              {funding.data && <FundingList data={funding.data} nested onClose={() => setPanel(null)} />}
            </>
          )}
        </div>
      )}

      {empty && (
        <div class="empty-state">
          <p>This record makes nothing public beyond the name.</p>
          <p class="muted">That is common: a record shows only what its owner chose to add and to make visible.</p>
        </div>
      )}

      {paragraphs.length > 0 && (
        <section class="detail-section">
          <h3>Biography</h3>
          {shownBio.map((text, i) => <p key={i} class="profile-bio">{text}</p>)}
          {longBio && (
            <button type="button" class="link-button text-link" aria-expanded={bioOpen} onClick={() => setBioOpen(!bioOpen)}>
              {bioOpen ? "Show less" : "Show all of it"}
            </button>
          )}
        </section>
      )}

      {data.keywords.length > 0 && (
        <section class="detail-section">
          <h3>Keywords</h3>
          <div class="tags-container">
            {data.keywords.map((k) => <span key={k} class="tag">{k}</span>)}
          </div>
        </section>
      )}

      {data.sections.map((s) => (
        <section key={s.kind} class="detail-section">
          <h3>
            {s.label} <span class="muted">· {s.items.length}</span>
          </h3>
          <ul class="timeline">
            {s.items.map((a, i) => <AffiliationItem key={i} a={a} />)}
          </ul>
        </section>
      ))}

      {(data.identifiers.length > 0 || data.emails.length > 0) && (
        <section class="detail-section">
          <h3>Other identifiers</h3>
          <dl class="detail-facts">
            {data.identifiers.map((id) => (
              <>
                <dt>{id.type}</dt>
                <dd>
                  {id.url ? <a href={id.url} target="_blank" rel="noopener noreferrer">{id.value}</a> : id.value}
                  <CopyButton text={id.value} />
                </dd>
              </>
            ))}
            {data.emails.length > 0 && (
              <>
                <dt>Email</dt>
                <dd>{data.emails.join("; ")}</dd>
              </>
            )}
          </dl>
        </section>
      )}

      {data.links.length > 0 && (
        <section class="detail-section">
          <h3>Links</h3>
          <ul class="plain-list">
            {data.links.map((l) => (
              <li key={l.url}>
                <a href={l.url} target="_blank" rel="noopener noreferrer">{l.name ?? l.url}</a>
                {l.name && <span class="muted external-link"> · {l.url.replace(/^https?:\/\/(www\.)?/, "")}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
