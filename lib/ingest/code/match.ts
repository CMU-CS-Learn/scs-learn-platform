// Matching code that belongs to the same assignment across links: a starter
// repo on GitHub, a grader in a Drive folder and the handout on the course
// site all name the assignment the same way ("Individual Assignment 4",
// "i4", "assignments/i4"; "Hw6 - Battleship", "hw6_battleship_tests.py").
// Pure functions; the import decides what to do with a match.

/** Words after an assignment id that say nothing about which assignment it is. */
const FILLER = new Set(
  "the a an and of for to in on part programming program prog starter code files file handout writeup template tests test grader autograder solution solutions py zip tar gz ipynb md pdf".split(" ")
);

type KeyRule = { pattern: RegExp; prefix: string };

/**
 * Assignment ids, most specific first. "Individual Assignment 4" must be read
 * before the generic "Assignment 4" rule sees it.
 */
const RULES: KeyRule[] = [
  { pattern: /\b(?:individual\s+assignment|ia)\s*#?\s*0*(\d+)\b/g, prefix: "i" },
  { pattern: /\bi0*(\d+)\b/g, prefix: "i" },
  { pattern: /\b(?:homework|hw)\s*#?\s*0*(\d+)\b/g, prefix: "hw" },
  { pattern: /\blab\s*#?\s*0*(\d+)\b/g, prefix: "lab" },
  { pattern: /\b(?:project|proj)\s*#?\s*0*(\d+)\b/g, prefix: "project" },
  { pattern: /\b(?:checkpoint|check)\s*#?\s*0*(\d+)\b/g, prefix: "check" },
  { pattern: /\b(?:problem\s+set|pset|ps)\s*#?\s*0*(\d+)\b/g, prefix: "ps" },
  { pattern: /\b(?:assignment|asgn)\s*#?\s*0*(\d+)\b/g, prefix: "a" },
];

/** Lowercase, with separators (_ - . : / parentheses) as spaces so word boundaries work. */
function normalize(text: string): string {
  return text.toLowerCase().replace(/[_\-.:/\\()[\],#]+/g, " ").replace(/\s+/g, " ").trim();
}

/**
 * The assignment ids a title or file name carries. `base` are bare ids
 * ("hw6", "i4"); `specific` add the first meaningful word after the id
 * ("hw6:battleship"), which tells apart several assignments sharing a number.
 */
export function assignmentKeys(text: string): { base: string[]; specific: string[] } {
  let rest = normalize(text);
  const base = new Set<string>();
  const specific = new Set<string>();
  for (const rule of RULES) {
    rest = rest.replace(rule.pattern, (match, n: string, offset: number, whole: string) => {
      const key = `${rule.prefix}${Number(n)}`;
      base.add(key);
      const after = whole.slice(offset + match.length).split(" ").filter(Boolean);
      const word = after.find((w) => !FILLER.has(w) && !/^\d+$/.test(w));
      // Only the word right after the id (skipping filler) - not something three words on.
      if (word && after.indexOf(word) <= 2 && /^[a-z]{3,}$/.test(word)) specific.add(`${key}:${word}`);
      // Blank the match so a later, more generic rule doesn't read it again.
      return " ".repeat(match.length);
    });
  }
  return { base: [...base], specific: [...specific] };
}

export type MatchCandidate = { id: string; texts: string[] };

/**
 * The one candidate that names the same assignment as `texts`, or null when
 * none or several do. Specific ids ("hw6:battleship") decide first; bare ids
 * ("hw6") only when exactly one candidate shares them.
 */
export function matchByName(texts: string[], candidates: MatchCandidate[]): { id: string; key: string } | null {
  const mine = texts.map(assignmentKeys);
  const myBase = new Set(mine.flatMap((k) => k.base));
  const mySpecific = new Set(mine.flatMap((k) => k.specific));
  if (myBase.size === 0) return null;

  const scored = candidates.map((c) => {
    const keys = c.texts.map(assignmentKeys);
    return {
      id: c.id,
      specific: keys.flatMap((k) => k.specific).find((k) => mySpecific.has(k)),
      base: keys.flatMap((k) => k.base).find((k) => myBase.has(k)),
      hasSpecific: keys.some((k) => k.specific.length > 0),
    };
  });
  const bySpecific = scored.filter((s) => s.specific);
  if (bySpecific.length === 1) return { id: bySpecific[0]!.id, key: bySpecific[0]!.specific! };
  if (bySpecific.length > 1) return null;

  const byBase = scored.filter((s) => s.base);
  if (byBase.length === 1) return { id: byBase[0]!.id, key: byBase[0]!.base! };
  // "hw6_tests.py" vs five "Hw6 - <name>" lessons: ambiguous, unless only one of them is plain "Hw6".
  const plain = byBase.filter((s) => !s.hasSpecific);
  if (byBase.length > 1 && mySpecific.size === 0 && plain.length === 1) return { id: plain[0]!.id, key: plain[0]!.base! };
  return null;
}

/** Minimal union-find over string ids: which found bundles, lessons and assignments are one assignment. */
export class Groups {
  private parent = new Map<string, string>();

  find(x: string): string {
    if (!this.parent.has(x)) this.parent.set(x, x);
    let root = x;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    // Path compression.
    let node = x;
    while (this.parent.get(node) !== root) {
      const next = this.parent.get(node)!;
      this.parent.set(node, root);
      node = next;
    }
    return root;
  }

  union(a: string, b: string): void {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(rb, ra);
  }

  /** Each group's members, for groups containing at least one id that `keep` accepts. */
  components(keep: (id: string) => boolean): string[][] {
    const byRoot = new Map<string, string[]>();
    for (const id of this.parent.keys()) {
      const root = this.find(id);
      byRoot.set(root, [...(byRoot.get(root) ?? []), id]);
    }
    return [...byRoot.values()].filter((members) => members.some(keep));
  }
}
