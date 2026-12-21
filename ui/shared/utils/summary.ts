// The one-line label a folded view shows: what was asked for, the headline
// result, and anything the reader should not miss while the view is shut.
//
// Every function here is pure, so the labels can be tested without a browser.
import type { CollectedWorksOutput, ConflictsOutput, CsvOutput, PanelOutput, ReviewersOutput, ExpertsOutput, ExportOutput, FundingListOutput, OffsetPage, RecordOutput, SearchOutput, SnowballOutput, WorksOutput } from "../../../server/output-types";

export interface SummaryAlert {
  /** bad: something is wrong. warn: worth a look. */
  tone: "bad" | "warn";
  text: string;
}

export interface ViewSummary {
  /** What was asked for, e.g. Search: Laurel Haak */
  title: string;
  /** Headline results, most important first */
  facts: string[];
  /** Shown as badges, so they stand out in a folded view */
  alerts: SummaryAlert[];
}

type Args = Record<string, unknown>;

const num = (n: number): string => Math.round(n).toLocaleString("en-US");
const count = (n: number, one: string, many: string = `${one}s`): string => `${num(n)} ${n === 1 ? one : many}`;
const shorten = (value: string, max = 70): string => (value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value);
const present = (items: (string | null | undefined | false)[]): string[] => items.filter((s): s is string => Boolean(s));

const NOTHING: SummaryAlert = { tone: "warn", text: "Nothing found" };
const RETIRED: SummaryAlert = { tone: "warn", text: "Retired iD followed" };

/** "showing 26–50", or nothing when the whole set is on the page. */
export function shownRange(p: OffsetPage): string | null {
  if (p.count === 0 || (p.offset === 0 && p.next === null)) return null;
  return `showing ${num(p.offset + 1)}–${num(p.offset + p.count)}`;
}

const SEARCH_WORD: Record<SearchOutput["search_type"], string> = {
  name: "Search",
  affiliation: "People at",
  keyword: "Keyword",
  doi: "People listing",
  advanced: "Search",
};

function search(d: SearchOutput): ViewSummary {
  const title = `${SEARCH_WORD[d.search_type]}: ${shorten(d.query, 50)}${d.affiliation ? ` at ${shorten(d.affiliation, 30)}` : ""}`;
  if (d.page.count === 0 && d.page.offset === 0) return { title, facts: [], alerts: [NOTHING] };
  return { title, facts: present([count(d.page.total, "researcher"), shownRange(d.page)]), alerts: [] };
}

function experts(d: ExpertsOutput): ViewSummary {
  const where = d.institution ? ` at ${shorten(d.institution, 30)}` : "";
  const title = `Experts: ${shorten(d.topic, 50)}${where}`;
  const read = d.openalex ? "ranked by OpenAlex" : d.screening ? `${d.screening.screened} records read` : null;
  if (d.page.count === 0 && d.page.offset === 0) return { title, facts: present([read]), alerts: [NOTHING] };
  return { title, facts: present([count(d.page.total, "researcher"), read, shownRange(d.page)]), alerts: [] };
}

function snowballSummary(d: SnowballOutput): ViewSummary {
  const title = `Snowball: ${shorten(d.seed.name, 50)}${d.topic ? ` · ${shorten(d.topic, 30)}` : ""}`;
  const checked = `${d.works_checked} works checked`;
  if (d.page.count === 0 && d.page.offset === 0) return { title, facts: [checked], alerts: [NOTHING] };
  return { title, facts: present([count(d.page.total, "person", "people"), checked, shownRange(d.page)]), alerts: d.deprecated_id ? [RETIRED] : [] };
}

/**
 * Where someone mainly works now, among the employments with no end date: the
 * organisation holding most of them, then the one held longest. A council seat
 * or visiting post that began last year should not stand for a 40-year chair.
 */
export function currentEmployer(d: Pick<RecordOutput, "sections">): string | null {
  const jobs = (d.sections.find((s) => s.kind === "employment")?.items ?? []).filter((j) => j.end === null);
  const byOrg = new Map<string, { name: string; count: number; since: string | null }>();
  for (const j of jobs) {
    const key = j.organization.name.trim().toLowerCase();
    const seen = byOrg.get(key);
    if (!seen) byOrg.set(key, { name: j.organization.name, count: 1, since: j.start });
    else {
      seen.count += 1;
      if (j.start !== null && (seen.since === null || j.start < seen.since)) seen.since = j.start;
    }
  }
  let best: { name: string; count: number; since: string | null } | null = null;
  for (const o of byOrg.values()) {
    if (!best || o.count > best.count) best = o;
    else if (o.count === best.count && o.since !== null && (best.since === null || o.since < best.since)) best = o;
  }
  return best?.name ?? null;
}

function record(d: RecordOutput): ViewSummary {
  return {
    title: d.name,
    facts: present([d.orcid, currentEmployer(d), d.counts.works > 0 && count(d.counts.works, "work")]),
    alerts: d.deprecated_id ? [RETIRED] : [],
  };
}

function works(d: WorksOutput): ViewSummary {
  const title = `Works: ${d.name ?? d.orcid}`;
  const alerts = d.deprecated_id ? [RETIRED] : [];
  if (d.total_all === 0) return { title, facts: [], alerts: [{ tone: "warn", text: "No public works" }, ...alerts] };
  const filtered = d.filters.length > 0;
  if (d.page.total === 0) return { title, facts: [d.filters.join(", ")], alerts: [NOTHING, ...alerts] };
  return {
    title,
    facts: present([filtered ? `${num(d.page.total)} of ${count(d.total_all, "work")}` : count(d.total_all, "work"), filtered && d.filters.join(", "), shownRange(d.page)]),
    alerts,
  };
}

