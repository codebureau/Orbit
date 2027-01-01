# Design language

How Orbit looks and behaves, so that each new screen is made of the same few parts. "Look and feel" in
[`requirements.md`](requirements.md) says what it should be like to use. This says how that is done.

## Every piece of text has one job

If two jobs look alike, a screen turns into a sea of words. Each of these has its own look:

| Job | Looks like | Example |
|---|---|---|
| **Say what is happening** | Large and bold | Cat litter: order today |
| **Explain it** | Softer colour, regular weight | Runs out about Friday. |
| **Someone's own words** (a Note) | Full colour, regular weight | The unscented one |
| **Ask** | Full colour, bold, close to its answers | How long will it last? |
| **Answer** | Light button, medium weight | A few days · A week |
| **The answer now** | The same, with an outline | A week |
| **Do the thing** | Solid dark button, bold | Ordered |
| **Go somewhere else** | Full width, outlined, with an arrow | Everything · 14 things › |
| **What is known** | Full width, tinted: what it is, softer, then the answer in bold | Cost · 42.50 |
| **Say it at once** | What is known, ending in a small light button | It has run out · Say so |
| **Step back or put aside** | No background, softer colour | Change, Skip |

- **Solid dark is only for the thing to do.** One on a card or panel. Never for something chosen.
- **Orange is only for what needs someone,** and for Running low. It has three steps: see "How much it needs someone".
- A question sits closer to its answers than to whatever came before it.
- **A line under Change that asks something ends in words. One that says it in a single tap ends in a light button,**
  so it isn't read as a fact. It is for what comes up now and then, not for the thing to do next.
- On a quiet card the lines are tinted the other way, or they would be lost in it.
- If a new piece of text fits none of these jobs, it probably isn't needed.

The switch between Cards and Orbit is the one exception: a small solid mark shows which it is.

## What each thing is

- **The same symbol and word everywhere:** on its card, in Everything and in Orbit.
- What repeats says how often, if it is always the same: Repeats every 12 weeks.
- **Every type has a button that shows or hides it,** in Orbit and in Everything. All of them are always
  there, so they also say what Orbit is for. A new type gets a new button.
- One that is hidden is an empty, dashed outline, struck through. All brings everything back, or
  hides it all, so two taps show just one.
- Where there is more than one Person, whose it is follows the type: To buy · Sam. Nothing is said of what is for
  anyone, or while there is only one Person. What only they can see says Just me there instead.
- Topics are a row of their own below, from the first one. Picking one shows only that, and picking it again
  shows the rest.
- Something said of several things at once lists each by name, all chosen. One taken out is dashed and struck
  through, like a hidden type.
- **Hiding a type never hides that something needs someone:** what is hidden is counted, and says so.
  Nothing stays hidden the next time Orbit is opened.

**What someone can do is always there.** Something that comes and goes with how much there is looks broken.

## Cards

- The likely next action is first.
- **The pencil opens everything about it.** It is on every card, in both views, in the same corner.
- A Photo sits small beside the name, and only where it helps to recognise the thing.
- An Emoji goes just before the name, in cards and lists. Its symbol keeps its place and colour, as they say
  what type it is and how much it needs someone. In Orbit there is only the symbol.
- Something with no hurry has no solid button: only light ones, at the end of the screen.
- **Change opens a few quick answers in place:** what is likely to be different this time, and the Note.
- **Everything that can be said has a line,** in the same order every time: see below.
- **After something is done, what is worth asking follows by itself:** one question at a time, each with Skip,
  and what comes next is named. If its card has gone, it is asked in that place, and it can be left alone.
- What takes something back is apart from the rest, at the end.
- What can be seen on a card can be changed from there, without going through Everything.
- **What someone else is doing is under their name,** below what is On its way. It isn't counted as needing you, but
  anyone can still deal with it.
- Someone who can only use things sees the same cards without what they can't do: no pencil, no Add, and no
  Change where all it holds is how something is set up. What is Just me has all of it, for whoever marked it.

## Lines and groups

- On Cards, each Standing is a group under its heading. Those that can wait are lines in one outlined box.
- **A line is one card, folded:** symbol, name, and where it stands in the same words. Tapping it unfolds the
  whole card in the same place, and the arrow in its corner folds it. Orbit and panels only have whole cards.
- **A line that can wait has no button.** In Compact, what needs someone is a line of its own, raised, with its main
  button. So is an order that is late, with Arrived.
- What asks something stays a whole card, unless Compact is on. What was only just asked stays whole even then.
- **A heading closes its group.** What needs this Person has no such heading. Closed, nothing of it
  shows, or it looks broken: the heading says how many there are, and how many ask something. The parts are in `web/src/Standing.tsx`.

