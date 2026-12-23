import type { GameModeId } from "../../core/gameModes";
import { atlasGeometry, loadAtlasGeometry } from "../map/geometry";
import brazil from "./brazil.svg?inline";

/** What is printed on each game's flag: the kind of thing the game will ask. */
export interface GameSign {
  readonly key: GameModeId;
  /** Width over height. */
  readonly ratio: number;
  /** Prints the sign. A promise means there is more to come once a picture or the map has loaded. */
  readonly draw: (ctx: CanvasRenderingContext2D, width: number, height: number) => void | Promise<unknown>;
}

const INK = "#0d2b33";
const FACE = '"Familjen Grotesk", "Helvetica Neue", Arial, sans-serif';
type Ctx = CanvasRenderingContext2D;

function word(ctx: Ctx, w: number, h: number, text: string, most: number): void {
  let size = h * most;
  const face = (): void => { ctx.font = `600 ${size}px ${FACE}`; };
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  face();
  const wide = ctx.measureText(text).width;
  if (wide > w * 0.76) {
    size *= (w * 0.76) / wide;
    face();
  }
  ctx.fillText(text, w / 2, h / 2 + size * 0.34);
}

interface Frame {
  readonly at: (lng: number, lat: number) => readonly [number, number];
  readonly trace: (ctx: Ctx, code: string) => void;
  readonly middle: (code: string) => readonly [number, number];
}

/** Fits countries into a box and hands back what is needed to draw them. */
function frame(codes: readonly string[], w: number, h: number, pad: number): Frame {
  const geometry = atlasGeometry()!;
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const code of codes) {
    const [west, south, east, north] = geometry.byCode.get(code)!.box;
    [x0, y0, x1, y1] = [Math.min(x0, west), Math.min(y0, south), Math.max(x1, east), Math.max(y1, north)];
  }
  const squash = Math.cos((((y0 + y1) / 2) * Math.PI) / 180);
  const scale = Math.min((w - pad * 2) / ((x1 - x0) * squash), (h - pad * 2) / (y1 - y0));
  const ox = w / 2 - ((x0 + x1) / 2) * squash * scale;
  const oy = h / 2 + ((y0 + y1) / 2) * scale;
  const at = (lng: number, lat: number): readonly [number, number] => [ox + lng * squash * scale, oy - lat * scale];
  return {
    at,
    middle: (code) => at(...geometry.byCode.get(code)!.at),
    trace(ctx, code) {
      const { landmasses, box } = geometry.byCode.get(code)!;
      ctx.beginPath();
      for (const part of landmasses) {
        // Only what lies close to home: Portugal without the Azores.
        if (part.box[0] < box[0] - 0.01 || part.box[2] > box[2] + 0.01 || part.box[1] < box[1] - 0.01 || part.box[3] > box[3] + 0.01) continue;
        for (let i = 0; i < part.outer.length; i += 2) {
          const [x, y] = at(part.outer[i]!, part.outer[i + 1]!);
          if (i) ctx.lineTo(x, y);
          else ctx.moveTo(x, y);
        }
        ctx.closePath();
      }
    },
  };
}

function sign(key: GameModeId, draw: (ctx: Ctx, w: number, h: number) => void): GameSign {
  return {
    key,
    ratio: 1.5,
    draw(ctx, w, h) {
      ctx.save();
      ctx.fillStyle = ctx.strokeStyle = INK;
      ctx.lineJoin = ctx.lineCap = "round";
      draw(ctx, w, h);
      ctx.restore();
    },
  };
}
/** A sign with countries on it, which waits for the map's shapes. */
function mapSign(key: GameModeId, draw: (ctx: Ctx, w: number, h: number) => void): GameSign {
  const ready = sign(key, draw);
  return { ...ready, draw: (ctx, w, h) => (atlasGeometry() ? ready.draw(ctx, w, h) : loadAtlasGeometry().then(() => ready.draw(ctx, w, h))) };
}

const dot = (ctx: Ctx, x: number, y: number, r: number): void => {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, 7);
  ctx.fill();
};
const path = (ctx: Ctx, points: readonly (readonly [number, number])[]): void => {
  ctx.beginPath();
  points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
};
const dotted = (ctx: Ctx, h: number, points: readonly (readonly [number, number])[]): void => {
  ctx.lineWidth = h * 0.02;
  ctx.setLineDash([h * 0.001, h * 0.045]);
  path(ctx, points);
  ctx.stroke();
  ctx.setLineDash([]);
};

