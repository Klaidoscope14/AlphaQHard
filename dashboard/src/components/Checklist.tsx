"use client";

// The next thing a new customer has to do, in one line. Disappears when
// everything is done.

import Link from "next/link";
import { useAdmin } from "@/components/Me";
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
  const next = steps.find((s) => !s.done)!;
  return (
    <p className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border px-5 py-3 text-sm">
      <span className="text-muted">
        Set-up: {steps.length - left} of {steps.length} done
      </span>
      <span>
        Next:{" "}
        <Link href={next.href} className="font-medium underline underline-offset-4">
          {next.text}
        </Link>
      </span>
    </p>
  );
}

export default function Checklist({ hasCalls }: { hasCalls: boolean }) {
  return useAdmin() ? <Steps hasCalls={hasCalls} /> : null;
}
