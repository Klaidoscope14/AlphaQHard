"use client";

import Link from "next/link";
import { useState } from "react";

const PAGES = [
  ["/product", "Product"],
  ["/how-it-works", "How it works"],
  ["/security", "Security"],
] as const;

export default function Nav() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <header className="nav" data-open={open} onKeyDown={(e) => e.key === "Escape" && close()}>
      <Link href="/" className="nav-name" onClick={close}>
        AlphaQHard
      </Link>
      <button type="button" className="nav-toggle" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen(!open)}>
        {open ? "Close" : "Menu"}
      </button>
      <nav id="site-menu" aria-label="Main">
        {PAGES.map(([href, name]) => (
          <Link key={href} href={href} onClick={close}>
            {name}
          </Link>
        ))}
        <span className="nav-rule" aria-hidden />
        <a href="/auth/login">Sign in</a>
        <a href="/auth/signup" className="nav-demo">
          Create account <i aria-hidden />
        </a>
      </nav>
    </header>
  );
}
