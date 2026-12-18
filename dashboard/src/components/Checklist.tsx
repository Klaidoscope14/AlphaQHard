"use client";

// What a new customer still has to do. Disappears when everything is done.

import Link from "next/link";
import { useAdmin } from "@/components/Me";
import { Section } from "@/components/ui";
import { usePoll } from "@/lib/poll";

function Steps({ hasCalls }: { hasCalls: boolean }) {
  const [connect] = usePoll<{ connection: { status: string } | null }>("/api/connect/status", 30_000);
  const [limits] = usePoll<{ budgets: unknown[] }>("/api/limits/state", 30_000);
  const [channels] = usePoll<{ channels: unknown[] }>("/api/channels", 30_000);
  if (!connect || !limits || !channels) return null;
  const steps = [
    { done: connect.connection?.status === "connected", text: "Connect your AWS account", href: "/connect" },
    { done: hasCalls, text: "See your first AI call", href: "/connect" },
    { done: (limits.budgets ?? []).length > 0, text: "Set a budget", href: "/control" },
    { done: (channels.channels ?? []).length > 0, text: "Send alerts to Slack or email", href: "/settings" },
  ];
  const left = steps.filter((s) => !s.done).length;
  if (left === 0) return null;
  return (
    <Section label="Getting started" intro={`${left} ${left === 1 ? "step" : "steps"} left.`}>
      <ol className="card grid gap-2 text-sm sm:grid-cols-2">
        {steps.map((s) => (
          <li key={s.text} className="flex items-center gap-3">
            <span className={`mono flex h-5 w-5 items-center justify-center ${s.done ? "bg-mint text-mint-ink" : "bg-wash"}`} aria-hidden>
              {s.done ? "✓" : ""}
            </span>
            {s.done ? (
              <span className="text-muted line-through">{s.text}</span>
            ) : (
              <Link href={s.href} className="underline">
                {s.text}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </Section>
  );
}

export default function Checklist({ hasCalls }: { hasCalls: boolean }) {
  return useAdmin() ? <Steps hasCalls={hasCalls} /> : null;
}
