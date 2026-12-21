import { useState } from "preact/hooks";
import type { CollectedWorksOutput, ExportOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";
import { Pager } from "./Pager";
import { WorkCard } from "./WorkCard";
import { formatNumber } from "../utils/format";

type Format = ExportOutput["format"];
const FORMATS: { format: Format; label: string; title: string; tool: string }[] = [
  { format: "ris", label: "RIS", title: "RIS: for Zotero, EndNote or Mendeley", tool: "orcid_export_ris" },
  { format: "bibtex", label: "BibTeX", title: "BibTeX: for LaTeX", tool: "orcid_export_bibtex" },
];
/** The most one export holds, as the server has it */
const EXPORT_MAX = 200;

const SORT: Record<CollectedWorksOutput["sort"], string> = {
  newest: "Newest first",
  most_listed: "Works most people list first",
  title: "By title",
};

type Outcome = { kind: "saved" | "unsaved"; label: string; file: ExportOutput } | { kind: "error"; message: string };

/** Buttons that export the whole collection, by its id */
function ExportBar({ data, ctx }: { data: CollectedWorksOutput; ctx: ShellContext }) {
  const [working, setWorking] = useState<Format | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const total = data.page.total;
  const exportAs = async (f: (typeof FORMATS)[number]) => {
    if (!ctx.callTool || working) return;
    setWorking(f.format);
    setOutcome(null);
    const result = await ctx.callTool<ExportOutput>(f.tool, { collection: data.collection, include_file: false });
    if (!result.data || result.data.records === 0) setOutcome({ kind: "error", message: result.error ?? "The export came back empty." });
    else {
      const saved = await ctx.download({ filename: result.data.filename, mimeType: result.data.mime_type, text: result.data.content });
      setOutcome({ kind: saved ? "saved" : "unsaved", label: f.label, file: result.data });
    }
    setWorking(null);
  };
  if (total === 0) return null;
  return (
    <div class="selection-bar">
      <div class="selection-row">
        <span class="selection-count">Export {total > EXPORT_MAX ? `the first ${formatNumber(EXPORT_MAX)} of ${formatNumber(total)}` : `all ${formatNumber(total)}`}</span>
        <span class="selection-spacer" />
        {ctx.callTool
          ? FORMATS.map((f) => (
            <button key={f.format} type="button" class="export-button" title={f.title} aria-label={`Export the collection as ${f.label}`} disabled={working != null} onClick={() => exportAs(f)}>
              {working === f.format ? "Exporting…" : f.label}
            </button>
          ))
          : <span class="muted">Ask for orcid_export_ris with collection "{data.collection}"</span>}
      </div>
      {outcome?.kind === "saved" && (
        <p class="selection-note selection-done" role="status">
          Saved {outcome.file.records} record{outcome.file.records === 1 ? "" : "s"} as {outcome.label} (<code>{outcome.file.filename}</code>).
        </p>
      )}
      {outcome?.kind === "unsaved" && (
        <div class="notice" role="status">
          The {outcome.label} file is ready but could not be saved from here. Copy its text into a new file named <code>{outcome.file.filename}</code>.{" "}
          <CopyButton text={outcome.file.content} label="file text" />
        </div>
      )}
      {outcome?.kind === "error" && <div class="notice" role="alert">The export failed: {outcome.message}</div>}
    </div>
  );
}

/** The works of a list of people, merged across their records. */
export function CollectedWorksView({ data, ctx }: { data: CollectedWorksOutput; ctx: ShellContext }) {
  const total = data.page.total;
  const quiet = data.people_read - data.by_person.length;
  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{formatNumber(total)} work{total === 1 ? "" : "s"}</h2>
        <p class="results-subtitle">
          From {formatNumber(data.people_read)} {data.people_read === 1 ? "person" : "people"}: {data.list_label}
          {data.filters.length > 0 && <> · {data.filters.join(" · ")}</>}
        </p>
      </header>

      <section class="metrics-row">
        <MetricBadge label="Works" value={total} />
        <MetricBadge label="People with works" value={data.by_person.length} />
        {data.repeats_merged > 0 && <MetricBadge label="Repeats merged" value={data.repeats_merged} />}
      </section>

      {data.types.length > 0 && (
        <div class="tags-container panel-mix" aria-label="Works by type">
          {data.types.filter((t) => data.work_types.length === 0 || data.work_types.includes(t.type)).map((t) => (
            <span key={t.type} class="tag">{t.label} {formatNumber(t.count)}</span>
          ))}
        </div>
      )}
      {data.work_types.length > 0 && data.types.some((t) => !data.work_types.includes(t.type)) && (
        <p class="muted">Other types on the records, left out: {data.types.filter((t) => !data.work_types.includes(t.type)).map((t) => `${t.label} ${formatNumber(t.count)}`).join(", ")}</p>
      )}
      {data.by_person.length > 0 && (
        <details class="expandable detail-section">
          <summary>Works by person</summary>
          <ul class="plain-list">
            {data.by_person.map((p) => (
              <li key={p.orcid} class="split-row"><span>{p.name}</span><span class="muted">{formatNumber(p.works)}</span></li>
            ))}
          </ul>
          {quiet > 0 && <p class="muted">{formatNumber(quiet)} more {quiet === 1 ? "person has" : "people have"} no matching work on their record.</p>}
        </details>
      )}
      {data.unread.length > 0 && <div class="notice" role="note">Not read: {data.unread.map((u) => u.orcid).join(", ")}</div>}

      <ExportBar data={data} ctx={ctx} />

      {data.works.length === 0 ? (
        <div class="empty-state">
          <p>{data.page.offset > 0 ? "No works on this page." : data.work_types.length > 0 && data.types.length > 0 ? "No works of these types: the counts above say which types there are." : "No matching works on these records."}</p>
        </div>
      ) : (
        <>
          <p class="results-subtitle">{SORT[data.sort]}. Works with the same DOI, or the same title in the same year, are merged.</p>
          <ol class="results-list numbered-list" start={data.page.offset + 1}>
            {data.works.map((w) => (
              <li key={`${w.record}/${w.put_code}`} class="numbered-item">
                <WorkCard
                  work={w}
                  extra={<p class="alt-names">Listed by {w.listed_by.map((l) => l.name).join("; ")}</p>}
                />
              </li>
            ))}
          </ol>
        </>
      )}
      <Pager page={data.page} onNavigate={ctx.navigate} busy={ctx.busy} />
      <p class="muted table-note">Works are those the people list on their own records, matched by title. A record shows only what its owner, or a service they allow, added.</p>
    </div>
  );
}
