import { useMemo, useState } from "preact/hooks";
import type { NetworkLink, NetworkNode } from "../../../server/output-types";

const W = 640;
const H = 400;
const CENTER = { x: W / 2, y: H / 2 };
/** People named beside their circle without hovering: the ones sharing most */
const LABELLED = 8;

interface Placed extends NetworkNode {
  x: number;
  y: number;
  r: number;
}

/** A short name for a label: the last word of the name, which is usually the family name */
const shortName = (name: string): string => {
  const words = name.trim().split(/\s+/);
  return words.length > 1 ? words.at(-1)! : name;
};

/** Horizontal stretch of the rings, so they fill a wide chart */
const STRETCH = 1.5;

/**
 * Places the people around the seed on rings: the more works someone shares,
 * the nearer the centre. Around the ring, people who share works with each
 * other sit side by side. A last pass moves circles apart where they overlap.
 * The same data always gives the same picture.
 */
function layout(nodes: NetworkNode[], links: NetworkLink[]): Placed[] {
  const others = nodes.filter((n) => !n.seed).sort((a, b) => b.shared - a.shared);
  const most = Math.max(1, ...others.map((n) => n.shared));
  const size = (n: NetworkNode) => 4 + 8 * Math.sqrt(n.shared / most);

  // Ties between coauthors, for ordering them around the ring
  const ties = new Map<string, Map<string, number>>();
  for (const l of links) {
    if (!others.some((n) => n.orcid === l.source)) continue;
    for (const [a, b] of [[l.source, l.target], [l.target, l.source]]) {
      const m = ties.get(a) ?? new Map<string, number>();
      m.set(b, (m.get(b) ?? 0) + l.weight);
      ties.set(a, m);
    }
  }
  // Start from whoever shares most; next, whoever is most tied to the last few placed, else whoever shares most
  const order: NetworkNode[] = [];
  const left = [...others];
  while (left.length > 0) {
    const recent = order.slice(-3);
    let best = 0;
    let bestTie = 0;
    left.forEach((n, i) => {
      const tie = recent.reduce((t, r, k) => t + (ties.get(r.orcid)?.get(n.orcid) ?? 0) * (k + 1), 0);
      if (tie > bestTie) { best = i; bestTie = tie; }
    });
    order.push(left.splice(best, 1)[0]);
  }

  const placed: Placed[] = [];
  const seed = nodes.find((n) => n.seed);
  if (seed) placed.push({ ...seed, x: CENTER.x, y: CENTER.y, r: 13 });
  // Each person takes a slice of the ring as wide as their circle and label need: big circles near the centre need the most
  const ring = (n: NetworkNode) => 105 + 80 * (1 - Math.sqrt(n.shared / most));
  const need = order.map((n) => (2 * size(n) + 40) / ring(n));
  const total = need.reduce((a, b) => a + b, 0) || 1;
  let turned = 0;
  order.forEach((n, i) => {
    const angle = -Math.PI / 2 + ((turned + need[i] / 2) / total) * Math.PI * 2;
    turned += need[i];
    placed.push({ ...n, x: CENTER.x + Math.cos(angle) * ring(n) * STRETCH, y: CENTER.y + Math.sin(angle) * ring(n), r: size(n) });
  });

  for (let step = 0; step < 120; step++) {
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.max(Math.hypot(dx, dy), 0.01);
        const gap = a.r + b.r + 8 - d;
        if (gap <= 0) continue;
        const ux = dx / d;
        const uy = dy / d;
        // The seed stays put; anyone else gives way
        const share = a.seed ? 0 : b.seed ? 1 : 0.5;
        a.x -= ux * gap * share; a.y -= uy * gap * share;
        b.x += ux * gap * (1 - share); b.y += uy * gap * (1 - share);
      }
    }
    for (const p of placed) {
      p.x = Math.min(W - p.r - 2, Math.max(p.r + 2, p.x));
      p.y = Math.min(H - p.r - 2, Math.max(p.r + 2, p.y));
    }
  }
  return placed;
}

/** Where a label goes: outward from the centre, so labels point away from the crowd */
function labelPlace(p: Placed): { x: number; y: number; "text-anchor": "start" | "middle" | "end" } {
  if (p.seed) return { x: 0, y: p.r + 16, "text-anchor": "middle" };
  const dx = p.x - CENTER.x;
  const dy = p.y - CENTER.y;
  if (Math.abs(dx) < 20) return { x: 0, y: dy < 0 ? -(p.r + 5) : p.r + 13, "text-anchor": "middle" };
  return dx < 0 ? { x: -(p.r + 4), y: 4, "text-anchor": "end" } : { x: p.r + 4, y: 4, "text-anchor": "start" };
}

