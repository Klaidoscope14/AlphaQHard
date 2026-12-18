import Link from "next/link";
import { Closing, Rows } from "@/components/site/Frame";
import Screens from "@/components/site/Screens";
import SpendCounter from "@/components/site/SpendCounter";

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
  ["Today's model", 100, ""],
  ["What the price list promised", 49, "51% less"],
  ["Measured: short questions", 191, "91% more"],
  ["Measured: reading a long document", 49, "51% less"],
] as const;

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="hero-intro">
          <p>
            AlphaQHard is a gateway for AI calls that runs in your own AWS account. <b>It counts what every call costs</b> and holds new ones
            when an app reaches its budget.
          </p>
          <p className="actions">
            <a className="pill pill-light" href="/demo">
              Try the live demo
            </a>
            <Link className="pill" href="/how-it-works">
              See how it works
            </Link>
          </p>
        </div>
        <SpendCounter />
        <h1>
          <span>Know what your AI agents cost </span>before the bill does.
        </h1>
      </section>

      <div className="tape" aria-hidden>
        <div>
          {[0, 1].map((copy) => (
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

      <section className="band split">
        <p className="label">Why it exists</p>
        <div>
          <p className="statement">
            An agent decides for itself how many calls to make. One that gets stuck can repeat the same step all night, and the first person to
            notice is whoever opens the invoice.
          </p>
          <p className="statement">We put a limit between the agent and the invoice, and a person in charge of it.</p>
          <div className="linkrows">
            <Link href="/product">See the product</Link>
            <a href="/demo">Open the live demo</a>
          </div>
        </div>
      </section>

      <section className="band stage">
        <h2>One place to see it, stop it and spend less</h2>
        <Screens />
        <p className="label">Screens show sample data</p>
      </section>

      <section className="band dark proof">
        <div>
          <h2>A cheaper price is not a cheaper bill</h2>
          <p className="lead">
            On paper, one model cost 51% less. On real calls its answers to short questions were four times as long, so those calls cost 91%
            more. That is why we show a saving only after testing it on your own calls.
          </p>
        </div>
        <div>
          <ul className="bars">
            {PROOF.map(([name, size, change]) => (
              <li key={name} data-worse={size > 100 || undefined}>
                <span>{name}</span>
                <b>{change || "cost per call"}</b>
                <i style={{ width: `${(size / 191) * 100}%` }} />
              </li>
            ))}
          </ul>
          <p className="label">Our own test: two models on Hive, live calls, 18 Dec 2026</p>
        </div>
      </section>

      <section className="band split">
        <h2>Set up without touching your code</h2>
        <div>
          <Rows
            items={[
              ["Connect", "Click one link. AWS CloudFormation creates our gateway and a role you can delete at any time, in your account."],
              ["Pick your apps", "We list the Lambda functions and ECS services that look like they call AI. You tick the ones you want."],
              ["Watch", "We change one setting on each: the address it sends AI calls to. The next call shows up with its cost."],
            ]}
          />
          <div className="linkrows">
            <Link href="/how-it-works">How it works, step by step</Link>
            <Link href="/security">What we can and cannot see</Link>
          </div>
        </div>
      </section>

      <Closing title="See where the money goes" />
    </>
  );
}
