"use client";

import { forget } from "@/lib/live";
import { useState } from "react";
import { useMe } from "@/components/Me";
import Popup from "@/components/Popup";
import { ErrorText, Section, Waiting } from "@/components/ui";
import { useAction, usePoll } from "@/lib/poll";
import { postJSON } from "@/lib/types";

type Role = "admin" | "viewer";
type Member = { email: string; role: Role; added_by: string };

export default function Team() {
  const me = useMe();
  const [data, reload, failed] = usePoll<{ members: Member[]; invites_available: boolean }>("/api/team", 30_000);
  const { busy, error, run } = useAction();
  const [email, setEmail] = useState("");
  const [open, setOpen] = useState(false);
  const [role, setRole] = useState<Role>("viewer");
  if (!data) return <Waiting label="Team" what="Your team" failed={failed} />;
  const put = (address: string, as: Role) =>
    run(async () => {
      await postJSON("/api/team", { email: address, role: as }, "PUT");
      await reload();
    });
  return (
    <Section
      label="Team"
      intro="Admins can change things. Viewers can only look."
      aside={
        data.invites_available && (
          <button className="btn" onClick={() => setOpen(true)}>
            Invite someone
          </button>
        )
      }
    >
      <div className="panel px-5 py-3 text-sm">
        {data.members.length > 0 && (
          <ul className="divide-y divide-border">
            {data.members.map((m) => {
              const self = m.email === me?.user.toLowerCase();
              return (
                <li key={m.email} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className="break-all">
                    {m.email} {self && <span className="text-muted">(you)</span>}
                  </span>
                  <span className="flex items-center gap-3">
                    <select
                      aria-label={`Role of ${m.email}`}
                      className="field"
                      value={m.role}
                      disabled={busy || self || !data.invites_available}
                      onChange={(e) => put(m.email, e.target.value as Role)}
                    >
                      <option value="admin">Admin</option>
                      <option value="viewer">Viewer</option>
                    </select>
                    {!self && data.invites_available && (
                      <button
                        className="min-h-10 text-muted underline underline-offset-4 hover:text-critical"
                        disabled={busy}
                        onClick={() => {
                          if (!window.confirm(`Remove ${m.email}? They can no longer sign in. If they are signed in now, that ends within 8 hours.`)) return;
                          run(async () => {
                            const r = await fetch(`/api/team?email=${encodeURIComponent(m.email)}`, { method: "DELETE" });
                            forget();
                            if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "could not remove them");
                            await reload();
                          });
                        }}
                      >
                        Remove
                      </button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {!data.invites_available && (
          <p className="text-muted">Inviting people works once the platform runs on AWS. On your own machine there is no sign-in.</p>
        )}
        {error && !open && <ErrorText>{error}</ErrorText>}
      </div>
      {open && (
        <Popup title="Invite someone" onClose={() => setOpen(false)}>
          <form
            className="grid gap-5 text-sm"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await put(email, role)) {
                setEmail("");
                setOpen(false);
              }
            }}
          >
            <label>
              Their email address
              <input className="field mt-1 block w-full" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              They can
              <select className="field mt-1 block w-full" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="viewer">Look at everything, change nothing (viewer)</option>
                <option value="admin">Look at and change everything (admin)</option>
              </select>
            </label>
            {error && <ErrorText>{error}</ErrorText>}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-main" disabled={busy}>
                Invite
              </button>
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        </Popup>
      )}
    </Section>
  );
}
