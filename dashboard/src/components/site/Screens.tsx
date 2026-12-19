"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { SCREENS, SHOTS } from "./Screen";

const stateOf = (i: number, on: number) => (i < on ? "past" : i === on ? "on" : "next");

/** Three screens, each under its own giant word. Scrolling walks through them; so do the buttons. */
export default function Screens() {
  const [on, setOn] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const scene = () => root.current?.closest<HTMLElement>("[data-scene]") ?? null;

  useEffect(() => {
    const el = scene();
    if (!el) return;
    const follow = (e: Event) => {
      // Only while the section is held; otherwise the buttons decide.
      if (el.offsetHeight > (el.querySelector<HTMLElement>("[data-pin]")?.offsetHeight ?? Infinity) + 40) {
        setOn(Math.min(SCREENS.length - 1, Math.floor((e as CustomEvent<number>).detail * SCREENS.length)));
      }
    };
    el.addEventListener("scene", follow);
    return () => el.removeEventListener("scene", follow);
  }, []);

  function pick(i: number) {
    const el = scene();
    const pin = el?.querySelector<HTMLElement>("[data-pin]");
    const room = el && pin ? el.offsetHeight - pin.offsetHeight : 0;
    if (!el || room <= 40) return setOn(i);
    const start = el.getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: start + room * ((i + 0.5) / SCREENS.length), behavior: "smooth" });
  }

  return (
    <div className="screens" ref={root}>
      <div className="screens-word" aria-hidden>
        {SCREENS.map((s, i) => (
          <span key={s.id} data-state={stateOf(i, on)}>
            {s.name}
          </span>
        ))}
      </div>
      <div className="screens-view">
        <div className="panel">
          {SCREENS.map((s, i) => (
            <Image
              key={s.id}
              src={SHOTS[s.id]}
              alt={i === on ? s.alt : ""}
              aria-hidden={i !== on}
              data-state={stateOf(i, on)}
              sizes="(max-width: 900px) 100vw, 1100px"
            />
          ))}
        </div>
      </div>
      <div className="screens-list" role="group" aria-label="Screens">
        {SCREENS.map((s, i) => (
          <button key={s.id} type="button" aria-pressed={i === on} onClick={() => pick(i)}>
            <b>{s.name}</b>
            <span>{s.text}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
