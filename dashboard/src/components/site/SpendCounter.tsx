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
    number.current.textContent = usd(value);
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

  return (
    <div className="counter" data-state={state} ref={root}>
      <p className="counter-limit">
        <span>Limit {usd(limit)}</span>
      </p>
      <p className="counter-number" ref={number} aria-hidden style={{ "--level": START / FIRST_LIMIT } as React.CSSProperties}>
        {usd(START)}
      </p>
      <div className="counter-foot">
        <p className="label">Example: support-bot, spend today</p>
        <p role="status" className="counter-status">
          {state === "running" && "Every call is counted as it happens."}
          {state === "held" && "Limit reached. New calls are waiting for you."}
          {state === "stopped" && "Stopped. New calls get a clear refusal."}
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
