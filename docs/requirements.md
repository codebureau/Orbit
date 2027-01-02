# Orbit: requirements

## Purpose

Help someone notice, remember and act on the recurring things in their household. Task apps cannot
easily express "I've noticed this is getting low, so it needs ordering within the week". Orbit is
built around that moment.

**Principles**

- Useful to one person alone. Nothing requires anyone else to join.
- Never assumes there will only ever be one person (ADR-0002).
- Remembers and suggests. People decide whether, when and where to buy.
- Quick to capture, forgiving when not kept up to date, never stocktaking.
- No mailbox access.
- **Orbit keeps what someone needs to decide, and what they decided.** Whoever provides it keeps the account. So
  Orbit has no policy numbers, sign-ins, plan details or documents.
- **Orbit helps people know their usual, notice when it changes, and decide whether to change it.** Something new
  should do one of those. It notices without judging: there are no targets, scores or streaks.

## How it behaves

### Items

- An Item comes up in one or more ways: someone reports it **Running low**; its estimated **Supply**
  reaches **Time to order**; a set time has passed since it was last done; or a date is approaching.
- One tap on **Running low** uses the Item's usual timing. The Person can instead say how long it will
  last (a few days, a week, two weeks), or the day it is Needed by. A day is for that time only, so it
  doesn't become the usual timing. From there, a Routine that uses the Item can be set up to say each day.
- **Act by** is Needed by minus Lead time. If that has already passed, Orbit says so and suggests
  acting today or buying locally.
- Lead time is one value per Item, not per supplier. Earlier ones are kept with when they were said, for looking
  back; nothing shows them yet.
- An Item records its pack size, usual order quantity, and either measured use (Portions per
  Routine) or a rough "an order lasts about this long".
- Without Portions, Supply is estimated from when an order last came, how long one lasts, and roughly
  how much was left.
- An Item is brought up a week before Act by, unless someone chose sooner or later for it, up to two months. The Daily
  summary follows.
- An Item can be removed. What was recorded about it is kept.

### Ordering

- **Ordered** stops reminders and moves the Item to **On its way**.
- Straight after, the card asks where it is from, then what it cost, as a plain number with no currency.
  One question at a time, only on the day it is ordered, and each can be skipped for good. An order email
  can answer them all. Neither is ever needed, and the next time to order shows the last of each.
- At most four Suppliers are offered: this Item's own first, then those of its Topic, then the latest. The
  rest are found by typing part of the name. There is no list of them to look after.
- Where it is from can be a web address, on its own or with a name. The name used before for that site is
  used again. The next time to order has a way straight there. Orbit only keeps the address: it never
  opens it, or looks anything up, by itself.
- Opening something On its way shows what is known of it, a line each, to add to or change. When it arrived
  is asked only once someone says that it has, or if it is late.
- **Arrived** records the real date. Tapped after the day it was expected, it asks which day, and "Not
  sure" leaves the date unknown. **Got it** does both at once for a shop purchase.
- **Got it stays one tap,** whether or not it was reported first. Whether it was **the usual**, where it came from,
  then what it cost, are asked where its card was: each can be skipped, and leaving them alone is fine. All can be said or changed
  later in What has happened.
- How much it was is next to the usual: the same, half, a quarter or twice, or an amount such as "5 kg" where what is
  usually bought has a size. What is left is estimated from that, and the usual stays as it is. It is only asked where
  it changes something. What is On its way can say so too, and it is asked once when that arrives. If nobody says, it
  is taken to be the usual. An amount that can't be read for certain is refused, never guessed.
- **The usual is one tap.** "Was it your usual?" has Yes, a different amount, and a different product. Yes asks nothing
  more about it. A different amount asks how much. A different product asks which, offers to scan its Barcode, then
  asks how much. Products bought before are one tap.
