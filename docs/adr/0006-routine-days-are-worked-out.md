# 0006. The days a Routine comes round are worked out, not stored

**Status:** Accepted

A Routine keeps its pattern: each part's frequency and the day it started. The days it comes round
are worked out from that whenever they are needed, on the phone and the server alike, by the same
rules. The alternative, a row for every occurrence made in advance, needs something to keep making
them, and to unmake them when the pattern changes.

Only what people did is stored: that an occurrence was done, and by whom.

## Consequences

- The phone knows what is due with no connection, however long it has been.
- Changing a pattern ends the old one and starts a new one, both kept. Otherwise the change would
  also rewrite the days that had already passed, and the Supply they used.
- "Not confirmed" is never recorded. It is what an occurrence is when nobody said it was done.
- Days are dates with no time, so clocks changing never moves one. Monthly on the 31st means the last
  day of a shorter month.
