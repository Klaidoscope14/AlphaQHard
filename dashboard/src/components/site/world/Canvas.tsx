"use client";

// The canvas behind the public pages. It is part of the layout, so the machine
// stays while pages change. The 3D code loads after the page is readable; until
// it has drawn its first picture (html.world), the plain page shows instead,
// except the plain counter: that waits up to 4 seconds (html.world-soon, set in
// Frame.tsx), so it does not flash by just before the machine.

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import type { World as Machine } from "./machine";

export default function World() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const world = useRef<Machine | null>(null);
  const path = usePathname();

  useEffect(() => {
    let gone = false;
    const root = document.documentElement;
    const el = canvas.current;
    if (!el) return;
    const off = () => {
      root.classList.remove("world", "world-soon");
      world.current?.dispose();
      world.current = null;
    };
    const start = async () => {
      const font = getComputedStyle(el).fontFamily;
      const [{ createWorld }] = await Promise.all([import("./machine"), document.fonts.load(`600 100px ${font}`)]);
      if (gone) return;
      try {
        world.current = createWorld(el, {
          still: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
          font,
          ready: () => {
            root.classList.add("world");
            root.classList.remove("world-soon");
            window.dispatchEvent(new Event("resize")); // some sections are shorter now: measure again
          },
          failed: off,
        });
      } catch {
        off(); // no WebGL: the page is complete without it
      }
    };
    start().catch(off);
    return () => {
      gone = true;
      off();
    };
  }, []);

  useEffect(() => world.current?.refresh(), [path]);

  return <canvas ref={canvas} className="world-canvas" aria-hidden />;
}
