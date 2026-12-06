# Working on HomeVault

## Git workflow

- Never push directly to `main`. Do all work on a branch (`claude/<topic>`), push it, and open a pull request on GitHub.
- The owner reviews, approves and merges pull requests in GitHub. Don't merge a pull request unless the owner asks for that specific one to be merged.
- Merging to `main` deploys to GitHub Pages via `.github/workflows/deploy.yml`.

## Checks before opening a pull request

- `npx tsc -b`, `npx vitest run`, `npx oxlint src`, `npm run build`
- `supabase/tests/run.sh` runs the database security checks (CI runs them too).
- Schema changes go in `supabase/schema.sql`; call them out in the pull request, since the owner must re-run it in Supabase.
