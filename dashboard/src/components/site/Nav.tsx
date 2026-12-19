"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

const PAGES = [
  ["/product", "Product"],
  ["/how-it-works", "How it works"],
  ["/security", "Security"],
] as const;

export default function Nav() {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const bar = useRef<HTMLElement>(null);

  // Out of the way while reading down; back as soon as the visitor scrolls up.
  useEffect(() => {
    let y = window.scrollY;
    const scroll = () => {
      const now = window.scrollY;
      if (Math.abs(now - y) < 6) return;
      bar.current?.toggleAttribute("data-away", now > y && now > 120);
      bar.current?.toggleAttribute("data-solid", now > 120);
      y = now;
    };
    window.addEventListener("scroll", scroll, { passive: true });
    return () => window.removeEventListener("scroll", scroll);
  }, []);

  return (
    <header ref={bar} className="nav" data-open={open} onKeyDown={(e) => e.key === "Escape" && close()}>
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
        <a className="nav-start" href="/auth/signup">
          Create account
        </a>
      </nav>
    </header>
  );
}
