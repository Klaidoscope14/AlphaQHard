"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Step = "sign-in" | "sign-up" | "code" | "forgot" | "reset" | "new-password" | "authenticator";

const TEXT: Record<Step, { title: string; button: string; busy: string }> = {
  "sign-in": { title: "Welcome back", button: "Sign in", busy: "Signing in…" },
  "sign-up": { title: "Create your account", button: "Create account", busy: "Creating…" },
  code: { title: "Check your email", button: "Confirm", busy: "Setting up your workspace…" },
  forgot: { title: "Reset your password", button: "Send me a code", busy: "Sending…" },
  reset: { title: "Choose a new password", button: "Save and sign in", busy: "Saving…" },
  "new-password": { title: "Choose your password", button: "Save and sign in", busy: "Saving…" },
  authenticator: { title: "One more step", button: "Sign in", busy: "Checking…" },
};

const RULES: [string, (p: string) => boolean][] = [
  ["12 characters", (p) => p.length >= 12],
  ["capital and small letter", (p) => /[A-Z]/.test(p) && /[a-z]/.test(p)],
  ["number", (p) => /\d/.test(p)],
  ["symbol", (p) => /[^A-Za-z0-9\s]/.test(p)],
];

export default function SignIn({ google }: { google: boolean }) {
  const query = useSearchParams();
  const to = query.get("next") ?? "";
  const [step, setStep] = useState<Step>(query.get("new") ? "sign-up" : "sign-in");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [shown, setShown] = useState(false);
  const [session, setSession] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const form = useRef<HTMLFormElement>(null);

  const choosing = step === "sign-up" || step === "reset" || step === "new-password";
  const asksCode = step === "code" || step === "reset" || step === "authenticator";
  const asksEmail = step === "sign-in" || step === "sign-up" || step === "forgot";
  const asksPassword = choosing || step === "sign-in";

  // The cursor is where the next thing is typed or pasted.
  useEffect(() => {
    const inputs = [...(form.current?.querySelectorAll("input") ?? [])];
    (inputs.find((i) => !i.value) ?? inputs[0])?.focus();
  }, [step]);

  function go(next: Step) {
    setStep(next);
    setError(null);
    setNote(null);
    setCode("");
    if (next === "reset" || next === "new-password" || next === "sign-up") setPassword("");
  }

  async function send(what: string, codeNow = code) {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNote(null);
    let leaving = false;
    try {
      const res = await fetch("/auth/password", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ step: what, email, password, code: codeNow, session, to }),
      });
      const got = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(got.error ?? "That did not work. Please try again.");
      if (got.to) {
        leaving = true;
        // The server reads the new cookie, so this is a full page load.
        window.location.assign(got.to);
      } else if (got.next) {
        if (got.session) setSession(got.session);
        if (what === "send-again") setNote("We sent a new code. Older ones no longer work.");
        else go(got.next as Step);
      } else {
        go("sign-in");
        setNote("Your email is confirmed. Sign in to continue.");
      }
    } catch (e) {
      setError(e instanceof Error && e.message !== "Failed to fetch" ? e.message : "We could not reach the server. Check your connection.");
    } finally {
      if (!leaving) setBusy(false);
    }
  }

  function typeCode(raw: string) {
    // Works with whatever was copied: "123 456", "Your code is 123456." and so on.
    const digits = raw.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    setError(null);
    if (digits.length === 6 && code.length < 6 && step !== "reset") void send(step, digits);
  }

  return (
    <div className="enter-box">
      <h1>{TEXT[step].title}</h1>
      {step === "code" && (
        <p className="enter-hint">
          We sent a 6-digit code to <b>{email}</b>. Type it or paste it here.
        </p>
      )}
      {step === "forgot" && <p className="enter-hint">We&apos;ll email you a code to choose a new password.</p>}
      {step === "reset" && (
        <p className="enter-hint">
          If <b>{email}</b> has an account, a code is on its way.
        </p>
      )}
      {step === "new-password" && <p className="enter-hint">This replaces the temporary password from your invitation.</p>}
      {step === "authenticator" && <p className="enter-hint">Enter the code from your authenticator app.</p>}

      {google && (step === "sign-in" || step === "sign-up") && (
        <>
          <a className="enter-google" href={`/auth/google${to ? `?next=${encodeURIComponent(to)}` : ""}`}>
            <svg aria-hidden viewBox="0 0 48 48" width="20" height="20">
              <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
              <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
              <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.77 24c0-1.6.27-3.14.76-4.59l-7.98-6.19A23.94 23.94 0 0 0 0 24c0 3.87.93 7.53 2.56 10.78l7.97-6.19z" />
              <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
            </svg>
            Continue with Google
          </a>
          <p className="enter-or">or with your email</p>
        </>
      )}

      <form
        ref={form}
        onSubmit={(e) => {
          e.preventDefault();
          void send(step);
        }}
      >
        {asksEmail && (
          <label>
            Email
            <input type="email" name="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
        )}
        {asksCode && (
          <label>
            Code
            {/* Plain text, so pasting works everywhere; typeCode keeps the digits. */}
            <input
              className="enter-code"
              type="text"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="000000"
              required
              value={code}
              onChange={(e) => typeCode(e.target.value)}
            />
          </label>
        )}
        {asksPassword && (
          <label>
            <span className="enter-row">
              {choosing ? "New password" : "Password"}
              <button type="button" onClick={() => setShown(!shown)} aria-pressed={shown}>
                {shown ? "Hide" : "Show"}
              </button>
            </span>
            <input
              type={shown ? "text" : "password"}
              name="password"
              autoComplete={choosing ? "new-password" : "current-password"}
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              aria-describedby={choosing ? "rules" : undefined}
            />
          </label>
        )}
        {choosing && (
          <ul id="rules" className="enter-rules" aria-label="Your password needs">
            {RULES.map(([name, ok]) => (
              <li key={name} data-ok={ok(password) || undefined}>
                {name}
              </li>
            ))}
          </ul>
        )}
        {error && (
          <p role="alert" className="enter-error">
            {error}
          </p>
        )}
        {note && (
          <p role="status" className="enter-note">
            {note}
          </p>
        )}
        <button type="submit" className="enter-go" disabled={busy}>
          {busy ? TEXT[step].busy : TEXT[step].button}
        </button>
      </form>

      <div className="enter-links">
        {step === "sign-in" && (
          <>
            <p>
              New here? <button onClick={() => go("sign-up")}>Create an account</button>
            </p>
            <button onClick={() => go("forgot")}>Forgot your password?</button>
          </>
        )}
        {step === "sign-up" && (
          <p>
            Already have an account? <button onClick={() => go("sign-in")}>Sign in</button>
          </p>
        )}
        {step === "code" && (
          <p>
            No email? Check spam, or{" "}
            <button disabled={busy} onClick={() => void send("send-again")}>
              send a new code
            </button>
          </p>
        )}
        {step !== "sign-in" && step !== "sign-up" && <button onClick={() => go("sign-in")}>Back to sign in</button>}
        <p>
          Just looking? <a href="/demo">Try the demo</a>
        </p>
      </div>
    </div>
  );
}
