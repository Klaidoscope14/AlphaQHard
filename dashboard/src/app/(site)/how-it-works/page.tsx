import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import Stage from "@/components/site/Stage";
import { Giant, Rise } from "@/components/site/Type";

export const metadata: Metadata = {
  title: "How it works",
  description: "A gateway in your own AWS account sits between your apps and your AI provider. Only numbers leave for our platform.",
};

const STEPS = [
  ["Sign up and enter your AWS account ID", "Tell us which AI provider your apps use. Your apps keep their own keys."],
  ["Click one link", "AWS opens with everything filled in. It creates our gateway, and a role that lets us find and connect your apps."],
  ["Tick your apps", "We list the apps that seem to use AI. Nothing changes until you tick one."],
  ["We change one setting", "Your app now sends its AI calls to the gateway. If a later deploy undoes that, we tell you."],
] as const;

export default function HowItWorksPage() {
  return (
    <>
      <Stage
        name="flow"
        tone="silver"
        length={3.5}
        cuts="0.08,0.52"
        behind={
          <h1>
            <Giant>How it works</Giant>
          </h1>
        }
      >
        <p className="lead head-lead">Your AI calls go through a small gateway in your own AWS account. It counts each call and checks your limits.</p>
        <ul className="callouts">
          <li>
            <b>We only get the numbers</b>
            <span>The call goes straight on to your AI provider. We receive the token count, never the text.</span>
          </li>
          <li>
            <b>At the limit, calls wait</b>
            <span>No new calls are sent until you say so.</span>
          </li>
        </ul>
      </Stage>

      <section className="band dark flow">
        <h2>
          <Rise>Your prompts never reach us</Rise>
        </h2>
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
              <span>Counts the call and checks your limit</span>
            </div>
          </div>
          <div className="wire" aria-hidden>
            <span>AI call</span>
          </div>
          <div className="node node-out">
            <b>Your AI provider</b>
            <span>Same key, same answers</span>
          </div>
          <div className="drop" aria-hidden>
            <span>only tokens, model, version and time</span>
          </div>
          <div className="node node-us">
            <b>AlphaQHard platform</b>
            <span>Works out the cost and sends alerts. It never sees a prompt or an answer.</span>
          </div>
        </div>
      </section>

      <section className="band split">
        <h2>
          <Rise>Connecting an account</Rise>
        </h2>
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
        <h2>
          <Rise>The only change to your app</Rise>
        </h2>
        <div>
          <pre tabIndex={0} aria-label="The setting before and after">
            <code>
              <s>OPENAI_BASE_URL=https://your-provider.example/v1</s>
              {"\n"}
              <b>OPENAI_BASE_URL=https://your-gateway.lambda-url.ap-south-1.on.aws/…/v1</b>
            </code>
          </pre>
          <p className="note">We change it for you, and put the old address back when you disconnect.</p>
        </div>
      </section>

      <section className="band split">
        <h2>
          <Rise>What happens to a call</Rise>
        </h2>
        <Rows
          items={[
            ["Well under budget", "It goes straight through. The gateway's own work took less than a millisecond in our tests; the trip over the network comes on top."],
            ["Close to the limit", "It goes through and you get an alert. If a test has found a cheaper model, the alert tells you which."],
            ["At the limit", "It waits for you. Choose Continue to raise the limit, or Stop to send your app a clear error."],
            ["If we are down", "It still goes through, using the last rules we sent. The gateway reports its counts once we are back. If AWS shuts an idle gateway down before that, those counts are lost."],
          ]}
        />
      </section>
      <Closing title="Try it before you connect" />
    </>
  );
}
