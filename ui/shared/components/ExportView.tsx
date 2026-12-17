import { useState } from "preact/hooks";
import type { ExportOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { CopyButton } from "./CopyButton";
import { MetricBadge } from "./MetricBadge";
import { formatNumber } from "../utils/format";

const LABEL: Record<ExportOutput["format"], string> = { ris: "RIS", bibtex: "BibTeX" };
const OPENS_IN: Record<ExportOutput["format"], string> = {
  ris: "Zotero, EndNote or Mendeley",
  bibtex: "LaTeX, Overleaf, JabRef or BibDesk",
};

/** Lines of the file shown before "Show all" */
const PREVIEW_LINES = 40;

export function ExportView({ data, ctx }: { data: ExportOutput; ctx: ShellContext }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const [showAll, setShowAll] = useState(false);

  if (data.records === 0) {
    return (
      <div class="empty-state">
        <p>Nothing to export. List a person's works first, or tick works in a list.</p>
        {data.not_found.length > 0 && <p class="muted">Not on the record: put-code {data.not_found.join(", ")}</p>}
      </div>
    );
  }

  const save = async () => {
    setState("saving");
    const ok = await ctx.download({ filename: data.filename, mimeType: data.mime_type, text: data.content });
    setState(ok ? "saved" : "failed");
  };

  const lines = data.content.split(/\r?\n/);
  const preview = showAll ? data.content : lines.slice(0, PREVIEW_LINES).join("\n");

  return (
    <div class="results-container">
      <header class="results-header">
        <h2>{LABEL[data.format]} export: {formatNumber(data.records)} record{data.records === 1 ? "" : "s"}</h2>
        <p class="results-subtitle">
          <code>{data.filename}</code> · for {OPENS_IN[data.format]} · exported {data.exported_at.slice(0, 10)}
          {data.abstracts ? " · with abstracts" : " · without abstracts"}
          {data.orcid && <> · from the record of <code>{data.orcid}</code></>}
        </p>
      </header>

      <section class="metrics-row">
        <MetricBadge label="In the file" value={data.records} />
        {data.duplicates_removed > 0 && <MetricBadge label="Repeats removed" value={data.duplicates_removed} />}
        {data.not_found.length > 0 && <MetricBadge label="Not found" value={data.not_found.length} />}
      </section>

      <div class="button-row">
        <button type="button" class="primary-button" onClick={save} disabled={state === "saving"}>
          {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : "Download file"}
        </button>
        <CopyButton text={data.content} label="file text" />
      </div>
      {state === "failed" && (
        <div class="notice" role="status">
          The file could not be saved from here. Use "Copy file text" and paste it into a new file named <code>{data.filename}</code>.
        </div>
      )}
      {data.not_found.length > 0 && <p class="muted table-note">Not on the record, so not in the file: put-code {data.not_found.join(", ")}</p>}

      <section class="detail-section">
        <h3>File preview</h3>
        <pre class="file-preview">{preview}</pre>
        {!showAll && lines.length > PREVIEW_LINES && (
          <button type="button" class="copy-button" onClick={() => setShowAll(true)}>
            Show all {formatNumber(lines.length)} lines
          </button>
        )}
      </section>
    </div>
  );
}
