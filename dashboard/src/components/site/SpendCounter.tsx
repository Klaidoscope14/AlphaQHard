"use client";

// The centrepiece of the home page: an agent's spend jumps to its limit, then
// waits for the visitor, as the product does. It is an example, not live data.

import { useCallback, useEffect, useRef, useState } from "react";
import { Digits, at, usd } from "./Digits";
import { meter } from "./world/signal";

const START = 18.4;
const FIRST_LIMIT = 50;
const RAISE = 20;
const LAST_LIMIT = 90; // keeps the number at five digits

// Spending comes in bursts: how far along the way to the limit each one ends.
const BURSTS = [0.28, 0.55, 0.8, 1];
const ROLL_MS = 640;
const GAP_MS = 700;

type State = "running" | "held" | "stopped";

export default function SpendCounter() {
  const [state, setState] = useState<State>("running");
  const [limit, setLimit] = useState(FIRST_LIMIT);
  const [waiting, setWaiting] = useState(1);
  const spend = useRef(START);
  const number = useRef<HTMLParagraphElement>(null);

  const show = useCallback((value: number, max: number, roll: boolean) => {
    const el = number.current;
    if (!el) return;
    const from = usd(spend.current);
    const to = usd(value);
    spend.current = value;
    meter.set({ value, limit: max, held: false, roll });
    el.style.setProperty("--level", String(value / max));
    for (const copy of el.children) {
      [...copy.children].forEach((digit, i) => {
        const reel = digit.firstElementChild as HTMLElement | null;
        if (!reel) return;
        const a = Number(from[i]);
        const b = Number(to[i]);
        reel.style.transform = at(b);
        if (!roll || (i === 1 && a === b)) return;
        // The first digit takes one step; the others go round, the last one longest.
        const end = i === 1 && b > a ? b : b + 10;
        reel.animate([{ transform: at(a) }, { transform: at(end) }], {
          duration: ROLL_MS + i * 45,
          easing: "cubic-bezier(0.3, 0, 0.1, 1)",
        });
      });
    }
  }, []);

  useEffect(() => {
    if (state !== "running") return;
    const hold = () => {
      setWaiting(1);
      setState("held");
    };
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const id = setTimeout(() => {
        show(limit, limit, false);
        hold();
      }, 0);
      return () => clearTimeout(id);
    }
    const from = spend.current;
    const wait = limit === FIRST_LIMIT ? 900 : 250; // the first time, the digits climb in first
    const timers = BURSTS.map((part, i) => {
      // Odd cents, so it looks like a bill and not like a sum.
      const value = part === 1 ? limit : from + (limit - from) * part + [0.37, 0.82, 0.16][i];
      return setTimeout(() => show(value, limit, true), wait + i * GAP_MS);
    });
    timers.push(setTimeout(hold, wait + (BURSTS.length - 1) * GAP_MS + ROLL_MS + 120));
    return () => timers.forEach(clearTimeout);
  }, [state, limit, show]);

  // The bar of the machine comes down when calls are held.
  useEffect(() => meter.set({ held: state !== "running" }), [state]);

  // While held, more calls join the queue.
  useEffect(() => {
    if (state !== "held") return;
    const id = setInterval(() => setWaiting((n) => Math.min(n + 1, 12)), 900);
    return () => clearInterval(id);
  }, [state]);

  const again = () => {
    show(START, FIRST_LIMIT, false);
    setLimit(FIRST_LIMIT);
    setState("running");
  };
  const proceed = () => {
    if (limit >= LAST_LIMIT) return again();
    show(spend.current, limit + RAISE, false);
    setLimit(limit + RAISE);
    setState("running");
  };

  const digits = () => [...(number.current?.querySelectorAll<HTMLElement>(".digit") ?? [])];
  // The digits lean away from the pointer, like something under pressure.
  const lean = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !document.documentElement.classList.contains("motion")) return;
    for (const c of digits()) {
      const box = c.getBoundingClientRect();
      const d = (e.clientX - (box.left + box.width / 2)) / box.width;
      const pull = Math.max(0, 1 - Math.abs(d) / 1.8);
      c.style.setProperty("--lift", pull.toFixed(3));
      c.style.setProperty("--tilt", (-d * pull).toFixed(3));
    }
  };
  const rest = () => digits().forEach((c) => c.removeAttribute("style"));

  return (
    <div className="counter" data-state={state} onPointerMove={lean} onPointerLeave={rest}>
      {/* The plain counter: shown until the machine is there, and where there is no 3D. */}
      <p className="counter-limit" aria-hidden>
        <span>Limit {usd(limit)}</span>
      </p>
      <p className="counter-number" ref={number} aria-hidden style={{ "--level": START / FIRST_LIMIT } as React.CSSProperties}>
        <Digits value={START} />
      </p>
      <div className="counter-foot">
        <p className="label">Example: what support-bot spent today</p>
        <p role="status" className="counter-status">
          {state === "running" && "Still spending."}
          {state === "held" && "That's the limit. Let it carry on?"}
          {state === "stopped" && "Stopped. Nothing more gets spent."}
        </p>
        <div className="counter-actions">
          {state === "held" && (
            <>
              <span className="label" aria-hidden>
                {waiting} waiting
              </span>
              <button type="button" className="pill pill-light" onClick={proceed}>
                Continue
              </button>
              <button type="button" className="pill" onClick={() => setState("stopped")}>
                Stop
              </button>
            </>
          )}
          {state === "stopped" && (
            <button type="button" className="pill" onClick={again}>
              Start again
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
