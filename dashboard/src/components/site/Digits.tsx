// The big dollar figure. Every digit is a reel of 0 to 9 that slides to its
// place; SpendCounter.tsx moves the reels.

const CELLS = 20; // twice 0 to 9, so a reel can always roll forward
const REEL = Array.from({ length: CELLS }, (_, n) => n % 10).join("\n");

export const usd = (n: number) => `$${n.toFixed(2)}`;
/** The slide that puts a cell of the reel in the window. */
export const at = (cell: number) => `translateY(${(-cell * 100) / CELLS}%)`;

function Figure({ value, lit }: { value: number; lit?: boolean }) {
  return (
    <span className={lit ? "figure-lit" : "figure-dim"}>
      {[...usd(value)].map((c, i) => (
        <span key={i} className={/\d/.test(c) ? "digit digit-reel" : "digit"}>
          {/\d/.test(c) ? (
            <span className="reel" style={{ transform: at(Number(c)) }}>
              {REEL}
            </span>
          ) : (
            c
          )}
        </span>
      ))}
    </span>
  );
}

/** The same digits twice: a dark copy, and a lit copy cut off at the spending level. */
export function Digits({ value }: { value: number }) {
  return (
    <>
      <Figure value={value} />
      <Figure value={value} lit />
    </>
  );
}