function funding(d: FundingListOutput): ViewSummary {
  const title = `Funding: ${d.name ?? d.orcid}`;
  const alerts = d.deprecated_id ? [RETIRED] : [];
  if (d.total === 0) return { title, facts: [], alerts: [{ tone: "warn", text: "No public funding" }, ...alerts] };
  return { title, facts: [count(d.total, "item")], alerts };
}

function exported(d: ExportOutput): ViewSummary {
  const title = `${d.format === "ris" ? "RIS" : "BibTeX"} export`;
  if (d.records === 0) return { title, facts: [], alerts: [{ tone: "warn", text: "Nothing to export" }] };
  return {
    title,
    facts: present([count(d.records, "record"), d.orcid]),
    alerts: d.not_found.length > 0 ? [{ tone: "warn", text: `${num(d.not_found.length)} not found` }] : [],
  };
}

function conflicts(d: ConflictsOutput): ViewSummary {
  const read = d.reviewers.filter((r) => !r.error);
  const found = read.filter((r) => r.conflicts > 0).length;
  const unread = [...d.authors, ...d.reviewers].filter((p) => p.error).length;
  const title = `Conflicts: ${count(read.length, "reviewer")} · ${count(d.authors.length, "author")}`;
  const alerts: SummaryAlert[] = [];
  if (found > 0) alerts.push({ tone: "warn", text: count(found, "possible conflict") });
  if (unread > 0) alerts.push({ tone: "bad", text: `${num(unread)} not read` });
  return { title, facts: present([found === 0 && "No conflicts found", `since ${d.from}`]), alerts };
}

function csvExport(d: CsvOutput): ViewSummary {
  const title = "CSV export";
  if (d.records === 0) return { title, facts: [], alerts: [{ tone: "warn", text: "Nothing to export" }] };
  return {
    title,
    facts: present([count(d.records, "person", "people"), shorten(d.list_label, 50)]),
    alerts: d.not_found.length > 0 ? [{ tone: "warn", text: `${num(d.not_found.length)} not found` }] : [],
  };
}

function reviewers(d: ReviewersOutput): ViewSummary {
  const title = `Reviewers: ${shorten(d.topic, 50)}`;
  const alerts: SummaryAlert[] = [];
  if (d.suggested.length === 0) alerts.push(NOTHING);
  if (d.fallback) alerts.push({ tone: "warn", text: "OpenAlex not used" });
  return { title, facts: present([count(d.suggested.length, "suggested", "suggested"), d.left_out.length > 0 && `${num(d.left_out.length)} left out`]), alerts };
}

function panel(d: PanelOutput): ViewSummary {
  const title = `Panel of ${num(d.members.length)}`;
  const alerts: SummaryAlert[] = d.members.length < d.size ? [{ tone: "warn", text: `${num(d.members.length)} of ${num(d.size)} picked` }] : [];
  return { title, facts: present([d.countries.length > 0 && count(d.countries.length, "country", "countries"), d.stages.length > 0 && count(d.stages.length, "career stage")]), alerts };
}

function collected(d: CollectedWorksOutput): ViewSummary {
  const title = `Works${d.topic ? `: ${shorten(d.topic, 40)}` : ""} · ${count(d.people_read, "person", "people")}`;
  if (d.page.total === 0 && d.page.offset === 0) return { title, facts: present([d.filters.length > 0 && d.filters.join(", ")]), alerts: [NOTHING] };
  return { title, facts: present([count(d.page.total, "work"), d.repeats_merged > 0 && `${num(d.repeats_merged)} repeats merged`, shownRange(d.page)]), alerts: d.unread.length > 0 ? [{ tone: "warn", text: `${num(d.unread.length)} not read` }] : [] };
}

/** The tools that have a label of their own below */
export const SUMMARIZED_TOOLS = ["orcid_search", "orcid_find_experts", "orcid_snowball", "orcid_read_record", "orcid_read_works", "orcid_read_funding", "orcid_export_ris", "orcid_export_bibtex", "orcid_check_conflicts", "orcid_export_csv", "orcid_find_reviewers", "orcid_build_panel", "orcid_collect_works"];

/** The folded label for a tool's result. An unknown tool gets its own name. */
export function summarize(toolName: string, data: unknown, _args: Args = {}): ViewSummary {
  switch (toolName) {
    case "orcid_search": return search(data as SearchOutput);
    case "orcid_find_experts": return experts(data as ExpertsOutput);
    case "orcid_snowball": return snowballSummary(data as SnowballOutput);
    case "orcid_read_record": return record(data as RecordOutput);
    case "orcid_read_works": return works(data as WorksOutput);
    case "orcid_read_funding": return funding(data as FundingListOutput);
    case "orcid_export_ris":
    case "orcid_export_bibtex": return exported(data as ExportOutput);
    case "orcid_check_conflicts": return conflicts(data as ConflictsOutput);
    case "orcid_export_csv": return csvExport(data as CsvOutput);
    case "orcid_find_reviewers": return reviewers(data as ReviewersOutput);
    case "orcid_build_panel": return panel(data as PanelOutput);
    case "orcid_collect_works": return collected(data as CollectedWorksOutput);
    default: return { title: toolName, facts: [], alerts: [] };
  }
}
