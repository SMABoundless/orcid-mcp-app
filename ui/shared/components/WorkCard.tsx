import type { ComponentChildren } from "preact";
import type { WorkOutput } from "../../../server/output-types";
import { contributorsText, sourceText } from "../utils/format";

/** The identifiers worth a link on a card, in this order; the DOI and full text have links of their own */
const LINKED_IDS = ["pmid", "pmc", "arxiv", "handle", "ssrn"];

interface WorkCardProps {
  work: WorkOutput;
  /** Whether the work is ticked for export. The checkbox shows only when onToggle is given. */
  selected?: boolean;
  onToggle?: () => void;
  selectionFull?: boolean;
  /** More to show at the foot of the card */
  extra?: ComponentChildren;
}

export function WorkCard({ work, selected, onToggle, selectionFull, extra }: WorkCardProps) {
  const people = contributorsText(work);
  const source = sourceText(work);
  const title = (
    <>
      {work.title}
      {work.subtitle && <span class="card-subtitle">: {work.subtitle}</span>}
    </>
  );
  const links = LINKED_IDS.flatMap((type) => work.ids.filter((id) => id.type === type && id.url && id.relationship !== "part-of").slice(0, 1));
  return (
    <div class={`card${onToggle ? " card-selectable" : ""}${selected ? " card-selected" : ""}`}>
      {onToggle && (
        <input
          type="checkbox"
          class="card-check"
          checked={Boolean(selected)}
          disabled={!selected && selectionFull}
          onChange={onToggle}
          aria-label={`Select: ${work.title}`}
        />
      )}
      <div class="card-title">
        {work.url ? (
          <a href={work.url} target="_blank" rel="noopener noreferrer" title={work.doi ? `doi.org/${work.doi}` : work.url}>{title}</a>
        ) : (
          title
        )}
      </div>
      {work.translated_title && <div class="card-meta">{work.translated_title}</div>}
      <div class="card-meta">
        {people ?? (work.detailed ? "No contributors named on the record" : "Contributors not read")}
        {work.year != null && <> &middot; {work.year}</>}
        {source && <> &middot; {source}</>}
      </div>
      <div class="metric-row">
        <span class="badge type-badge">{work.type_label}</span>
        {work.contributors_from === "citation" && (
          <span class="badge badge-quiet" title="The record lists no contributors, so these names are the authors in the citation it carries">Names from citation</span>
        )}
        {work.versions > 1 && (
          <span class="badge badge-quiet" title="The record holds this work from several sources; the one its owner prefers is shown">{work.versions} versions</span>
        )}
        {work.full_text && (
          <a class="text-link" href={work.full_text.url} target="_blank" rel="noopener noreferrer" title={`Full text through your library, via ${work.full_text.via}`}>
            Full text
          </a>
        )}
        {work.doi && work.url && (
          <a class="text-link" href={work.url} target="_blank" rel="noopener noreferrer" title={work.doi}>
            DOI
          </a>
        )}
        {links.map((id) => (
          <a key={`${id.type}-${id.value}`} class="text-link" href={id.url!} target="_blank" rel="noopener noreferrer" title={id.value}>
            {id.label}
          </a>
        ))}
        {work.source && <span class="muted" title="Who added this work to the record">added by {work.source}</span>}
      </div>
      {work.abstract && (
        <details class="expandable">
          <summary>Abstract</summary>
          <p class="card-abstract">
            {work.abstract}
            {work.abstract_truncated && <span class="muted"> (cut short here; exports carry all of it)</span>}
          </p>
        </details>
      )}
      {extra}
    </div>
  );
}
