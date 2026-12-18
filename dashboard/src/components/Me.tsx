"use client";

// Who is signed in. Also notices when the sign-in has run out.

import { createContext, useContext, useEffect, useState } from "react";

type Me = { user: string; admin: boolean; canSignOut: boolean; demo: boolean };

const MeContext = createContext<Me | null>(null);

/** Whether to show controls that change things. The server checks again. */
export function useAdmin(): boolean {
  return useContext(MeContext)?.admin ?? false;
}
export const useMe = () => useContext(MeContext);

export function MeProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    // Read here rather than with usePathname, so the provider around the whole
    // app needs no Suspense boundary. The public page is only ever a first visit.
    if (window.location.pathname === "/welcome") return;
    async function load() {
      const r = await fetch("/api/me", { cache: "no-store" }).catch(() => null);
      if (r?.status === 401) {
        // Not a page: it leaves for Cognito, so it needs a full navigation.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.href = `/auth/login?next=${encodeURIComponent(window.location.pathname)}`;
      } else if (r?.ok) {
        setMe(await r.json());
      }
    }
    const first = setTimeout(load, 0);
    const id = setInterval(load, 60_000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, []);
  return <MeContext value={me}>{children}</MeContext>;
}
