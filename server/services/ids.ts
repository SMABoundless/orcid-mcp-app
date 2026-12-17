// Reading ORCID iDs and DOIs as people paste them.

/** A DOI: "10.", a registrant code, a slash, then anything. */
const DOI_SHAPE = /^10\.\d{4,9}\/\S+$/;

/**
 * A DOI in its bare form. Accepts a doi.org or dx.doi.org address, "doi:"
 * before it, URL-encoding and surrounding space. Returns null when what is
 * left is not shaped like a DOI.
 */
export function normalizeDoi(input: string): string | null {
  let value = input.trim().replace(/^<|>$/g, "");
  value = value.replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "");
  value = value.replace(/^doi:\s*/i, "");
  if (/%[0-9a-f]{2}/i.test(value)) {
    try {
      value = decodeURIComponent(value);
    } catch {
      // Left as it is
    }
  }
  value = value.trim();
  return DOI_SHAPE.test(value) ? value : null;
}

/** DOIs are the same whatever their case; this is the form used to compare them. */
export function doiKey(doi: string): string {
  return doi.trim().toLowerCase();
}

/**
 * The address a DOI resolves at. Characters that would end or break an
 * address (#, ?, %, < and the like, found in some older DOIs) are encoded, as
 * doi.org asks; the slash is kept.
 */
export function doiUrl(doi: string): string {
  return `https://doi.org/${doi.replace(/[%"#?<>{}^[\]`|\\\s]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, "0")}`)}`;
}

// ---------- ORCID iDs ----------

/** A problem with what was asked for, not with ORCID: its message is for the reader as it stands. */
export class InputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InputError";
  }
}

/**
 * The check character of an ORCID iD, from its first fifteen digits
 * (ISO 7064 mod 11-2): a digit, or X for ten.
 */
export function checkCharacter(first15: string): string {
  let total = 0;
  for (const ch of first15) total = (total + Number(ch)) * 2;
  const result = (12 - (total % 11)) % 11;
  return result === 10 ? "X" : String(result);
}

export type OrcidReading = { orcid: string; problem: null } | { orcid: null; problem: string };

/**
 * An ORCID iD in its usual form, 0000-0002-1825-0097. Accepts an orcid.org
 * address, "orcid:" before it, missing or extra hyphens and spaces, and a
 * lower-case x. When what is left is not an iD, says why: a mistyped iD is
 * caught here by its check character, before ORCID is asked.
 */
export function readOrcid(input: string): OrcidReading {
  let value = input.trim().replace(/^<|>$/g, "");
  value = value.replace(/^(?:https?:\/\/)?(?:www\.)?(?:sandbox\.)?orcid\.org\//i, "");
  value = value.replace(/^orcid(?:\s*id)?\s*[:=]\s*/i, "");
  const bare = value.replace(/[\s\-\u2010-\u2015]/g, "").toUpperCase();
  if (!/^\d{15}[\dX]$/.test(bare)) {
    return { orcid: null, problem: `"${input.trim()}" is not an ORCID iD. An iD is sixteen characters in four groups, such as 0000-0002-1825-0097; the last may be X.` };
  }
  const expected = checkCharacter(bare.slice(0, 15));
  if (bare[15] !== expected) {
    return { orcid: null, problem: `"${input.trim()}" is not a valid ORCID iD: its last character is a check on the rest and does not match, so a character is probably mistyped.` };
  }
  return { orcid: bare.replace(/(.{4})(?=.)/g, "$1-"), problem: null };
}

/** True when the text is an ORCID iD and nothing else. */
export function looksLikeOrcid(input: string): boolean {
  return readOrcid(input).orcid !== null;
}

export function orcidUrl(orcid: string): string {
  return `https://orcid.org/${orcid}`;
}
