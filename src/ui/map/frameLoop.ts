/** Runs `step(seconds)` once per frame for as long as it returns true. `wake` starts it again. */
export interface FrameLoop {
  readonly wake: () => void;
  readonly stop: () => void;
}

export function createFrameLoop(step: (seconds: number) => boolean): FrameLoop {
  let frame = 0;
  let last = 0;
  const tick = (now: number): void => {
    frame = 0;
    const seconds = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    if (step(seconds)) frame = requestAnimationFrame(tick);
  };
  return {
    wake() {
      if (frame) return;
      last = performance.now();
      frame = requestAnimationFrame(tick);
    },
    stop() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

export function prefersStillness(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
