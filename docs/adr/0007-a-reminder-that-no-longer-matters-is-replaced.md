# 0007. A reminder that no longer matters is quietly replaced

**Status:** Accepted

A Routine's reminder should leave the phone when it is done, by anyone, or when its Cut-off passes.
A web app can't set a timer on the phone, so the server has to send a second message at that moment.

That message could simply close the first. But browsers require a message to show something. Chrome
doesn't count closing one, and after a small allowance puts up its own notice that the site was
updated in the background. So the second message silently takes the place of the first and says why,
such as "Bins: about 10am has passed". It never says the thing was done unless someone said so.

If other parts become due instead, the reminder is sent again the same way, saying what is due now.

This is not a new kind of notification: it makes no sound, and only ever replaces one already there.

## Consequences

- It waits half a minute after a change, so undoing a Done made by mistake leaves the reminder there.
- One quiet line stays until it is swiped away or the next reminder replaces it.
- The phone tells the server when a reminder is tapped or swiped away, so nothing is sent for one that has
  gone. If that message is lost, the phone shows nothing for the second one either, which uses a
  little of Chrome's allowance.
- A phone that is off or out of reach at the Cut-off keeps the reminder until it is back.
- Only a reminder at a Routine's own time is replaced. The Daily summary is about the whole day.
- Everyone in the Household is reminded at a Routine's own time, because anyone might do it.
