/** A part of a page that plays in front of the machine (world/). The page holds
 *  still for `length` windows while it plays. `behind` is drawn behind the
 *  machine, the children in front of it. `cuts` are the points (0 to 1) where
 *  data-step goes up by one; site.css decides what each step shows. */
export default function Stage({
  name,
  tone,
  length = 1,
  play,
  cuts,
  behind,
  children,
}: {
  name: string;
  tone: "dark" | "signal" | "silver";
  length?: number;
  /** Plays by itself in this many seconds instead of with the scrolling. */
  play?: number;
  cuts?: string;
  behind?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    // suppressHydrationWarning: Motion.tsx may set variables on it before React is done with the page.
    <section
      className={`stage stage-${name} ${tone}`}
      data-stage={name}
      data-scene
      data-cuts={cuts}
      data-play={play}
      data-step="0"
      style={{ "--length": length } as React.CSSProperties}
      suppressHydrationWarning
    >
      {behind && <div className="stage-back">{behind}</div>}
      <div className="stage-front" data-pin>
        {children}
      </div>
    </section>
  );
}
