# 0001. A TypeScript web app in one container on a home server

**Status:** Accepted

Orbit is used mostly from a phone, needs timed notifications, and should keep its data at home. It is
an installable web app (PWA) with a Node server and SQLite, all TypeScript, shipped as one container
on an always-on home server that phones reach over a private network (VPN).

## Considered options

- **Shared web hosting.** Reachable anywhere, but idle apps may be put to sleep, so timed reminders
  depend on outside scheduling. Data also leaves the home.
- **A native app.** Better sharing and notifications, but slower to build and distribute. An earlier
  project showed web push arriving on Android and iPhone with the screen locked.
- **Python on the server.** Familiar from another project, but one language shares the date and
  supply rules between phone and server, and keeps a later native app easier.

## Consequences

- The phone needs the VPN to load fresh data, so captures are saved on the phone and sent later.
- Sharing with someone not on the VPN needs a public tunnel, to be decided then.
- Push messages pass through Google's or Apple's servers. Their contents are encrypted.
- The container must stay portable: no dependence on a particular host or VPN product.
