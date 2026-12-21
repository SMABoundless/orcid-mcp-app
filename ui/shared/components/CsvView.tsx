import { useState } from "preact/hooks";
import type { CsvOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";
import { formatNumber } from "../utils/format";

/** Rows shown in the preview table */
const PREVIEW_ROWS = 10;

/** The rows of a CSV file: quoted cells may hold commas, doubled quotes and line breaks. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

export function CsvView({ data, ctx }: { data: CsvOutput; ctx: ShellContext }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [showAll, setShowAll] = useState(false);

  if (data.records === 0) {
    return (
      <div class="empty-state">
        <p>Nothing to export. List people first, or give their iDs.</p>
        {data.not_found.length > 0 && <p class="muted">Not found on ORCID: {data.not_found.join(", ")}</p>}
      </div>
    );
  }

  const save = async () => {
    setState("saving");
    const ok = await ctx.download({ filename: data.filename, mimeType: data.mime_type, text: data.content });
    setState(ok ? "saved" : "failed");
  };

  const [head, ...body] = parseCsv(data.content);
  const shown = showAll ? body : body.slice(0, PREVIEW_ROWS);

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>CSV export: {formatNumber(data.records)} {data.records === 1 ? "person" : "people"}</h2>
        <p class="results-subtitle">
          <code>{data.filename}</code> · for Excel, Google Sheets or Numbers · {data.list_label} · exported {data.exported_at.slice(0, 10)}
        </p>
      </header>

      <section class="metrics-row">
        <MetricBadge label="People" value={data.records} />
        <MetricBadge label="Columns" value={data.columns.length} />
        {data.duplicates_removed > 0 && <MetricBadge label="Repeats removed" value={data.duplicates_removed} />}
        {data.not_found.length > 0 && <MetricBadge label="Not found" value={data.not_found.length} />}
      </section>

      <div class="button-row">
        <button type="button" class="primary-button" onClick={save} disabled={state === "saving"}>
          {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Download file"}
        </button>
        <CopyButton text={data.content.replace(/^\uFEFF/, "")} label="file text" />
      </div>
      {state === "failed" && (
        <div class="notice" role="status">
          The file could not be saved from here. Use "Copy file text" and paste it into a new file named <code>{data.filename}</code>.
        </div>
      )}
      {data.not_found.length > 0 && <p class="muted table-note">Not found on ORCID, so not in the file: {data.not_found.join(", ")}</p>}

      <section class="detail-section">
        <h3>Preview</h3>
        <div class="csv-scroll" tabIndex={0} aria-label="The first rows of the file">
          <table class="csv-table">
            <thead><tr>{head.map((c) => <th key={c} scope="col">{c}</th>)}</tr></thead>
            <tbody>
              {shown.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} title={c.length > 30 ? c : undefined}>{c}</td>)}</tr>)}
            </tbody>
          </table>
        </div>
        {!showAll && body.length > PREVIEW_ROWS && (
          <button type="button" class="copy-button" onClick={() => setShowAll(true)}>
            Show all {formatNumber(body.length)} rows
          </button>
        )}
        <p class="muted table-note">Emails are only those people have made public on their records.</p>
      </section>
    </div>
  );
}
