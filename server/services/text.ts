// Cleaning text as ORCID sends it. Titles added by publishers sometimes carry
// markup (<i>, <sub>…) and entities. Everything here is pure.

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…",
  lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", thinsp: " ", ensp: " ", emsp: " ", minus: "−", times: "×",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return NAMED_ENTITIES[name.toLowerCase()] ?? whole;
  });
}

const collapse = (text: string): string => text.replace(/\s+/g, " ").trim();

/** One line of plain text from a title or name that may carry markup. */
export function plainText(value: unknown): string {
  if (value === null || value === undefined) return "";
  return collapse(decodeEntities(String(value).replace(/<[^>]*>/g, "")));
}

/** Text cut to a length at a word boundary, with an ellipsis; whether it was cut. */
export function cut(text: string, max: number): { text: string; cut: boolean } {
  if (text.length <= max) return { text, cut: false };
  const head = text.slice(0, max);
  const space = head.lastIndexOf(" ");
  return { text: `${(space > max * 0.6 ? head.slice(0, space) : head).trimEnd()}…`, cut: true };
}

/** Longer text (a biography, an abstract) as plain text, keeping its paragraphs apart by a blank line. */
export function paragraphs(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) return "";
  const text = decodeEntities(value.replace(/<\/(?:p|div)>|<br\s*\/?>/gi, "\n\n").replace(/<[^>]*>/g, ""));
  return text
    .split(/\n\s*\n|\r\n\s*\r\n/)
    .map(collapse)
    .filter(Boolean)
    .join("\n\n");
}