## How much it needs someone

Two things say it, on a card and in Orbit, so what matters can be picked out at a glance.

| Its symbol's circle | Means |
|---|---|
| Pale orange, outlined | Soon: the day to act is coming |
| Orange, filled | Now: today is the day to act, or a Routine is for doing |
| Deeper, with a ring inside | Overdue: that day has passed |
| Blue or grey | It needs nobody yet |

- The day to act is its Act by date, or Needed by if it has no Lead time. The rule is `shared/src/pressing.ts`.
- **The order follows it,** so the darkest is highest. Anywhere that lists what needs someone uses `inOrder`.
- **Each step has a shape as well as a colour,** and the words on the card say it too.
- **A raised card needs this Person. An outlined one doesn't:** it is On its way, coming up, for when there is time,
  or someone else is doing it. Its symbol still says how much it needs whoever that is.
- The card itself is never coloured. Several at once would shout, and it muddies in the dark.
- With a Photo, the circle sits on its corner.

## Everything that can be stored

The same on a card and in a panel, so nobody has to guess what else Orbit could keep.

- **What is known is a line, and what could be is the same line with Add.** Buttons are for answers and
  actions, never for listing what can be said.
- **A question opens under its own line,** one at a time. The next useful one opens by itself; Skip goes on.
- In a panel, lines are in groups that open: **About it**, **How long it lasts**, **Buying it**, **Reminders**. A
  Service, a One-off and a Routine have their own.
- A closed group says what is known, then names what can be added.
- Opening a group closes nothing else, and what was tapped stays under the finger. It moves only if what
  opened couldn't be seen otherwise.
- What can only be known later says when: "asked once you say Ordered".
- Someone who can only use things sees only the lines they can change, which is all of them for what is Just me.

## The bar at the bottom

Running low and Add sit on a bar across the bottom, always in the same place. What is behind it shows through
faintly, so it is clear there is more to see. What Orbit has just done, with Undo, appears above it.

## Panels

- They slide up from the bottom, over the screen that opened them, and closing goes back to it.
- **The way out is at the top and stays there:** a cross. Dragging the top down or tapping outside does the
  same, unless something typed would be lost.
- A panel opened for one question closes once it is answered.

## Glyphs

| Glyph | Always means |
|---|---|
| Cross | Close this panel |
| Pencil | Change anything about this |
| Arrow down | More of this, here. It turns over once open |
| Arrow right | Goes somewhere else |
| Trolley | Something to buy |
| 1 | A One-off, done once |
| Turning arrow | A Service or a Routine, which repeats |

- A small set, each with one meaning, in `web/src/Glyph.tsx`. Add one only for something common that is
  already done in several places.
- **Alone only for the cross and the pencil.** Anywhere else a glyph goes with words. In Orbit and in
  Compact, the words are on the buttons above that show and hide each type. Every button has a
  name that a screen reader can say.

## The panel behind someone's name

It is for who is signed in and their devices, including this one's notifications. It is not a place for
whatever has no home. It leads to who else is here, to Settings, and to how to use Orbit.

## Settings

How Orbit is, whoever is signed in: light or dark, whether it is backed up, and its version. A preference
goes here only if no good default would do, and where it is used is not a better place for it. Each says
whether it is for this device. Several that are only on or off are one question, each with a button. Closing it goes back to the panel behind someone's name.

## Help

How to use Orbit, from the panel behind someone's name. It is for what the screens can't say themselves, so make
the screen clearer first.

- One page for each thing someone wants to do, named as they would say it. Each opens in place.
- A few plain sentences, with what to look for on the screen in bold, exactly as it is there. A test fails if a
  name in bold is no longer in the app, so changing a button means changing its page.
- Nobody is told how to do what they can't, or about other people while there are none.
- Examples come from the sample household. It is part of the app, so it works with no connection.
- The same pages, with pictures, are a site for people who don't have Orbit yet. It is made from the app, so there
  is one set of words and no picture is kept: `scripts/site.ts` takes them of the sample household, and
  `scripts/site/pictures.ts` says how to get to each. A picture's description says what to notice in it.
- Screens don't each link to their page: a way to it from everywhere would be one more thing on all of them.

## Always

- Light and dark, 320 px wide, and text at twice the size.
- A thumb needs 44 px, even where what it taps looks smaller.
- **A button never moves because of what was tapped.** What says something new has its room kept, choosing
  one doesn't make it wider, and what is below getting shorter doesn't pull the buttons down.
- Nothing is said by colour alone.
- Movement explains where something went, and respects reduced-motion settings.
