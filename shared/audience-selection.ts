import { z } from "zod";

export const selectedContactIdsSchema = z.object({
  contactIds: z.array(z.string().min(1).max(100)).min(1).max(500)
    .transform(ids => [...new Set(ids)]),
});

export const testRecipientsSchema = z.array(
  z.string().trim().email().max(254).transform(email => email.toLowerCase()),
).min(1).max(10).transform(emails => [...new Set(emails)]);
