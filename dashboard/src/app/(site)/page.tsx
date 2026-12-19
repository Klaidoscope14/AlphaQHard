import Link from "next/link";
import { Closing } from "@/components/site/Frame";
import Screens from "@/components/site/Screens";
import SpendCounter from "@/components/site/SpendCounter";
import Stage from "@/components/site/Stage";
import { Lit, Rise } from "@/components/site/Type";

// The moving strip: what it does, and the one word that matters.
const DOES = [
  ["See what every AI call costs", "live"],
  ["Set a budget for each app", "and keep it"],
  ["Catch agents stuck in a loop", "early"],
  ["Find the release that raised the bill", "by version"],
  ["Try a cheaper model", "before you switch"],
] as const;

// Our own measurements: docs/cost-truth.md, "Proof". Cost per call, before = 100.
const PROOF = [
  ["What we paid before", 100, ""],
  ["What the price list promised", 49, "51% less"],
  ["Short questions", 191, "91% more"],
  ["Long documents", 49, "51% less"],
] as const;

const STEPS = [
  ["Connect", "One click in AWS adds our gateway to your account."],
  ["Pick", "We list the apps that use AI. Tick the ones you want to watch."],
  ["Watch", "Your next AI call shows up with its cost. You don't change any code."],
] as const;

export default function HomePage() {
  return (
    <>
      <Stage name="meter" tone="dark" length={6} cuts="0.05,0.14,0.6,0.74">
        <div className="hero">
          <SpendCounter />
          <h1>
            <span>See what your AI agents cost </span>
            <span>before the bill arrives.</span>
          </h1>
          <div className="hero-intro">
            <p>We add up what your AI agents spend. Set a budget, and we ask you before they go over it.</p>
            <p className="actions">
              <a className="pill pill-signal" href="/demo">
                Try the demo
              </a>
              <Link className="pill" href="/how-it-works">
                How it works
              </Link>
            </p>
          </div>
        </div>
        {/* Said while the camera backs off and the other meters come into view. */}
        <div className="night">
          <p>
            <Lit>An agent can get stuck and ask the same question all night. You only find out when the bill comes.</Lit>
          </p>
          <p className="night-stop">We spot it while it happens.</p>
        </div>
        <div className="flood" aria-hidden />
      </Stage>

      <div className="tape signal" aria-hidden>
        <div data-tape suppressHydrationWarning>
          {[0, 1, 2, 3].map((copy) => (
            <ul key={copy}>
              {DOES.map(([what, word], i) => (
                <li key={i} data-dark={i % 2 === 1 || undefined}>
                  {what} <i>{word}</i>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>

      <section className="tour signal" data-scene suppressHydrationWarning>
        <div className="tour-pin" data-pin>
          <h2>
            <Rise>Everything your agents spend, on one screen</Rise>
          </h2>
          <Screens />
        </div>
      </section>

      <Stage name="stacks" tone="dark" play={4.5}>
        <div className="proof">
          <h2>
            <Rise>A cheaper model can cost you more</Rise>
          </h2>
          <p className="lead">
            We tried a model priced 51% lower. Its answers to short questions were four times longer, so each one cost 91% more. That&apos;s why we
            test a model on your own calls before we suggest it.
          </p>
          <p className="label with-world">One disc is 1% of what a call cost before.</p>
        </div>
        <ul className="bars" data-reveal suppressHydrationWarning>
          {PROOF.map(([name, size, change], i) => (
            <li key={name} data-stack={i} data-worse={size > 100 || undefined} style={{ "--i": i } as React.CSSProperties} suppressHydrationWarning>
              <span>{name}</span>
              <b>{change}</b>
              <i style={{ width: `${(size / 191) * 100}%` }} />
            </li>
          ))}
        </ul>
      </Stage>

      <section className="deck-band">
        <h2>
          <Rise>Set up in three steps</Rise>
        </h2>
        <ol className="deck">
          {STEPS.map(([name, text], i) => (
            <li key={name} style={{ "--i": i } as React.CSSProperties}>
              <h3>{name}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <Closing title="See where the money goes" />
    </>
  );
}