interface NetworkChartProps {
  nodes: NetworkNode[];
  links: NetworkLink[];
  /** Asked when a person is chosen: what to do from them */
  onSnowball?: (orcid: string) => void;
  busy?: boolean;
}

/** The seed and the people sharing most with them, as circles joined by the works they share. */
export function NetworkChart({ nodes, links, onSnowball, busy }: NetworkChartProps) {
  const placed = useMemo(() => layout(nodes, links), [nodes, links]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const byId = new Map(placed.map((p) => [p.orcid, p]));
  const seed = placed.find((p) => p.seed);
  const labelled = new Set(placed.filter((p) => !p.seed).sort((a, b) => b.shared - a.shared).slice(0, LABELLED).map((p) => p.orcid));
  const most = Math.max(1, ...links.map((l) => l.weight));
  const focus = hover ?? chosen;
  const picked = chosen ? byId.get(chosen) : null;
  const others = placed.length - 1;
  const between = links.filter((l) => l.source !== seed?.orcid).length;

  return (
    <figure class="network">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`Network of ${seed?.name ?? "the seed"} and the ${others} people sharing most works with them; ${between} links between those people. The list below gives the same people.`}
      >
        <g class="network-links">
          {links.map((l) => {
            const a = byId.get(l.source);
            const b = byId.get(l.target);
            if (!a || !b) return null;
            const lit = focus !== null && (l.source === focus || l.target === focus);
            const toSeed = a.seed || b.seed;
            return (
              <line
                key={`${l.source}-${l.target}`}
                x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                class={`${toSeed ? "link-seed" : "link-between"}${lit ? " is-lit" : ""}`}
                stroke-width={toSeed ? 1 + 2 * (l.weight / most) : 1}
              />
            );
          })}
        </g>
        <g>
          {placed.map((p) => {
            const label = p.seed || labelled.has(p.orcid) || p.orcid === focus;
            return (
              <g
                key={p.orcid}
                class={`node${p.seed ? " is-seed" : ""}${p.orcid === focus ? " is-focus" : ""}`}
                transform={`translate(${p.x} ${p.y})`}
                tabIndex={p.seed ? -1 : 0}
                role={p.seed ? undefined : "button"}
                aria-label={p.seed ? undefined : `${p.name}: ${p.shared} shared work${p.shared === 1 ? "" : "s"}`}
                onMouseEnter={() => setHover(p.orcid)}
                onMouseLeave={() => setHover(null)}
                onClick={() => !p.seed && setChosen(chosen === p.orcid ? null : p.orcid)}
                onKeyDown={(e) => {
                  if (!p.seed && (e.key === "Enter" || e.key === " ")) {
                    e.preventDefault();
                    setChosen(chosen === p.orcid ? null : p.orcid);
                  }
                }}
              >
                <title>{p.seed ? `${p.name}: the seed, ${p.shared} works checked` : `${p.name}: ${p.shared} shared work${p.shared === 1 ? "" : "s"}`}</title>
                {/* A larger, invisible circle, so a small one is easy to point at */}
                <circle class="hit" r={Math.max(p.r, 10)} />
                <circle class="dot" r={p.r} />
                {label && (
                  <text {...labelPlace(p)} class={p.seed ? "label-seed" : undefined}>
                    {p.seed ? p.name : shortName(p.name)}
                    {!p.seed && <tspan class="label-count"> {p.shared}</tspan>}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <figcaption class="network-caption">
        Circle size and nearness: works shared with {seed?.name ?? "the seed"}. A line between two people: works they share with each other as well. Choose a circle for more.
      </figcaption>
      {picked && (
        <div class="network-pick" role="status">
          <span>
            <a href={`https://orcid.org/${picked.orcid}`} target="_blank" rel="noopener noreferrer">{picked.name}</a>
            <span class="muted"> · {picked.shared} shared work{picked.shared === 1 ? "" : "s"}</span>
          </span>
          {onSnowball && (
            <button type="button" class="link-button text-link" disabled={busy} onClick={() => onSnowball(picked.orcid)}>
              Snowball from {picked.name}
            </button>
          )}
        </div>
      )}
    </figure>
  );
}
