"use client";

import { useState } from "react";
import { SCREENS, Screen } from "./Screen";

/** Pick a screen on the left, see it on the right. */
export default function Screens() {
  const [on, setOn] = useState(0);
  return (
    <div className="screens">
      <div className="screens-list" role="group" aria-label="Screens">
        {SCREENS.map((s, i) => (
          <button key={s.id} type="button" aria-pressed={i === on} onClick={() => setOn(i)}>
            <b>{s.name}</b>
            <span>{s.text}</span>
          </button>
        ))}
      </div>
      <Screen id={SCREENS[on].id} alt={SCREENS[on].alt} />
    </div>
  );
}
