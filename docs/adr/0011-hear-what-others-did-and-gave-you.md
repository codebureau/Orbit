# 0011. People hear what others did for them, and gave them

**Status:** Accepted

Orbit tells people what needs doing, but not that someone else has done it. Sam comes home with cat litter and
taps **Got it**, and it just goes from Alex's screen, so Alex may buy another bag. Nor does it tell someone
that a thing has been given to them. ADR-0010 allowed one new notification. This adds two.

**Given to you.** When someone else has Assigned something to you: "Sam gave you Window clean". It says if it
is just this once.

**Dealt with.** When someone else says Ordered, Got it or Done for something Orbit had brought up with you:
"Sam got Cat litter". That means one of:

- it was in a Daily summary, nudge or reminder already sent to you
- you said it was Running low
- it was Assigned to you

Anything else is only in What has happened.

## How they stay rationed

- **Each has its own switch** in Settings, for that Person. Both are on to begin with.
- **They wait two minutes,** so that Undo means nothing is sent. Whatever else the same Person does meanwhile
  is said in the same notification: "Sam got Cat litter and Tea".
- **Dealt with makes no sound,** because there is nothing to do. Given to you does.
- **Never twice.** A Routine's reminder that is still on the phone is already replaced once it is done
  (ADR-0007). That now says who did it, and nothing else is sent. A linked Item and Routine are one.
- **Never about what you did yourself,** or what you can't see.
- **Never late.** What was recorded offline and arrives over four hours after it was done is left out.

## Considered options

- **Everything anyone does.** Nothing would be missed, but in a busy household most of it wouldn't matter to
  whoever was told, and the ones that do would be ignored with the rest.
- **In the next Daily summary.** The quietest, but too late to stop a second bag being bought that day.
- **Also when someone takes something on, hands it back or says it is Running low.** The home screen shows
  whose each thing is, and the Daily summary brings up what is Running low. They can be added if missed.
- **Choosing for each thing.** One more question about everything, for something two switches answer.

## Consequences

- This replaces "One new notification" in the consequences of ADR-0010.
- Orbit has to know what it has brought up with each Person, not only when it last sent something.
- The names of what was done pass through the push service, encrypted for the phone (ADR-0004).
- Something Alex only saw on the screen, and hadn't been reminded of, isn't told. If that turns out to be
  missed, it is the first thing to change.
