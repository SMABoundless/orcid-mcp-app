import type { ContributorOutput, OffsetPage, OrganizationOutput, WorkOutput } from "../../../server/output-types";

export function formatNumber(n: number | null | undefined): string {
  return (n ?? 0).toLocaleString("en-US");
}

/** "1–25 of 1,234" */
export function pageRange(page: OffsetPage): string {
  return `${formatNumber(page.offset + 1)}–${formatNumber(page.offset + page.count)} of ${formatNumber(page.total)}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "2019-08-01" as "Aug 2019"; a year alone stays a year. Days are left off: a career is read in months. */
export function monthYear(date: string | null): string {
  if (!date) return "";
  const [y, m] = date.split("-");
  const month = m ? MONTHS[Number(m) - 1] : null;
  return month ? `${month} ${y}` : y;
}

/** "Aug 2019 – present", "2015 – 2019", "until 2019", or nothing when there are no dates. */
export function period(start: string | null, end: string | null, ongoing = "present"): string {
  if (start && end) return start === end ? monthYear(start) : `${monthYear(start)} – ${monthYear(end)}`;
  if (start) return `${monthYear(start)} – ${ongoing}`;
  if (end) return `until ${monthYear(end)}`;
  return "";
}

/** "Evanston, Illinois, US" */
export function place(org: Pick<OrganizationOutput, "city" | "region" | "country">): string {
  return [org.city, org.region, org.country].filter(Boolean).join(", ");
}

const isEditor = (c: ContributorOutput): boolean => /editor/i.test(c.role ?? "");

/** The contributors line of a work: the first few names, then "et al."; null when the record names none. */
export function contributorsText(work: Pick<WorkOutput, "contributors">, max = 4): string | null {
  const authors = work.contributors.filter((c) => !isEditor(c));
  const people = authors.length > 0 ? authors : work.contributors;
  if (people.length === 0) return null;
  const shown = people.slice(0, max).map((c) => c.name);
  // Names written family-first ("Haak, L.L.") have commas of their own, so they are set apart by semicolons
  const sep = shown.some((n) => n.includes(",")) ? "; " : ", ";
  const names = shown.join(sep);
  const suffix = authors.length === 0 ? " (ed.)" : "";
  return people.length > max ? `${names}${sep}et al.${suffix}` : `${names}${suffix}`;
}

/** "Nature 521(7553): 436-444" */
export function sourceText(work: Pick<WorkOutput, "container" | "volume" | "issue" | "pages">): string {
  const where = [work.volume, work.issue ? `(${work.issue})` : null].filter(Boolean).join("");
  return [work.container, [where, work.pages].filter(Boolean).join(": ")].filter(Boolean).join(" ");
}
