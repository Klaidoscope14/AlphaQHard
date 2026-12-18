"use client";

// The centrepiece of the home page: an agent's spend climbs to its limit, then
// waits for the visitor, as the product does. It is an example, not live data.

import { useCallback, useEffect, useRef, useState } from "react";

const START = 18.4;
const FIRST_LIMIT = 50;
const RAISE = 20;
const LAST_LIMIT = 90; // keeps the number at five digits
const PER_SECOND = 2.6;

type State = "running" | "held" | "stopped";
const usd = (n: number) => `$${n.toFixed(2)}`;

export default function SpendCounter() {
  const [state, setState] = useState<State>("running");
  const [limit, setLimit] = useState(FIRST_LIMIT);
  const [waiting, setWaiting] = useState(1);
  const spend = useRef(START);
  const root = useRef<HTMLDivElement>(null);
  const number = useRef<HTMLParagraphElement>(null);

  const draw = useCallback((value: number, max: number) => {
    if (!number.current) return;
    // One box per character, so each can move. The count of characters never changes.
    const text = usd(value);
    [...number.current.children].forEach((c, i) => {
      if (c.textContent !== text[i]) c.textContent = text[i];
    });
    number.current.style.setProperty("--level", String(value / max));
  }, []);

  // Climb while on screen. The number is written directly: 60 renders a second would be wasteful.
  useEffect(() => {
    if (state !== "running" || !root.current) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let frame = 0;
    let last = 0;
    let shown = 0;
    let visible = false;
    const tick = (now: number) => {
      const dt = last ? Math.min(now - last, 100) / 1000 : 0;
      last = now;
      // Calls arrive in uneven bursts.
      const pace = 1 + 0.7 * Math.sin(now / 310) * Math.sin(now / 130);
      spend.current = still ? limit : Math.min(limit, spend.current + PER_SECOND * pace * dt);
      if (now - shown > 60 || spend.current === limit) {
        shown = now;
        draw(spend.current, limit);
      }
      if (spend.current >= limit) {
        setWaiting(1);
        setState("held");
      } else if (visible) frame = requestAnimationFrame(tick);
    };
    const seen = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      cancelAnimationFrame(frame);
      last = 0;
      if (visible) frame = requestAnimationFrame(tick);
    });
    seen.observe(root.current);
    return () => {
      seen.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [state, limit, draw]);

  // While held, more calls join the queue.
  useEffect(() => {
    if (state !== "held") return;
    const id = setInterval(() => setWaiting((n) => Math.min(n + 1, 12)), 900);
    return () => clearInterval(id);
  }, [state]);

  const again = () => {
    spend.current = START;
    setLimit(FIRST_LIMIT);
    draw(START, FIRST_LIMIT);
    setState("running");
  };
  const proceed = () => {
    if (limit >= LAST_LIMIT) return again();
    setLimit(limit + RAISE);
    draw(spend.current, limit + RAISE);
    setState("running");
  };

  // The digits lean away from the pointer, like something under pressure.
  const lean = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || !document.documentElement.classList.contains("motion")) return;
    for (const c of number.current?.children ?? []) {
      const box = c.getBoundingClientRect();
      const d = (e.clientX - (box.left + box.width / 2)) / box.width;
      const pull = Math.max(0, 1 - Math.abs(d) / 1.8);
      (c as HTMLElement).style.setProperty("--lift", pull.toFixed(3));
      (c as HTMLElement).style.setProperty("--tilt", (-d * pull).toFixed(3));
    }
  };
  const rest = () => {
    for (const c of number.current?.children ?? []) (c as HTMLElement).removeAttribute("style");
  };

  return (
    <div className="counter" data-state={state} ref={root} onPointerMove={lean} onPointerLeave={rest}>
      <p className="counter-limit" data-line>
        <span>Limit {usd(limit)}</span>
      </p>
      <p className="counter-number" ref={number} aria-hidden style={{ "--level": START / FIRST_LIMIT } as React.CSSProperties}>
        {[...usd(START)].map((c, i) => (
          <span key={i} className="digit">
            {c}
          </span>
        ))}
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
