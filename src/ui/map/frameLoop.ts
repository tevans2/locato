/** Runs `step(seconds)` once per frame for as long as it returns true. `wake` starts it again. */
export interface FrameLoop {
  readonly wake: () => void;
  readonly stop: () => void;
}

export function createFrameLoop(step: (seconds: number) => boolean): FrameLoop {
  let frame = 0;
  let last: number | null = null;
  const tick = (now: number): void => {
    frame = 0;
    // The first frame after a rest moves too, as if the loop had been running.
    const seconds = last === null ? 1 / 60 : Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    if (step(seconds)) frame ||= requestAnimationFrame(tick);
    else last = null;
  };
  return {
    wake() {
      frame ||= requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
      last = null;
    },
  };
}

export function prefersStillness(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
