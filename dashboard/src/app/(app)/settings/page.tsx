"use client";

import Channels from "@/components/Channels";
import { useAdmin, useMe } from "@/components/Me";
import Prices from "@/components/Prices";
import Team from "@/components/Team";
import { Page } from "@/components/ui";

export default function SettingsPage() {
  const admin = useAdmin();
  const me = useMe();
  return (
    <Page narrow title="Settings" intro="Who can sign in, where alerts go, and what your models cost.">
      {admin && (
        <>
          <Channels />
          <Team />
        </>
      )}
      <Prices />
      {me && !admin && <p className="mt-6 text-sm text-muted">Only admins see the team and alert settings.</p>}
    </Page>
  );
}