- **The usual only changes when someone says so.** After something different Orbit asks whether to buy it from now on.
  Yes changes the product, size and Barcode, and how long an order lasts in proportion, which is an estimate to put
  right. What was bought before keeps what it was. "Just this once" changes nothing. "Not sure yet" is asked again
  once it is time to buy. Only someone who can change the Item is asked.
- What was usual before is remembered with its Barcode, so it is still found and can be gone back to. If someone else
  has already said it was just this once, theirs stands and the usual doesn't change.
- Which product is usually bought is asked when setting up, or once after one comes, and can be skipped.
- **However late a Got it is sent, it counts once.** Said by two People a day apart or less, it is one. Further
  apart it was got twice, and both are kept.
- What arrived is asked about once, until the day after: did it come in time, had it run out, or was it
  too early? One at a time, never as a notification, and never for something bought there and then.
- If Arrived isn't recorded a couple of days after it was expected, the Daily summary asks once. If
  ignored, the date stays unknown.
- Something that repeats is set up by what the next is counted from: when it was last done or the day it was due, which is
  a Service, or set days of the week or month, which is a Routine.
- A Service says Done, and Booked too if it may need booking. Until someone
  says it does, the day it is due is its Act by date. The next is due a set time after the last was done, or on a given day.
- One that keeps its day, such as a renewal, stays on it however early or late it is done. Its months are calendar
  months. It is not asked whether it needs booking, though that can be said. Done counts for the day that was
  showing when it was tapped, so two People saying so of the same one don't skip the next. Done very late, it is next due after that day. An email that says something new is due suggests this.
- An order or booking can be given its own day, which is then used instead of the Lead time.

### Held up

- When something can't be ordered yet, such as while the Supplier has none, someone can say so from its
  card: until a few days from now, next week, a certain day, or "Not sure". Then why, which can be skipped.
- **Needed by doesn't move,** because not being able to order doesn't make it last longer. Orbit says what is
  likely to follow, such as being without it for about a week.
- It waits under Coming up. Nothing is sent until that day, when it is in the Daily summary once. "Not sure"
  comes back after a week, to ask again.
- Ordered and Got it stay, as it may be found somewhere else. Saying it can be ordered after all ends it.
- It ends with the report it is about. With none, it stops mattering a week after that day.
- Why is said by whoever said it is Held up. Someone else can say it themselves instead.
- It is for this time only: the Lead time and what is usual stay as they are, and how that order went is never a
  reason to suggest different timing.
- Anyone who can use an Item can say it. A Service can be Held up too, such as when nobody is free. A One-off
  can't: the day it needs doing by can be changed instead.

### Ran out

- When there is none left, someone can say so from its card in one tap, whether it is Running low, Held up or
  On its way. For anything else, it is with how long it lasts, in everything about it.
- Only a Person says it. Days passing never do: until then Orbit says that it probably will.
- Orbit keeps the day it was first said, and says "ran out Monday" instead of guessing. It needs ordering
  now, unless it is Held up or On its way, which stay as they are.
- When the order arrives it has answered "did it come in time?", so that isn't asked. The answer can still
  be changed. An order that came before that day is what ran out, so it isn't late. One that came nobody is
  sure when is counted as after it.
- If it ran out while Held up, or before that day, it is never a reason to suggest different timing. Once it could
  be ordered again, it is.
- It ends once the Item is got, or when someone says how long what is left will last. A day it is Needed by
  doesn't end it.
- Nothing new is sent. The Daily summary says it has run out, each day for a week, unless it is dealt with. One
  that is Held up waits until that day instead. There is no Last-day nudge, as that day has gone.
  With a day it is Needed by, that day decides when it is mentioned, as someone chose it.
- Anyone who can use an Item can say it, or say that it hasn't, whoever said so.

### Better timing

- After three orders with a known arrival day, an Item whose usual delivery time is two days or more away
  from its Lead time offers to change it. Usual is the middle one of the last few, so one very late order
  doesn't count for more.
- After two of the last three came after it had run out, though within the Lead time, Orbit offers to bring
  it up earlier. After two of the last three came too early, later.
