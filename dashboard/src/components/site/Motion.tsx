"use client";

// Motion for the public pages, without a library. It only writes numbers into
// CSS variables; site.css decides what moves. Without scripts, or when the
// visitor's system asks for less motion, the pages are plain and complete.
//
//   data-scene   a section that holds still while it plays. Gets --p (0 to 1
//                while held) and --enter (0 to 1 while it comes into view), and
//                a "scene" event for parts that need to know.
//   data-reveal  gets data-in once, when it comes into view.
//   data-tape    a strip that drifts, and speeds up with the scrolling.

import { usePathname } from "next/navigation";
import { useEffect } from "react";

const clamp = (v: number) => Math.min(1, Math.max(0, v));

type Scene = { el: HTMLElement; pin: HTMLElement | null; p: number; enter: number };

export default function Motion() {
  const path = usePathname();
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const root = document.documentElement;
    root.classList.add("motion");

    const reveal = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.setAttribute("data-in", "");
          reveal.unobserve(e.target);
        }
      },
      { rootMargin: "0px 0px -12% 0px" },
    );
    document.querySelectorAll("[data-reveal]").forEach((el) => reveal.observe(el));

    const scenes: Scene[] = [...document.querySelectorAll<HTMLElement>("[data-scene]")].map((el) => ({
      el,
      pin: el.querySelector<HTMLElement>("[data-pin]"),
      p: -1,
      enter: -1,
    }));
    const tapes = [...document.querySelectorAll<HTMLElement>("[data-tape]")].map((el) => ({ el, x: 0, seen: false }));
    const near = new IntersectionObserver((es) => {
      for (const e of es) {
        const t = tapes.find((x) => x.el.parentElement === e.target);
        if (t) t.seen = e.isIntersecting;
      }
      wake();
    });
    tapes.forEach((t) => t.el.parentElement && near.observe(t.el.parentElement));

    const measure = () => {
      for (const { el, pin } of scenes) {
        if (!pin) continue;
        // A pin taller than the window sticks once its bottom edge is reached, so nothing is cut off.
        el.style.setProperty("--pin-top", `${Math.min(64, window.innerHeight - pin.offsetHeight)}px`);
        const line = pin.querySelector<HTMLElement>("[data-line]");
        if (line) el.style.setProperty("--line", `${line.getBoundingClientRect().bottom - pin.getBoundingClientRect().top - 2}px`);
      }
    };

    let frame = 0;
    let last = 0;
    let y = window.scrollY;
    let speed = 0;
    const tick = (now: number) => {
      const dt = Math.min(now - last, 50) / 1000 || 0.016;
      last = now;
      speed += ((window.scrollY - y) / dt - speed) * 0.12;
      y = window.scrollY;
      let busy = Math.abs(speed) > 1;
      for (const s of scenes) {
        const box = s.el.getBoundingClientRect();
        const room = s.pin ? s.el.offsetHeight - s.pin.offsetHeight : 0;
        const top = s.pin ? parseFloat(getComputedStyle(s.pin).top) || 0 : 0;
        const p = room > 40 ? clamp((top - box.top) / room) : 0;
        const enter = clamp((window.innerHeight - box.top) / window.innerHeight);
        // Glide to the target instead of jumping with each wheel step.
        const ease = (from: number, to: number) => (from < 0 || Math.abs(to - from) < 0.0006 ? to : from + (to - from) * Math.min(1, dt * 11));
        const np = ease(s.p, p);
        const ne = ease(s.enter, enter);
        if (np !== s.p || ne !== s.enter) {
          s.p = np;
          s.enter = ne;
          s.el.style.setProperty("--p", np.toFixed(4));
          s.el.style.setProperty("--enter", ne.toFixed(4));
          s.el.toggleAttribute("data-covered", np > 0.42);
          s.el.dispatchEvent(new CustomEvent("scene", { detail: np }));
        }
        if (np !== p || ne !== enter) busy = true;
      }
      for (const t of tapes) {
        if (!t.seen) continue;
        busy = true;
        const half = t.el.scrollWidth / 2;
        t.x = (((t.x - (70 + speed * 0.35) * dt) % half) - half) % half;
        t.el.style.transform = `translate3d(${t.x.toFixed(1)}px,0,0) skewX(${Math.max(-10, Math.min(10, -speed / 260)).toFixed(2)}deg)`;
      }
      frame = busy ? requestAnimationFrame(tick) : 0;
    };
    const wake = () => {
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };
    const resized = () => {
      measure();
      wake();
    };
    measure();
    wake();
    document.fonts?.ready.then(resized);
    window.addEventListener("scroll", wake, { passive: true });
    window.addEventListener("resize", resized);
    return () => {
      reveal.disconnect();
      near.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", wake);
      window.removeEventListener("resize", resized);
      root.classList.remove("motion");
    };
  }, [path]);
  return null;
}
