# 0011. People hear what others did for them, and gave them

**Status:** Accepted

Orbit tells people what needs doing, but not that someone else has done it. Sam comes home with cat litter and
taps **Got it**, and it just goes from Alex's screen, so Alex may buy another bag. Nor does it tell someone
that a thing has been given to them. ADR-0010 allowed one new notification. This adds two.

**Given to you.** When someone else has Assigned something to you: "Sam gave you Window clean". It says if it
is just this once.

**Dealt with.** When someone else says Ordered, Got it or Done for something that mattered to you:
"Sam got Cat litter". That means one of:

- it was showing as needing you, whether or not you had been reminded of it
- it was Assigned to you
- you said it was Running low, or you were told that its last day had come, though it is someone else's

Something On its way needs you only once it is late, so an arrival on time isn't told unless it is Assigned to
you. Anything else is only in What has happened.

## How they stay rationed

- **Each has its own switch** in Settings, for that Person. Both are on to begin with.
- **They wait two minutes,** so that Undo means nothing is sent. Whatever else the same Person does meanwhile
  is said in the same notification: "Sam got Cat litter and Tea".
- **Dealt with makes no sound,** because there is nothing to do. Given to you does.
- **Never twice.** A Routine's reminder that is still on the phone is already replaced once it is done
  (ADR-0007). That now says who did it, and nothing else is sent there. Nor are you told that you were given something you have been reminded of
  since. A linked Item and Routine are given together.
- **Never about what you did yourself,** or what you can't see.
- **Never late.** What was recorded offline and arrives over four hours after it was done is left out. Nor is
  anything from before Orbit began to watch for it, such as before an update.

## Considered options

- **Everything anyone does.** Nothing would be missed, but in a busy household most of it wouldn't matter to
  whoever was told, and the ones that do would be ignored with the rest.
- **Only what Orbit had already reminded you of,** or that was yours. This was the first decision. It is quieter,
  but says nothing of what you had only seen on the screen, which is when a second bag is bought.
- **In the next Daily summary.** The quietest, but too late to stop a second bag being bought that day.
- **Also when someone takes something on, hands it back or says it is Running low.** The home screen shows
  whose each thing is, and the Daily summary brings up what is Running low. They can be added if missed.
- **Choosing for each thing.** One more question about everything, for something two switches answer.

## Consequences

- This replaces "One new notification" in the consequences of ADR-0010.
- Orbit has to keep what is showing as needing each Person, not only when it last sent something.
- The names of what was done pass through the push service, encrypted for the phone (ADR-0004).
