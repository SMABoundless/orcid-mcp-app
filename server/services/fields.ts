// Reading ORCID's JSON. It wraps most values ({"value": "…"}), nests dates as
// year, month and day objects, and uses null freely, so everything is read
// through these helpers and nothing downstream has to check shapes.
import type { OrganizationOutput } from "../output-types.js";
import { plainText } from "./text.js";

export type Raw = Record<string, unknown>;

export function obj(value: unknown): Raw {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Raw) : {};
}

export function arr(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** A value ORCID gives bare or wrapped as {"value": …} or {"content": …}, as trimmed text; null when empty. */
export function text(value: unknown): string | null {
  let v: unknown = value;
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Raw;
    v = o.value ?? o.content ?? null;
  }
  if (typeof v === "number") return String(v);
  if (typeof v !== "string") return null;
  const out = plainText(v);
  return out ? out : null;
}

/** "2015-05-28", "2015-05" or "2015" from ORCID's {year, month, day}; null without a year. */
export function fuzzyDate(value: unknown): string | null {
  const d = obj(value);
  const year = text(d.year);
  if (!year || !/^\d{4}$/.test(year)) return null;
  const month = text(d.month);
  if (!month || !/^\d{1,2}$/.test(month) || Number(month) < 1 || Number(month) > 12) return year;
  const day = text(d.day);
  const ym = `${year}-${month.padStart(2, "0")}`;
  if (!day || !/^\d{1,2}$/.test(day) || Number(day) < 1 || Number(day) > 31) return ym;
  return `${ym}-${day.padStart(2, "0")}`;
}

/** A date from ORCID's {"value": milliseconds}, as "2025-11-14". */
export function stampDate(value: unknown): string | null {
  const ms = obj(value).value;
  if (typeof ms !== "number" || !Number.isFinite(ms) || ms <= 0) return null;
  return new Date(ms).toISOString().slice(0, 10);
}

/** Who added an item to a record: the person themselves, or a service such as Crossref. */
export function sourceName(value: unknown): string | null {
  const s = obj(value);
  // An item a service added on a person's behalf names both; the service is what tells items apart
  return text(s["source-name"]) ?? text(s["assertion-origin-name"]);
}

/** An address only when it is one a link can safely go to. */
export function webUrl(value: unknown): string | null {
  const url = text(value);
  return url && /^https?:\/\/\S+$/i.test(url) ? url : null;
}

/** An organisation, with its identifier when the record carries one. */
export function organization(value: unknown): OrganizationOutput | null {
  const o = obj(value);
  const name = text(o.name);
  if (!name) return null;
  const address = obj(o.address);
  // Some sources fill a place they do not know with "n/a" or a dash
  const part = (value: unknown): string | null => {
    const v = text(value);
    return v && !/^(?:n\/?a|none|unknown|-+|\.+)$/i.test(v) ? v : null;
  };
  const dis = obj(o["disambiguated-organization"]);
  const id = text(dis["disambiguated-organization-identifier"]);
  const source = text(dis["disambiguation-source"]);
  return {
    name,
    city: part(address.city),
    region: part(address.region),
    country: part(address.country),
    id,
    id_source: id ? source : null,
    id_url: id ? organizationUrl(id, source) : null,
  };
}

/** Where an organisation's identifier leads. ROR and newer records give an address; older ones a bare number. */
export function organizationUrl(id: string, source: string | null): string | null {
  if (/^https?:\/\//i.test(id)) return id;
  const kind = (source ?? "").toUpperCase();
  if (kind === "ROR") return `https://ror.org/${id}`;
  if (kind === "FUNDREF" && /^\d+$/.test(id)) return `https://doi.org/10.13039/${id}`;
  if (kind === "FUNDREF" && /^10\.13039\//.test(id)) return `https://doi.org/${id}`;
  return null;
}
