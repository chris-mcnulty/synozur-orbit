import { useState, useSyncExternalStore } from "react";
import { getTabContextSnapshot, subscribeTabContext } from "@/lib/tabContext";
import HubspotRolloutReadiness from "./HubspotRolloutReadiness";

/** Administrative diagnostics load only when explicitly opened in Settings. */
export default function HubspotEmailDiagnostics({ connected, outboundAllowed, isAdmin }: {
  connected: boolean; outboundAllowed: boolean; isAdmin: boolean;
}) {
  const context = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  if (!isAdmin || !connected || !outboundAllowed) return null;
  return <ScopedDiagnostics key={context} />;
}

function ScopedDiagnostics() {
  const [open, setOpen] = useState(false);
  return <details className="rounded-md border p-3" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-medium">Advanced email diagnostics</summary>
    {open && <div className="pt-3">
      <p className="mb-3 text-xs text-muted-foreground">HubSpot email setup, subscription mappings, and sync troubleshooting.</p>
      <HubspotRolloutReadiness isAdmin />
    </div>}
  </details>;
}
