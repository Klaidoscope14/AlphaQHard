// Keeps pages up to date without asking for the same thing twice. Several parts
// of a page show the same data, and every request counts against a limit all
// customers share.

/** Answers this young are shared. */
const FRESH_MS = 1500;
/** For data that changes at most every half minute (spikes, the forecast). */
export const SLOW_MS = 10_000;

const answers = new Map<string, { at: number; answer: Promise<Response> }>();

/** Reads one of our JSON addresses, or shares an answer at most `maxAge` old. */
export async function read(url: string, maxAge = FRESH_MS): Promise<Response> {
  let had = answers.get(url);
  if (!had || Date.now() - had.at >= maxAge) {
    const mine = { at: Date.now(), answer: fetch(url, { cache: "no-store" }) };
    const drop = () => {
      if (answers.get(url) === mine) answers.delete(url);
    };
    // Only good answers are shared, so a failure is tried again at once.
    mine.answer.then((r) => r.ok || drop(), drop);
    answers.set(url, mine);
    had = mine;
  }
  // A copy each: a body can be read only once.
  return (await had.answer).clone();
}

/** Call after changing something: the next reads must show it. */
export function forget() {
  answers.clear();
}

/** Runs `fn` now and every `ms`, but not while the tab is hidden; then again as
 * soon as it is back. Returns how to stop. */
export function every(ms: number, fn: () => unknown): () => void {
  let last = 0;
  const run = () => {
    last = Date.now();
    void fn();
  };
  const first = setTimeout(run, 0);
  const id = setInterval(() => document.hidden || run(), ms);
  const back = () => {
    if (!document.hidden && Date.now() - last >= ms) run();
  };
  document.addEventListener("visibilitychange", back);
  return () => {
    clearTimeout(first);
    clearInterval(id);
    document.removeEventListener("visibilitychange", back);
  };
}
