#!/bin/bash
set -e

# Dependencies are managed by Replit's package manager — no npm install needed.
# Apply the additive newsletter development schema here, not at application
# startup. Production receives schema changes only through Publish.
npx tsx script/development/apply-newsletter-schema.ts
npx tsx script/development/reconcile-quota-schema.ts
echo "Post-merge setup complete."
