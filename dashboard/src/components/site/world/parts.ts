// The parts of the machine: number wheels, side plates, the limit bar, its case
// and the studio it stands in. Sizes are in wheel radii (a wheel is 1 high from
// its axle). machine.ts puts them together and moves them.

import * as THREE from "three";

export const CELL = (Math.PI * 2) / 10; // ten digits around a wheel
export const WIDE = 0.6; // a number wheel
export const GAP = 0.05;

/** What is on each wheel, left to right: $ 0 0 . 0 0 */
export const WHEELS = [
  { kind: "sign", width: 0.5 },
  { kind: "digit", width: WIDE },
  { kind: "digit", width: WIDE },
  { kind: "dot", width: 0.2 },
  { kind: "cent", width: WIDE },
  { kind: "cent", width: WIDE },
] as const;
export type Kind = (typeof WHEELS)[number]["kind"];

export const LENGTH = WHEELS.reduce((n, w) => n + w.width + GAP, -GAP);
/** Middle of each wheel along the axle. */
export const PLACES = (() => {
  let x = -LENGTH / 2;
  return WHEELS.map((w) => {
    const at = x + w.width / 2;
    x += w.width + GAP;
    return at;
  });
})();

const SIGNAL = 0xff5a1f;

/** A dark room with a few bright cards. Metal only looks like metal when it has these to reflect. */
export function studio(renderer: THREE.WebGLRenderer) {
  const room = new THREE.Scene();
  room.background = new THREE.Color().setRGB(0.03, 0.03, 0.032);
  const card = (w: number, h: number, at: [number, number, number], r: number, g: number, b: number) => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ color: new THREE.Color().setRGB(r, g, b), side: THREE.DoubleSide, toneMapped: false }),
    );
    m.position.set(...at);
    m.lookAt(0, 0, 0);
    room.add(m);
  };
  for (const x of [-3.4, -1.1, 1.2, 3.5]) card(1.7, 2.6, [x, 5.2, 3.6], 6.4, 6.3, 6.2); // a split window above
  card(1.1, 7, [-6.4, 0.6, 2.2], 3.6, 3.6, 3.7); // strip, left
  card(0.7, 7, [6.6, 0.4, 1], 4.2, 4.1, 4); // strip, right
  card(12, 0.5, [0, -3.6, 4.6], 0.8, 0.8, 0.82); // low line in front
  card(7, 2, [0, 3, -6], 1.2, 1.2, 1.25); // rim, behind
  card(11, 5, [0, 1.6, 10], 0.3, 0.3, 0.31); // faint wall behind the camera, for flat fronts
  const maker = new THREE.PMREMGenerator(renderer);
  const map = maker.fromScene(room, 0.012).texture;
  maker.dispose();
  room.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
  });
  return map;
}

function sheet(w: number, h: number) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return [c, c.getContext("2d")!] as const;
}

function texture(c: HTMLCanvasElement, colour: boolean, sharp: number) {
  const t = new THREE.CanvasTexture(c);
  if (colour) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = sharp;
  return t;
}

/** Ten faces in a 5 by 2 sheet: the paint, and how deep it is cut. */
export function faces(kind: Kind, font: string, size: number, sharp: number) {
  const light = kind === "cent"; // as on real meters, the small change has its own colour
  const [paint, p] = sheet(size * 5, size * 2);
  const [depth, d] = sheet((size * 5) / 2, size);
  p.fillStyle = light ? "#c9cace" : "#17171a";
  p.fillRect(0, 0, paint.width, paint.height);
  d.fillStyle = "#fff";
  d.fillRect(0, 0, depth.width, depth.height);
  d.scale(0.5, 0.5);
  // Fine turning marks around the wheel
  for (let i = 0; i < 260; i++) {
    const x = Math.random() * size;
    const w = 0.5 + Math.random() * 1.5;
    const a = Math.random() * (light ? 0.1 : 0.05);
    for (let c = 0; c < 5; c++) {
      p.fillStyle = i % 2 ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`;
      p.fillRect(c * size + x, 0, w, paint.height);
    }
  }
  const aspect = WHEELS.find((w) => w.kind === kind)!.width / CELL; // a face is this wide for its height
  for (let n = 0; n < 10; n++) {
    const text = kind === "sign" ? "$" : kind === "dot" ? "." : String(n);
    for (const [ctx, ink] of [
      [p, light ? "#0c0c0d" : "#f3f3f1"],
      [d, "#000"],
    ] as const) {
      ctx.save();
      ctx.beginPath();
      ctx.rect((n % 5) * size, Math.floor(n / 5) * size, size, size);
      ctx.clip();
      ctx.translate((n % 5) * size + size / 2, Math.floor(n / 5) * size + size / 2);
      ctx.font = `600 ${size}px ${font}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "alphabetic";
      const m = ctx.measureText(kind === "dot" ? "." : "0");
      const high = m.actualBoundingBoxAscent;
      const tall = (size * 0.8) / ctx.measureText("0").actualBoundingBoxAscent;
      // Same look on every wheel: the sheet is square, the face is not.
      const wide = kind === "dot" ? tall / aspect : (size * 0.8) / m.width;
      ctx.scale(wide, tall);
      ctx.fillStyle = ink;
      ctx.fillText(text, 0, kind === "dot" ? size * 0.36 : high / 2);
      ctx.restore();
    }
  }
  return { map: texture(paint, true, sharp), bump: texture(depth, false, sharp) };
}

