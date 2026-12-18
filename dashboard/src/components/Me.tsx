"use client";

// Who is signed in. Also notices when the sign-in has run out.

import { createContext, useContext, useEffect, useState, useSyncExternalStore } from "react";

type Me = { user: string; admin: boolean; canSignOut: boolean; demo: boolean };

const MeContext = createContext<Me | null>(null);

const never = () => () => {};

/** Null until known, and while React attaches to the server's HTML: the answer
 * can arrive before a later part of the page is ready, which then would not match. */
export function useMe(): Me | null {
  const me = useContext(MeContext);
  const attached = useSyncExternalStore(never, () => true, () => false);
  return attached ? me : null;
}

/** Whether to show controls that change things. The server checks again. */
export function useAdmin(): boolean {
  return useMe()?.admin ?? false;
}

export function MeProvider({ children }: { children: React.ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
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
