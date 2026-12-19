"use client";

// Going from one public page to another: the orange bar comes down with the
// name of the next page, the page changes behind it, and it drops away. Meant
// for the mouse and for touch. With the keyboard, with less motion, or when the
// link opens elsewhere, the page simply changes.

import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

const PAGES: Record<string, string> = { "/": "AlphaQHard", "/product": "Product", "/how-it-works": "How it works", "/security": "Security" };
const CLOSE_MS = 460;

export default function Turn() {
  const router = useRouter();
  const path = usePathname();
  const [to, setTo] = useState<string | null>(null);
  const [state, setState] = useState<"open" | "closing" | "leaving">("open");
  const going = useRef(false);

  useEffect(() => {
    let push: ReturnType<typeof setTimeout>;
    let giveUp: ReturnType<typeof setTimeout>;
    const click = (e: MouseEvent) => {
      const a = (e.target as Element).closest?.("a");
      if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.detail === 0 || a.target) return;
      const url = new URL(a.href);
      const name = PAGES[url.pathname];
      if (url.origin !== location.origin || !name || url.hash || url.pathname === location.pathname) return;
      if (!document.documentElement.classList.contains("motion")) return;
      e.preventDefault();
      e.stopPropagation();
      if (going.current) return;
      going.current = true;
      setTo(name);
      setState("closing");
      push = setTimeout(() => router.push(url.pathname), CLOSE_MS);
      giveUp = setTimeout(() => {
        going.current = false;
        setState("leaving");
      }, 6000);
    };
    document.addEventListener("click", click, true);
    return () => {
      document.removeEventListener("click", click, true);
      clearTimeout(push);
      clearTimeout(giveUp);
    };
  }, [router]);

  useEffect(() => {
    if (!going.current) return;
    going.current = false;
    const id = setTimeout(() => setState("leaving"), 90); // one moment for the new page to be drawn
    return () => clearTimeout(id);
  }, [path]);

  return (
    <div className="turn" data-state={state} aria-hidden onAnimationEnd={(e) => e.target === e.currentTarget && state === "leaving" && setState("open")}>
      <span key={to}>{to}</span>
    </div>
  );
}
