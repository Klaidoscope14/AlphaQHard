import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";
import Stage from "@/components/site/Stage";
import { Giant, Rise } from "@/components/site/Type";

export const metadata: Metadata = {
  title: "Security",
  description: "What AlphaQHard can and cannot see, what its role may do in your AWS account, and what is still open.",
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
        <p className="lead head-lead">We see numbers and names. Never your prompts, the answers or your keys.</p>
        <ul className="callouts">
          <li>
            <b>One window</b>
            <span>Through it we read the numbers. Everything else stays shut inside your account.</span>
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
            <Rise>What never does</Rise>
          </h2>
          <ul>
            <li>Prompts and answers</li>
            <li>Your AI provider keys. The gateway doesn&apos;t store or log them</li>
            <li>AWS access keys. We borrow a role, and you can delete it</li>
          </ul>
        </div>
      </section>

      <section className="band split">
        <h2>
          <Rise>How it is protected</Rise>
        </h2>
        <Rows
          items={[
            ["Customers kept apart", "Each has their own key, stored only as a hash. It opens that customer's data and nothing else."],
            ["Borrowing your role", "It works for our account only, and only with a random ID made for you."],
            ["People", "Sign-in runs on Amazon Cognito. Viewers can look but not touch, and our server enforces it."],
            ["Changes", "Only admins connect apps, run tests or roll back. We have no permission to upload code to your account."],
            ["The AI agent", "It can only read, one customer at a time."],
            ["Our code", "Open source. Tests and package checks run on every push."],
          ]}
        />
      </section>

      <section className="band dark split">
        <div>
          <h2>
            <Rise>What is still open</Rise>
          </h2>
          <p className="lead">This is a hackathon project, not a certified product. Know these before you connect.</p>
        </div>
        <Rows
          items={[
            ["The role is broad", "AWS can't limit it to the apps you tick. It could change settings on any Lambda function or ECS service in that account."],
            ["Settings are visible to us", "Reading an app's settings shows us their values too. We use the names and never keep the values."],
            ["The gateway address holds a secret", "It can end up in your own logs. Anyone using it would still need your provider key."],
            ["Sessions last 8 hours", "Someone you remove stays signed in until theirs runs out."],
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
