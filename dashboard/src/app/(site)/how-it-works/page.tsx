import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import Stage from "@/components/site/Stage";
import { Giant, Rise } from "@/components/site/Type";

export const metadata: Metadata = {
  title: "How it works",
  description: "A gateway in your own AWS account sits between your apps and your AI provider. Only numbers leave for our platform.",
};

const STEPS = [
  ["Sign up and enter your AWS account ID", "Say which AI provider your apps use. They keep their own keys."],
  ["Click one link", "AWS opens with everything filled in, and creates our gateway and a role we can borrow."],
  ["Tick your apps", "We list the ones that seem to use AI. Nothing changes until you tick one."],
  ["We change one setting", "Your app's AI address now points at the gateway. If a deploy undoes that, we tell you."],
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
        <p className="lead head-lead">Your AI calls pass through a small gateway in your own AWS account. It counts them and applies your limits.</p>
        <ul className="callouts">
          <li>
            <b>Calls pass, numbers drop out</b>
            <span>The call goes on to your AI provider. We only get the count.</span>
          </li>
          <li>
            <b>At the limit, calls wait</b>
            <span>Nothing new is sent until you say so.</span>
          </li>
        </ul>
      </Stage>

      <section className="band dark flow">
        <h2>
          <Rise>Prompts stay with you. We only get numbers.</Rise>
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
            <span>tokens, model, version, time</span>
          </div>
          <div className="node node-us">
            <b>AlphaQHard platform</b>
            <span>Works out the cost, sends alerts. Never sees a prompt or an answer.</span>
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
          <p className="note">We set it for you, and put the old one back when you disconnect.</p>
        </div>
      </section>

      <section className="band split">
        <h2>
          <Rise>What happens to a call</Rise>
        </h2>
        <Rows
          items={[
            ["Well under budget", "It goes straight through. The gateway adds about 0.7 milliseconds in our tests, not counting the network."],
            ["Close to the limit", "It goes through, and you get an alert. If we have tested a cheaper model, the alert says so."],
            ["At the limit", "It waits for you. Continue raises the limit. Stop sends your app a clear error."],
            ["If we are down", "It still goes through. The gateway keeps your last rules, and sends what it counted once we are back. If AWS retires an idle gateway before then, those counts are lost."],
          ]}
        />
      </section>
      <Closing title="Try it before you connect" />
    </>
  );
}
