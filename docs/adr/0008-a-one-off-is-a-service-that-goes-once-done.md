# 0008. A One-off is a Service that goes once it is done

**Status:** Accepted

Orbit is about recurring things, but a home also has things that need doing once, such as fixing a gate
latch. Kept somewhere else, they are forgotten in just the way Orbit is meant to prevent.

A One-off is a Service with two more answers: that it is only once, and the day it is Needed by. So it is
Booked and Done, has a Note, history, corrections and reminders, all by the rules that already exist.
Making it a third kind of thing beside Items and Routines would have meant another copy of each.

The risk is becoming a to-do app, which `docs/requirements.md` sets out not to be. So:

- It is only for something about the home that would otherwise be tracked here. There are no priorities,
  lists, tags or subtasks.
- One with no day never reminds, and is never late. If it was booked, whether it was done is asked once, as
  for any booking.
- Once Done it goes from every screen by itself. There is no list of finished ones, only what has happened.

## Consequences

- Whether it is finished is worked out, not stored: it has been done since it became a One-off. A stored
  mark was tried first, and could disagree with what was recorded after a late change, an undo or a
  correction. Now whatever takes back the Done brings it back, by the rules that already exist.
- Its name is free again once it is done.
- If one person did it and another then removes it, both are kept, and each is undone by itself.
- What was done before it became a One-off doesn't count, even if it is only heard about later.
- If someone says it needs doing every so often after it was done, it comes back.
- Turning a Service into a One-off, or back, keeps everything recorded about it.
