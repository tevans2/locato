import { createFrameLoop, prefersStillness } from "../map/frameLoop";
import type { GameSign } from "./signs";

/**
 * The flags on the games shelf. One hidden WebGL canvas draws them all and the shelf copies the
 * result onto its own. A flag hangs still until it is pointed at, so nothing is drawn while
 * nothing moves. Without WebGL the links are still there, without their flags.
 */
const VERTEX = `#version 300 es
in vec2 g; uniform vec4 R; uniform vec2 V; uniform float T, P; out vec2 uv; out float s;
void main() {
  uv = g; float x = g.x; float hold = x * (1.75 - .75 * x); float X = x * R.z / R.w;
  float a = 3.7 * X + .55 * g.y - T * 3.1 + P; float b = 7.1 * X + .3 * g.y - T * 4.6 + P * 1.6;
  float z = hold * (.8 * sin(a) + .16 * sin(b)); s = hold * (.8 * cos(a) + .3 * cos(b));
  vec2 p = vec2(x * R.z * .975 - abs(z) * R.w * .02 * x, g.y * R.w + z * R.w * .062 + x * R.w * .035);
  vec2 q = (R.xy + p) / V * 2. - 1.; gl_Position = vec4(q.x, -q.y, 0., 1.);
}`;
const FRAGMENT = `#version 300 es
precision highp float; in vec2 uv; in float s; uniform sampler2D A; out vec4 o;
void main() {
  vec4 c = texture(A, uv); float d = smoothstep(.05, 1., -s); float l = smoothstep(.1, 1., s);
  c.rgb *= mix(vec3(1.), vec3(.77, .82, .84), d); o = vec4(mix(c.rgb, vec3(c.a), l * .1), c.a);
}`;
const COLUMNS = 48;
const ROWS = 10;
const PRINT_WIDTH = 720;
/** The same crisp edge as the site's plates, so a white flag stands out on a pale page. */
const HEM = 9;
const UNIFORMS = ["R", "V", "T", "P"] as const;

interface Loom {
  readonly canvas: HTMLCanvasElement;
  readonly gl: WebGL2RenderingContext;
  readonly uniforms: Readonly<Record<(typeof UNIFORMS)[number], WebGLUniformLocation | null>>;
  readonly vertices: number;
  readonly prints: Map<string, WebGLTexture>;
}

function createLoom(): Loom | null {
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { alpha: true, antialias: true, premultipliedAlpha: true });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "g");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  const mesh: number[] = [];
  for (let i = 0; i < COLUMNS; i += 1) {
    for (let j = 0; j < ROWS; j += 1) {
      const [x0, y0, x1, y1] = [i / COLUMNS, j / ROWS, (i + 1) / COLUMNS, (j + 1) / ROWS];
      mesh.push(x0, y0, x1, y0, x0, y1, x1, y0, x1, y1, x0, y1);
    }
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(mesh), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  const [R, V, T, P] = UNIFORMS.map((name) => gl.getUniformLocation(program, name)) as [WebGLUniformLocation | null, WebGLUniformLocation | null, WebGLUniformLocation | null, WebGLUniformLocation | null];
  return { canvas, gl, uniforms: { R, V, T, P }, vertices: mesh.length / 2, prints: new Map() };
}

interface Flag {
  readonly cloth: HTMLElement;
  readonly sign: GameSign;
  readonly phase: number;
  lifted: boolean;
  /** 0 hanging still, 1 flying. */
  wind: number;
  time: number;
}

export interface FlagShelf {
  readonly add: (cloth: HTMLElement, sign: GameSign) => { readonly lift: (up: boolean) => void };
  readonly destroy: () => void;
}

export function createFlagShelf(host: HTMLElement, canvas: HTMLCanvasElement): FlagShelf {
  const loom = createLoom();
  const ctx = canvas.getContext("2d");
  if (!loom || !ctx) return { add: () => ({ lift: () => undefined }), destroy: () => undefined };
  const { gl, uniforms, prints } = loom;
  const flags: Flag[] = [];
  let seen = true;
  let gone = false;

  /** What is printed on a flag, drawn once and kept. */
  function print(sign: GameSign): WebGLTexture {
    const ready = prints.get(sign.key);
    if (ready) return ready;
    const paper = document.createElement("canvas");
    paper.width = PRINT_WIDTH;
    paper.height = Math.round(PRINT_WIDTH / sign.ratio);
    const pen = paper.getContext("2d")!;
    pen.fillStyle = "#fff";
    pen.fillRect(0, 0, paper.width, paper.height);
    const texture = gl.createTexture();
    const upload = (): void => {
      if (gone) return;
      pen.strokeStyle = "#0d2b33";
      pen.lineWidth = HEM * 2;
      pen.strokeRect(0, 0, paper.width, paper.height);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, paper);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    };
    prints.set(sign.key, texture);
    const later = sign.draw(pen, paper.width, paper.height);
    upload();
    // A picture that never arrives leaves a plain white flag.
    void later?.then(() => { upload(); loop.wake(); }, () => undefined);
    return texture;
  }

  const loop = createFrameLoop((seconds) => {
    if (!seen) return false;
    const box = host.getBoundingClientRect();
    if (!box.width || !box.height) return false;
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(box.width * density);
    const height = Math.round(box.height * density);
    for (const surface of [loom.canvas, canvas]) {
      if (surface.width === width && surface.height === height) continue;
      surface.width = width;
      surface.height = height;
    }
    gl.viewport(0, 0, width, height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(uniforms.V, box.width, box.height);
    const still = prefersStillness();
    let moving = false;
    for (const flag of flags) {
      if (still) flag.wind = 0;
      else flag.wind += ((flag.lifted ? 1 : 0) - flag.wind) * (1 - Math.exp(-seconds * (flag.lifted ? 7 : 1.9)));
      flag.time += seconds * flag.wind;
      if (flag.wind > 0.006) moving = true;
      const place = flag.cloth.getBoundingClientRect();
      gl.bindTexture(gl.TEXTURE_2D, print(flag.sign));
      gl.uniform4f(uniforms.R, place.left - box.left, place.top - box.top, place.height * flag.sign.ratio, place.height);
      gl.uniform1f(uniforms.T, flag.time);
      gl.uniform1f(uniforms.P, flag.phase);
      gl.drawArrays(gl.TRIANGLES, 0, loom.vertices);
    }
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(loom.canvas, 0, 0);
    return moving;
  });

  const visible = new IntersectionObserver(([entry]) => {
    seen = entry?.isIntersecting ?? true;
    if (seen) loop.wake();
  }, { rootMargin: "120px" });
  visible.observe(host);
  const resized = new ResizeObserver(() => loop.wake());
  resized.observe(host);
  // Signs with words on them are printed again in the right face.
  void document.fonts?.load('600 40px "Familjen Grotesk"').then(() => {
    prints.clear();
    loop.wake();
  });

  return {
    add(cloth, sign) {
      // They start with some wind left, so the shelf settles as it appears.
      const flag: Flag = { cloth, sign, phase: (flags.length * 2.2) % 6.28, lifted: false, wind: 0.9, time: 0 };
      flags.push(flag);
      loop.wake();
      return { lift(up) { flag.lifted = up; loop.wake(); } };
    },
    destroy() {
      gone = true;
      loop.stop();
      visible.disconnect();
      resized.disconnect();
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
