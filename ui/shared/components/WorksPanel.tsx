import { useState } from "preact/hooks";
import type { WorkSort, WorksOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { Pager } from "./Pager";
import { SelectionBar } from "./SelectionBar";
import { WorkCard } from "./WorkCard";
import { formatNumber } from "../utils/format";
import { MAX_SELECTED, toggleSelected } from "../utils/selection";

const SORTS: { sort: WorkSort; label: string }[] = [
  { sort: "newest", label: "Newest" },
  { sort: "oldest", label: "Oldest" },
  { sort: "title", label: "Title" },
  { sort: "type", label: "Type" },
];

/** Types offered as filter buttons; a record can have twenty */
const TYPE_BUTTONS = 6;

interface WorksPanelProps {
  data: WorksOutput;
  ctx: ShellContext;
  /** Re-runs the list with changed arguments: the view's own tool, or a loader's */
  onNavigate?: (changes: Record<string, unknown>) => void;
  busy: boolean;
  /** Inside another view: a smaller heading and a Close button */
  nested?: boolean;
  onClose?: () => void;
}

/**
 * A page of one person's works: buttons to narrow to a type and to change the
 * order, cards that can be ticked, and a bar that exports the ticked ones.
 * Ticked works stay ticked while paging.
 */
export function WorksPanel({ data, ctx, onNavigate, busy, nested, onClose }: WorksPanelProps) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set<string>());
  const who = data.name ?? data.orcid;
  const filtered = data.filters.length > 0;
  const activeType = data.types.find((t) => data.filters.includes(t.label));
  const full = selected.size >= MAX_SELECTED;
  const bare = data.works.filter((w) => w.detailed && w.contributor_count === 0).length;
  return (
    <div class="results-container">
      <header class="results-header">
        <div class="split-row">
          <h2>
            {nested ? "Works" : `Works of ${who}`}
            <span class="muted"> · {filtered ? `${formatNumber(data.page.total)} of ${formatNumber(data.total_all)}` : formatNumber(data.total_all)}</span>
          </h2>
          {onClose && (
            <button type="button" class="copy-button" onClick={onClose}>
              Close
            </button>
          )}
        </div>
        {!nested && (
          <p class="results-subtitle">
            <a href={data.url} target="_blank" rel="noopener noreferrer">{data.orcid}</a>
            {data.years && <> · {data.years.first === data.years.last ? data.years.first : `${data.years.first}–${data.years.last}`}</>}
            {filtered && <> · {data.filters.join(", ")}</>}
          </p>
        )}
        {data.deprecated_id && (
          <p class="results-subtitle">{data.deprecated_id} is a retired duplicate; this is the record ORCID points to.</p>
        )}
      </header>

      {onNavigate && data.types.length > 1 && (
        <div class="sort-row" role="group" aria-label="Type">
          <span class="sort-label">Type</span>
          <button type="button" class={`copy-button${activeType ? "" : " is-active"}`} aria-pressed={!activeType} disabled={busy} onClick={() => onNavigate({ work_type: undefined, offset: 0 })}>
            All {formatNumber(data.total_all)}
          </button>
          {data.types.slice(0, TYPE_BUTTONS).map((t) => (
            <button
              key={t.type}
              type="button"
              class={`copy-button${activeType?.type === t.type ? " is-active" : ""}`}
              aria-pressed={activeType?.type === t.type}
              disabled={busy}
              onClick={() => onNavigate({ work_type: t.type, offset: 0 })}
            >
              {t.label} {formatNumber(t.count)}
            </button>
          ))}
        </div>
      )}
      {onNavigate && data.works.length > 1 && (
        <div class="sort-row" role="group" aria-label="Order">
          <span class="sort-label">Order</span>
          {SORTS.map((s) => (
            <button key={s.sort} type="button" class={`copy-button${data.sort === s.sort ? " is-active" : ""}`} aria-pressed={data.sort === s.sort} disabled={busy} onClick={() => onNavigate({ sort: s.sort, offset: 0 })}>
              {s.label}
            </button>
          ))}
        </div>
      )}

      {data.works.length === 0 ? (
        <div class="empty-state">
          <p>{data.total_all === 0 ? "No works are public on this record." : data.page.offset > 0 ? "No works on this page." : "No works match."}</p>
          {data.total_all === 0 && <p class="muted">A record shows only what its owner added and made public.</p>}
        </div>
      ) : (
        <>
          <SelectionBar orcid={data.orcid} pageIds={data.works.map((w) => w.put_code)} selected={selected} onChange={setSelected} ctx={ctx} />
          {bare > 0 && (
            <p class="muted table-note">
              {bare === data.works.length ? "None of these works" : `${bare} of these works`} name{bare === 1 ? "s" : ""} no contributors on the record, so {bare === 1 ? "it is" : "they are"} exported without authors.
            </p>
          )}
          <ol class="results-list numbered-list" start={data.page.offset + 1}>
            {data.works.map((work) => (
              <li key={work.put_code} class="numbered-item">
                <WorkCard
                  work={work}
                  selected={selected.has(work.put_code)}
                  onToggle={() => setSelected((s) => toggleSelected(s, work.put_code))}
                  selectionFull={full}
                />
              </li>
            ))}
          </ol>
        </>
      )}
      <Pager page={data.page} onNavigate={onNavigate} busy={busy} />
    </div>
  );
}
