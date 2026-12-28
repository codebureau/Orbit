# 0004. Notifications go through the browser makers' push services

**Status:** Accepted

A web app can only wake a locked phone through its browser maker's push service (Google's for
Chrome on Android). Alternatives were a separate notification app such as ntfy, which each Person
would have to install and set up, or a native app, which Orbit may become later but isn't now.

The home server decides what to send and when. The message is encrypted for the phone, so the push
service sees only that this server sent something to that device, and when.

## Consequences

- The server needs to reach the internet to send. The phone receives a notification away from home
  without the VPN, but opening Orbit or tapping one of its buttons still needs it.
- The server only contacts known push services, because the address comes from the phone. A browser
  that uses another one can't have notifications until it is added in `server/src/push.ts`.
- The server's push identity is made once and kept in the database. If it is lost,
  each device stops getting notifications until Orbit is next opened on it.
- Each reminder is decided once a day and ticked off for each device when the push service accepts
  it. If the server stops between those two moments the phone is sent it again, and the second
  replaces the first without sounding. Repeating quietly was chosen over ever losing one.
- A reminder the server couldn't send on time is still sent for up to 4 hours, then dropped.
