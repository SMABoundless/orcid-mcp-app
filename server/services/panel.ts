// Building a review panel from a ranked list of people.
//
// The list's order says who is most expert; a panel also wants spread. People
// are taken in list order, under hard limits (at most so many from one
// institution or country, and no two who published together lately), and,
// when balance is on, someone who adds a country or a career stage the panel
// lacks may be taken ahead of a few people ranked above them. Career stage is
// read from the year of the earliest dated work on the record: a rough guide,
// and the reply says so.
import { CAREER_MID_YEARS, CAREER_SENIOR_YEARS, PANEL_ALTERNATES, PANEL_BALANCE_PLACES, PANEL_PASSED_OVER } from "../constants.js";
import type { CareerStage, PanelMember } from "../output-types.js";
import { sharedWorks, type Profile } from "./conflicts.js";
import { orcidUrl } from "./ids.js";
import { countryName } from "./screen.js";

export interface PanelInput {
  size: number;
  max_per_institution: number;
  max_per_country: number | null;
  avoid_coauthors: boolean;
  balance: boolean;
  /** Years back, from this year, in which shared works make two people coauthors */
  years: number;
}

export interface Panel {
  members: PanelMember[];
  alternates: PanelMember[];
  passed_over: PanelMember[];
  countries: { code: string; name: string; count: number }[];
  stages: { stage: CareerStage; count: number }[];
  gaps: string[];
}

export function careerStage(firstYear: number | null, thisYear: number): CareerStage | null {
  if (firstYear === null) return null;
  const span = thisYear - firstYear;
  return span >= CAREER_SENIOR_YEARS ? "senior" : span >= CAREER_MID_YEARS ? "mid" : "early";
}

type Block = "institution" | "country" | "coauthor";
const BLOCK_WORDS: Record<Block, string> = {
  institution: "at an institution already on the panel",
  country: "from a country at its limit",
  coauthor: "published with a member",
};

const STAGE_WORDS: Record<CareerStage, string> = { early: "early-career", mid: "mid-career", senior: "senior" };

/** The keys someone's current institutions are known by: identifiers and folded names */
function institutionKeys(p: Profile): string[] {
  return [...new Set(p.stints.filter(s => s.kind === "employment" && s.end === null).flatMap(s => [...s.ids, `name:${s.name}`]))];
}

interface Candidate {
  profile: Profile;
  rank: number;
  keys: string[];
  country: string | null;
  stage: CareerStage | null;
}

const member = (c: Candidate, note: string): PanelMember => ({
  orcid: c.profile.orcid,
  url: orcidUrl(c.profile.orcid),
  name: c.profile.name,
  rank: c.rank,
  organizations: c.profile.current,
  country: c.country,
  career_stage: c.stage,
  first_year: c.profile.firstYear,
  works: c.profile.works.length,
  note,
});

