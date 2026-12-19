// The one machine behind the public pages. A single canvas stays in place while
// pages change; the camera travels. It draws only while something moves and a
// stage is in view.

import * as THREE from "three";
import { CELL, GAP, LENGTH, PLACES, WHEELS, WIDE, band, block, disc, faces, front, gear, metals, spokes, studio, type Kind } from "./parts";
import { PIECE, READS, STACKS, STACKS_Y, STACK_GAP, clamp, pose, type Pose } from "./shots";
import { meter } from "./signal";

const TURN = Math.PI * 2;
const R = 1.07; // the limit bar swings round the axle at this distance
const BAR_UP = 1.2;
const BAR_DOWN = 0.43;
const COLS = 4; // meters to each side of the middle one
const ROWS = 3;
const CALLS = 9;

const damp = (a: number, b: number, speed: number, dt: number) => b + (a - b) * Math.exp(-speed * dt);

type Wheel = { group: THREE.Group; sides: THREE.Object3D[]; digit: number; angle: number; speed: number; goal: number; pull: number; free: boolean };

export type World = {
  /** Look for stages again: the page has changed. */
  refresh(): void;
  dispose(): void;
};

export function createWorld(canvas: HTMLCanvasElement, opts: { still: boolean; font: string; ready: () => void; failed: () => void }): World {
  const { still } = opts;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.NeutralToneMapping; // keeps the orange orange
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  const sharp = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  const env = studio(renderer);
  scene.environment = env;
  const fog = new THREE.Fog(0x0c0c0d, 40, 80);
  scene.fog = fog;
  const camera = new THREE.PerspectiveCamera(28, 1, 0.05, 120);
  const key = new THREE.DirectionalLight(0xfff6ec, 2.6);
  key.position.set(-2.2, 6, 5);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(small ? 1024 : 2048);
  Object.assign(key.shadow.camera, { left: -5, right: 5, top: 4, bottom: -4, near: 0.5, far: 18 });
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.012;
  key.shadow.radius = 3;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(0xffffff, 0.7);
  rim.position.set(5, 1.5, -4);
  scene.add(rim);
  const fill = new THREE.DirectionalLight(0xffffff, 0.45);
  fill.position.set(1, 1, 8);
  scene.add(fill);

  const mat = metals(env);
  const size = small ? 512 : 768;
  const paint = Object.fromEntries(
    (["sign", "digit", "dot", "cent"] as Kind[]).map((kind) => {
      const f = faces(kind, opts.font, size, sharp);
      return [
        kind,
        new THREE.MeshPhysicalMaterial({
          map: f.map,
          bumpMap: f.bump,
          bumpScale: 3,
          metalness: kind === "cent" ? 0.85 : 0.1,
          roughness: kind === "cent" ? 0.38 : 0.46,
          clearcoat: kind === "cent" ? 0 : 0.35,
          clearcoatRoughness: 0.35,
          envMap: env,
          envMapIntensity: kind === "cent" ? 1 : 0.8,
        }),
      ];
    }),
  ) as Record<Kind, THREE.MeshPhysicalMaterial>;

  // --- the machine ---------------------------------------------------------
  const machine = new THREE.Group();
  scene.add(machine);
  const shade = <T extends THREE.Mesh>(m: T) => {
    m.castShadow = m.receiveShadow = true;
    return m;
  };
  const steps = small ? 8 : 12;
  const bands = { sign: band(0.5, steps), digit: band(WIDE, steps), dot: band(0.2, steps), cent: band(WIDE, steps) };
  const side = spokes();
  const cog = gear(0.5, 28, 0.05);
  const wheels: Wheel[] = WHEELS.map((w, i) => {
    const group = new THREE.Group();
    group.position.x = PLACES[i];
    group.add(shade(new THREE.Mesh(bands[w.kind], paint[w.kind])));
    const sides: THREE.Object3D[] = [];
    for (const d of [-1, 1]) {
      const m = shade(new THREE.Mesh(side, mat.steel));
      m.position.x = d * (w.width / 2 - 0.035);
      sides.push(m);
      group.add(m);
    }
    const g = shade(new THREE.Mesh(cog, i % 2 ? mat.dark : mat.steel));
    g.position.x = w.width / 2 + GAP * 0.4;
    group.add(g);
    machine.add(group);
    return { group, sides, digit: 0, angle: 0, speed: 0, goal: 0, pull: 0, free: false };
  });
  const axleShape = new THREE.CylinderGeometry(0.1, 0.1, 1, 32).rotateZ(Math.PI / 2);
  const axle = shade(new THREE.Mesh(axleShape, mat.steel));
  machine.add(axle);
  const cheekShape = new THREE.CylinderGeometry(0.34, 0.34, 0.16, 48).rotateZ(Math.PI / 2);
  const cheeks = [-1, 1].map((d) => {
    const m = shade(new THREE.Mesh(cheekShape, mat.dark));
    machine.add(m);
    return { m, d };
  });

  // The limit bar: two arms on the axle and a bar across the front.
  const bail = new THREE.Group();
  const barLength = LENGTH + 0.3;
  const barShape = block(barLength, 0.15, 0.13, 0.03);
  const bar = shade(new THREE.Mesh(barShape, mat.signal));
  bar.position.z = R;
  bail.add(bar);
  const armShape = block(0.07, 0.16, R, 0.02);
  const arms = [-1, 1].map((d) => {
    const m = shade(new THREE.Mesh(armShape, mat.signal));
    m.position.z = R / 2;
    bail.add(m);
    return { m, d };
  });
  const label = document.createElement("canvas");
  label.width = 2048;
  label.height = 96;
  const labelMap = new THREE.CanvasTexture(label);
  labelMap.colorSpace = THREE.SRGBColorSpace;
  labelMap.anisotropy = sharp;
  const labelShape = new THREE.PlaneGeometry(barLength - 0.08, ((barLength - 0.08) * 96) / 2048);
  const labelMat = new THREE.MeshBasicMaterial({ map: labelMap, transparent: true, depthWrite: false });
  const tag = new THREE.Mesh(labelShape, labelMat);
  tag.position.z = 0.0675;
  bar.add(tag);
  machine.add(bail);
  let written = "";
  const write = (text: string) => {
    if (text === written) return;
    written = text;
    const c = label.getContext("2d")!;
    c.clearRect(0, 0, label.width, label.height);
    c.fillStyle = "#0c0c0d";
    c.textBaseline = "middle";
    c.font = `650 62px ${opts.font}`;
    c.fillText(text, 12, 52);
    c.textAlign = "right";
    c.fillText(text, label.width - 12, 52);
    c.textAlign = "left";
    labelMap.needsUpdate = true;
  };
  let barAngle = BAR_UP;
  let barSpeed = 0;
  let shake = 0;

  // The case (Security): five slabs and a front with one window.
  const shell = new THREE.Group();
  const W = LENGTH + 0.9;
  const H = 2.5;
  const slabs = [
    { g: front(W, H, [LENGTH + 0.04, 0.66], 0.16), at: [0, 0, 1.28], from: [0, 0, 4.2] },
    { g: block(W, 0.16, 2.4, 0.05), at: [0, H / 2 - 0.08, 0], from: [0, 3.4, 0] },
    { g: block(W, 0.16, 2.4, 0.05), at: [0, -H / 2 + 0.08, 0], from: [0, -3.4, 0] },
    { g: block(0.16, H - 0.34, 2.4, 0.05), at: [-W / 2 + 0.09, 0, 0], from: [-4, 0, 0] },
    { g: block(0.16, H - 0.34, 2.4, 0.05), at: [W / 2 - 0.09, 0, 0], from: [4, 0, 0] },
  ].map((s) => {
    const m = shade(new THREE.Mesh(s.g, mat.case));
    shell.add(m);
    return { ...s, m };
  });
  const boltShape = new THREE.CylinderGeometry(0.07, 0.07, 0.06, 6).rotateX(Math.PI / 2);
  for (const x of [-1, 1])
    for (const y of [-1, 1]) {
      const b = shade(new THREE.Mesh(boltShape, mat.steel));
      b.position.set(x * (W / 2 - 0.22), y * (H / 2 - 0.22), 0.13);
      slabs[0].m.add(b);
    }
  machine.add(shell);

  // --- the crowd: the same meter, again and again --------------------------
  const crowd = new THREE.Group();
  scene.add(crowd);
  const spots: { x: number; y: number; far: number; bar: number; speed: number; seed: number }[] = [];
  for (let r = -ROWS; r <= ROWS; r++)
    for (let c = -COLS; c <= COLS; c++)
      if (r || c) spots.push({ x: c * (LENGTH + 0.75), y: r * 2.45, far: Math.hypot(c * 1.5, r), bar: BAR_UP, speed: 0, seed: Math.abs(Math.sin(r * 91.7 + c * 37.3)) });
  const rows = WHEELS.map((w) => {
    const m = new THREE.InstancedMesh(bands[w.kind], paint[w.kind], spots.length);
    m.frustumCulled = false;
    crowd.add(m);
    return m;
  });
  const barRow = new THREE.InstancedMesh(barShape, mat.signal, spots.length);
  barRow.frustumCulled = false;
  crowd.add(barRow);

  // --- calls on the rail ---------------------------------------------------
  const road = new THREE.Group();
  road.position.set(0, -1.34, 0.2);
  scene.add(road);
  const railShape = new THREE.CylinderGeometry(0.028, 0.028, 26, 12).rotateZ(Math.PI / 2);
  for (const z of [-0.13, 0.13]) {
    const m = shade(new THREE.Mesh(railShape, mat.steel));
    m.position.set(0, -0.14, z);
    road.add(m);
  }
  const callShape = new THREE.CapsuleGeometry(0.13, 0.52, 10, 28).rotateZ(Math.PI / 2);
  const calls = Array.from({ length: CALLS }, (_, i) => {
    const m = shade(new THREE.Mesh(callShape, mat.ivory));
    road.add(m);
    return { m, x: -9 + i * 1.9 };
  });
  const tallyShape = block(0.12, 0.12, 0.12, 0.02);
  const tallies = Array.from({ length: CALLS }, () => {
    const m = new THREE.Mesh(tallyShape, mat.signal);
    m.visible = false;
    road.add(m);
    return { m, age: 9 };
  });

  // --- stacks of cost ------------------------------------------------------
  const piles = new THREE.Group();
  piles.position.y = STACKS_Y;
  scene.add(piles);
  const pieceShape = disc(0.6, PIECE * 0.94);
  const pileX = (i: number) => (i - (STACKS.length - 1) / 2) * STACK_GAP;
  const stacks = STACKS.map((n, i) => {
    const m = new THREE.InstancedMesh(pieceShape, i === 2 ? mat.signal : i === 1 ? mat.ghost : mat.steel, n);
    m.castShadow = i !== 1;
    m.receiveShadow = true;
    m.frustumCulled = false;
    piles.add(m);
    return { m, n, x: pileX(i) };
  });
  const floor = shade(new THREE.Mesh(block(STACK_GAP * 4.4, 0.14, 2.4, 0.04), mat.dark));
  floor.position.y = -0.08;
  piles.add(floor);

  // --- state ---------------------------------------------------------------
  let stages: HTMLElement[] = [];
  let stage = "";
  let at: Pose | null = null;
  let lastStage: HTMLElement | null = null;
  let progress = 0;
  let width = 0;
  let height = 0;
  let frame = 0;
  let last = 0;
  let calm = 0;
  let shift = 0;
  let drawn = false;
  let gone = false;
  const mouse = { x: 0, y: 0, sx: 0, sy: 0 };
  const eye = new THREE.Vector3();
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const X = new THREE.Vector3(1, 0, 0);
  const one = new THREE.Vector3(1, 1, 1);
  const v = new THREE.Vector3();

  /** Roll every wheel to its digit. Rolling means going round at least once, like the real thing. */
  const read = (value: number, roll: boolean) => {
    const digits = value.toFixed(2).padStart(5, "0");
    WHEELS.forEach((w, i) => {
      if (w.kind === "sign" || w.kind === "dot") return;
      const n = Number(digits[i - 1]);
      const wheel = wheels[i];
      const changed = n !== wheel.digit;
      wheel.digit = n;
      if (still || !drawn) {
        wheel.angle = wheel.goal = n * CELL;
        wheel.speed = 0;
        return;
      }
      if (!changed && i === 1) return;
      // Only ever forward: next time this digit comes to the front.
      const turns = roll && i > 1 ? 1 : 0;
      let goal = Math.floor(wheel.angle / TURN) * TURN + n * CELL;
      while (goal < wheel.angle - 0.02) goal += TURN;
      wheel.goal = goal + turns * TURN;
    });
  };

  const size2 = () => {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h || (w === width && h === height)) return;
    width = w;
    height = h;
    renderer.setPixelRatio(ratio);
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
  };
  let ratio = Math.min(window.devicePixelRatio || 1, small ? 1.75 : 2);
  let slow = 0;

  /** The stage that fills most of the window right now. */
  const look = () => {
    let best: HTMLElement | null = null;
    let most = 24;
    for (const el of stages) {
      const b = el.getBoundingClientRect();
      const seen = Math.min(b.bottom, height) - Math.max(b.top, 0);
      if (seen > most) {
        most = seen;
        best = el;
      }
    }
    if (!best) return null;
    const b = best.getBoundingClientRect();
    const room = b.height - height;
    // The machine comes and goes with its section, so copy never slides across it.
    shift = b.top > 0 ? b.top : Math.min(0, b.bottom - height);
    // data-play="4": it plays by itself in 4 seconds once half of it is in view,
    // and again when the visitor comes back to it.
    const seconds = Number(best.dataset.play);
    if (played !== best) [played, playFrom] = [best, 0];
    if (seconds) {
      if (!playFrom && most > height * 0.5) playFrom = performance.now();
      const p = playFrom ? clamp((performance.now() - playFrom) / 1000 / seconds) : 0;
      return { el: best, p, playing: p > 0 && p < 1 };
    }
    return { el: best, p: room > 40 ? clamp(-b.top / room) : 0, playing: false };
  };
  let played: HTMLElement | null = null;
  let playFrom = 0;

  const place = (dt: number, now: number) => {
    const s = at!;
    // wheels
    const hidden = s.y < STACKS_Y / 2;
    machine.visible = !hidden;
    piles.visible = s.stacks > 0.001 || hidden;
    let busy = false;
    if (!hidden) {
      wheels.forEach((w, i) => {
        const kind = WHEELS[i].kind;
        const turns = kind !== "sign" && kind !== "dot";
        if (turns && s.spin > 0.02 && !still) {
          w.free = true;
          w.speed = damp(w.speed, s.spin * (2.5 + i * i * 0.9), 4, dt);
          w.angle += w.speed * dt;
          busy = true;
        } else {
          if (w.free) {
            w.free = false;
            w.goal = Math.floor(w.angle / TURN) * TURN + w.digit * CELL;
            while (w.goal < w.angle + 0.1) w.goal += TURN;
          }
          // A spring: the last wheels are lighter and settle later.
          const k = 70 - i * 5;
          w.speed += ((w.goal - w.angle) * k - w.speed * 12.5) * dt;
          w.angle += w.speed * dt;
          if (Math.abs(w.speed) > 0.004 || Math.abs(w.goal - w.angle) > 0.0006) busy = true;
          else {
            w.angle = w.goal = w.goal % TURN;
            w.speed = 0;
          }
        }
        if (grabbed !== i) w.pull = damp(w.pull, 0, 7, dt);
        if (Math.abs(w.pull) > 0.0008) busy = true;
        w.group.rotation.x = w.angle + w.pull;
        w.group.position.x = PLACES[i] * (1 + s.apart * 1.15);
      });
      const half = (LENGTH / 2) * (1 + s.apart * 1.15) + 0.12;
      axle.scale.x = half * 2 + 0.6;
      cheeks.forEach((c) => (c.m.position.x = c.d * (half + 0.16)));
      arms.forEach((a) => (a.m.position.x = a.d * (LENGTH / 2 + 0.12)));

      // the bar swings down and lands with a knock
      const down = s.bar < -0.5 ? (meter.get().held ? 1 : 0) : s.bar > 0.5 ? 1 : 0;
      const goal = down ? BAR_DOWN : BAR_UP;
      if (still) barAngle = goal;
      else {
        barSpeed += ((goal - barAngle) * 170 - barSpeed * 17) * dt;
        barAngle += barSpeed * dt;
        if (down && barAngle < BAR_DOWN && barSpeed < -0.6) {
          shake = Math.min(1, -barSpeed / 6);
          barSpeed *= -0.28;
          barAngle = BAR_DOWN;
        }
      }
      if (Math.abs(barSpeed) > 0.004 || Math.abs(goal - barAngle) > 0.001) busy = true;
      bail.rotation.x = -barAngle;
      bail.position.z = s.apart * 0.9;
      bail.position.y = s.apart * 0.28;

      // the case closes round it
      shell.visible = s.shell > 0.002;
      if (shell.visible)
        slabs.forEach((p, i) => {
          const t = clamp(s.shell * 1.5 - i * 0.1);
          const e = 1 - Math.pow(1 - t, 3);
          p.m.position.set(...(p.at.map((a, k) => p.from[k] * (1 - e) + a) as [number, number, number]));
          p.m.visible = t > 0;
        });
    }

    // the others
    crowd.visible = s.crowd > 0.01 && !hidden;
    if (crowd.visible) {
      const down = s.bar > 0.5;
      spots.forEach((o, n) => {
        const wait = o.far * 0.055; // the stop runs outward from the middle one
        const goal = down && stopped > wait ? BAR_DOWN : BAR_UP;
        if (still) o.bar = goal;
        else {
          o.speed += ((goal - o.bar) * 170 - o.speed * 15) * dt;
          o.bar += o.speed * dt;
          if (goal === BAR_DOWN && o.bar < BAR_DOWN) {
            o.bar = BAR_DOWN;
            o.speed *= -0.25;
          }
        }
        if (Math.abs(goal - o.bar) > 0.002) busy = true;
        const halt = down && stopped > wait;
        rows.forEach((row, i) => {
          const kind = WHEELS[i].kind;
          const full = [0, 5, 0, 0, 0, 0][i] * CELL;
          const a = kind === "sign" || kind === "dot" ? 0 : halt ? full : (o.seed * 9 + clock * (0.25 + o.seed * 0.5) * (0.4 + i * i * 0.55)) % TURN;
          q.setFromAxisAngle(X, a);
          row.setMatrixAt(n, m4.compose(v.set(o.x + PLACES[i], o.y, 0), q, one));
        });
        q.setFromAxisAngle(X, -o.bar);
        v.set(0, 0, R).applyQuaternion(q);
        barRow.setMatrixAt(n, m4.compose(v.set(o.x, o.y + v.y, v.z), q, one));
      });
      rows.forEach((r) => (r.instanceMatrix.needsUpdate = true));
      barRow.instanceMatrix.needsUpdate = true;
      if (down) stopped += dt;
      else {
        stopped = 0;
        if (!still) busy = true;
      }
      clock += still ? 0 : dt;
    } else stopped = 0;

    // calls
    road.visible = s.calls > 0.2 && !hidden;
    if (road.visible) {
      const waiting = s.calls > 1.5;
      const step = 1.9;
      const order = [...calls].sort((a, b) => b.x - a.x);
      let ahead = Infinity;
      for (const c of order) {
        const before = c.x;
        const stop = waiting && c.x < -0.55 ? Math.min(-0.95, ahead - 0.86) : Infinity;
        const speed = Math.min(2.2, Math.max(0, (Math.min(stop, ahead - 0.86) - c.x) * 4));
        c.x += (still ? 0 : speed) * dt;
        if (speed > 0.02) busy = true;
        if (before < 0 && c.x >= 0) {
          const t = tallies.reduce((a, b) => (a.age > b.age ? a : b));
          t.age = 0;
          count += 0.0041 + 0.01 * ((before * -97) % 1);
          read(count + 0.005, false);
        }
        if (c.x > 9) {
          const back = Math.min(...calls.map((o) => o.x));
          c.x = waiting ? Math.min(back - 0.86, -8) : back - step * (0.7 + 0.6 * Math.abs(Math.sin(now)));
        }
        if (c.x < 0) ahead = c.x;
        c.m.position.x = c.x;
      }
      for (const t of tallies) {
        t.age += dt;
        t.m.visible = t.age < 1.6;
        if (!t.m.visible) continue;
        busy = true;
        t.m.position.set(0.1 + t.age * 0.3, -0.3 - 1.6 * t.age * t.age, 0.2);
        t.m.rotation.set(t.age * 4, t.age * 3, 0);
      }
    }

    // stacks
    if (piles.visible) {
      for (const { m, n, x } of stacks) {
        const landed = s.stacks * 199; // a little over, so the last ones settle too
        for (let i = 0; i < n; i++) {
          const t = clamp((landed - i) / 7);
          const fall = (1 - t) * (1 - t);
          const on = t > 0 ? 1 : 0;
          q.identity();
          // Put down by hand: never quite straight
          const off = (k: number) => (((Math.sin(i * k + x) * 43758.5) % 1) + 1) % 1 * 0.022 - 0.011;
          m4.compose(v.set(x + off(12.9898), i * PIECE + fall * 2.2, off(78.233)), q, one);
          if (!on) m4.makeScale(0, 0, 0);
          m.setMatrixAt(i, m4);
        }
        m.instanceMatrix.needsUpdate = true;
      }
      mark();
    }
    return busy;
  };
  let clock = 0;
  let stopped = 0;
  let count = READS.flow;

  /** Put the page's labels on top of the stacks. */
  const mark = () => {
    if (!lastStage || lastStage.dataset.stage !== "stacks") return;
    const top0 = lastStage.querySelector("[data-pin]")?.getBoundingClientRect().top ?? 0;
    lastStage.querySelectorAll<HTMLElement>("[data-stack]").forEach((el) => {
      const i = Number(el.dataset.stack);
      const top = Math.min(STACKS[i], at!.stacks * 191) * PIECE;
      v.set(pileX(i), STACKS_Y + top + 0.12, 0).project(camera);
      el.style.transform = `translate(${((v.x + 1) / 2) * width}px, ${((1 - v.y) / 2) * height + shift - top0}px) translate(-50%, -100%)`;
    });
  };

  const aim = (dt: number) => {
    const s = at!;
    mouse.sx = damp(mouse.sx, mouse.x, 4, dt);
    mouse.sy = damp(mouse.sy, mouse.y, 4, dt);
    shake = damp(shake, 0, 9, dt);
    const jolt = Math.sin(shake * 40) * shake * 0.35;
    const close = clamp(s.w / 3); // no swaying when very near
    const az = THREE.MathUtils.degToRad(s.az + mouse.sx * 7 * close);
    const el = THREE.MathUtils.degToRad(s.el - mouse.sy * 4 * close + jolt);
    const t = Math.tan(THREE.MathUtils.degToRad(s.lens / 2));
    const far = Math.max(s.h / 2 / t, s.w / 2 / (t * camera.aspect));
    eye.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(far);
    camera.position.set(s.x, s.y, s.z).add(eye);
    camera.lookAt(s.x, s.y, s.z);
    camera.fov = s.lens;
    camera.near = Math.max(0.02, far * 0.02);
    camera.far = far + 60;
    camera.setViewOffset(width, height, -s.sx * width, s.sy * height, width, height);
    renderer.toneMappingExposure = s.light;
    // Distance only fades the crowd.
    fog.near = s.crowd > 0.01 ? far * 0.95 : 200;
    fog.far = s.crowd > 0.01 ? far * 0.95 + 24 : 300;
    const low = s.y < STACKS_Y / 2 ? STACKS_Y : 0;
    key.position.set(-2.2, low + (low ? 11 : 6), 5);
    key.target.position.set(0, low ? low + 2.5 : 0, 0);
    if ((key.shadow.camera.top === 4) === !!low) {
      key.shadow.camera.top = low ? 6 : 4;
      key.shadow.camera.bottom = low ? -6 : -4;
      key.shadow.camera.updateProjectionMatrix();
    }
  };

  const tick = (now: number) => {
    frame = 0;
    if (gone) return;
    const raw = (now - last) / 1000;
    const dt = clamp(raw, 0.001, 1 / 30);
    last = now;
    size2();
    const seen = width ? look() : null;
    if (!seen) {
      lastStage = null;
      canvas.style.visibility = "hidden";
      return;
    }
    canvas.style.visibility = "";
    canvas.style.transform = shift ? `translate3d(0, ${shift.toFixed(1)}px, 0)` : "";
    const name = seen.el.dataset.stage!;
    const tall = width / height < 0.8;
    const fresh = seen.el !== lastStage;
    if (fresh) {
      lastStage = seen.el;
      progress = seen.p;
      const n = READS[name] ?? 0;
      if (name !== stage) {
        if (n >= 0) read(name === "flow" ? count : n, true);
        else read(meter.get().value, false);
        write(`LIMIT $${(name === "meter" ? meter.get().limit : 50).toFixed(2)}`);
      }
      stage = name;
    }
    progress = still ? (name === "stacks" ? 1 : name === "product" ? 0.34 : 0) : damp(progress, seen.p, 9, dt);
    if (Math.abs(progress - seen.p) < 0.0002) progress = seen.p;
    const want = pose(name, progress, tall);
    let moving = false;
    // Between two places that are far apart the camera cuts; otherwise it travels.
    if (!at || still || Math.abs(at.y - want.y) > 20) {
      at = want;
      if (!drawn) at = { ...want, az: want.az - (still ? 0 : 24), el: want.el + (still ? 0 : 6), w: want.w * (still ? 1 : 1.35) };
    } else {
      for (const k of Object.keys(want) as (keyof Pose)[]) {
        if (k === "bar" || k === "calls") at[k] = want[k];
        else {
          at[k] = damp(at[k], want[k], 5.5, dt);
          if (Math.abs(at[k] - want[k]) > 0.0004) moving = true;
          else at[k] = want[k];
        }
      }
    }
    aim(dt);
    const busy = place(dt, now);
    renderer.render(scene, camera);
    if (!drawn) {
      drawn = true;
      opts.ready();
    }
    // Keep it smooth: give up a little sharpness if frames keep coming late.
    if (raw > 0.024 && raw < 0.2 && !document.hidden) slow++;
    else if (slow > 0) slow -= 0.5;
    if (slow > 40 && ratio > 1) {
      ratio = Math.max(1, ratio - 0.35);
      width = 0;
      slow = 0;
    }
    const swaying = Math.abs(mouse.sx - mouse.x) + Math.abs(mouse.sy - mouse.y) > 0.002 || shake > 0.002;
    calm = moving || busy || swaying || seen.playing || progress !== seen.p ? 0 : calm + 1;
    if (calm < 3) wake();
  };
  const wake = () => {
    if (frame || gone || document.hidden) return;
    if (calm >= 3) last = performance.now() - 16;
    calm = 0;
    frame = requestAnimationFrame(tick);
  };

  // --- what visitors do ----------------------------------------------------
  let grabbed = -1;
  let grabY = 0;
  const ray = new THREE.Raycaster();
  const under = (e: PointerEvent) => {
    if (!at || (stage !== "meter" && stage !== "lost" && stage !== "closing") || progress > 0.05) return -1;
    const hit = (e.target as Element).closest?.("a, button, p, h1, h2, nav");
    if (hit || !(e.target as Element).closest?.("[data-stage]")) return -1;
    ray.setFromCamera(new THREE.Vector2((e.clientX / width) * 2 - 1, 1 - (e.clientY / height) * 2), camera);
    const found = ray.intersectObjects(wheels.map((w) => w.group.children[0]), false)[0];
    const i = found ? wheels.findIndex((w) => w.group.children[0] === found.object) : -1;
    return i >= 0 && WHEELS[i].kind !== "sign" && WHEELS[i].kind !== "dot" ? i : -1;
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
    mouse.y = (e.clientY / window.innerHeight) * 2 - 1;
    if (grabbed >= 0) wheels[grabbed].pull = (e.clientY - grabY) / (height * 0.28);
    else document.documentElement.toggleAttribute("data-grab", under(e) >= 0);
    wake();
  };
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || e.button) return;
    grabbed = under(e);
    if (grabbed < 0) return;
    e.preventDefault();
    grabY = e.clientY;
    document.documentElement.setAttribute("data-grab", "held");
  };
  const up = () => {
    if (grabbed < 0) return;
    grabbed = -1;
    document.documentElement.removeAttribute("data-grab");
    wake();
  };
  const lost = (e: Event) => {
    e.preventDefault();
    opts.failed();
  };
  const stop = meter.listen((m) => {
    if (stage === "meter" || !stage) {
      read(m.value, m.roll);
      write(`LIMIT $${m.limit.toFixed(2)}`);
    }
    wake();
  });
  if (!still) {
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", down);
    window.addEventListener("pointerup", up);
    window.addEventListener("blur", up);
  }
  window.addEventListener("scroll", wake, { passive: true });
  window.addEventListener("resize", wake);
  document.addEventListener("visibilitychange", wake);
  canvas.addEventListener("webglcontextlost", lost);

  const refresh = () => {
    stages = [...document.querySelectorAll<HTMLElement>("[data-stage]")];
    wake();
  };
  write("LIMIT $50.00");
  // Shaders are built before the first frame, so the first scroll does not stall.
  crowd.visible = piles.visible = shell.visible = road.visible = true;
  renderer.compileAsync(scene, camera).then(
    () => !gone && refresh(),
    () => opts.failed(),
  );

  return {
    refresh,
    dispose() {
      gone = true;
      cancelAnimationFrame(frame);
      stop();
      for (const [t, f] of [
        ["pointermove", move],
        ["pointerdown", down],
        ["pointerup", up],
        ["blur", up],
        ["scroll", wake],
        ["resize", wake],
      ] as const)
        window.removeEventListener(t, f as EventListener);
      document.removeEventListener("visibilitychange", wake);
      canvas.removeEventListener("webglcontextlost", lost);
      document.documentElement.removeAttribute("data-grab");
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          if (o instanceof THREE.InstancedMesh) o.dispose();
          for (const m of [o.material].flat() as THREE.MeshStandardMaterial[]) {
            for (const t of [m.map, m.bumpMap, m.roughnessMap]) t?.dispose();
            m.dispose();
          }
        }
      });
      env.dispose();
      renderer.dispose();
    },
  };
}
