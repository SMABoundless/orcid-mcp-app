import type { ExpertPerson, ExpertsOutput, OpenAlexAuthorOutput, OpenAlexSummary, PersonScreening, ScreeningSummary } from "../../../server/output-types";
import type { ShellContext } from "./AppShell";
import { PeopleResults } from "./PeopleList";
import { formatNumber } from "../utils/format";

const LABEL: Record<ExpertsOutput["search_in"][number], string> = {
  titles: "work titles",
  keywords: "keywords",
  biography: "biographies",
  funding: "grant titles",
};

const ORDER: Record<ScreeningSummary["rank_by"], string> = {
  relevance: "In ORCID's relevance order",
  matching_works: "Most matching works first",
  recent_matching_works: "Most recent matching works first",
};

/** Years shown in a person's chart, at most: the latest ones */
const CHART_YEARS = 30;
/** Width of one year in a chart, bar and gap, in pixels; and the narrowest a chart is drawn */
const YEAR_PX = 12;
const CHART_MIN_PX = 96;

const quoted = (terms: string[]): string => terms.map((t) => `“${t}”`).join(" or ");

const regions = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;
const countryName = (code: string): string => {
  try {
    return regions?.of(code) ?? code;
  } catch {
    return code;
  }
};

/** The years asked for, as a reader would say them */
function rangeText(s: ScreeningSummary): string | null {
  const [a, b] = [s.published_since, s.published_until];
  if (a == null && b == null) return null;
  return a != null && b != null ? (a === b ? `in ${a}` : `in ${a}–${b}`) : a != null ? `since ${a}` : `up to ${b}`;
}

const inRange = (year: number, s: ScreeningSummary): boolean =>
  (s.published_since == null || year >= s.published_since) && (s.published_until == null || year <= s.published_until);

/** Matching works by year: one thin bar a year, from the first matching year to this one. */
function YearBars({ screening, summary }: { screening: PersonScreening; summary: ScreeningSummary }) {
  if (screening.by_year.length === 0 || screening.first_year == null) return null;
  const now = new Date().getFullYear();
  const last = Math.max(now, screening.last_year ?? now);
  const first = Math.max(screening.first_year, last - CHART_YEARS + 1);
  const counts = new Map(screening.by_year.map((y) => [y.year, y.count]));
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const max = Math.max(...years.map((y) => counts.get(y) ?? 0), 1);
  const ranged = rangeText(summary) !== null;
  const described = screening.by_year.filter((y) => y.year >= first).map((y) => `${y.year}: ${y.count}`).join(", ");
  return (
    <figure class="year-chart" style={{ width: `${Math.max(CHART_MIN_PX, years.length * YEAR_PX)}px` }}>
      <div class="year-bars" role="img" aria-label={`Matching works by year: ${described}`}>
        {years.map((y) => {
          const n = counts.get(y) ?? 0;
          return (
            <span key={y} class="year-slot" title={`${y}: ${n} matching work${n === 1 ? "" : "s"}`}>
              {n > 0 && <span class={`year-bar${ranged && !inRange(y, summary) ? " is-outside" : ""}`} style={{ height: `${Math.max(12, (n / max) * 100)}%` }} />}
            </span>
          );
        })}
      </div>
      <figcaption class="year-axis">
        <span>{first}</span>
        <span>{last}</span>
      </figcaption>
    </figure>
  );
}