- Nothing changes unless accepted. Once turned down, it isn't offered again until there is something new.
- A Lead time someone sets is never argued with. Only orders after that can suggest another.
- Orbit asks one thing about timing at a time, never as a notification. A question stays until it is
  answered, or no longer matters.
- What has happened to an Item says how long its orders have been taking, for each supplier if there has
  been more than one.

### Routines

- A Routine follows the calendar. Doing it late does not move the next one.
- Its parts can each have their own frequency (a Rotation). A Person can swap which part is due, or
  move a single occurrence, for example for a public holiday.
- It reminds in the Daily summary, or at its own time if a Person sets one.
- It either drops off at a Cut-off, or stays for a few days and then becomes Not confirmed.
- A Routine that uses an Item reduces its Supply whether or not it was confirmed. The Person can
  correct the Supply at any time.
- A Routine and what it uses are often one need, thought of from either half: tablets to buy, and giving
  them. Setting up either asks about the other early, can add it there and then, and shows and leads to it.
  If two of the same name were made apart, Orbit offers once to link them. No is remembered.

### One-offs

- A One-off is something to do once. It can be Booked, or just Done.
- It asks one thing: when it needs doing by. "When I have time" is as good an answer as a day.
- With a day, it comes up and reminds like any other Service.
- With no day, it waits under "When you have time" at the end of the home screen. It is never put in a
  notification, never called overdue, and doesn't stop the screen being quiet. Only a booking is asked
  about, once, as for any Service. A few show, and the rest are in Everything.
- Once Done it goes (ADR-0008). What has happened keeps it, and "This didn't happen" there brings it back.

### Notes

- An Item or a Routine can have a Note. It is added from its card or where it is set up, and never asked for.
- It shows on the card when something needs ordering, booking or doing, and when it is picked in Orbit
  with nothing to do. A Service keeps it while Booked.
  A long one is cut short until tapped. A web address in it can be tapped.
- It is never put in a notification, which others may see.

### Photos

- An Item can have one Photo, taken or chosen where it is set up, and never asked for.
- It shows small on the card wherever a Note would, and in full with a tap. A new one can replace it from there.
- It shows with no connection, such as in a shop, once the phone has had a chance to fetch it.
- Only a small copy is kept, without where it was taken (ADR-0009). The original stays on the phone.
- Replacing or taking one away can be undone. It is never put in a notification.

### Emoji

- An Item or a Routine can have one Emoji, chosen where it is set up and never asked for. Orbit never adds one itself.
- A few that fit the words of its name are offered, from a list inside Orbit. Any other can be typed.
- It is kept apart from the name, so finding, order emails and reminders use plain words.
- It shows before the name on cards and in lists, but not in Orbit, where there is no room, nor in a
  notification. Screen readers skip it.
- One typed in a name still works: the name means the same with it or without. Orbit offers to keep it apart.
  Two names that differ only in their emoji are two different things.

### Barcodes

- Scanning a packet says which Item it is: from Running low it is reported, and from Add it opens.
- One that no Item has yet is asked about once: something already here, or a new name. It is then remembered.
- A different product bought for an Item can have its own, so scanning either finds the Item.
- It can be typed instead, and works with no connection. What the camera sees is never kept or sent.
- Orbit never asks an outside service what a Barcode is, because that would tell it what a Household buys.

### Order emails

- A Person hands Orbit the words of an order email, by sharing them from another app or pasting them.
  Orbit never reads a mailbox.
- It suggests which Items the order is for, who from, the cost, the day it was Ordered and the day it should
  come. Nothing is recorded until the Person has seen it, and each can be changed first.
- What it can't tell for certain is left out. A weekday alone isn't a date, because the email may be old.
  If the email gives two different costs or days for the same thing, neither is used.
- An email about something cancelled or refunded is not read as an order. If only part was cancelled, the
  cost is left out.
