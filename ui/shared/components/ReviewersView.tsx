import type { ExpertPerson, ReviewersOutput } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { OpenAlexDetail, ScreeningDetail } from "./ExpertsList";
import { PeopleResults } from "./PeopleList";
import { formatNumber } from "../utils/format";

const quoted = (terms: string[]): string => terms.map((t) => `“${t}”`).join(" or ");

const years = (from: number | null, to: number | null): string =>
  from === null ? (to === null ? "both still there" : `up to ${to}`) : to === null ? `${from}–now` : from === to ? `${from}` : `${from}–${to}`;

/** The candidates left out, with what each shares with an author */
function LeftOut({ data }: { data: ReviewersOutput }) {
  const names = new Map(data.authors.map((a) => [a.orcid, a.name]));
  return (
    <details class="expandable detail-section">
      <summary>Left out for a possible conflict ({formatNumber(data.left_out.length)})</summary>
      <ul class="plain-list">
        {data.left_out.map(({ person, pairs }) => (
          <li key={person.orcid}>
            <a href={person.url} target="_blank" rel="noopener noreferrer">{person.name}</a>
            {person.organizations.length > 0 && <span class="muted"> · {person.organizations.slice(0, 2).join("; ")}</span>}
            {pairs.map((p) => (
              <p key={p.author} class="muted">
                With {names.get(p.author) ?? p.author}:{" "}
                {[
                  ...(p.work_count > 0 ? [`${formatNumber(p.work_count)} shared work${p.work_count === 1 ? "" : "s"}${p.works[0] ? `, e.g. “${p.works[0].title}”` : ""}`] : []),
                  ...p.organizations.map((o) => `${o.organization}${o.department ? `, ${o.department}` : ""} (${years(o.from, o.to)})`),
                ].join("; ")}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Experts on a manuscript's topic with no conflict found with its authors. */
export function ReviewersView({ data, ctx }: { data: ReviewersOutput; ctx: ShellContext }) {
  const n = data.suggested.length;
  const o = data.openalex;
  const s = data.screening;
  const unreadAuthors = data.authors.filter((a) => a.error);
  return (
    <PeopleResults<ExpertPerson>
      heading={<>{formatNumber(n)} suggested reviewer{n === 1 ? "" : "s"}</>}
      page={{ offset: 0, count: n, rows: n, total: n, next: null }}
      capped={false}
      people={data.suggested}
      solrQuery={data.query}
      queryLabel={o ? "The ranking request sent to OpenAlex" : undefined}
      ctx={ctx}
      subtitle={
        <>
          Topic: {quoted([data.topic, ...data.synonyms])} · the top {formatNumber(data.candidates_checked)} of {formatNumber(data.candidates_found)} ranked candidates, checked for conflicts since {data.from}
        </>
      }
      notice={
        <>
          <section class="detail-section">
            <h3>Authors</h3>
            <div class="tags-container">
              {data.authors.map((a) => (
                <span key={a.orcid} class={`tag${a.error ? " status-bad" : ""}`} title={a.error ?? a.organizations.join("; ")}>
                  {a.error ? a.orcid : <a href={a.url} target="_blank" rel="noopener noreferrer">{a.name}</a>}
                </span>
              ))}
            </div>
          </section>
          {unreadAuthors.length > 0 && <div class="notice" role="alert">An author's record could not be read, so conflicts with them were not checked: {unreadAuthors.map((a) => a.orcid).join(", ")}</div>}
          {data.fallback && <div class="notice" role="note">OpenAlex was asked for but could not be used: {data.fallback} Ranked instead by reading ORCID records.</div>}
          {data.notes.map((note) => <div key={note} class="notice" role="note">{note}</div>)}
          <p class="results-subtitle">
            {o
              ? <>Ranked by OpenAlex: most matching works in titles and abstracts first ({formatNumber(o.works_matched)} works matched, works with more than {formatNumber(o.max_authors)} authors left out).</>
              : s
                ? <>Ranked by matching works in the titles on ORCID records, among the first {formatNumber(s.screened)} of {formatNumber(s.candidates)} candidates.</>
                : null}
            {" "}Only people {data.filters.join(" · ")}.
          </p>
          {data.left_out.length > 0 && <LeftOut data={data} />}
          {data.unread.length > 0 && <p class="muted">Not read, so not checked or suggested: {data.unread.map((u) => u.orcid).join(", ")}</p>}
        </>
      }
      empty={data.candidates_checked === 0 ? "No candidates were found within these limits." : "Every candidate checked shares a work or an organisation with an author."}
      extra={o ? (p) => (p.openalex ? <OpenAlexDetail author={p.openalex} /> : null) : s ? (p) => (p.screening ? <ScreeningDetail screening={p.screening} summary={s} /> : null) : undefined}
      footer={
        <p class="muted table-note">
          No work published with an author, and no organisation shared with one, since {data.from} on the records. Records show only what has been added to them, and advisors, family, money and friendships are not on ORCID: ask each reviewer to declare their conflicts.
        </p>
      }
    />
  );
}