export const GAME_SIGNS: Readonly<Record<GameModeId, GameSign>> = {
  flags: {
    key: "flags",
    ratio: 1.4286,
    draw(ctx, w, h) {
      const image = new Image();
      image.src = brazil;
      return image.decode().then(() => ctx.drawImage(image, 0, 0, w, h));
    },
  },
  // The South African flag with only its green and gold in.
  "flag-colors": sign("flag-colors", (ctx, w, h) => {
    const band = h / 5;
    ctx.fillStyle = "#007749";
    path(ctx, [[0, 0], [band * 0.6, 0], [h * 0.75, h / 2 - band / 2], [w, h / 2 - band / 2], [w, h / 2 + band / 2], [h * 0.75, h / 2 + band / 2], [band * 0.6, h], [0, h], [0, h * 0.86], [h * 0.54, h / 2], [0, h * 0.14]]);
    ctx.fill();
    ctx.fillStyle = "#ffb81c";
    path(ctx, [[0, h * 0.14], [h * 0.54, h / 2], [0, h * 0.86], [0, h * 0.77], [h * 0.405, h / 2], [0, h * 0.23]]);
    ctx.fill();
  }),
  shapes: mapSign("shapes", (ctx, w, h) => {
    frame(["IT"], w, h, h * 0.16).trace(ctx, "IT");
    ctx.fill();
  }),
  codes: sign("codes", (ctx, w, h) => word(ctx, w, h, "JP", 0.6)),
  capitals: sign("capitals", (ctx, w, h) => word(ctx, w, h, "Lima", 0.3)),
  "capital-recall": sign("capital-recall", (ctx, w, h) => {
    word(ctx, w, h, "Peru", 0.3);
    dotted(ctx, h, [[w * 0.3, h * 0.72], [w * 0.7, h * 0.72]]);
  }),
  "name-all": sign("name-all", (ctx, w, h) => word(ctx, w, h, "196", 0.6)),
  "click-country": mapSign("click-country", (ctx, w, h) => {
    const around = ["NG", "TD", "CF", "GA", "CG", "CM"];
    const map = frame(around, w, h, h * 0.04);
    ctx.lineWidth = h * 0.012;
    for (const code of around) {
      map.trace(ctx, code);
      ctx.stroke();
    }
    ctx.translate(...map.at(12.6, 5.4));
    ctx.scale(h * 0.013, h * 0.013);
    path(ctx, [[0, 0], [0, 26], [6.5, 20], [11, 30], [15.5, 28], [11, 18.4], [19.5, 18]]);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = "#fff";
    ctx.stroke();
  }),
  "spot-country": mapSign("spot-country", (ctx, w, h) => {
    const map = frame(["PT", "ES", "FR"], w, h, h * 0.06);
    ctx.lineWidth = h * 0.012;
    for (const code of ["FR", "ES"]) {
      map.trace(ctx, code);
      ctx.stroke();
    }
    map.trace(ctx, "PT");
    ctx.fill();
  }),
  puzzle: mapSign("puzzle", (ctx, w, h) => {
    const map = frame(["AR", "CL", "UY", "PY", "BO"], w, h * 1.15, h * 0.06);
    ctx.save();
    ctx.translate(-w * 0.06, -h * 0.05);
    ctx.lineWidth = h * 0.014;
    ctx.strokeStyle = "#fff";
    for (const code of ["AR", "CL", "BO", "UY"]) {
      map.trace(ctx, code);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    ctx.translate(w * 0.13, -h * 0.02);
    ctx.rotate(0.06);
    map.trace(ctx, "PY");
    ctx.fill();
  }),
  "map-tap": sign("map-tap", (ctx, w, h) => {
    const x = w / 2;
    const r = h * 0.16;
    const y = h * 0.36;
    ctx.beginPath();
    ctx.ellipse(x, h * 0.78, h * 0.17, h * 0.05, 0, 0, 7);
    ctx.lineWidth = h * 0.014;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, h * 0.78);
    ctx.bezierCurveTo(x - r * 0.4, h * 0.62, x - r, h * 0.5, x - r, y);
    ctx.arc(x, y, r, Math.PI, 0);
    ctx.bezierCurveTo(x + r, h * 0.5, x + r * 0.4, h * 0.62, x, h * 0.78);
    ctx.fill();
    ctx.fillStyle = "#fff";
    dot(ctx, x, y, r * 0.4);
  }),
  overland: mapSign("overland", (ctx, w, h) => {
    const way = ["PT", "ES", "FR", "DE", "PL"];
    const map = frame(way, w, h, h * 0.03);
    ctx.lineWidth = h * 0.011;
    for (const code of ["ES", "FR", "DE"]) {
      map.trace(ctx, code);
      ctx.stroke();
    }
    for (const code of ["PT", "PL"]) {
      map.trace(ctx, code);
      ctx.fill();
    }
    dotted(ctx, h, way.map(map.middle));
  }),
  mystery: sign("mystery", (ctx, w, h) => word(ctx, w, h, "?", 0.6)),
  worldsplit: mapSign("worldsplit", (ctx, w, h) => {
    frame(["AU"], w, h, h * 0.14).trace(ctx, "AU");
    ctx.fill();
    for (const [width, colour] of [[0.05, "#fff"], [0.014, INK]] as const) {
      ctx.lineWidth = h * width;
      ctx.strokeStyle = colour;
      path(ctx, [[w * 0.7, -h * 0.05], [w * 0.42, h * 1.05]]);
      ctx.stroke();
    }
  }),
  flyover: sign("flyover", (ctx, w, h) => {
    ctx.translate(w * 0.56, h * 0.42);
    ctx.rotate(0.85);
    ctx.scale(h * 0.0125, h * 0.0125);
    ctx.beginPath();
    ctx.moveTo(0, -28);
    ctx.bezierCurveTo(3.4, -25, 3.6, -20, 3.6, -9);
    for (const [x, y] of [[27, 7], [27, 12], [3.6, 5], [2.8, 18], [9, 23], [9, 26.5], [0, 24], [-9, 26.5], [-9, 23], [-2.8, 18], [-3.6, 5], [-27, 12], [-27, 7], [-3.6, -9]] as const) ctx.lineTo(x, y);
    ctx.bezierCurveTo(-3.6, -20, -3.4, -25, 0, -28);
    ctx.fill();
    ctx.setLineDash([0.1, 5]);
    ctx.lineWidth = 2;
    path(ctx, [[0, 32], [0, 62]]);
    ctx.stroke();
  }),
  geoguessr: sign("geoguessr", (ctx, w, h) => {
    const horizon = h * 0.4;
    ctx.fillRect(0, horizon, w, h * 0.012);
    path(ctx, [[w * 0.47, horizon], [w * 0.53, horizon], [w * 0.8, h], [w * 0.2, h]]);
    ctx.fill();
    ctx.fillStyle = "#fff";
    for (const [top, bottom, wide] of [[0.46, 0.51, 0.006], [0.57, 0.66, 0.01], [0.76, 0.93, 0.018]] as const) {
      path(ctx, [[w * (0.5 - wide * 0.6), h * top], [w * (0.5 + wide * 0.6), h * top], [w * (0.5 + wide), h * bottom], [w * (0.5 - wide), h * bottom]]);
      ctx.fill();
    }
    ctx.fillStyle = INK;
    ctx.fillRect(w * 0.74, h * 0.2, h * 0.016, h * 0.34);
    path(ctx, [[w * 0.68, h * 0.17], [w * 0.83, h * 0.17], [w * 0.86, h * 0.215], [w * 0.83, h * 0.26], [w * 0.68, h * 0.26]]);
    ctx.fill();
  }),
  "streetview-country": sign("streetview-country", (ctx, w, h) => {
    ctx.lineWidth = h * 0.014;
    const [wide, high, top] = [w * 0.225, h * 0.44, h * 0.28];
    const view = (index: number, draw: (left: number) => void): void => {
      const left = w * 0.13 + index * w * 0.255;
      ctx.strokeRect(left, top, wide, high);
      ctx.save();
      ctx.beginPath();
      ctx.rect(left, top, wide, high);
      ctx.clip();
      draw(left);
      ctx.restore();
    };
    view(0, (left) => {
      path(ctx, [[left, top + high], [left + wide * 0.45, top + high * 0.35], [left + wide * 0.7, top + high * 0.68], [left + wide * 0.82, top + high * 0.55], [left + wide * 1.2, top + high]]);
      ctx.fill();
    });
    view(1, (left) => {
      ctx.fillRect(left, top + high * 0.55, wide * 0.32, high);
      ctx.fillRect(left + wide * 0.36, top + high * 0.28, wide * 0.26, high);
      ctx.fillRect(left + wide * 0.66, top + high * 0.45, wide * 0.4, high);
    });
    view(2, (left) => {
      ctx.fillRect(left, top + high * 0.7, wide, high);
      dot(ctx, left + wide * 0.62, top + high * 0.36, high * 0.13);
    });
  }),
};