/** What reading a person's record found: counts, a year chart, current positions and matching titles. */
export function ScreeningDetail({ screening: s, summary }: { screening: PersonScreening; summary: ScreeningSummary }) {
  const span = s.first_year == null ? null : s.first_year === s.last_year ? `${s.first_year}` : `${s.first_year}–${s.last_year}`;
  const range = rangeText(summary);
  return (
    <div class="screening">
      <p class="card-meta">
        <strong>{formatNumber(s.matching_works)}</strong> matching work{s.matching_works === 1 ? "" : "s"} of {formatNumber(s.works)}
        {span && <> · {span}</>}
        {s.in_range != null && range && <> · {formatNumber(s.in_range)} {range}</>}
        {(summary.rank_by === "recent_matching_works" || s.in_range == null) && <> · {formatNumber(s.recent_matching_works)} since {summary.recent_from}</>}
      </p>
      <YearBars screening={s} summary={summary} />
      {s.positions.length > 0 ? (
        <ul class="positions">
          {s.positions.map((p, i) => (
            <li key={i}>
              <span class="muted">Now:</span> {[p.role, p.department, p.organization].filter(Boolean).join(", ")}
              {p.country && <span class="muted"> · {countryName(p.country)}</span>}
            </li>
          ))}
        </ul>
      ) : (
        <p class="alt-names">No current position on the record</p>
      )}
      {s.matching_titles.length > 0 && (
        <details class="matching-titles">
          <summary>Latest matching titles</summary>
          <ul>
            {s.matching_titles.map((w, i) => (
              <li key={i}>
                {w.url ? <a href={w.url} target="_blank" rel="noopener noreferrer">{w.title}</a> : w.title}
                <span class="muted"> · {[w.type_label, w.year].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** What OpenAlex says about a person: matching works, h-index, citations, where they publish now */
export function OpenAlexDetail({ author: a }: { author: OpenAlexAuthorOutput }) {
  return (
    <div class="screening">
      <p class="card-meta">
        <strong>{formatNumber(a.matching_works)}</strong> matching work{a.matching_works === 1 ? "" : "s"} of {formatNumber(a.works_count)}
        {a.h_index != null && <> · h-index {a.h_index}</>}
        {" "}· {formatNumber(a.cited_by_count)} citations
      </p>
      {a.institutions.length > 0 && (
        <ul class="positions">
          {a.institutions.slice(0, 3).map((i) => (
            <li key={i.id}>
              <span class="muted">Publishing now at:</span> {i.name}
              {i.country && <span class="muted"> · {countryName(i.country)}</span>}
            </li>
          ))}
        </ul>
      )}
      <a class="text-link oa-profile" href={a.id} target="_blank" rel="noopener noreferrer">OpenAlex profile</a>
    </div>
  );
}

/** How OpenAlex ranked the list, said once above it */
function OpenAlexNote({ o }: { o: OpenAlexSummary }) {
  return (
    <>
      <p class="results-subtitle">
        Ranked by OpenAlex: {formatNumber(o.works_matched)} works with the topic in the title or abstract (none with more than {formatNumber(o.max_authors)} authors); read the {formatNumber(o.authors_read)} authors with most matching works
      </p>
      {o.filters.length > 0 && <p class="results-subtitle">Only people {o.filters.join(" · ")}</p>}
      {o.excluded.length > 0 && <p class="results-subtitle">Left out: {o.excluded.map((e) => `${formatNumber(e.count)} ${e.reason}`).join("; ")}</p>}
      {(o.unlinked > 0 || o.orcid_filtered > 0) && (
        <p class="results-subtitle">
          {o.unlinked > 0 && <>Not listed for want of an ORCID iD: {formatNumber(o.unlinked)} ({o.unlinked_named.map((u) => u.name).join(", ")}{o.unlinked > o.unlinked_named.length && ", …"})</>}
          {o.unlinked > 0 && o.orcid_filtered > 0 && "; "}
          {o.orcid_filtered > 0 && <>left out by ORCID's filters: {formatNumber(o.orcid_filtered)}</>}
        </p>
      )}
      <p class="results-subtitle muted">OpenAlex charged ${o.cost_usd.toFixed(4)} {o.key ? "from the app's key" : "from the free daily budget"}.</p>
    </>
  );
}

/** How the candidates were screened, said once above the list */
function ScreeningNote({ s, recent }: { s: ScreeningSummary; recent: boolean }) {
  return (
    <>
      <p class="results-subtitle">
        Read the records of {formatNumber(s.screened)} of {formatNumber(s.candidates)} candidates
        {s.filters.length > 0 && <>; kept only people {s.filters.join(" · ")}</>}
        {s.unreadable > 0 && <>; {formatNumber(s.unreadable)} could not be read</>}
      </p>
      {s.excluded.length > 0 && (
        <p class="results-subtitle">Left out: {s.excluded.map((e) => `${formatNumber(e.count)} with ${e.reason}`).join("; ")}</p>
      )}
      {!s.complete && (
        <div class="notice" role="note">
          Only the first {formatNumber(s.limit)} of {formatNumber(s.candidates)} candidates, {recent ? "most recently updated first" : "in ORCID's relevance order"}, were read. Narrow the search, with an institution for example, or ask for a larger screen_limit to screen everyone.
        </div>
      )}
    </>
  );
}

/** Researchers a topic search found, with the filters that narrowed them. */
export function ExpertsList({ data, ctx }: { data: ExpertsOutput; ctx: ShellContext }) {
  const searched = data.search_in.map((f) => LABEL[f]);
  const searchedText = searched.length > 1 ? `${searched.slice(0, -1).join(", ")} and ${searched.at(-1)}` : searched[0];
  const recent = data.sort === "recently_updated";
  const s = data.screening;
  const o = data.openalex;
  return (
    <PeopleResults<ExpertPerson>
      page={data.page}
      capped={data.capped}
      people={data.people}
      solrQuery={o ? o.query_url : data.solr_query}
      queryLabel={o ? "The ranking request sent to OpenAlex" : undefined}
      ctx={ctx}
      subtitle={
        <>
          Topic: {quoted([data.topic, ...data.synonyms])}
          {data.also_require.length > 0 && <>, with {data.also_require.map((t) => `“${t}”`).join(" and ")}</>}
          {" "}· in {o ? "titles and abstracts, in OpenAlex" : searchedText}
        </>
      }
      notice={
        <>
          {data.filters.length > 0 && <p class="results-subtitle">Only people {data.filters.join(" · ")}</p>}
          {data.notes.map((n) => <div key={n} class="notice" role="note">{n}</div>)}
          {data.fallback && <div class="notice" role="note">OpenAlex was asked for but could not be used: {data.fallback} Ranked instead by reading ORCID records.</div>}
          {o && <OpenAlexNote o={o} />}
          {s && <ScreeningNote s={s} recent={recent} />}
          {data.people.length > 0 && (
            <p class="results-subtitle">
              {o
                ? <>Most matching works first, as OpenAlex counts them. OpenAlex builds its author profiles automatically and sometimes merges or splits people: open the profile before relying on a count.</>
                : s
                ? <>{ORDER[s.rank_by]}. Matching works are those whose titles hold the topic or a synonym{rangeText(s) && <>; the bars show them by year, dark {rangeText(s)}, pale outside</>}. Current positions are employments with no end date.</>
                : <>{recent ? "Most recently updated first" : "In ORCID's relevance order"}, not ranked by how much each person has published on the topic. Open someone's works to judge.</>}
            </p>
          )}
        </>
      }
      empty={o ? "OpenAlex found no one with an ORCID iD within these limits." : s ? `None of the ${formatNumber(s.screened)} candidates read passed the screening.` : undefined}
      extra={o ? (p) => (p.openalex ? <OpenAlexDetail author={p.openalex} /> : null) : s ? (p) => (p.screening ? <ScreeningDetail screening={p.screening} summary={s} /> : null) : undefined}
    />
  );
}
