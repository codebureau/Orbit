// How to use Orbit, in the app so that it is there without a connection. See "Help" in docs/design.md.
// The help site is made from it too: see scripts/site.ts.
// A name between stars is on the screen exactly as written, which web/test/help.test.ts checks.

/** Who is reading. */
export interface Reader {
  /** They can add, edit and remove things, not only use them. */
  mayChange: boolean;
  /** Someone else is here too. */
  others: boolean;
}

type For = (reader: Reader) => boolean;
export interface Page {
  /** Its address on the help site, and which picture it has there. Stays the same if the title changes. */
  id: string;
  title: string;
  for?: For;
  /** A sentence or two each. One with `for` is only for some of those who see the page. */
  says: (string | { for: For; say: string })[];
}

const changes: For = ({ mayChange }) => mayChange;
const onlyUses: For = ({ mayChange }) => !mayChange;
const together: For = ({ others }) => others;

export const PAGES: Page[] = [
  {
    id: 'low',
    title: 'Say what’s running low',
    says: [
      'Tap *Running low* at the bottom, then what it is. Orbit works out when to order it.',
      { for: changes, say: 'If it isn’t there, type its name. That is all Orbit needs.' },
      'If this time is different, tap *Change* on its card and say how long it will last. If there is none left, tap *It has run out* there. For what isn’t on the home screen, it is under *How long it lasts* in *Everything*.',
      'Tap *Ordered* once it is on its way, then *Arrived* when it comes. If you already have it, *Got it* does both. Orbit then asks whether it was your usual. *Yes* is the end of it.',
      'If it was a different amount, or a different product, say so then. Orbit brings it up sooner or later to match, and asks whether to buy that from now on. If you aren’t sure yet, it asks again when it is time to buy.',
      'For example, cat litter lasts another week and takes three days to come. Orbit says to order it within four days.',
    ],
  },
  {
    id: 'add',
    title: 'Add something new',
    for: changes,
    says: [
      'Tap *Add* at the bottom and give it a name. Then say what it is:',
      '*Something I buy*, such as tea.',
      '*Something to do once*, such as fixing the gate latch.',
      '*Something that repeats*, such as a window clean, a renewal or the bins.',
      'You can skip every question after that, and answer it another day.',
    ],
  },
  {
    id: 'email',
    title: 'Use an email',
    says: [
      'An order, a renewal or a bill can fill itself in. On a phone, select the words of the email and share them to Orbit.',
      { for: changes, say: 'Or copy them, tap *Add*, then *From an email*.' },
      'Orbit says what it read. Put right anything that is wrong, then tap *Ordered*, *Booked* or *Remind me*. Nothing is kept until you do.',
      'For something due, such as a yearly heater service, its card shows what it costs this time next to last time. Tap *Done* once it is dealt with.',
      'The email is read on this device. Orbit never keeps it, sends it or looks in your mailbox.',
    ],
  },
  {
    id: 'colours',
    title: 'Read the colours and order',
    says: [
      'The symbol says what something is, and its circle says how soon it needs someone.',
      'Pale with an outline is this week or so. Orange is now. Darker, with a ring inside, is past the day to act.',
      'A raised card needs you. One that is only an outline can wait, or someone else is doing it.',
      'What needs you comes first: overdue at the top, then what is for now, then the soonest. So the darkest is always highest.',
      'Within a day, something with a time of its own comes first, such as bins that are emptied about 10am.',
      'Below that is what is on its way, by the day it should come, then what others are doing, then what is coming up.',
    ],
  },
  {
    id: 'fit',
    title: 'Fit more on the screen',
    says: [
      'What can wait is a line. Tap it to see all of it, and tap the arrow to make it a line again.',
      'Tap a heading, such as *On its way*, to close that group, and again to open it. Orbit remembers on this device.',
      'A closed group says how many things are in it, and if any has a question for you, such as whether an order has arrived.',
      'If you have a lot, choose *Compact* in *Settings*. What needs you is then a line too, with its main button beside it.',
    ],
  },
  {
    id: 'repeats',
    title: 'Set up what repeats',
    for: changes,
    says: [
      'Tap *Add*, name it, then choose *Something that repeats*. Orbit asks what the next one is counted from:',
      '*When it was last done* suits a window clean. Done two weeks late, the next is two weeks later too.',
      '*The day it was due* suits a renewal or a bill. Done early or late, the next keeps the same day.',
      '*Set days of the week or month* suits the bins, or tablets. It can have its own reminder time, and use up something you buy.',
      'If set days aren’t the same every time, choose *Parts take turns*. Each part then has its own days, such as general waste every week and recycling every two.',
      'The first two can also be booked, and keep what they cost. To change what the next is counted from, open it in *Everything*, then *When it needs doing*.',
    ],
  },
  {
    id: 'link',
    title: 'Link two things together',
    for: changes,
    says: [
      'Some things are bought for something you do, such as tablets for a monthly cat treatment. Link the two, and Orbit counts down what is left and says when to order.',
      'Start with either. Orbit asks about the other as you set it up.',
      'To link them later, tap the pencil on what you do, open *What it uses*, and pick what you buy.',
    ],
  },
  {
    id: 'change',
    title: 'Change or correct things',
    says: [
      'Just tapped the wrong thing? *Undo* shows at the bottom for a few seconds.',
      {
        for: changes,
        say: 'The pencil on a card opens everything about it, with *Remove* at the end. For what isn’t on the home screen, open *Everything* and tap it.',
      },
      {
        for: onlyUses,
        say: 'You can use what is here, but not add to it or change how it is set up. Someone who can invite people can change that.',
      },
      'To put right a day or a cost, or say that something didn’t happen, open *Everything*, tap the thing, then *What has happened*.',
    ],
  },
  {
    id: 'find',
    title: 'Find things and use Topics',
    says: [
      '*Everything* has all of it, including what needs nothing now. Type part of a name, or of a Note.',
      '*To buy*, *Once* and *Repeats* each hide or show that kind of thing.',
      {
        for: changes,
        say: 'A Topic is what something is to do with, such as Pets. Tap the pencil, open *About it*, and choose one or type your own. You can then see just that Topic.',
      },
      {
        for: changes,
        say: 'To pick something out more easily, give it an emoji. It is in *About it* too, with a few that fit, or *Another* to type your own. Everyone who sees it sees the same one.',
      },
    ],
  },
  {
    id: 'looking-back',
    title: 'Look back at how things are going',
    says: [
      'Open *Everything*, then *Looking back* at the end. Each thing says how often you get it, and whether that or its cost is changing.',
      'In the small picture, each mark is a time you got it, and its height is what it cost. A hollow one has no cost given.',
      'Where something really lasts longer or less than it is set to, it says so. Tap it to go by that instead, so Orbit asks at a better time.',
      'Where you have bought more than one product for the same thing, tap it to see each one by itself: how often, how long it lasts and what it cost. Different products are never compared as if they were the same.',
      'It also says how often something had run out before the next one came, going by what you said when it arrived.',
      '*Routines* are below the things you buy. A full mark is a time it was done, and a hollow one is a time nobody said. For one that comes round often, each mark is a month, and its height is how much of it was done.',
      'Choose *Topic* or *Supplier* to see things together, a mark for each month, or *Month* to compare what each came to. A Supplier also says how long it usually takes to deliver.',
      'Orbit only counts what someone has said, and says how many have no cost given. Tap a line, then one of those in it, to say what it cost.',
    ],
  },
  {
    id: 'reminders',
    title: 'Get reminders',
    says: [
      'Tap your name, then *Turn on* under *Notifications on this device*. Each phone has its own.',
      'There is one summary at 8am, only if something needs you, and a nudge at 6pm on the last day to act.',
      {
        for: changes,
        say: 'Something that repeats can have its own time instead. Tap its pencil and open *Reminders*.',
      },
      {
        for: together,
        say: 'What you hear about other people is in *Settings*.',
      },
    ],
  },
  {
    id: 'share',
    title: 'Share out who does what',
    for: (reader) => changes(reader) && together(reader),
    says: [
      'Tap the pencil, open *Who does it*, and pick someone: *Every time*, or *Just this once*.',
      'Only they are reminded, though everyone is told on the last day to order, book or do something, unless you choose otherwise.',
      'Anything nobody has taken on reminds everyone, until one of you deals with it.',
    ],
  },
  {
    id: 'just-me',
    title: 'Keep something to yourself',
    for: (reader) => changes(reader) && together(reader),
    says: [
      'Choose *Just me* as you add it. Nobody else sees it in Orbit, though whoever runs the server could still read it there.',
      'For something already here, tap the pencil and open *Who does it*, then *Who sees it* or *Seen by*. It can’t be done once someone else has recorded something about it.',
    ],
  },
  {
    id: 'invite',
    title: 'Invite someone',
    for: changes,
    says: [
      'Tap your name, then the line for the people in your home. *Invite someone* is at the end, if you can invite people.',
      'Say what they see and what they can do. You can change both later.',
      'Their phone needs to be on your VPN first, such as Tailscale. Then they scan the code, or type it.',
    ],
  },
  {
    id: 'offline',
    title: 'Use it without a connection',
    says: [
      'Orbit still opens, and shows what this phone last knew. Carry on as usual: what you do is kept here, and sent when it can be.',
      'Only *What has happened* and *Looking back* need a connection.',
    ],
  },
];

/** What there is to read, without what they can't do. */
export const helpFor = (reader: Reader): { title: string; says: string[] }[] =>
  PAGES.filter((page) => page.for?.(reader) ?? true).map(({ title, says }) => ({
    title,
    says: says.flatMap((one) => (typeof one === 'string' ? one : one.for(reader) ? one.say : [])),
  }));
