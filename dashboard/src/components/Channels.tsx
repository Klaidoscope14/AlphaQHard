"use client";

// Alerts in Slack and by email, for the important ones.

import { forget } from "@/lib/live";
import { useState } from "react";
import { ErrorText, Section, Tag, Waiting } from "@/components/ui";
import { useAction, usePoll } from "@/lib/poll";
import { postJSON } from "@/lib/types";

type Kind = "slack" | "email";
type Level = "critical" | "warning";
type Channel = { kind: Kind; to: string; level: Level; last_error: string; last_ms: number; confirmed?: boolean };

const TEXT: Record<Kind, { title: string; label: string; placeholder: string; help: string }> = {
  slack: {
    title: "Slack",
    label: "Webhook address",
    placeholder: "https://hooks.slack.com/services/…",
    help: "In Slack: Apps → Incoming Webhooks → choose a channel → copy the address. It works like a password, so we never show it again.",
  },
  email: {
    title: "Email",
    label: "Address",
    placeholder: "you@example.com",
    help: "Amazon sends a confirmation email first. Alerts start once the link in it is clicked.",
  },
};

function ChannelCard({ kind, now, available, reload }: { kind: Kind; now?: Channel; available: boolean; reload: () => Promise<void> }) {
  const t = TEXT[kind];
  const { busy, error, run } = useAction();
  const [to, setTo] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const save = (level: Level, address = "") =>
    run(async () => {
      setNote(null);
      await postJSON("/api/channels", { kind, to: address, level }, "PUT");
      setTo("");
      await reload();
    });

  return (
    <article className="card text-sm">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg tracking-tight">{t.title}</h3>
        {!now ? (
          <Tag>Off</Tag>
        ) : now.last_error ? (
          <Tag tone="red">Not working</Tag>
        ) : now.confirmed === false ? (
          <Tag tone="amber">Waiting for confirmation</Tag>
        ) : (
          <Tag tone="mint">On</Tag>
        )}
      </div>
      {now && (
        <>
          <p className="mt-2 break-all text-muted">{now.to}</p>
          {now.last_error && <ErrorText>{now.last_error}</ErrorText>}
          <label className="mt-3 block">
            Send
            <select className="field mt-1 block" value={now.level} disabled={busy} onChange={(e) => save(e.target.value as Level)}>
              <option value="critical">Only what needs me now (budget reached, stuck agents, disconnected apps)</option>
              <option value="warning">Also warnings (budget nearly used, spikes, dearer releases)</option>
            </select>
          </label>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                setNote(null);
                if (await run(() => postJSON("/api/channels/test", { kind }))) setNote("Sent. Check that it arrived.");
                await reload();
              }}
            >
              Send a test
            </button>
            <button
              className="text-red-ink underline"
              disabled={busy}
              onClick={() => {
                if (!window.confirm(`Stop sending alerts to ${t.title}?`)) return;
                run(async () => {
                  const r = await fetch(`/api/channels?kind=${kind}`, { method: "DELETE" });
                  forget();
                  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "could not remove it");
                  await reload();
                });
              }}
            >
              Remove
            </button>
          </div>
        </>
      )}
      {!available ? (
        <p className="mt-3 text-muted">Available once the platform runs on AWS.</p>
      ) : (
        <form
          className="mt-4"
          onSubmit={(e) => {
            e.preventDefault();
            save(now?.level ?? "critical", to);
          }}
        >
          <label>
            {now ? `New ${t.label.toLowerCase()}` : t.label}
            <input
              className="field mt-1 block w-full"
              type={kind === "email" ? "email" : "password"}
              autoComplete="off"
              required
              value={to}
              placeholder={t.placeholder}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <p className="mt-2 text-xs text-muted">{t.help}</p>
          <button className="btn btn-main mt-3" disabled={busy || !to}>
            {now ? "Replace" : "Turn on"}
          </button>
        </form>
      )}
      {note && <p className="mt-2 text-mint-ink">{note}</p>}
      {error && <ErrorText>{error}</ErrorText>}
    </article>
  );
}

export default function Channels() {
  const [data, reload, failed] = usePoll<{ channels: Channel[]; email_available: boolean }>("/api/channels", 15_000);
  if (!data) return <Waiting label="Alerts" what="Alert channels" failed={failed} />;
  return (
    <Section label="Alerts" intro="Every alert is on the dashboard. The important ones can also reach you elsewhere.">
      <div className="grid gap-3 md:grid-cols-2">
        {(["slack", "email"] as const).map((kind) => (
          <ChannelCard
            key={kind}
            kind={kind}
            now={data.channels.find((c) => c.kind === kind)}
            available={kind === "slack" || data.email_available}
            reload={reload}
          />
        ))}
      </div>
    </Section>
  );
}
