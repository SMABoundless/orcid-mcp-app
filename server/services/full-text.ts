// The "Full text" link offered with each work, and the settings that shape it.
//
// By default the link goes to LibKey (https://libkey.io), where each reader
// picks their own library once. Whoever installs the app can instead pin
// LibKey to one library, send readers to their library's own link resolver or
// proxy, or turn the link off:
//
//   FULL_TEXT_LINKS     libkey | resolver | off. When unset: resolver if
//                       LINK_RESOLVER_URL is set, otherwise libkey.
//   LIBKEY_LIBRARY_ID   A LibKey library number. Links then skip the
//                       "choose your library" step.
//   LINK_RESOLVER_URL   Either an OpenURL base address, to which the work's
//                       details are added, or a template with placeholders
//                       (see PLACEHOLDERS).
//   FULL_TEXT_LINK_NAME What to call the destination, e.g. "Example University Library".
//
// A setting that cannot be used is reported once on startup and ignored, so a
// typing mistake never takes the app down or produces a broken link.
import type { FullTextLink } from "../output-types.js";

export type FullTextMode = "libkey" | "resolver" | "off";

export interface FullTextConfig {
  mode: FullTextMode;
  /** LibKey library number, when links are pinned to one library */
  libraryId: string | null;
  /** The resolver address or template, in resolver mode */
  resolver: string | null;
  /** True when `resolver` has placeholders; false when it is an OpenURL base address */
  template: boolean;
  /** What the destination is called in link text */
  name: string;
  /** Settings that were ignored, and why */
  warnings: string[];
}

/** What is known about a work when its link is built. Only the DOI is always asked for. */
export interface FullTextRef {
  doi?: string | null;
  title?: string | null;
  journal?: string | null;
  year?: number | null;
  /** First author as displayed, e.g. "Heather Piwowar" */
  author?: string | null;
  /** First author's family name, when it is known apart from the displayed name */
  authorFamily?: string | null;
  volume?: string | null;
  issue?: string | null;
  firstPage?: string | null;
  /** Crossref's type: journal-article, book, book-chapter, posted-content… */
  type?: string | null;
  issn?: string | null;
  isbn?: string | null;
}

/** Names that may appear in a LINK_RESOLVER_URL template as {name}. */
export const PLACEHOLDERS = ["doi", "doi_url", "title", "journal", "year", "author", "volume", "issue", "page", "issn", "isbn"] as const;
type Placeholder = (typeof PLACEHOLDERS)[number];

const PLACEHOLDER_PATTERN = /\{([a-z_]+)\}/g;

/** The DOI without its https://doi.org/ prefix, or null when it is not a DOI. */
export function bareDoi(doi: string | null | undefined): string | null {
  const bare = (doi ?? "").trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
  return /^10\.\d{4,9}\/\S+$/.test(bare) ? bare : null;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:";
  } catch {
    return false;
  }
}

