import type { Metadata } from "next";
import { Closing, Rows } from "@/components/site/Frame";

export const metadata: Metadata = {
  title: "Security",
  description: "What AlphaQHard can and cannot see, what its role may do in your AWS account, and what is still open.",
};

// Every statement here comes from docs/threat-model.md. Change them together.
export default function SecurityPage() {
  return (
    <>
      <section className="head head-dark">
        <h1>Security</h1>
        <p className="lead">We see numbers and names. Your prompts, the answers and your provider keys never reach us.</p>
      </section>

      <section className="band sees">
        <div>
          <h2>What reaches us</h2>
          <ul>
            <li>Token counts, time and status of each call</li>
            <li>Names of the app, version, model and, if you send one, the user label</li>
            <li>For a repeated step, the tool&apos;s name and a fingerprint of it</li>
          </ul>
        </div>
        <div>
          <h2>What never does</h2>
          <ul>
            <li>Prompts and answers</li>
            <li>Your AI provider keys, which the gateway neither stores nor logs</li>
            <li>AWS access keys: we borrow a role, and you can delete it</li>
          </ul>
        </div>
      </section>

      <section className="band split">
        <h2>How it is protected</h2>
        <Rows
          items={[
            ["Customers kept apart", "Each customer has their own key, stored only as a hash. It can report and read that customer's data and nothing else."],
            ["Borrowing your role", "The role trusts our account only together with a random ID made for you."],
            ["People", "Sign in with Google or a password, through Amazon Cognito. Everyone who signs up gets their own workspace. Viewers can look but not change anything. Our server checks that, not the browser."],
            ["Changes", "Only admins can connect apps, start cost tests or roll back a release. We have no permission to upload code to your account."],
            ["The AI agent", "It can only read, for one customer, and its numbers are checked against the data."],
            ["Our code", "Open source. Every push is tested, and its packages are checked for known weaknesses."],
          ]}
        />
      </section>

      <section className="band dark split">
        <div>
          <h2>What is still open</h2>
          <p className="lead">This is a hackathon project, not a certified product. These are limits you should know about.</p>
        </div>
        <Rows
          items={[
            ["The role is broad", "AWS cannot limit it to the apps you tick, so it may change settings on any Lambda function or ECS service in that account."],
            ["Settings are visible to us", "Reading an app's settings also shows us their values. We use the names and never store or log the values."],
            ["The gateway address holds a secret", "It can end up in your own logs. A caller would still need your provider key."],
            ["Sessions last 8 hours", "Someone you remove from the team stays signed in until theirs runs out."],
          ]}
        />
      </section>
      <section className="band">
        <div className="linkrows">
          <a href="https://github.com/Klaidoscope14/AlphaQHard/blob/master/docs/threat-model.md">Read the full threat model on GitHub</a>
        </div>
      </section>
      <Closing title="Look around first" />
    </>
  );
}