- The cost is all of the order, so it is left out if that covers several Items.
- For an Item already On its way, it adds to that order rather than making another. Who it is from and the
  cost stay as they are if someone has said them, unless they are changed there.
- The email is read on the phone. It is never kept, sent to the server or put in a log.

### Emails that say something is due

- A Person can hand Orbit the words of a renewal or a bill in the same way. It is read on the phone, and never
  kept or sent.
- It is read only if it is plainly about something paid for or renewed, not a perk, an order or a visit.
- It suggests the day it is due, what it costs and who it is with, for a Service already here or a new one.
  Nothing is recorded until the Person has checked it, and what it can't tell for certain is left out.
- If it was taken for an order, or an order for this, they can say so there.
- That day is when it is Needed by, this time only, so it comes up and reminds like any other.
- What it costs this time is shown next to what it cost last time, and who that was with if it was someone else. Done, or Booked, records it with who it is
  with, and it can be put right like any other.
- How often it comes round is offered for something new, and can be skipped. The next email then says the day.

### Notifications

- **Daily summary** at 8am by default; nothing is sent when there is nothing to say. An Item given more than
  a week's notice is mentioned when it is first brought up, every two weeks after that, then every day in the
  last week before its Act by date. The app shows it all along.
- **Last-day nudge** at 6pm by default, on the Act by date, if not dealt with.
- Then quiet: overdue shows in the app only.
- Times are per Person and follow the Household's time zone, including daylight saving.
- A Routine is in that day's summary, or has a reminder at its own time if someone chose one. Once it is
  done or its Cut-off passes, something silent takes that reminder's place (ADR-0007), and says who did it.
- What someone else gives a Person, and what they deal with that was needing them, is told two minutes
  later unless it is undone (ADR-0011): "Sam gave you Window clean", "Sam got Cat litter and Tea". The second
  makes no sound. Each Person can turn either off in Settings.
- Ordered, Done and Remind me later can be tapped on the notification.

### History

- An Item or Routine says what has happened to it, newest first, in plain sentences, and who said so.
- An arrival nobody was sure of is said to be unknown. A Routine's past day is Done or Not confirmed,
  never missed. One still waiting to be done isn't history yet.
- The Household's history is what people did, including what was removed. It needs a connection.

### Looking back

- It is for noticing trends in what a Household keeps in Orbit. It isn't a budget: only some of what anyone spends
  is here, and there is no target.
- One thing says how often it is got, whether that is changing, and its last cost next to its first. Each time is
  a mark, as high as what it cost, with months or years along the bottom to say when. A change in how often is only said from five times on, and when it is clear.
- How long each order lasted is worked out from when someone said it would run out, or else from when the next one
  came. What was left of one is used first, and those that came together share the time. What was said soon after
  one came isn't used, as that is a guess from how long it usually lasts. It is never exact, so it says "about".
- A smaller or bigger amount than usual counts as how long the usual would have lasted. Its cost isn't compared with
  the usual one's, and a change in how often isn't said while the amounts differ.
- **Only the same product is compared with itself.** A thing bought as several products says how many and which was
  latest. Opened, each has its own times, how long it lasts and what it cost. One nobody named is taken to be what
  was usual then. A name put right within a day was never another product; changed later, it is one. Where a different amount was bought, it says about what that much of the usual costs.
- Where the usual changed, it says so on the one it changed with. How long one lasts only goes by the usual since.
- Once the latest three or more of what is bought now agree, the average of up to six is put next to how long one
  is set to last. After a holiday, or several bought close together, nothing is said until they agree again. If
  the two are clearly different, it can be changed there with one tap, and undone. Orbit never changes it by itself, and never asks anywhere else. A
  Service, and what a Routine uses, is left out.
- Going by less than was said also lowers it for those that have already come, as what seemed to be left over never was.
- Things can be put together by Topic, Supplier or month, with what they came to, over 3 or 12 calendar months or
  all of it.
