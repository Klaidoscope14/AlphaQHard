// Text that moves piece by piece. Screen readers get the sentence once, whole.

/** Words rise from behind their line when they come into view. */
export function Rise({ children, by = "word" }: { children: string; by?: "word" | "letter" }) {
  const parts = by === "word" ? children.split(" ") : [...children];
  return (
    <span className="rise" data-reveal suppressHydrationWarning>
      <span className="sr-only">{children}</span>
      <span aria-hidden>
        {parts.map((part, i) => (
          <span key={i}>
            <span className="rise-mask">
              <span style={{ "--i": i } as React.CSSProperties}>{part}</span>
            </span>
            {by === "word" && i < parts.length - 1 ? " " : ""}
          </span>
        ))}
      </span>
    </span>
  );
}

/** Words light up one after another while their stage is held. */
export function Lit({ children }: { children: string }) {
  const words = children.split(" ");
  return (
    <>
      <span className="sr-only">{children}</span>
      <span aria-hidden className="lit" style={{ "--n": words.length } as React.CSSProperties}>
        {words.map((w, i) => (
          <span key={i} style={{ "--i": i } as React.CSSProperties}>
            {w}{" "}
          </span>
        ))}
      </span>
    </>
  );
}

/** A giant word. Its letters come in narrow and open up, and widen near the pointer (Motion.tsx). */
export function Giant({ children }: { children: string }) {
  return (
    <span className="giant" data-flex data-reveal suppressHydrationWarning>
      <span className="sr-only">{children}</span>
      {children.split(" ").map((word, w) => (
        <span key={w} aria-hidden className="giant-line">
          {[...word].map((c, i) => (
            <span key={i} className="giant-letter" style={{ "--i": i + w * 2 } as React.CSSProperties} suppressHydrationWarning>
              {c}
            </span>
          ))}
        </span>
      ))}
    </span>
  );
}
