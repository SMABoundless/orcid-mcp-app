// Contributors' names, turned into the forms reference managers read.
//
// ORCID keeps a name as someone typed it, not split into given and family:
// "Laurel L. Haak", "Haak, Laurel L.", "Haak LL" and whole group names all
// occur. RIS and BibTeX want the family name first.

export interface NameParts {
  /** Family name; or the whole name of a group, or of someone with one name. */
  family: string;
  given: string;
  suffix?: string;
}

// Words that mark a group. Whole words only: "Studyvin" is a person.
const GROUP_WORDS = /(?<![\p{L}\p{N}])(?:groups?|consorti(?:um|a)|collaborat(?:ions?|ives?)|investigators|network|committee|council|teams?|task ?force|working party|initiative|alliance|societ(?:y|ies)|association|foundation|federation|organi[sz]ations?|commission|agency|ministry|department|division|institut(?:e|es|ion)?|universit(?:y|ies)|hospitals?|cent(?:er|re|ers|res)|program(?:me)?|project|registry|library|libraries|research|declaration|inc|ltd|llc|gmbh)(?![\p{L}\p{N}])|[&@]|\d{2}|\)$/iu;
// "Declaration on Open Science": no person's name has these words in lower case
const GROUP_LINK = /\s(?:of|on|for|the|and|in)\s/;

const SUFFIX = "Jr\\.?|Sr\\.?|2nd|3rd|4th|II|III|IV";
const SUFFIX_LAST = new RegExp(`^(.+ .+?),? (${SUFFIX})$`, "u");
const SUFFIX_ONLY = new RegExp(`^(?:${SUFFIX})$`, "u");

/** Words that belong with the family name that follows them */
const PARTICLES = new Set(["van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "das", "du", "la", "le", "ter", "ten", "bin", "ibn", "al", "el", "st", "st."]);

/** "P", "PT" or "P.-T.", but not "FENNER". */
const isInitials = (word: string): boolean => /^\p{Lu}{1,3}$/u.test(word.replace(/[.-]/g, ""));

export const isEtAl = (name: string): boolean => /^et\.? al\.?$/i.test(name.trim());

/** A name as written, in parts. "Ludwig van Beethoven" is van Beethoven, Ludwig. */
export function splitName(name: string): NameParts {
  let rest = name.trim().replace(/\s+/g, " ");
  if (GROUP_WORDS.test(rest) || GROUP_LINK.test(rest)) return { family: rest, given: "" };
  const parts = (family: string, given: string, suffix = ""): NameParts => ({ family, given, ...(suffix ? { suffix } : {}) });

  let suffix = "";
  const jr = rest.match(SUFFIX_LAST);
  if (jr) [, rest, suffix] = jr;
  if (rest.includes(",")) {
    const [family, ...others] = rest.split(",").map(s => s.trim()).filter(Boolean);
    // BibTeX's order: "Jack, Jr., Clifford"
    if (others.length > 1 && SUFFIX_ONLY.test(others[0])) suffix = others.shift()!;
    return parts(family ?? "", others.join(" "), suffix);
  }
  const words = rest.split(" ");
  if (words.length === 1) return parts(rest, "");
  // "Groth P" is family name first; in "J. K. LEE" the initials already came first
  if (isInitials(words[words.length - 1]) && !isInitials(words[0])) return parts(words.slice(0, -1).join(" "), words[words.length - 1], suffix);
  let start = words.length - 1;
  while (start > 1 && PARTICLES.has(words[start - 1].toLowerCase())) start--;
  return parts(words.slice(start).join(" "), words.slice(0, start).join(" "), suffix);
}

/** "Haak, Laurel L." or "Jack, Clifford, Jr.": the order RIS asks for. */
export function surnameFirst(name: string): string {
  const { family, given, suffix } = splitName(name);
  return [family, given, suffix].filter(Boolean).join(", ");
}

/**
 * "Jack, Jr., Clifford": the order BibTeX asks for. A group is braced: BibTeX
 * would otherwise split its name into first and last names, and into two
 * authors at any "and". `escape` makes the text safe for LaTeX.
 */
export function bibtexName(name: string, escape: (text: string) => string): string {
  if (isEtAl(name)) return "others"; // BibTeX's own word for "et al."
  const { family, given, suffix } = splitName(name);
  if (!given) return /[\s,]/.test(family) ? `{${escape(family)}}` : escape(family);
  return [family, suffix, given].filter((p): p is string => Boolean(p)).map(escape).join(", ");
}

/**
 * "Haak, Laurel L." as "Laurel L. Haak", for reading. A name whose family name
 * could not be told apart again ("García Lorca, Federico") stays as it is.
 */
export function givenFirst(name: string): string {
  const { family, given, suffix } = splitName(name);
  if (!name.includes(",") || !given) return name.trim();
  const turned = [given, family, suffix].filter(Boolean).join(" ");
  return splitName(turned).family === family ? turned : surnameFirst(name);
}