- A Supplier says how long it usually takes to deliver, how many deliveries that goes by, and the longest if it was
  much longer. Usual is the middle one, and things ordered and arriving on the same days are one delivery. One
  thing says if it has been slower or quicker to arrive lately, from six deliveries on. Days nobody was sure of
  are left out.
- One thing says how often it had run out before the next one came, out of the times anyone said how that went,
  and if it hasn't the last three times. Nothing is said if it never has.
- Routines come after things, each with how many times it was Done and how many are Not confirmed, and whether
  more or fewer have been confirmed lately. It never says one was missed, or who did it. Tapping one opens what
  has happened to it, where a day can be put right.
- How often one came after the day it was expected isn't said: that day can be moved, and the first isn't kept.
- It is only what someone said. How many have no cost given is always said, and none is guessed. A One-off
  without a cost is left out, as most jobs cost nothing.
- An order counts from the day it was Ordered, on its way or not. A service counts once it is done.
- What a Person can't see isn't counted in what they are shown. It never says who bought what.
- Each part opens to what is in it, and from there to where a cost can be said or put right. It needs a connection.

### Corrections

- What has happened can be put right where it is shown: the days of an order, who it was from, what it
  cost, something that didn't happen, a Routine's day that was or wasn't done. The estimates follow. Each can be undone.
- A name is changed, and changed back, where the Item or Routine is set up.
- A correction says who made it. Undoing one never replaces something newer, and a late one
  never takes away what was recorded after it. If one can't be undone any more, Orbit says so.
- Something removed can be brought back. A Routine used nothing, and wasn't due, while it was away.
- If the order that dealt with Running low didn't happen, the Item is Running low again, unless
  something newer is known.

### More than one Person

Agreed in ADR-0010, and built a part at a time.

**Joining**

- Someone who can invite people says who it is for, what they see and what they can do. Orbit shows a code
  to scan or send, which works once and for a day. Their phone needs the VPN first, and Orbit says so.
- If the answer is lost as they join, the same code works again until they have opened Orbit.
- Two people in a Household can't have the same name, because the history says who did what.
- There are no roles. Orbit never asks how people are related, or how old anyone is.

**Who sees what**

- A Person sees everything except what others marked Just me, or only what is Shared with them.
- Someone who can invite people sees everything, and says for each other Person which it is.
- Something is Shared with a Person alone, with everything of its Topic, or by being Assigned to them. What
  they added themselves they always see. Done just this once, they see it until a week after.
- A Topic is Shared from People, and goes for what is added to it later. One thing is Shared where it says who
  sees it. Someone who doesn't see everything isn't told who else sees something.
- What someone can't see isn't hinted at. They may add something of the same name, and then there are two.
  Whoever sees both can still remove, bring back and rename either, as long as someone sees only one.
- Only someone who sees everything can say who else sees something. Someone who doesn't can still say who does
  what they see, and what it is linked with, if they can change things.
- What someone removes themselves they can bring back for a week, however they came to see it. What is brought
  back is linked as it was, so seen by whoever sees what it is linked with.
- If a Note mentions someone who can't see it, Orbit asks whoever wrote it whether to share it. It never
  shares it by itself. It asks once, as the Note is saved, only of someone who sees everything, and never about
  what is Just me, as that was hidden on purpose.
- A linked Item and Routine are shared, Assigned and marked Just me together. One marked Just me can't be
  linked with one that isn't.
- Something can be marked Just me as it is added, or later if nothing that anybody else here recorded about it
  still stands and none of them is asked to do it, as it would be taken from them. Nobody else is told.
- What was removed is not shown to everyone, or marked Just me, with the rest. If it is brought back and that differs from
  what it was linked with, they are no longer linked.
- If the phone and server disagree, such as when someone else used it first, nothing said of it since as Just
  me is sent. Orbit says so. Something added as Just me never becomes what everyone sees of that name.
- Marking it says that whoever runs the server could still read it. Showing it to everyone again also shows
  what has happened to it.

**Who can do what**

