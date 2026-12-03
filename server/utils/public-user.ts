import type { User } from "@shared/schema";

/**
 * A user record that is safe to send to a browser: the password hash and the
 * Microsoft Graph tokens (Planner, mail and calendar access) never leave the
 * server, including to the user themselves or to admins listing their team.
 */
export type PublicUser = Omit<User, "password" | "graphAccessToken" | "graphRefreshToken">;

export function toPublicUser<T extends Partial<User>>(user: T): Omit<T, "password" | "graphAccessToken" | "graphRefreshToken"> {
  const { password: _password, graphAccessToken: _access, graphRefreshToken: _refresh, ...rest } = user;
  return rest;
}
