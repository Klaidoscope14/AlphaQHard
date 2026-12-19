"use client";

// Alerts in Slack and by email, for the important ones.

import { forget } from "@/lib/live";
import { useState } from "react";
import Popup from "@/components/Popup";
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
    help: "In Slack, open Apps, then Incoming Webhooks. Choose a channel and copy the address. It works like a password, so we never show it again.",
  },
  email: {
    title: "Email",
    label: "Address",
    placeholder: "you@example.com",
    help: "Amazon sends you an email first. Alerts start after you click the link in it.",
  },
};

function ChannelRow({ kind, now, available, reload }: { kind: Kind; now?: Channel; available: boolean; reload: () => Promise<void> }) {
  const t = TEXT[kind];
  const { busy, error, run } = useAction();
  const [to, setTo] = useState("");
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const save = (level: Level, address = "") =>
    run(async () => {
      setNote(null);
      await postJSON("/api/channels", { kind, to: address, level }, "PUT");
      setTo("");
      setOpen(false);
      await reload();
    });

  return (
    <li className="p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-3 text-lg">
            {t.title}
            {!now ? null : now.last_error ? (
              <Tag tone="red">Not working</Tag>
            ) : now.confirmed === false ? (
              <Tag tone="amber">Click the link in the email</Tag>
            ) : (
              <Tag tone="mint">On</Tag>
            )}
          </h3>
          <p className="mt-0.5 break-all text-muted">{now ? now.to : available ? "Not set up" : "Available once the platform runs on AWS"}</p>
        </div>
        {available && (
          <button className={now ? "btn" : "btn btn-main"} onClick={() => setOpen(true)}>
            {now ? "Change" : "Set up"}
          </button>
        )}
      </div>
      {now && (
        <>
          {now.last_error && <ErrorText>{now.last_error}</ErrorText>}
          <label className="mt-4 block max-w-xl">
            What to send
            <select className="field mt-1 block w-full" value={now.level} disabled={busy} onChange={(e) => save(e.target.value as Level)}>
              <option value="critical">Only what needs me</option>
              <option value="warning">What needs me, and warnings</option>
            </select>
            <span className="mt-1 block text-xs text-muted">
              {now.level === "critical"
                ? "A budget ran out, an agent keeps repeating itself, or an app was disconnected."
                : "Also when a budget is nearly used up, spending rises suddenly, or a new version costs more."}
            </span>
          </label>
          <div className="mt-2 flex flex-wrap gap-4">
            <button
              className="min-h-10 underline underline-offset-4"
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
              className="min-h-10 text-muted underline underline-offset-4 hover:text-critical"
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
              Turn off
            </button>
          </div>
        </>
      )}
      {note && <p className="mt-2 text-mint-ink">{note}</p>}
      {error && !open && <ErrorText>{error}</ErrorText>}
      {open && (
        <Popup title={`${now ? "Change" : "Set up"} ${kind === "email" ? "email" : t.title} alerts`} onClose={() => setOpen(false)}>
          <form
            className="grid gap-5 text-sm"
            onSubmit={(e) => {
              e.preventDefault();
              save(now?.level ?? "critical", to);
            }}
          >
            <label>
              {t.label}
              <input
                className="field mt-1 block w-full"
                type={kind === "email" ? "email" : "password"}
                autoComplete="off"
                required
                value={to}
                placeholder={t.placeholder}
                onChange={(e) => setTo(e.target.value)}
              />
              <span className="mt-2 block text-muted">{t.help}</span>
            </label>
            {error && <ErrorText>{error}</ErrorText>}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-main" disabled={busy || !to}>
                {now ? "Save" : "Turn on"}
              </button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        </Popup>
      )}
    </li>
  );
}

export default function Channels() {
  const [data, reload, failed] = usePoll<{ channels: Channel[]; email_available: boolean }>("/api/channels", 15_000);
  if (!data) return <Waiting label="Alerts" what="Alert channels" failed={failed} />;
  return (
    <Section label="Alerts" intro="Get the important ones on your phone or in your team's chat.">
      <ul className="panel divide-y divide-border">
        {(["slack", "email"] as const).map((kind) => (
          <ChannelRow
            key={kind}
            kind={kind}
            now={data.channels.find((c) => c.kind === kind)}
            available={kind === "slack" || data.email_available}
            reload={reload}
          />
        ))}
      </ul>
    </Section>
  );
}
