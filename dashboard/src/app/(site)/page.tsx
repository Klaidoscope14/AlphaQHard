import Link from "next/link";
import { Closing } from "@/components/site/Frame";
import Screens from "@/components/site/Screens";
import SpendCounter from "@/components/site/SpendCounter";
import Stage from "@/components/site/Stage";
import { Lit, Rise } from "@/components/site/Type";

// Made-up calls for the moving strip.
const CALLS = [
  ["support-bot", "$0.0041"],
  ["search", "$0.0008"],
  ["gift-finder", "$0.0126"],
  ["support-bot", "waiting"],
  ["summaries", "$0.0032"],
  ["order-help", "$0.0019"],
] as const;

// Live calls to Hive, 18 Dec 2026: docs/cost-truth.md, "Proof". Cost per call, today's model = 100.
const PROOF = [
  ["What we paid before", 100, ""],
  ["What the price list said", 49, "51% less"],
  ["Short questions, measured", 191, "91% more"],
  ["Long documents, measured", 49, "51% less"],
] as const;

const STEPS = [
  ["Connect", "One click in AWS puts our gateway in your account."],
  ["Pick", "We find the apps that use AI. You choose which to watch."],
  ["Watch", "The next call shows up with its price. Your code stays as it is."],
] as const;

export default function HomePage() {
  return (
    <>
      <Stage name="meter" tone="dark" length={6} cuts="0.05,0.14,0.6,0.74">
        <div className="hero">
          <SpendCounter />
          <h1>
            <span>Know what your AI agents cost </span>
            <span>before the bill does.</span>
          </h1>
          <div className="hero-intro">
            <p>We count what your AI agents spend, and check with you before they go over budget.</p>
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
            <Lit>An agent can get stuck and ask the same thing all night. You find out when the bill arrives.</Lit>
          </p>
          <p className="night-stop">Unless something stops it first.</p>
        </div>
        <div className="flood" aria-hidden />
      </Stage>

      <div className="tape signal" aria-hidden>
        <div data-tape suppressHydrationWarning>
          {[0, 1, 2, 3].map((copy) => (
            <ul key={copy}>
              {CALLS.map(([app, cost], i) => (
                <li key={i} data-held={cost === "waiting" || undefined}>
                  {app} <i>{cost}</i>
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

      <Stage name="stacks" tone="dark" length={4} cuts="0.3,0.8">
        <div className="proof">
          <h2>
            <Rise>Cheaper on paper, dearer in real life</Rise>
          </h2>
          <p className="lead">
            We tried a model with a 51% lower price. Its answers to short questions were four times as long, so they cost 91% more. Now we test
            before we tell you to switch.
          </p>
          <p className="label">
            <span className="with-world">One disc is 1% of what a call cost before. </span>
            Our own test on Hive, 18 Dec 2026.
          </p>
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
