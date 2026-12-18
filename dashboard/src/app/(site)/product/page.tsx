import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import { SCREENS, Screen } from "@/components/site/Screen";

export const metadata: Metadata = {
  title: "Product",
  description: "See what each AI app costs, hold it at a budget, and test cheaper models on your own calls.",
};

const PARTS = [
  {
    title: "Observe: every call, with its price",
    rows: [
      ["Live cost", "Spend per app, version, model, user and conversation, and a forecast for the month."],
      ["Spike alerts", "We alert you only if spending stays high for as long as you choose, so a short burst stays quiet."],
      ["Why did it change?", "An AI agent explains a rise in plain English. Every number it gives is checked against your data first."],
      ["Release checks", "When a new version of your app costs more per request, you hear about it."],
    ],
  },
  {
    title: "Control: your rules, applied to every call",
    rows: [
      ["Budgets", "Set one per app. You get a warning on the way, at 80% unless you choose otherwise."],
      ["Hold at the limit", "New calls wait while you choose to continue or stop. Calls already sent still finish. If you don't answer in time, the choice you made in advance applies."],
      ["Stuck agents", "We spot an agent repeating the same step with the same result. You choose per app: ask first, or stop it automatically."],
      ["Undo", "A history of every change, with a way back. App code can go back to an earlier release too."],
    ],
  },
  {
    title: "Optimise: savings you can check",
    rows: [
      ["Cost tests", "Copies of about 30 live calls go to a cheaper model. Your users still get the original answers."],
      ["Measured savings", "We show a dollar figure only when the test finds a clear saving. After a switch, you see what it really did, even if it cost more."],
      ["Own server or pay per call", "GPU prices in your region, the limit on your AWS account, and the number of calls at which a server pays off."],
    ],
  },
] as const;

export default function ProductPage() {
  return (
    <>
      <section className="head head-signal">
        <h1>Product</h1>
        <p className="lead">See what each AI app costs, decide what happens at the limit, and prove a saving before you rely on it.</p>
      </section>
      {PARTS.map((p, i) => (
        <section key={p.title} className="band part">
          <h2>{p.title}</h2>
          <Screen id={SCREENS[i].id} alt={SCREENS[i].alt} />
          <Rows items={[...p.rows]} />
        </section>
      ))}
      <section className="band dark split">
        <h2>Works with, and what comes later</h2>
        <Rows
          items={[
            ["Apps", "AWS Lambda functions and Amazon ECS services, in any language."],
            ["AI providers", "Any provider with an OpenAI-style API. We have tested it with Hive."],
            ["Alerts", "The dashboard, Slack and email."],
            ["Not yet", "Amazon EKS, Microsoft Teams, Bedrock and Anthropic request formats, and starting a GPU server for you."],
          ]}
        />
      </section>
      <Closing title="Try it on a made-up shop" />
    </>
  );
}
