import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import { Giant, Rise } from "@/components/site/Type";
import Stage from "@/components/site/Stage";
import { SCREENS, Screen } from "@/components/site/Screen";

export const metadata: Metadata = {
  title: "Product",
  description: "See what each AI app costs, keep it within a budget, and try cheaper models on your own calls.",
};

const PARTS = [
  {
    title: "Observe",
    rows: [
      ["Cost, live", "See spend by app, version, model, user and conversation, plus a forecast for the month."],
      ["Spikes", "We alert you when spend stays high. You choose how long it has to last."],
      ["Why did it change?", "An AI agent explains it in plain English, and we check its numbers against your data."],
      ["New releases", "We tell you if a new version costs more per request."],
    ],
  },
  {
    title: "Control",
    rows: [
      ["Budgets", "Set one for each app. You get a warning before it runs out."],
      ["At the limit", "New calls wait while you decide, and calls already sent still finish. If you don't answer, we do what you chose in advance."],
      ["Stuck agents", "We notice when an agent keeps repeating the same step. We can ask you first or stop it right away."],
      ["Undo", "Budgets, model switches and loop settings can be undone in one click. You can also move an app back to an earlier release."],
    ],
  },
  {
    title: "Optimise",
    rows: [
      ["Cost tests", "We send copies of about 30 real calls to a cheaper model and compare the cost. Your users still get the original answers."],
      ["Real savings", "We show a saving only after a test has measured it. After you switch, we show what you really saved."],
      ["Your own server", "See GPU prices and how many calls you need before your own server is cheaper. You can start a small one here. It deletes itself after 3 hours at most."],
    ],
  },
] as const;

const CALLOUTS = [
  ["It counts", "Every AI call adds its cost within seconds."],
  ["It stops", "When you reach your limit, new calls wait for your answer."],
  ["It switches", "Move an app to another model once a test shows it costs less."],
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
        <p className="lead head-lead">See what your AI costs, set a limit, and test a cheaper model before you switch.</p>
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
            ["Apps", "Apps on AWS Lambda and Amazon ECS, in any language. On Kubernetes (Amazon EKS) we find them, and you add one line yourself."],
            ["AI providers", "Any provider with an OpenAI-style API."],
            ["Alerts", "The dashboard, Slack and email."],
            ["Not yet", "Amazon EKS, Microsoft Teams, and the Bedrock and Anthropic APIs."],
          ]}
        />
      </section>
      <Closing title="Have a look around" />
    </>
  );
}
