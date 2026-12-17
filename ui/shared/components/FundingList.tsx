import type { FundingListOutput } from "../../../server/output-types";
import { formatNumber, period, place } from "../utils/format";

interface FundingListProps {
  data: FundingListOutput;
  nested?: boolean;
  onClose?: () => void;
}

/** The grants, contracts and awards on a record, the most recently begun first. */
export function FundingList({ data, nested, onClose }: FundingListProps) {
  const who = data.name ?? data.orcid;
  return (
    <div class="results-container">
      <header class="results-header">
        <div class="split-row">
          <h2>
            {nested ? "Funding" : `Funding of ${who}`}
            <span class="muted"> · {formatNumber(data.total)}</span>
          </h2>
          {onClose && (
            <button type="button" class="copy-button" onClick={onClose}>
              Close
            </button>
          )}
        </div>
        {!nested && (
          <p class="results-subtitle">
            <a href={data.url} target="_blank" rel="noopener noreferrer">{data.orcid}</a> · only what is on the record: seldom every grant a person has held
          </p>
        )}
        {data.deprecated_id && <p class="results-subtitle">{data.deprecated_id} is a retired duplicate; this is the record ORCID points to.</p>}
      </header>
      {data.fundings.length === 0 ? (
        <div class="empty-state">
          <p>No funding is public on this record.</p>
        </div>
      ) : (
        <ol class="results-list numbered-list">
          {data.fundings.map((f) => {
            const link = f.grant_numbers.find((g) => g.url)?.url ?? f.url;
            const when = period(f.start, f.end, "ongoing");
            return (
              <li key={f.put_code} class="numbered-item">
                <div class="card">
                  <div class="card-title">{link ? <a href={link} target="_blank" rel="noopener noreferrer">{f.title}</a> : f.title}</div>
                  <div class="card-meta">
                    {f.funder ? (
                      <>
                        {f.funder.id_url ? <a href={f.funder.id_url} target="_blank" rel="noopener noreferrer">{f.funder.name}</a> : f.funder.name}
                        {place(f.funder) && <> &middot; {place(f.funder)}</>}
                      </>
                    ) : (
                      "No funder named"
                    )}
                    {when && <> &middot; {when}</>}
                  </div>
                  <div class="metric-row">
                    <span class="badge type-badge">{f.type_label}</span>
                    {f.grant_numbers.map((g) => (
                      <span key={g.value} class="badge badge-metric">
                        <span class="metric-label">Grant</span>
                        {g.value}
                      </span>
                    ))}
                    {f.source && <span class="muted" title="Who added this to the record">added by {f.source}</span>}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
