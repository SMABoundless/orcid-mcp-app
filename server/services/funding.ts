// A person's funding: grants, contracts and awards on their record.
import { FUNDING_TYPE_LABELS } from "../constants.js";
import type { FundingOutput } from "../output-types.js";
import { arr, fuzzyDate, obj, organization, sourceName, text, webUrl, type Raw } from "./fields.js";

function fundingTypeLabel(type: string): string {
  if (FUNDING_TYPE_LABELS[type]) return FUNDING_TYPE_LABELS[type];
  const words = type.replace(/[-_]+/g, " ").trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Funding";
}

export function toFunding(raw: Raw): FundingOutput | null {
  const putCode = text(raw["put-code"]);
  if (!putCode) return null;
  const type = text(raw.type) ?? "grant";
  // The same number is often listed twice, once for each place it links to: keep one, with a link when either has one
  const numbers = new Map<string, { value: string; url: string | null }>();
  for (const id of arr(obj(raw["external-ids"])["external-id"]).map(obj)) {
    if (text(id["external-id-type"]) !== "grant_number") continue;
    const value = text(id["external-id-value"]);
    if (!value) continue;
    const had = numbers.get(value);
    numbers.set(value, { value, url: had?.url ?? webUrl(id["external-id-url"]) });
  }
  return {
    put_code: putCode,
    title: text(obj(raw.title).title) ?? "Untitled",
    type,
    type_label: fundingTypeLabel(type),
    funder: organization(raw.organization),
    start: fuzzyDate(raw["start-date"]),
    end: fuzzyDate(raw["end-date"]),
    grant_numbers: [...numbers.values()],
    url: webUrl(raw.url),
    source: sourceName(raw.source),
  };
}

/** Every funding item on a record, the most recently begun first; undated ones last. */
export function fundingsOf(record: Raw): FundingOutput[] {
  const out: FundingOutput[] = [];
  for (const group of arr(obj(obj(record["activities-summary"]).fundings).group).map(obj)) {
    const first = arr(group["funding-summary"]).map(obj)[0];
    const item = first ? toFunding(first) : null;
    if (item) out.push(item);
  }
  return out.sort((a, b) => {
    if (a.start === null || b.start === null) return Number(a.start === null) - Number(b.start === null) || a.title.localeCompare(b.title);
    return b.start.localeCompare(a.start) || a.title.localeCompare(b.title);
  });
}
