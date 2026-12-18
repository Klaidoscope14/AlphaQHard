// The first page for visitors. Public: no customer data here.
import { Section, Tag } from "@/components/ui";

const POINTS = [
  ["Observe", "See the cost of every AI call within seconds, per app, version, model and conversation."],
  ["Control", "Set a budget. At the limit, calls wait for your answer instead of failing or running up a bill."],
  ["Optimise", "Try a cheaper model on a few live calls and see what it really saves before you switch."],
] as const;

export default function WelcomePage() {
  return (
    <main className="mx-auto w-full max-w-6xl px-6 py-14">
      <header className="max-w-3xl bg-paper">
        <h1 className="text-4xl leading-tight tracking-[-0.03em] sm:text-6xl">Know what your AI agents cost, before the bill does</h1>
        <p className="mt-5 text-lg text-muted">
          A gateway in your own AWS account counts every AI call, keeps apps inside their budget and stops agents stuck in a loop. No code
          changes, and we never see your prompts.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          {/* Plain links: both set cookies on the server and then redirect. */}
          <a href="/demo" className="btn btn-main">
            Try the live demo
          </a>
          <a href="/auth/login" className="btn">
            Sign in
          </a>
        </div>
        <p className="mt-3 text-sm text-muted">The demo needs no account. It shows a made-up shop, and you cannot break anything.</p>
      </header>
      <Section label="What it does">
        <div className="grid gap-3 md:grid-cols-3">
          {POINTS.map(([name, what]) => (
            <div key={name} className="card">
              <Tag tone="mint">{name}</Tag>
              <p className="mt-3">{what}</p>
            </div>
          ))}
        </div>
      </Section>
    </main>
  );
}