/** Picks a panel from profiles in list order. */
export function buildPanel(profiles: Profile[], input: PanelInput, today: Date = new Date()): Panel {
  const thisYear = today.getUTCFullYear();
  const from = thisYear - input.years;
  const candidates: Candidate[] = profiles.map((profile, i) => ({
    profile,
    rank: i + 1,
    keys: institutionKeys(profile),
    country: profile.countries[0] ?? null,
    stage: careerStage(profile.firstYear, thisYear),
  }));
  const coauthors = new Map<string, boolean>();
  const together = (a: Candidate, b: Candidate): boolean => {
    const k = [a.profile.orcid, b.profile.orcid].sort().join(" ");
    if (!coauthors.has(k)) coauthors.set(k, sharedWorks(a.profile.works, b.profile.works, from, thisYear).length > 0);
    return coauthors.get(k)!;
  };

  const chosen: Candidate[] = [];
  const notes = new Map<Candidate, string>();
  /** Why someone cannot join the panel as it stands, or null when they can */
  const blocked = (c: Candidate): { kind: Block; text: string } | null => {
    if (c.keys.length > 0) {
      const same = chosen.filter(m => m.keys.some(k => c.keys.includes(k)));
      if (same.length >= input.max_per_institution) return { kind: "institution", text: `same institution as ${same.map(m => m.profile.name).join(" and ")}` };
    }
    if (input.max_per_country !== null && c.country) {
      const same = chosen.filter(m => m.country === c.country).length;
      if (same >= input.max_per_country) return { kind: "country", text: `already ${same} from ${countryName(c.country)}` };
    }
    if (input.avoid_coauthors) {
      const partner = chosen.find(m => together(c, m));
      if (partner) return { kind: "coauthor", text: `published with ${partner.profile.name} since ${from}` };
    }
    return null;
  };
  const adds = (c: Candidate): string[] => {
    const out: string[] = [];
    if (c.country && chosen.length > 0 && !chosen.some(m => m.country === c.country)) out.push(`adds ${countryName(c.country)}`);
    if (c.stage && chosen.length > 0 && !chosen.some(m => m.stage === c.stage)) out.push(`adds ${c.stage === "early" ? "an" : "a"} ${STAGE_WORDS[c.stage]} member`);
    return out;
  };

  while (chosen.length < input.size) {
    const open = candidates.filter(c => !chosen.includes(c) && blocked(c) === null);
    if (open.length === 0) break;
    // Rank decides; balance lets someone who adds a country or a stage jump a few places for each
    const score = (c: Candidate) => -c.rank + (input.balance ? adds(c).length * PANEL_BALANCE_PLACES : 0);
    const pick = open.reduce((best, c) => (score(c) > score(best) ? c : best));
    const top = open[0];
    const why = adds(pick);
    notes.set(pick, chosen.length === 0
      ? "highest on the list"
      : pick === top
        ? why.length > 0 ? `next on the list; ${why.join(", ")}` : "next on the list who fits"
        : `${why.join(", ")}; taken ahead of ${top.profile.name} (#${top.rank})`);
    chosen.push(pick);
  }

  const last = Math.max(0, ...chosen.map(c => c.rank));
  const passed = candidates.filter(c => !chosen.includes(c) && c.rank < last);
  const alternates = candidates.filter(c => !chosen.includes(c) && blocked(c) === null).slice(0, PANEL_ALTERNATES);

  const byCountry = new Map<string, number>();
  for (const m of chosen) if (m.country) byCountry.set(m.country, (byCountry.get(m.country) ?? 0) + 1);
  const byStage = new Map<CareerStage, number>();
  for (const m of chosen) if (m.stage) byStage.set(m.stage, (byStage.get(m.stage) ?? 0) + 1);

  const gaps: string[] = [];
  if (chosen.length < input.size) {
    const reasons = new Map<Block, number>();
    for (const c of candidates.filter(c => !chosen.includes(c))) {
      const why = blocked(c);
      if (why) reasons.set(why.kind, (reasons.get(why.kind) ?? 0) + 1);
    }
    gaps.push(`Only ${chosen.length} of ${input.size} could be picked from ${candidates.length} within these limits${reasons.size > 0 ? `; of the others, ${[...reasons].map(([r, n]) => `${n} ${BLOCK_WORDS[r]}`).join(", ")}` : ""}.`);
  }
  if (chosen.length > 1 && byCountry.size === 1 && chosen.every(m => m.country)) gaps.push(`Everyone works in ${countryName([...byCountry.keys()][0])}.`);
  const noCountry = chosen.filter(m => !m.country).length;
  if (noCountry > 0) gaps.push(`${noCountry === 1 ? "One member has" : `${noCountry} members have`} no current position with a country on the record.`);
  if (chosen.length >= 3) {
    for (const stage of ["early", "senior"] as CareerStage[]) {
      if (!byStage.has(stage)) gaps.push(`No ${STAGE_WORDS[stage]} member (earliest work ${stage === "early" ? `under ${CAREER_MID_YEARS}` : `${CAREER_SENIOR_YEARS} or more`} years ago).`);
    }
  }
  const noInstitution = chosen.filter(m => m.keys.length === 0).length;
  if (noInstitution > 0) gaps.push(`${noInstitution === 1 ? "One member has" : `${noInstitution} members have`} no current employment on the record, so the institution limit could not be applied to them.`);

  return {
    members: chosen.map(c => member(c, notes.get(c)!)),
    alternates: alternates.map(c => member(c, adds(c).join(", ") || "fits beside the panel")),
    passed_over: passed.slice(0, PANEL_PASSED_OVER).map(c => member(c, blocked(c)?.text ?? "someone adding a country or career stage was taken first")),
    countries: [...byCountry].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, name: countryName(code), count })),
    stages: (["early", "mid", "senior"] as CareerStage[]).filter(s => byStage.has(s)).map(stage => ({ stage, count: byStage.get(stage)! })),
    gaps,
  };
}
