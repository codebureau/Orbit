# 0003. Supply is estimated, not counted

**Status:** Accepted

Knowing how much is left makes reminders much better, but existing stock-tracking apps demand
constant data entry. Orbit works out Supply from what was ordered and how it is normally used, and
lets the Person correct it. It never asks anyone to count.

## Consequences

- A Routine that uses an Item reduces its Supply even if nobody confirmed it, so forgetting to tap
  never breaks reordering. History still shows that occurrence as Not confirmed.
- Supply is shown as approximate ("about 2 left").
- Running low always overrides the estimate.
- Quantities allow halves and are stored exactly, not as floating point.
