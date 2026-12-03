---
name: No data files in Git
description: Database dumps, backups and CSV/XLSX import-export files must never be committed or pushed to GitHub.
---
The user requires that database dumps, backups and import/export data files (CSV, TSV, XLSX, dump, SQL dump, backups/ folders) never reach GitHub. They are ignored in .gitignore. In December 2026, GitHub history was rewritten and force-pushed to purge production dumps and prod-snapshot CSVs, and the local copies were deleted.

**Why:** two full production database dumps and a production CSV snapshot had been committed and synced to GitHub.

**How to apply:** write generated data files only to ignored locations and delete them when done. Never use git add -f on them. Old pull-request refs on GitHub can still expose purged commits until GitHub Support removes them.
