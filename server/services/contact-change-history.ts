import { sql } from "drizzle-orm";
import { db } from "../db";
import { storage } from "../storage";

export interface ContactChangeActor { id: string; name: string }

/** Only server-resolved identities may be passed here, never request bodies.
 * Transaction-local context is reset by PostgreSQL on commit AND rollback. */
export async function contactChangeActor(userId: string): Promise<ContactChangeActor> {
  const user = await storage.getUser(userId);
  return { id: userId, name: user?.name || "Workspace member" };
}

export async function setContactChangeActor(tx: Pick<typeof db, "execute">, actor?: ContactChangeActor) {
  if (actor) await tx.execute(sql`SELECT set_config('orbit.contact_change_actor', ${JSON.stringify(actor)}, true)`);
}
