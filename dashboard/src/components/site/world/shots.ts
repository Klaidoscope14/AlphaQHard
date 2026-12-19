// Where the camera stands, and what the machine is doing, for every part of
// every page. A page marks a part with data-stage="name"; p is how far the
// visitor has scrolled through it, 0 to 1, or how much of its time has passed
// (data-play). The same p always gives the same picture, so scrolling back plays
// it backwards.

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
/** 0 before a, 1 after b, smooth between. */
const over = (p: number, a: number, b: number) => {
  const t = clamp((p - a) / (b - a));
  return t * t * (3 - 2 * t);
};

export type Pose = {
  /** Point looked at */
  x: number;
  y: number;
  z: number;
  /** Camera direction in degrees: round, and up */
  az: number;
  el: number;
  /** Size of what must fit in the frame */
  w: number;
  h: number;
  /** Where the point sits in the frame: 0 is the middle, 0.5 the right or top edge */
  sx: number;
  sy: number;
  lens: number;
  light: number;
  /** Wheels pulled apart along the axle */
  apart: number;
  /** Rows of other meters, all running */
  crowd: number;
  /** Case: 0 gone, 1 closed */
  shell: number;
  spin: number;
  /** Limit bar: 0 up, 1 down, -1 follow the counter */
  bar: number;
  /** Calls on the rail: 0 none, 1 passing, 2 waiting in line */
  calls: number;
  /** Stacks of cost: how many pieces have landed, 0 to 1 */
  stacks: number;
};

const BASE: Pose = {
  x: 0, y: 0, z: 0, az: 0, el: 0, w: 3.7, h: 2.1, sx: 0, sy: 0, lens: 28, light: 1,
  apart: 0, crowd: 0, shell: 0, spin: 0, bar: -1, calls: 0, stacks: 0,
}; // prettier-ignore

/** The stacks stand far below the machine. */
export const STACKS_Y = -40;
/** Cost per call against what we paid before, which is 100: docs/cost-truth.md */
export const STACKS = [100, 49, 191, 49];
export const STACK_GAP = 1.75;
export const PIECE = 0.034;

/** What the wheels read on each stage. The home page follows the counter. */
export const READS: Record<string, number> = { meter: -1, product: 27.39, flow: 12.06, vault: 27.39, closing: 0, lost: 4.04, stacks: 0 };

export function pose(stage: string, p: number, tall: boolean): Pose {
  const s = { ...BASE };
  switch (stage) {
    case "meter": {
      // 1 the counter fills the window   2 back off: there are hundreds, all running
      // 3 the bars come down             4 into the bar, until it is all you see
      const back = over(p, 0.06, 0.46);
      const dive = over(p, 0.76, 0.99);
      s.az = mix(mix(tall ? -16 : -9, -33, back), 0, dive);
      s.el = mix(mix(7, 13, back), 0, dive);
      s.w = mix(mix(tall ? 4.05 : 4.5, tall ? 9 : 17, back), 0.5, dive);
      s.h = mix(mix(2.15, 10, back), 0.12, dive);
      s.sy = mix(mix(tall ? 0.1 : 0.16, 0.06, back), 0, dive);
      s.sx = mix(0, mix(tall ? 0 : 0.08, 0, dive), back);
      s.y = mix(0, 0.43, dive);
      s.z = mix(0, 1.1, dive);
      s.lens = mix(mix(28, 34, back), 24, dive);
      s.light = mix(1, 0.62, over(p, 0.1, 0.3) * (1 - dive));
      s.crowd = over(p, 0.04, 0.1);
      s.spin = over(p, 0.08, 0.3) * (p < 0.6 ? 1 : 0);
      s.bar = p < 0.08 ? -1 : p < 0.6 ? 0 : 1;
      break;
    }
    case "product": {
      // It comes apart; then each group of parts gets its turn.
      const open = over(p, 0.06, 0.3);
      const b = over(p, 0.38, 0.5);
      const c = over(p, 0.66, 0.78);
      s.apart = open;
      s.az = mix(mix(mix(-24, -48, open), 14, b), 44, c);
      s.el = mix(mix(mix(12, 16, open), 24, b), 12, c);
      s.w = tall ? mix(4.6, 5.8, open) : mix(6.2, mix(9.4, mix(8.4, 9.6, c), b), open);
      s.h = mix(3.2, 3.6, open);
      s.sx = tall ? 0 : mix(0.12, mix(0.14, 0.13, b), open);
      s.sy = tall ? mix(0.02, 0.08, open) : -0.1;
      s.bar = p > 0.44 && p < 0.72 ? 1 : 0;
      s.spin = over(p, 0.14, 0.26) * (p < 0.42 ? 0.22 : 0);
      break;
    }
    case "flow": {
      s.calls = p > 0.52 ? 2 : 1;
      s.bar = p > 0.52 ? 1 : 0;
      const near = over(p, 0.46, 0.66);
      s.az = mix(-24, 24, near);
      s.el = mix(9, 7, near);
      s.w = tall ? 5 : 7.6;
      s.h = 4.1;
      s.y = -0.25;
      s.sx = tall ? 0 : mix(-0.08, 0.1, near);
      s.sy = tall ? -0.04 : -0.06;
      break;
    }
    case "vault": {
      s.shell = over(p, 0.08, 0.6);
      const round = over(p, 0, 0.75);
      s.az = mix(-38, 26, round);
      s.el = mix(16, 7, round);
      s.w = tall ? 4.9 : 7.6;
      s.h = mix(3.3, 3.9, s.shell);
      s.sx = tall ? 0 : 0.13;
      s.sy = tall ? 0.05 : -0.1;
      s.light = mix(1, 1.15, s.shell);
      s.spin = 0.12 * (1 - over(p, 0.5, 0.6));
      s.bar = 0;
      break;
    }
    case "stacks": {
      s.stacks = over(p, 0.02, 0.86);
      const top = Math.max(1.2, s.stacks * 191 * PIECE);
      s.y = STACKS_Y + top * 0.5 + 0.2;
      s.az = mix(-34, 16, p);
      s.el = mix(20, 7, p);
      s.w = tall ? 7.4 : 12.4;
      s.h = tall ? Math.max(9, top * 3) : Math.max(3.4, top * 1.46);
      s.sx = tall ? 0 : 0.18;
      s.sy = tall ? -0.24 : -0.02;
      s.bar = 0;
      break;
    }
    case "closing": {
      s.az = 30;
      s.el = -9;
      s.w = tall ? 4.4 : 6.2;
      s.h = 2.7;
      s.sx = tall ? 0 : 0.21;
      s.sy = tall ? 0.2 : 0.04;
      s.bar = 0;
      break;
    }
    case "lost": {
      s.az = -20;
      s.el = 10;
      s.w = tall ? 4.4 : 7;
      s.h = 3;
      s.sx = tall ? 0 : 0.17;
      s.sy = tall ? 0.16 : 0.02;
      s.bar = 1;
      break;
    }
  }
  return s;
}
