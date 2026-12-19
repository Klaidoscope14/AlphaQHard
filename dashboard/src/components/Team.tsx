"use client";

import { forget } from "@/lib/live";
import { useState } from "react";
import { useMe } from "@/components/Me";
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
  const [role, setRole] = useState<Role>("viewer");
  if (!data) return <Waiting label="Team" what="Your team" failed={failed} />;
  const put = (address: string, as: Role) =>
    run(async () => {
      await postJSON("/api/team", { email: address, role: as }, "PUT");
      await reload();
    });
  return (
    <Section label="Team" intro="Admins can change things. Viewers can look at everything and change nothing.">
      <div className="card text-sm">
        {data.members.length > 0 && (
          <ul className="mb-5 divide-y divide-line">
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
                        className="text-red-ink underline"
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
        {data.invites_available ? (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await put(email, role)) setEmail("");
            }}
          >
            <label className="min-w-56 flex-1">
              Invite by email
              <input className="field mt-1 block w-full" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </label>
            <label>
              Role
              <select className="field mt-1 block" value={role} onChange={(e) => setRole(e.target.value as Role)}>
                <option value="viewer">Viewer</option>
                <option value="admin">Admin</option>
              </select>
            </label>
            <button className="btn btn-main" disabled={busy}>
              Invite
            </button>
          </form>
        ) : (
          <p className="text-muted">Inviting people works once the platform runs on AWS. On your own machine there is no sign-in.</p>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </Section>
  );
}
