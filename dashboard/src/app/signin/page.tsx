import type { Metadata } from "next";
import { Suspense } from "react";
import { connection } from "next/server";
import Link from "next/link";
import { archivo, plex } from "@/lib/fonts";
import SignIn from "./SignIn";
import "./signin.css";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

async function Form() {
  await connection(); // the same build runs with and without Google
  return <SignIn google={process.env.GOOGLE_SIGNIN === "1"} />;
}

export default function SignInPage() {
  return (
    <div className={`enter ${archivo.variable} ${plex.variable}`}>
      <aside className="enter-side">
        <Link href="/" className="enter-name">
          AlphaQHard
        </Link>
        <div className="enter-stack" aria-hidden>
          {Array.from({ length: 14 }, (_, i) => (
            <i key={i} style={{ "--i": i } as React.CSSProperties} />
          ))}
        </div>
        <p className="enter-line">See what your AI agents cost before the bill arrives.</p>
      </aside>
      <main className="enter-main">
        <Suspense fallback={<div className="enter-box" />}>
          <Form />
        </Suspense>
      </main>
    </div>
  );
}
