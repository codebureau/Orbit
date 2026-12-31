# Running Orbit at home

Orbit runs as one container on an always-on computer at home. You put releases on it from your own
computer with `deploy\deploy`, over SSH. Why it works this way: [ADR-0005](adr/0005-releases-are-built-on-the-home-server.md).

The commands below are for Windows, in Orbit's folder. Elsewhere, use
`node scripts/deploy.ts` and `node scripts/review.ts`. To leave the folder name out, add `deploy` and `scripts` to your `PATH`, but not if
another project's `deploy` and `review` are already on it.

## Before the first time

The server needs:

- Git, and Docker with Compose
- SSH that signs in with a key, so `ssh <user>@<server-name>` works without asking for a password
- a user who can run `docker` without `sudo`

Other apps can run there too. Orbit keeps to its own folder and container, and uses port 8460, which
`setup` checks is free. To use another, set `ORBIT_PUBLISH_PORT`.

Then describe it, on your own computer:

1. Copy `deploy/target.example.env` to `deploy/target.local.env`. Git ignores the copy. Never commit it.
2. Fill in everything in angle brackets. `deploy\deploy` names anything you miss.

If Orbit's folder is somewhere only root can write, such as `/opt/orbit`, make it on the server first
and give it to the user who signs in: `sudo install -d -o "$USER" /opt/orbit`.

## Releases

There is nothing to do first. When you deploy a version that doesn't exist yet, it is made from the
latest `main` on GitHub, whatever is checked out on your computer. It must come after the newest one.

A release is a Git tag. Never move one: the server refuses a tag that has changed.

Each new tag also puts [How to use Orbit](https://codebureau.github.io/Orbit/) on GitHub Pages as it is in that
release (`.github/workflows/site.yml`). Your server has no part in it, and nothing on it is sent. Turn it on once,
before the first tag: in the repo's **Settings**, choose **Pages**, then **GitHub Actions** as the source. To make
it again, run **Help site** from the repo's **Actions** with the tag.

## Put it on the server

| When | Command |
|---|---|
| The first time | `deploy\deploy setup v0.1.0` |
| After that | `deploy\deploy v0.2.0` |

It builds the release and backs up the data before it touches the running app. Then it swaps the app
over, which takes a few seconds, and waits until that exact release answers. If the build or the
backup fails, Orbit carries on running as it was.

The first time, it ends by printing the setup code. You need it to create the first Person.

## Give phones an address

Phones need HTTPS to install Orbit and receive notifications. Orbit itself listens only on the server,
so something has to pass HTTPS on to it. If the server and phones are on Tailscale:

1. In Tailscale's admin console, turn on MagicDNS and HTTPS certificates.
2. Run `deploy\deploy https`.
3. Open the address it prints on your phone, then choose **Install app** or **Add to Home screen**.

You only need to do this once. It won't replace another app's address, and it refuses a port that is
open to the whole internet. If the port is taken, set another `DEPLOY_HTTPS_PORT`.

The first time, Tailscale may print a link and wait. Open it and allow HTTPS, and the command carries
on.

If Tailscale says access is denied, run `sudo tailscale set --operator=$USER` on the server once.

Any other HTTPS front end works too, if it passes on the original `Host` and sets
`X-Forwarded-Proto: https`.

## Let someone else in

They need to reach the server before an invitation from Orbit can work. On Tailscale, share only the server
with them, and only the port Orbit is on.

1. In Tailscale's admin console, open **Access controls**. **A rule whose `src` is `*` includes people you
   share with, so it lets them reach everything on the server.** In each one, change `"*"` to
   `"autogroup:member", "autogroup:tagged"`, which is only your own devices.
2. Add a rule for them, with the port in the address `deploy\deploy https` printed:
   `{ "src": ["autogroup:shared"], "dst": ["*"], "ip": ["tcp:8460"] }`
3. Save, and check that your own phone still opens Orbit.
4. On the **Machines** page, choose **Share** for the server and send them the link. They install Tailscale,
   make an account and accept.
5. In Orbit, tap your name, **People in** your home, then **Invite someone**. Choose whether they can
   change things or only use them.

To check the limit, have them open another app on the server from their phone. It shouldn't load. Removing
someone in Orbit doesn't stop sharing the server: do that from the same **Share** menu.

## Go back

`deploy\deploy v0.1.0` puts the older release back and keeps the data.

If a newer release has changed how data is stored, the older one can't read it. The command says so,
changes nothing, and names the newest backup that release can read. To use it:

```
deploy\deploy restore v0.1.0 <backup>
```

**This loses everything recorded since that backup.** The data being replaced is backed up first, so
you can undo it the same way.

## Backups

Orbit backs itself up every day and before every deploy. A backup is only kept once it has been restored
into a temporary folder and opened there. The server keeps the newest fourteen, and always the newest
that each older release can read. Tap your name in the app to see when the last one was made. If there
hasn't been one for three days, the home screen says so.

**Those are on the same disk as the data, so they don't protect against losing the server.** Have your
own computer bring one here every day. Run this once, on Windows:

```
deploy\deploy backup daily
```

It makes a backup and copies it here straight away, then sets up a scheduled task called "Orbit backup".

- The task looks every hour, so it catches up after the computer has been off, but copies only once a
  day. It runs while you are signed in to Windows, and shows no window.
- Each copy is tested by restoring it to a temporary folder. One that fails is not kept.
- What it last did is in `private/backup.log`.
- If Orbit hears of no copy for a week, its home screen says so.
- Run the command again if you move this folder, or if Node.js moves, as some updates do. The task runs
  whatever is checked out here: a release before v0.6.0 refuses, and copies nothing.

`deploy\deploy backup stop` ends it and keeps the copies. `deploy\deploy backup` makes one copy now.

Copies go to `private/backups`, which Git ignores, or to `DEPLOY_BACKUPS` in `deploy/target.local.env`,
which can be a folder that OneDrive or similar sends to the cloud. **They are not encrypted, and hold
everything recorded in Orbit, photos included,** so keep them somewhere private. The newest 30 are kept, then the last one
of each month. Nothing else in the folder is touched, so rename one to keep it.

### If the server is lost

1. Set up a new one: `deploy\deploy setup v0.3.0`, with the release you were using.
2. Copy the backup to the server, into Orbit's folder.
3. In that folder, run `docker compose cp <backup> orbit:/data/backups/`.
4. On your own computer, run `deploy\deploy restore v0.3.0 <backup>`.

## If something goes wrong

- **What happened:** `docker compose logs orbit`, in Orbit's folder on the server.
- **No signed-in device left:** `docker compose exec orbit node server/src/device-code.ts` prints a
  code.

## Try a pull request first

`scripts\review 14` serves pull request 14 at http://localhost:8462 with the sample household, and
prints how to test it and a code to sign in with. It finds the branch by itself. It uses its own copy of the code, in a folder next
to this one, and its own data. It refuses pull requests from other people's copies of the repo,
because it runs their code on your computer.

| When | Command |
|---|---|
| You have finished | `scripts\review stop` |
| You want to start again with fresh sample data | `scripts\review reset`, then `scripts\review 14` |
