import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import { Giant, Rise } from "@/components/site/Type";
import Stage from "@/components/site/Stage";
import { SCREENS, Screen } from "@/components/site/Screen";

export const metadata: Metadata = {
  title: "Product",
  description: "See what each AI app costs, hold it at a budget, and test cheaper models on your own calls.",
};

const PARTS = [
  {
    title: "Observe",
    rows: [
      ["Cost, live", "Per app, version, model, user and conversation, with a forecast for the month."],
      ["Spikes", "You hear about a rise only if it lasts. You decide how long."],
      ["Why did it change?", "An AI agent explains the rise in plain English. We check its numbers against your data."],
      ["New releases", "If a new version costs more per request, we tell you."],
    ],
  },
  {
    title: "Control",
    rows: [
      ["Budgets", "One per app, with a warning on the way."],
      ["At the limit", "New calls wait while you decide. Calls already sent still finish. No answer? Your default applies."],
      ["Stuck agents", "We spot an agent repeating itself. Have us ask you first, or stop it straight away."],
      ["Undo", "Every change is listed and can be undone. App code can go back a release too."],
    ],
  },
  {
    title: "Optimise",
    rows: [
      ["Cost tests", "We copy about 30 real calls to a cheaper model. Your users still get the original answers."],
      ["Real savings", "You see a dollar figure only when the test finds one. After a switch, we show what it really did."],
      ["Your own server", "GPU prices near you, and how many calls it takes for a server to pay off. Start a small one from here; it deletes itself after 3 hours at most."],
    ],
  },
] as const;

const CALLOUTS = [
  ["The wheels count", "Every call adds what it cost, seconds after it was made."],
  ["The bar stops", "At your limit it comes down, and new calls wait for you."],
  ["The parts swap", "Another model can take over a job, once a test shows it costs less."],
] as const;

export default function ProductPage() {
  return (
    <>
      <Stage
        name="product"
        tone="signal"
        length={5}
        cuts="0.07,0.4,0.68"
        behind={
          <h1>
            <Giant>Product</Giant>
          </h1>
        }
      >
        <p className="lead head-lead">See the cost. Set the limit. Check a saving before you count on it.</p>
        {/* One for each way the machine comes apart */}
        <ul className="callouts">
          {CALLOUTS.map(([name, text]) => (
            <li key={name}>
              <b>{name}</b>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </Stage>
      {PARTS.map((p, i) => (
        <section key={p.title} className="band part">
          <h2>
            <Rise>{p.title}</Rise>
          </h2>
          <Screen id={SCREENS[i].id} alt={SCREENS[i].alt} />
          <Rows items={[...p.rows]} />
        </section>
      ))}
      <section className="band dark split">
        <h2>
          <Rise>What it works with</Rise>
        </h2>
        <Rows
          items={[
            ["Apps", "AWS Lambda and Amazon ECS, in any language."],
            ["AI providers", "Anything with an OpenAI-style API. Tested with Hive."],
            ["Alerts", "The dashboard, Slack and email."],
            ["Not yet", "Amazon EKS, Microsoft Teams, Bedrock and Anthropic formats."],
          ]}
        />
      </section>
      <Closing title="Have a look around" />
    </>
  );
}
