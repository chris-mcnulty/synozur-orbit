---
name: Password expiry and session cut-off
description: Why admin-forced password expiry uses a per-session sign-in stamp; read before adding any new sign-in path.
---

Sessions are cut off by comparing a per-session sign-in stamp with the user's last expiry time, never by deleting stored sessions. The cut-off is permanent: it stays in force after the user sets a new password elsewhere.
**Why:** must work identically with the PostgreSQL and Redis session stores, which cannot be enumerated by user; clearing the flag must not revive idle pre-expiry sessions.
**How to apply:** every new sign-in path (password, SSO, invite, any future one) must stamp the session via the shared helper, or the user is signed out on every request after any expiry. Any new session-trusting route family outside /api (like private downloads) must be added to the gate, and its path checks must be case-insensitive because Express routing is.

Known gap: a password account that later linked Google is labelled as Google sign-in and so treated as SSO-only, though its old password still works. Fixing it needs a stored "has a real Orbit password" signal; the hash cannot tell.