- **Using** something is saying it is Running low and how long it will last, how much is left, Ordered, when
  it is due, where from and what it cost, Arrived or done. **Changing** it is everything else: adding,
  editing, removing, setting it up, and moving a Routine's day.
- Someone who can use but not change can still undo and correct what they recorded themselves, unless
  someone else has since added to it.
- What they marked Just me is theirs to edit and remove, as it is nobody else's. Showing it to everyone, and
  adding anything new, still takes someone who can change things.
- They aren't shown what they can't do. The server refuses anything it hasn't been told is using.
- Someone who can invite people can change this at any time, for themselves too. Anything still waiting on a
  phone that is no longer allowed is dropped, and Orbit says so.

**Who is reminded**

- Assigned: only that Person. Everyone else who can see it sees whose it is, and isn't reminded.
- Assigned to nobody: everyone who can see it, until one of them deals with it.
- Just this once lasts until an Item is next got, and for a Routine is that one time, even if it is moved. It
  is said of the one thing, while every time is said of a linked Item and Routine together.
- An Item that is Assigned and not dealt with on its Act by date: everyone who can see it gets the Last-day
  nudge. Two switches turn that off, both on to begin with: one on the Item, and one in each Person's
  Settings for other people's jobs. Either one is enough.
- A Routine that is Assigned reminds only that Person. Others see in Orbit that it is still waiting.
- It can also tell everyone who can see it, once, if it still isn't done by a time someone chose for that:
  "Bins: not marked as done yet. Sam was doing this." It is Never unless chosen, comes after the first
  reminder and before any Cut-off, and reminds the Person it is Assigned to again. The switch in each
  Person's Settings for other people's jobs applies. Once done, it is replaced like any Routine's reminder.

**Leaving**

- Their devices are signed out and their reminders stop. What they did stays in the history with their
  name, and what they added or shared stays.
- What was Assigned to them is Assigned to nobody. If nobody else could see it, it is treated as Just me.
- Someone who leaves is first offered the chance to share what they marked Just me. What they don't share, or
  all of it if someone else removes them, is kept, unseen, for 30 days in case they come back, then deleted.
  Backups made before then still hold it until they are cleared out.
- Coming back takes an invitation in the same name, opened on a device that was theirs when they left.
  Otherwise whoever invites someone could use that name to read what they had marked Just me. On any other
  device they join as someone new. A device they signed out themselves no longer counts, nor do earlier ones
  once they are back.
- If what is deleted had used something everyone sees, the days it was done stay without saying what it was,
  so that how much is left doesn't change.
- Whoever removes someone is always told that anything kept as Just me will go, in the same words whether or
  not there is any.
- The last Person who can invite people can't leave until someone else can.

### Capture without a connection

Anything recorded offline is saved on the phone and sent later. Sending twice never records twice.

## Look and feel

[`design.md`](design.md) says how each of these is done: what text, buttons, panels and glyphs look like.

Existing products are the reference points. Grocy is capable but tabular and rigid, which is what to
avoid. OneHaus is closer to the right feel. Donetick handles recurrence well but frames everything as
a task.

- **Fluid, not tabular.** No tables, grids of fields or admin-style lists. Things are cards that say
  what's happening in a plain sentence: "Cat litter: order by Wednesday".
- **What needs attention comes first.** The home screen is not a menu, and a calm screen is a good one.
  How much something needs someone shows in three gentle steps: soon, now and overdue. What can wait stays back.
- **There is one order, and it can be explained.** Overdue is at the top, then what is for now, then the soonest
  day to act. Within a day, something with a Cut-off or a reminder time of its own is first, by that time. Cards
  and Orbit use the same order, and there is no setting for it.
- **Two ways to see home.** Cards are the everyday view: what needs you, what's on its way, what's
  coming up. Orbit shows what needs someone, is On its way or comes round within a week circling home,
  closer as it becomes urgent. What needs nothing is left out and counted. Both offer the same actions.
