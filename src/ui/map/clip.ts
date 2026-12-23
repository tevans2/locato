/** Flat coordinate lists: [x, y, x, y, …]. */
export type FlatLine = ArrayLike<number>;

/** The part of a ring between two vertical lines. Used to cut land at the map's edge. */
export function clipRing(points: FlatLine, left: number, right: number): number[] {
  const side = (ring: FlatLine, at: number, keepRight: boolean): number[] => {
    const out: number[] = [];
    const count = ring.length;
    if (count === 0) return out;
    let ax = ring[count - 2]!;
    let ay = ring[count - 1]!;
    let aInside = keepRight ? ax >= at : ax <= at;
    for (let i = 0; i < count; i += 2) {
      const bx = ring[i]!;
      const by = ring[i + 1]!;
      const bInside = keepRight ? bx >= at : bx <= at;
      if (aInside !== bInside) out.push(at, ay + ((by - ay) * (at - ax)) / (bx - ax));
      if (bInside) out.push(bx, by);
      ax = bx;
      ay = by;
      aInside = bInside;
    }
    return out;
  };
  return side(side(points, left, true), right, false);
}

/** Cuts a line into the runs that lie between two vertical lines. */
export function clipLine(points: FlatLine, left: number, right: number): number[][] {
  const runs: number[][] = [];
  let run: number[] | null = null;
  for (let i = 2; i < points.length; i += 2) {
    const ax = points[i - 2]!;
    const ay = points[i - 1]!;
    const bx = points[i]!;
    const by = points[i + 1]!;
    if ((ax < left && bx < left) || (ax > right && bx > right)) {
      run = null;
      continue;
    }
    const yAt = (x: number): number => ay + ((by - ay) * (x - ax)) / (bx - ax);
    const startEdge = ax < left ? left : ax > right ? right : null;
    const endEdge = bx < left ? left : bx > right ? right : null;
    if (!run || startEdge !== null) {
      run = startEdge === null ? [ax, ay] : [startEdge, yAt(startEdge)];
      runs.push(run);
    }
    if (endEdge === null) run.push(bx, by);
    else {
      run.push(endEdge, yAt(endEdge));
      run = null;
    }
  }
  return runs;
}
