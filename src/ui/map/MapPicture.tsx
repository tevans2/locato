import { useEffect, useRef } from "react";
import { createWorldMap, type WorldMap } from "./worldMap";
import type { WorldCanvas } from "./worldCanvas";

export interface MapPictureProps {
  readonly label: string;
  readonly className?: string;
  /** Says what is on the map. Runs once the shapes are here, and again when `deps` change. */
  readonly show: (map: WorldCanvas, first: boolean) => void;
  readonly deps: readonly unknown[];
  readonly onPick?: (code: string) => void;
  readonly nameOf?: (code: string) => string | null;
}

/** The world map as a picture on a page: it doesn't move, but countries can be named and opened. */
export function MapPicture({ label, className, show, deps, onPick, nameOf }: MapPictureProps) {
  const host = useRef<HTMLDivElement>(null);
  const world = useRef<WorldMap | null>(null);
  const latest = useRef({ onPick, nameOf });
  latest.current = { onPick, nameOf };
  const drawn = useRef(false);

  useEffect(() => {
    const picture = createWorldMap({
      label,
      still: true,
      ...(onPick ? { onPick: (code) => latest.current.onPick?.(code) } : {}),
      ...(nameOf ? { nameOf: (code) => latest.current.nameOf?.(code) ?? null } : {}),
    });
    world.current = picture;
    drawn.current = false;
    host.current?.replaceChildren(picture.element);
    return () => {
      picture.destroy();
      world.current = null;
    };
  }, []);
  useEffect(() => world.current?.setLabel(label), [label]);
  useEffect(() => {
    const map = world.current?.map;
    if (!map) return;
    map.whenReady(() => {
      if (world.current?.map !== map) return;
      show(map, !drawn.current);
      drawn.current = true;
    });
  }, deps);

  return <div className={className} ref={host} />;
}