- **What belongs together is shown together.** An Item that only one Routine uses is its moon in Orbit,
  and is under it in Everything. Picking either shows both.
- **Each type can be shown or hidden,** in Orbit and in Everything: to buy, once and repeats.
- **Each thing can be to do with one Topic,** such as Pets or the Car, in the Household's own words. It is
  asked last and can be skipped. A One-off never asks, but it can be added. Orbit offers the likeliest
  first, from what was said of similar things, what its name usually means and where it is from, and
  records it only when someone says so. A linked pair shares it. From the first one, Orbit and
  Everything can show just one, and still say if anything not shown needs someone.
- **What is already there can be sorted a few at a time.** Everything offers those that look alike, such as
  “3 things look like Pets”. Any can be taken out before saying yes, and it can be undone. A pair is asked
  about as one, and No is remembered on that phone. It only ever takes one line until someone opens it.
- **Anything can be found by what someone remembers of it:** its name, its Note, what is bought, where it
  is from, who it is for, or its Topic. If the name doesn't say why it was found, the line that does is shown. It is
  looked for on the phone, so it works offline. It is always there, however few there are.
- **One thumb, one tap.** The likely next action is on the card. Detail opens in place or slides up
  from the bottom, rather than going to another page.
- **Choices before typing.** Offer "a few days, a week, two weeks" before a date picker.
- **Simple in front, thorough behind.** Adding an Item needs only a name, and Orbit asks for more when
  it becomes useful. Everything that can vary (pack sizes, Portions, Lead time, Rotations, Cut-offs)
  can also be set up fully at any time, through guided steps that ask one thing at a time in plain
  words, show everything that can be said, known or not, so nobody has to go through the rest to reach it, show what the answers
  will mean ("you'll be told to order about 3 March"), and can be left half-finished. Never one long form.
- **What can wait is a line until it is tapped:** its symbol, its name and where it stands. What needs someone is
  a whole card, and so is what asks something.
- **Each Standing but what needs you can be closed** by tapping its heading, which then says how many there are.
  It stays that way on that device. The heading also says if anything in it asks something, and there is no setting for it.
- **Roomy, or Compact for going through many.** Home, Everything and What has happened can each take less space,
  one choice for all of them, in Settings too, remembered on that device. On home, what needs you is then also a
  line, and keeps its main button. Compact is still plain sentences, never a grid. In
  it, closing one thing goes back to its place in the list.
- **Running low comes first, Add is beside it.** Reporting something low is the quickest and commonest
  thing to do. Add is for anything else to keep track of.
- **Movement explains.** A card visibly moves to On its way when ordered. Respect reduced-motion
  settings, and offer undo rather than "are you sure?".
- **How to use it is in the app,** from behind someone's name: short pages for what someone wants to do, without
  what they can't. It needs no connection.
- Phone first, light and dark, readable at large text sizes. Light or dark follows the device, unless
  someone chooses one for that device in Settings.

## Later

PDFs from suppliers.

## Not planned

Grocery lists, meal planning, budgeting, messaging, shared calendars, chore scoring, automatic
ordering and mailbox access.

## Milestones

|                      | Outcome                                                                                                       |
| -------------------- | ------------------------------------------------------------------------------------------------------------- |
| **M1 On your phone** | Install Orbit, report an Item Running low (even offline), and get a timed notification with the screen locked |
| **M2 Items**         | Set up Items, see when to order, and record Ordered and Arrived                                               |
| **M3 Routines**      | The right bins on the right night, and a treatment that counts down its own Supply                            |
| **M4 Daily use**     | History, corrections and backups that have been restored in a test                                            |
| **M5 Better timing** | Who it was from, whether it came in time, and suggestions for ordering sooner or later                        |
| **M6 Richer items**  | Notes, photos and one-off jobs                                                                                |
| **M7 Less typing**   | Say which Item it is by scanning it, then record orders from what a supplier sends                            |
| **M8 Together**      | Someone else joins, sees what they should, and only the right phone buzzes                                    |
