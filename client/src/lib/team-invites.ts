export interface TeamInvite {
  email: string;
  role: string;
}

/** Send a team invite. Throws with the server's message when it is refused. */
export async function postTeamInvite(invite: TeamInvite) {
  const res = await fetch("/api/team/invites", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify(invite),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Failed to send invite");
  return data;
}

/** The server refuses invites past a Stripe subscription's seat count with this message. */
export function isSeatLimitError(err: unknown): err is Error {
  return err instanceof Error && err.message.toLowerCase().includes("seat limit reached");
}

/** Add one seat to the tenant's Stripe subscription. */
export async function addSubscriptionSeat() {
  const statusRes = await fetch("/api/billing/status", { credentials: "include" });
  const status = statusRes.ok ? await statusRes.json() : null;
  const seatRes = await fetch("/api/billing/update-seats", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    body: JSON.stringify({ seats: (status?.seatCount ?? 1) + 1 }),
  });
  if (!seatRes.ok) {
    const seatErr = await seatRes.json().catch(() => ({}));
    throw new Error(seatErr.error || "Failed to add seat to your subscription");
  }
}

/**
 * Send an invite. At the subscription's seat limit, ask whether to buy one
 * more seat and, if the admin agrees, add it and send the invite again.
 */
export async function sendInviteAddingSeatIfNeeded(
  invite: TeamInvite,
  confirm: (message: string) => boolean = (message) => window.confirm(message),
  // Stripe's webhook refreshes the seat count; give the server a moment to see it.
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
) {
  try {
    return await postTeamInvite(invite);
  } catch (err) {
    if (!isSeatLimitError(err)) throw err;
    if (!confirm(`${err.message}\n\nWould you like to add 1 seat to your subscription now and re-send this invite?`)) throw err;
    await addSubscriptionSeat();
    await wait(1500);
    return await postTeamInvite(invite);
  }
}
