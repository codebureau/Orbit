# Orbit: agent instructions

The canonical, tool-agnostic rules for any coding agent in this repo. Read first:
[`docs/requirements.md`](docs/requirements.md), [`CONTEXT.md`](CONTEXT.md) and
[`docs/adr/`](docs/adr/).

## Non-negotiable rules

1. **This repo is public. No real household data, ever.**
   - Examples, tests, docs, issues, PRs, commit messages and screenshots use the **invented sample
     household** below. Make examples representative of real situations, never a copy of the owner's:
     change the things, quantities, days and suppliers.
   - Never include real names, suppliers, order details, addresses, collection days, host names or
     private network addresses. If unsure whether something is real, treat it as real.
   - Real notes and samples live only in `private/` (gitignored).
2. **No secrets in the repo.** Use environment variables, with placeholders in `.env.example`.
3. **Orbit suggests; it never decides.** It never places orders and never records a guess as fact.
   Estimates are labelled as estimates.
4. **Notifications are rationed.** One Daily summary, one Last-day nudge per Item, and a Routine's own
   time only where a Person chose it, and what others did for or gave to a Person (ADR-0011). A new kind of
   notification needs an ADR.
5. **Everything belongs to a Household, and every recorded action names a Person** (ADR-0002). Never
   write code that assumes there is only one of either.
6. **Thinnest change that reaches a visible outcome.** Don't build what a later milestone needs.
7. **Fluid, not tabular.** Screens follow "Look and feel" in `docs/requirements.md`: cards and plain
   sentences, one-tap actions, no tables or long forms. Build them from the parts in
   [`docs/design.md`](docs/design.md).

## The invented sample household

"Sample House": Alex and Sam, with two cats. Cat litter (15 kg bag, lasts about 5 weeks, 3-day
Lead time), tea (noticed, two boxes at a time), a monthly cat treatment (1 tablet and half a tablet),
a window clean every 12 weeks, and bins collected on Thursday. Suppliers are "Example Pets" and
"Example Teas".

## Vocabulary

Use the terms in `CONTEXT.md` exactly, in code, UI and prose; the `_Avoid_` lists bind. Adding a term
that names something already decided is routine. Adding one that makes a decision needs an ADR.

## Layout and commands

`shared/` holds pure rules used by both sides (no I/O), `server/` the API, storage and scheduler, and
`web/` the phone app. Node runs the TypeScript directly, so the server has no build step.

| Purpose | Command |
|---|---|
| Develop | `npm run dev` (open the address Vite prints) |
| Sign in when no device is left | `npm run device-code` on the server prints a code |
| Types, lint, tests | `npm run typecheck` · `npm run lint` · `npm test` |
| Fix formatting | `npm run format` |
| Browser tests | `npm run build`, then `npm run e2e` (once: `npx playwright install chromium`) |
| One browser test file | `npm run e2e -- <name>`, such as `history`, with those it follows |
| Make the help site in `dist-site/` | `npm run build`, then `npm run site` |
| Try a pull request | `scripts\review <number>`, then http://localhost:8462 (`stop`, `reset`) |
| Release to the home server (maintainer only) | `deploy\deploy <tag>`: [`docs/deploy.md`](docs/deploy.md) |
| Run in a container | `docker compose up --build`, then http://localhost:8460 |

The checks are independent, so run them at the same time. Use a throwaway `ORBIT_DATA_DIR` and
`ORBIT_PORT` for manual checks; `ORBIT_DATA_DIR=:memory:` keeps nothing.
A new database prints its setup code in the server log.

Every `/api/` route needs a signed-in Person unless marked `public`, and `:householdId` in its address
is checked before the route runs. Put household data under `/api/households/:householdId/`. One that isn't a
GET is refused to a Person who can only use things unless it is marked `USE`, or the thing in its address is
Just me for them; a `USE` route's handler then checks what they may do it to.

Reminders are decided and sent by the server (`server/src/reminders.ts`, ADR-0004); their times and
wording are pure rules in `shared/src/reminders.ts`. Set `ORBIT_PUSH=off` in any automated run so it
never contacts a real push service.

A new action is a `Change` (`shared/src/changes.ts`): the phone shows it at once, keeps it in
`web/src/store.ts` and sends it in order. The server must accept it twice without recording it twice,
and take `ago` (seconds since it was done) instead of a time from the phone's clock. A late
change must not replace something newer. A route that takes the id of something new says so in its `makes`
config, so that one already in use is refused.

## Privacy guards

| Guard                       | Blocks                                                                          |
| --------------------------- | ------------------------------------------------------------------------------- |
| gitleaks (`.gitleaks.toml`) | Secrets, email addresses, mobile numbers, order numbers, private host names     |
| `scripts/guard_paths.py`    | `private/`, databases, receipts, emails, phone photos, env files                |
| `scripts/guard_denylist.py` | Personal terms in `private/denylist.txt`, in files, commit messages and PR text |

They run as pre-commit hooks and in CI (`security.yml`). Set up once per clone:
`uv tool install pre-commit`, then `pre-commit install`. Check a PR body before posting it:
`python scripts/guard_denylist.py --text <file>`. Never bypass a guard. If one is wrong, fix the
rule and add a test. Guard tests:
`uv run --no-project --with pytest --with pytest-xdist python -m pytest -q -n auto scripts/tests`.

## Git workflow

- Never commit to `main`. One branch and one PR per slice, referencing its issue.
- **Agents never merge.** That is always the maintainer's action, even when told a PR is approved.
- Agents may commit, push and open **draft** PRs without asking. A dependent slice may stack on an
  unmerged branch; its PR says which PR it builds on.
- No force-push to `main`, no `--no-verify`, no bypassing checks.
- Every PR has a **How to test** section: exact steps and expected results, using the sample household.
  The maintainer follows them in the review slot (`scripts\review <number>`), which starts signed out
  with the Items in `scripts/sample.ts`.

## Testing

- Date, supply and reminder rules are **pure functions** with the clock passed in, tested on their
  own, including daylight-saving changes and month ends.
- Storage and API tests use a real temporary SQLite database, not mocks.
- For date, supply, sync and sign-in code, break the code once to prove the test catches it.
- Agents never deploy to the real host.
