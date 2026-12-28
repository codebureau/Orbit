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
- One with no day never reminds, and is never late.
- Once Done it goes from every screen by itself. There is no list of finished ones, only what has happened.

## Consequences

- Done has to remove the Item and record what happened together, so it is its own Change, `finish`. An
  Arrived and a removal sent separately could be left half done.
- Its name is free again once it is done.
- If one person removes it and another did it, both are kept. It says Done, because that happened.
- Turning a Service into a One-off, or back, keeps everything recorded about it.
