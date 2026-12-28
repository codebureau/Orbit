# 0005. Releases are built on the home server, from a tag

**Status:** Accepted

A release is a Git tag on `main`. `deploy <tag>` connects to the home server over SSH, checks
out that tag, builds the image there, backs up the data and starts it. Only the maintainer runs it.
Pull requests are tried first with `review <number>`, on one fixed local address with sample
data.

## Considered options

- **An image registry.** The server would only download, but it needs an account, sign-in on the
  server and a build pipeline, for one server.
- **Deploying automatically after a merge.** Household data would move to a new version before anyone
  had tried it, and GitHub would need a way into the home network.

## Consequences

- The server's name, user and folder live only in `deploy/target.local.env`, which is not committed.
- The backup is made by the new release after it is built, so it works even if Orbit isn't running, and
  a release too old for the data is refused before the running app is touched.
- Going back across a change to how data is stored means restoring a backup, which loses what was
  recorded since.
- Backups stay on the server. The maintainer's computer fetches a copy each day, so the server needs no
  sign-in details for a cloud service. Copies stop while that computer is off, so Orbit says when there
  hasn't been one for a week.
- HTTPS is a separate step (`deploy https`), so Orbit doesn't depend on Tailscale (ADR-0001).
