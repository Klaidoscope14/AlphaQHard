import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import Stage from "@/components/site/Stage";
import { Giant, Rise } from "@/components/site/Type";

export const metadata: Metadata = {
  title: "Security",
  description: "What Arthos can and cannot see, what its role may do in your AWS account, and what is still open.",
};

// Every statement here comes from docs/threat-model.md. Change them together.
export default function SecurityPage() {
  return (
    <>
      <Stage
        name="vault"
        tone="dark"
        length={3}
        cuts="0.06,0.6"
        behind={
          <h1>
            <Giant>Security</Giant>
          </h1>
        }
      >
        <p className="lead head-lead">We see numbers and names. We never see your prompts, the answers or your provider keys.</p>
        <ul className="callouts">
          <li>
            <b>Numbers only</b>
            <span>That is all that leaves your account. Everything else stays inside it.</span>
          </li>
        </ul>
      </Stage>

      <section className="band sees">
        <div>
          <h2>
            <Rise>What reaches us</Rise>
          </h2>
          <ul>
            <li>Token counts, time and status of each call</li>
            <li>Names of the app, version and model, and a user label if you send one</li>
            <li>If an agent repeats a step: the tool&apos;s name and a fingerprint of the step</li>
          </ul>
        </div>
        <div>
          <h2>
            <Rise>What never reaches us</Rise>
          </h2>
          <ul>
            <li>Prompts and answers</li>
            <li>Your AI provider keys. The gateway passes them on and doesn&apos;t store or log them</li>
            <li>AWS access keys. We use a role instead, and you can delete it at any time</li>
          </ul>
        </div>
      </section>

      <section className="band split">
        <h2>
          <Rise>How we protect it</Rise>
        </h2>
        <Rows
          items={[
            ["Customers kept apart", "Each customer has their own key, and it only works for their data. We store a fingerprint of the key, not the key."],
            ["Access to your AWS", "Only our AWS account can use the role, and only with a random ID made for you."],
            ["People", "Amazon Cognito checks every sign-in and keeps the passwords. Viewers can look but can't change anything."],
            ["Changes", "Only admins can connect apps, run tests or roll back. We check the team list each time, so someone you removed can't."],
            ["The AI agent", "It can only read data, and only for one customer at a time."],
            ["Our code", "It's open source. Tests and package checks run on every change."],
          ]}
        />
      </section>

      <section className="band dark split">
        <div>
          <h2>
            <Rise>{"What isn't perfect yet"}</Rise>
          </h2>
          <p className="lead">This is a hackathon project, and it has no security certification. Please read these points before you connect.</p>
        </div>
        <Rows
          items={[
            ["The role is broad", "AWS can't limit the role to the apps you tick. It could change settings on any Lambda function or ECS service in that account. To change one setting on ECS, AWS also makes us ask for permissions that could start other containers. We only use them for that setting and for going back to an earlier version."],
            ["Settings are visible to us", "When we read an app's settings, AWS also shows us their values. We only use the names and never store the values."],
            ["The gateway address holds a secret", "It can end up in your own logs. Anyone who found it would still need your provider key."],
            ["Sessions last 8 hours", "Someone you remove stays signed in until their session ends."],
          ]}
        />
      </section>
      <section className="band">
        <div className="linkrows">
          <a href="https://github.com/Klaidoscope14/AlphaQHard/blob/master/docs/threat-model.md">Read the full threat model on GitHub</a>
        </div>
      </section>
      <Closing title="Have a look first" />
    </>
  );
}