/** The outside of a wheel: ten flat-lit faces bent round, digit n+1 above digit n. */
export function band(width: number, steps: number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const edge = 0.018;
  for (let n = 0; n < 10; n++) {
    for (let s = 0; s <= steps; s++) {
      const a = (n - 0.5 + s / steps) * CELL;
      const v = 1 - Math.floor(n / 5) / 2 - 0.5 + s / steps / 2;
      // Two rings, plus a rounded shoulder on each side that catches the light
      for (const [x, r, lean] of [
        [-width / 2, 1 - edge, -0.8],
        [-width / 2 + edge, 1, 0],
        [width / 2 - edge, 1, 0],
        [width / 2, 1 - edge, 0.8],
      ]) {
        pos.push(x, r * Math.sin(a), r * Math.cos(a));
        const k = Math.sqrt(1 - lean * lean);
        nor.push(lean, k * Math.sin(a), k * Math.cos(a));
        uv.push(((n % 5) + 0.004 + (x / width + 0.5) * 0.992) / 5, v);
      }
      if (s < steps) {
        const o = (n * (steps + 1) + s) * 4;
        for (let i = 0; i < 3; i++) idx.push(o + i, o + i + 1, o + i + 5, o + i, o + i + 5, o + i + 4);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

const along = (g: THREE.BufferGeometry) => g.rotateY(Math.PI / 2); // drawn flat, then stood on the axle

function plate(shape: THREE.Shape, depth: number, bevel = 0.012) {
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 40 });
  g.translate(0, 0, -depth / 2);
  return g;
}

/** The side of a wheel: a turned disc with spokes. Only seen when the machine comes apart. */
export function spokes() {
  const s = new THREE.Shape().absarc(0, 0, 0.965, 0, Math.PI * 2, false);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const hole = new THREE.Path();
    const open = 0.4;
    hole.absarc(0, 0, 0.8, a - open, a + open, false);
    hole.absarc(0, 0, 0.36, a + open * 0.72, a - open * 0.72, true);
    hole.closePath();
    s.holes.push(hole);
  }
  return along(plate(s, 0.03));
}

export function gear(radius: number, teeth: number, depth: number) {
  const s = new THREE.Shape();
  for (let i = 0; i < teeth; i++) {
    const a = (i / teeth) * Math.PI * 2;
    const w = (Math.PI * 2) / teeth;
    for (const [k, r] of [
      [0, radius * 0.88],
      [0.22, radius * 0.88],
      [0.36, radius],
      [0.64, radius],
      [0.78, radius * 0.88],
    ]) {
      const x = Math.cos(a + k * w) * r;
      const y = Math.sin(a + k * w) * r;
      if (i === 0 && k === 0) s.moveTo(x, y);
      else s.lineTo(x, y);
    }
  }
  s.closePath();
  s.holes.push(new THREE.Path().absarc(0, 0, 0.1, 0, Math.PI * 2, true));
  return along(plate(s, depth, 0.008));
}

/** A box with rounded edges, so it has highlights. */
export function block(w: number, h: number, d: number, r: number) {
  const s = new THREE.Shape();
  const x = w / 2 - r;
  const y = h / 2 - r;
  s.moveTo(-x, -h / 2);
  s.lineTo(x, -h / 2);
  s.absarc(x, -y, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, y);
  s.absarc(x, y, r, 0, Math.PI / 2, false);
  s.lineTo(-x, h / 2);
  s.absarc(-x, y, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, -y);
  s.absarc(-x, -y, r, Math.PI, Math.PI * 1.5, false);
  return plate(s, d - r, r / 2);
}

/** The front of the case: closed, except for one window on the number. */
export function front(w: number, h: number, window: [number, number], depth: number) {
  const s = new THREE.Shape();
  const r = 0.16;
  s.moveTo(-w / 2 + r, -h / 2);
  s.lineTo(w / 2 - r, -h / 2);
  s.absarc(w / 2 - r, -h / 2 + r, r, -Math.PI / 2, 0, false);
  s.lineTo(w / 2, h / 2 - r);
  s.absarc(w / 2 - r, h / 2 - r, r, 0, Math.PI / 2, false);
  s.lineTo(-w / 2 + r, h / 2);
  s.absarc(-w / 2 + r, h / 2 - r, r, Math.PI / 2, Math.PI, false);
  s.lineTo(-w / 2, -h / 2 + r);
  s.absarc(-w / 2 + r, -h / 2 + r, r, Math.PI, Math.PI * 1.5, false);
  const [ww, wh] = window;
  const hole = new THREE.Path();
  const q = 0.05;
  hole.moveTo(-ww / 2 + q, -wh / 2);
  hole.absarc(-ww / 2 + q, -wh / 2 + q, q, Math.PI * 1.5, Math.PI, true);
  hole.absarc(-ww / 2 + q, wh / 2 - q, q, Math.PI, Math.PI / 2, true);
  hole.absarc(ww / 2 - q, wh / 2 - q, q, Math.PI / 2, 0, true);
  hole.absarc(ww / 2 - q, -wh / 2 + q, q, 0, -Math.PI / 2, true);
  hole.closePath();
  s.holes.push(hole);
  return plate(s, depth, 0.03);
}

/** Brushed marks for flat metal, as roughness. */
export function brushed() {
  const [c, x] = sheet(512, 512);
  x.fillStyle = "#999";
  x.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 2600; i++) {
    const v = 90 + Math.random() * 130;
    x.fillStyle = `rgba(${v},${v},${v},0.22)`;
    x.fillRect(Math.random() * 512 - 100, Math.random() * 512, 60 + Math.random() * 300, 1);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function metals(env: THREE.Texture) {
  const steel = new THREE.Color().setRGB(0.56, 0.57, 0.58);
  const grain = brushed();
  return {
    steel: new THREE.MeshStandardMaterial({ color: steel, metalness: 1, roughness: 0.3, envMap: env, envMapIntensity: 1 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2c2c31, metalness: 1, roughness: 0.62, roughnessMap: grain, envMap: env, envMapIntensity: 1.1 }),
    case: new THREE.MeshStandardMaterial({ color: 0x8b8c92, metalness: 1, roughness: 0.7, roughnessMap: grain, envMap: env, envMapIntensity: 1.5 }),
    signal: new THREE.MeshPhysicalMaterial({ color: SIGNAL, metalness: 0, roughness: 0.62, clearcoat: 0.12, clearcoatRoughness: 0.4, envMap: env, envMapIntensity: 0.22 }),
    ivory: new THREE.MeshStandardMaterial({ color: 0xededef, metalness: 0, roughness: 0.35, envMap: env, envMapIntensity: 0.6 }),
    ghost: new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0, roughness: 0.2, transparent: true, opacity: 0.16, depthWrite: false, envMap: env, envMapIntensity: 0.5 }),
  };
}

/** One token: a thin turned disc with a raised rim. */
export function disc(radius: number, height: number) {
  const b = height * 0.28;
  const g = new THREE.LatheGeometry(
    [
      [0, 0],
      [radius - b, 0],
      [radius, b],
      [radius, height - b],
      [radius - b, height],
      [radius * 0.82, height],
      [radius * 0.8, height * 0.8],
      [0, height * 0.8],
    ].map(([x, y]) => new THREE.Vector2(x, y)),
    56,
  );
  const flat = g.toNonIndexed();
  g.dispose();
  flat.computeVertexNormals();
  return flat;
}
