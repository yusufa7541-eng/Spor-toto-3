import { PackedBlock, PickOption } from '../types/toto';

const ORDER: PickOption[] = ['1', 'X', '2'];

function packOnce(uniqueCols: PickOption[][], order: number[]): PackedBlock[] {
  let blocks: Set<PickOption>[][] = uniqueCols.map((c) => c.map((v) => new Set([v])));

  const sig = (b: Set<PickOption>[], skipIdx: number) =>
    b
      .map((s, i) => (i === skipIdx ? '*' : Array.from(s).sort().join('')))
      .join('|');

  let changed = true;
  while (changed) {
    changed = false;
    for (const i of order) {
      const groups = new Map<string, Set<PickOption>[][]>();
      for (const b of blocks) {
        const k = sig(b, i);
        const list = groups.get(k);
        if (list) list.push(b);
        else groups.set(k, [b]);
      }

      const next: Set<PickOption>[][] = [];
      for (const g of groups.values()) {
        if (g.length === 1) {
          next.push(g[0]);
          continue;
        }
        const merged = g[0].map((s) => new Set(s));
        const rest: Set<PickOption>[][] = [];
        for (let idx = 1; idx < g.length; idx++) {
          const b = g[idx];
          const overlap = Array.from(b[i]).some((v) => merged[i].has(v));
          if (overlap) {
            rest.push(b);
          } else {
            b[i].forEach((v) => merged[i].add(v));
            changed = true;
          }
        }
        next.push(merged, ...rest);
      }
      blocks = next;
    }
  }

  return blocks.map((b) => {
    const picks = b.map((s) => ORDER.filter((o) => s.has(o)));
    const columnCount = picks.reduce((acc, arr) => acc * arr.length, 1);
    return { picks, columnCount };
  });
}

/**
 * Compresses exact 15-match columns into minimal multi-pick Spor Toto system slips
 * with zero extra columns and zero wasted cost.
 */
export function packColumns(cols: PickOption[][], tries = 60): PackedBlock[] {
  const uniq = Array.from(new Set(cols.map((c) => c.join('')))).map(
    (s) => s.split('') as PickOption[]
  );
  if (uniq.length === 0) return [];

  const n = uniq[0].length;
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };

  let best: PackedBlock[] | null = null;
  for (let t = 0; t < tries; t++) {
    const order = Array.from({ length: n }, (_, idx) => idx);
    if (t > 0) {
      for (let i = order.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    const res = packOnce(uniq, order);
    if (!best || res.length < best.length) best = res;
    if (best.length === 1) break;
  }

  return (best ?? []).sort((a, b) => b.columnCount - a.columnCount);
}
