import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";

export const metadata: Metadata = {
  title: "How it works",
  description: "A gateway in your own AWS account sits between your apps and your AI provider. Only numbers leave for our platform.",
};

const STEPS = [
  ["Sign up and enter your AWS account ID", "You get your own workspace. Choose the AI provider your apps already use. Each app keeps its own provider key."],
  ["Click one link", "AWS CloudFormation opens with everything filled in. It creates our gateway, as a Lambda function, and a role we may borrow."],
  ["Tick your apps", "We look for clues such as a setting named OPENAI_BASE_URL, and list the likely apps. Nothing changes until you tick one."],
  ["We change one setting", "The address your app sends AI calls to now points at the gateway. If a later deploy undoes it, we tell you and offer to reconnect."],
] as const;

export default function HowItWorksPage() {
  return (
    <>
      <section className="head">
        <h1>How it works</h1>
        <p className="lead">
          Your apps send their AI calls to a gateway in your own account instead of straight to the provider. The gateway counts, applies your
          rules and passes each call on.
        </p>
      </section>

      <section className="band dark flow">
        <h2>Prompts stay on the top line. Only numbers come down.</h2>
        <div className="flow-map">
          <div className="flow-yours">
            <p className="label">Your AWS account</p>
            <div className="node">
              <b>Your app</b>
              <span>Lambda or ECS, any language</span>
            </div>
            <div className="wire" aria-hidden>
              <span>AI call</span>
            </div>
            <div className="node node-main">
              <b>Our gateway</b>
              <span>Counts, checks your rules, holds or passes on</span>
            </div>
          </div>
          <div className="wire" aria-hidden>
            <span>AI call</span>
          </div>
          <div className="node node-out">
            <b>Your AI provider</b>
            <span>With your own key, as before</span>
          </div>
          <div className="drop" aria-hidden>
            <span>tokens, model, version, time</span>
          </div>
          <div className="node node-us">
            <b>AlphaQHard platform</b>
            <span>Works out cost, sends alerts and your rules. Never receives a prompt or an answer.</span>
          </div>
        </div>
      </section>

      <section className="band split">
        <h2>Connecting an account</h2>
        <ol className="steps">
          {STEPS.map(([name, text]) => (
            <li key={name}>
              <h3>{name}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="band split">
        <h2>The only change to your app</h2>
        <div>
          <pre tabIndex={0} aria-label="The setting before and after">
            <code>
              <s>OPENAI_BASE_URL=https://your-provider.example/v1</s>
              {"\n"}
              <b>OPENAI_BASE_URL=https://your-gateway.lambda-url.ap-south-1.on.aws/…/v1</b>
            </code>
          </pre>
          <p className="note">We set this for you, and put the old value back when you disconnect the app.</p>
        </div>
      </section>

      <section className="band split">
        <h2>What happens to a call</h2>
        <Rows
          items={[
            ["Under the warning level", "Passed on. In our tests the gateway adds about 0.7 milliseconds, not counting the network."],
            ["Near the limit", "Passed on, and you get an alert. If a cost test found a cheaper model, the alert names it with the saving."],
            ["At the limit", "Held in the gateway while you decide. Continue raises the limit and lets the call through. Stop returns a clear error your app can handle."],
            ["Our platform is down", "Passed on. The gateway keeps the last rules it had and sends its numbers when we are back."],
          ]}
        />
      </section>
      <Closing title="See it before you connect" />
    </>
  );
}