/** Reads the settings. Anything unusable is dropped with a warning and the default takes its place. */
export function readFullTextConfig(env: Record<string, string | undefined> = process.env): FullTextConfig {
  const warnings: string[] = [];
  const setting = (key: string): string => env[key]?.trim() ?? "";

  let libraryId: string | null = setting("LIBKEY_LIBRARY_ID") || null;
  if (libraryId && !/^\d+$/.test(libraryId)) {
    warnings.push(`LIBKEY_LIBRARY_ID is "${libraryId}", which is not a library number, so LibKey links are not pinned to a library.`);
    libraryId = null;
  }

  let resolver: string | null = setting("LINK_RESOLVER_URL") || null;
  let template = false;
  if (resolver) {
    const names = [...resolver.matchAll(PLACEHOLDER_PATTERN)].map(m => m[1]);
    const unknown = names.filter(n => !(PLACEHOLDERS as readonly string[]).includes(n));
    template = names.length > 0;
    if (unknown.length > 0) {
      warnings.push(`LINK_RESOLVER_URL uses {${unknown.join("}, {")}}, which this app does not fill in (it fills in {${PLACEHOLDERS.join("}, {")}}), so it is ignored.`);
      resolver = null;
    } else if (/[\s"'<>]/.test(resolver)) {
      warnings.push("LINK_RESOLVER_URL has a space, quote or angle bracket in it, which an address cannot hold, so it is ignored.");
      resolver = null;
    } else if (!isHttpUrl(resolver.replace(PLACEHOLDER_PATTERN, "x"))) {
      warnings.push("LINK_RESOLVER_URL is not an http or https address, so it is ignored.");
      resolver = null;
    }
  }

  const asked = setting("FULL_TEXT_LINKS").toLowerCase();
  let mode: FullTextMode = resolver ? "resolver" : "libkey";
  if (asked === "off" || asked === "libkey") {
    mode = asked;
  } else if (asked === "resolver") {
    if (!resolver) warnings.push("FULL_TEXT_LINKS is resolver, but LINK_RESOLVER_URL is not set to a usable address, so LibKey links are used.");
  } else if (asked) {
    warnings.push(`FULL_TEXT_LINKS is "${asked}"; it should be libkey, resolver or off. Using ${mode}.`);
  }

  const name = setting("FULL_TEXT_LINK_NAME") || (mode === "resolver" ? "library link resolver" : "LibKey");
  return { mode, libraryId, resolver: mode === "resolver" ? resolver : null, template, name, warnings };
}

let cached: { key: string; config: FullTextConfig } | null = null;

/** The settings in force, read from the environment. */
export function fullTextConfig(): FullTextConfig {
  const key = ["FULL_TEXT_LINKS", "LIBKEY_LIBRARY_ID", "LINK_RESOLVER_URL", "FULL_TEXT_LINK_NAME"].map(k => process.env[k] ?? "").join("\n");
  if (!cached || cached.key !== key) cached = { key, config: readFullTextConfig() };
  return cached.config;
}

/** One line saying where full-text links go, for the startup log. */
export function describeFullTextConfig(config: FullTextConfig): string {
  if (config.mode === "off") return "Full-text links: off";
  if (config.mode === "resolver") return `Full-text links: ${config.template ? "template" : "OpenURL"} ${config.resolver} (shown as "${config.name}")`;
  return config.libraryId ? `Full-text links: LibKey, library ${config.libraryId}` : "Full-text links: LibKey; each reader chooses their library";
}

// A DOI's slash is kept: DOIs appear in paths (doi.org/10.1/x) and after
// "info:doi/", and a slash is legal in a query value. Everything else is encoded.
const encodeDoi = (doi: string): string => encodeURIComponent(doi).replace(/%2F/gi, "/");

function placeholderValues(ref: FullTextRef): Record<Placeholder, string | null> {
  const doi = bareDoi(ref.doi);
  const text = (value: string | null | undefined): string | null => (value?.trim() ? encodeURIComponent(value.trim()) : null);
  return {
    doi: doi ? encodeDoi(doi) : null,
    doi_url: doi ? encodeURIComponent(`https://doi.org/${doi}`) : null,
    title: text(ref.title),
    journal: text(ref.journal),
    year: ref.year != null ? String(ref.year) : null,
    author: text(ref.author),
    volume: text(ref.volume),
    issue: text(ref.issue),
    page: text(ref.firstPage),
    issn: text(ref.issn),
    isbn: text(ref.isbn),
  };
}

/** Fills in a template. Null when the work lacks something the template asks for. */
function fromTemplate(template: string, ref: FullTextRef): string | null {
  const values = placeholderValues(ref);
  let complete = true;
  const url = template.replace(PLACEHOLDER_PATTERN, (_, name: Placeholder) => {
    const value = values[name];
    if (value === null) complete = false;
    return value ?? "";
  });
  return complete ? url : null;
}

/** The family name of a displayed name: its last word. */
const lastName = (name: string): string => name.trim().split(/\s+/).pop() ?? "";

const BOOKS = new Set(["book", "monograph", "edited-book", "reference-book", "book-set", "book-series"]);
const BOOK_PARTS = new Set(["book-chapter", "book-part", "book-section", "book-track", "reference-entry"]);

/** OpenURL's genre for a Crossref type. */
export function openUrlKind(type: string | null | undefined): "book" | "bookitem" | "preprint" | "proceeding" | "article" {
  if (type && BOOKS.has(type)) return "book";
  if (type && BOOK_PARTS.has(type)) return "bookitem";
  if (type === "posted-content") return "preprint";
  if (type === "proceedings-article") return "proceeding";
  return "article";
}

/**
 * An OpenURL 1.0 request (key/encoded-value form) for a work, added to a
 * resolver's base address. Null when there is neither a DOI nor a title to
 * identify the work by.
 */
function fromOpenUrl(base: string, ref: FullTextRef): string | null {
  const doi = bareDoi(ref.doi);
  const title = ref.title?.trim();
  if (!doi && !title) return null;

  const kind = openUrlKind(ref.type);
  const book = kind === "book" || kind === "bookitem";
  const params: [string, string | null | undefined][] = [
    ["url_ver", "Z39.88-2004"],
    ["url_ctx_fmt", "info:ofi/fmt:kev:mtx:ctx"],
    ["rft_val_fmt", `info:ofi/fmt:kev:mtx:${book ? "book" : "journal"}`],
    ["rft.genre", kind],
    ["rft_id", doi ? `info:doi/${doi}` : null],
  ];
  if (kind === "book") {
    params.push(["rft.btitle", title]);
  } else {
    params.push(["rft.atitle", title], [book ? "rft.btitle" : "rft.jtitle", ref.journal?.trim()]);
  }
  params.push(
    ["rft.date", ref.year != null ? String(ref.year) : null],
    ["rft.volume", ref.volume],
    ["rft.issue", ref.issue],
    ["rft.spage", ref.firstPage],
    ["rft.aulast", ref.authorFamily?.trim() || (ref.author ? lastName(ref.author) : null)],
    [book ? "rft.isbn" : "rft.issn", book ? ref.isbn : ref.issn],
  );

  const query = params
    .filter((p): p is [string, string] => Boolean(p[1]))
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join("&");
  const joiner = base.includes("?") ? (/[?&]$/.test(base) ? "" : "&") : "?";
  return `${base}${joiner}${query}`;
}

/** The address full text is offered at, or null when there is none for this work. */
export function fullTextUrl(ref: FullTextRef, config: FullTextConfig = fullTextConfig()): string | null {
  if (config.mode === "off") return null;
  if (config.mode === "resolver" && config.resolver) {
    const url = config.template ? fromTemplate(config.resolver, ref) : fromOpenUrl(config.resolver, ref);
    return url && isHttpUrl(url) ? url : null;
  }
  const doi = bareDoi(ref.doi);
  if (!doi) return null;
  return config.libraryId ? `https://libkey.io/libraries/${config.libraryId}/${doi}` : `https://libkey.io/${doi}`;
}

/** The link and what to call its destination, as views and text show it. */
export function fullTextLink(ref: FullTextRef, config: FullTextConfig = fullTextConfig()): FullTextLink | null {
  const url = fullTextUrl(ref, config);
  return url ? { url, via: config.name } : null;
}
