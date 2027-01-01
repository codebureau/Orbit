/**
 * Database changes, oldest first. Append only: never edit or reorder one that has been released,
 * because each database remembers how many it has already run.
 */
export const migrations: readonly string[] = [
  // 1: people, households and signed-in devices
  `
  CREATE TABLE household (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE person (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  CREATE TABLE household_person (
    household_id TEXT NOT NULL REFERENCES household (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (person_id, household_id)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE device (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES person (id),
    token_hash TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
  ) STRICT;
  -- At most one unused code per person. Using a code deletes it.
  CREATE TABLE device_code (
    person_id TEXT PRIMARY KEY REFERENCES person (id),
    code_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL
  ) STRICT;
  `,
  // 2: Items, and each time one was reported Running low
  `
  CREATE TABLE item (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES household (id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES person (id),
    lead_days INTEGER,
    lead_set_by TEXT REFERENCES person (id),
    removed_at TEXT,
    removed_by TEXT REFERENCES person (id)
  ) STRICT;
  CREATE INDEX item_household ON item (household_id);
  CREATE TABLE running_low (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES item (id),
    noticed_on TEXT NOT NULL,
    lasts_days INTEGER NOT NULL,
    lasts_set_by TEXT NOT NULL REFERENCES person (id),
    reported_at TEXT NOT NULL,
    reported_by TEXT NOT NULL REFERENCES person (id),
    -- 1 if this report also added the Item, so undoing it can remove it again.
    added_item INTEGER NOT NULL,
    got_at TEXT,
    got_by TEXT REFERENCES person (id),
    undone_at TEXT,
    undone_by TEXT REFERENCES person (id)
  ) STRICT;
  CREATE INDEX running_low_item ON running_low (item_id);
  -- An Item is Running low once at a time, however many people report it.
  CREATE UNIQUE INDEX running_low_current ON running_low (item_id)
    WHERE got_at IS NULL AND undone_at IS NULL;
  `,
  // 3: changes that arrive late, or about something two people did at once
  `
  ALTER TABLE item ADD COLUMN lead_set_at TEXT;
  ALTER TABLE running_low ADD COLUMN lasts_set_at TEXT;
  -- When two phones report the same thing, the second phone's ids mean the first one's rows.
  CREATE TABLE same_as (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES household (id),
    real_id TEXT NOT NULL,
    -- 1 once the second person has undone their report.
    withdrawn INTEGER NOT NULL DEFAULT 0
  ) STRICT, WITHOUT ROWID;
  `,
  // 4: notifications
  `
  CREATE TABLE push_key (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    public_key TEXT NOT NULL,
    private_key TEXT NOT NULL
  ) STRICT;
  CREATE TABLE push_device (
    device_id TEXT PRIMARY KEY REFERENCES device (id),
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL
  ) STRICT;
  -- A row means that day's reminders of that kind have been decided, even if there were none.
  CREATE TABLE reminder_day (
    person_id TEXT NOT NULL REFERENCES person (id),
    household_id TEXT NOT NULL REFERENCES household (id),
    kind TEXT NOT NULL,
    day TEXT NOT NULL,
    PRIMARY KEY (person_id, household_id, kind, day)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE reminder (
    id TEXT PRIMARY KEY,
    person_id TEXT NOT NULL REFERENCES person (id),
    household_id TEXT NOT NULL REFERENCES household (id),
    kind TEXT NOT NULL,
    -- Null for a summary, which is about everything.
    item_id TEXT REFERENCES item (id),
    due_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    -- 1 if the Person asked for this one with Remind me later.
    asked_for INTEGER NOT NULL DEFAULT 0,
    put_off_at TEXT
  ) STRICT;
  CREATE TABLE reminder_device (
    reminder_id TEXT NOT NULL REFERENCES reminder (id),
    device_id TEXT NOT NULL REFERENCES device (id),
    sent_at TEXT,
    PRIMARY KEY (reminder_id, device_id)
  ) STRICT, WITHOUT ROWID;
  CREATE INDEX reminder_unsent ON reminder_device (reminder_id) WHERE sent_at IS NULL;
  `,
  // 5: recognising devices. Both are filled in the next time each device is used.
  `
  ALTER TABLE device ADD COLUMN name TEXT;
  ALTER TABLE device ADD COLUMN last_used_at TEXT;
  `,
  // 6: which device asked for a code, so removing that device cancels it. Null if the server made it.
  `
  ALTER TABLE device_code ADD COLUMN device_id TEXT REFERENCES device (id);
  `,
  // 7: orders
  `
  CREATE TABLE item_order (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES item (id),
    ordered_on TEXT NOT NULL,
    ordered_at TEXT NOT NULL,
    ordered_by TEXT NOT NULL REFERENCES person (id),
    -- The day it arrived. Null with an arrived_at means nobody was sure.
    arrived_on TEXT,
    -- When someone said it had arrived.
    arrived_at TEXT,
    arrived_by TEXT REFERENCES person (id),
    -- The report its arrival dealt with, so undoing one brings back the other.
    low_id TEXT REFERENCES running_low (id),
    undone_at TEXT,
    undone_by TEXT REFERENCES person (id),
    -- When someone last said it was ordered after all.
    kept_at TEXT
  ) STRICT;
  -- An Item is On its way once at a time, however many people order it.
  CREATE UNIQUE INDEX item_order_current ON item_order (item_id)
    WHERE arrived_at IS NULL AND undone_at IS NULL;
  CREATE INDEX item_order_item ON item_order (item_id);
  -- A row means that Person has been asked whether it arrived, in that summary.
  CREATE TABLE arrival_question (
    order_id TEXT NOT NULL REFERENCES item_order (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    reminder_id TEXT NOT NULL REFERENCES reminder (id),
    PRIMARY KEY (order_id, person_id)
  ) STRICT, WITHOUT ROWID;
  `,
  // 8: setting up an Item, and what its Supply is estimated from
  `
  CREATE TABLE item_answer (
    item_id TEXT NOT NULL REFERENCES item (id),
    question TEXT NOT NULL,
    -- Null if an answer was taken back.
    value ANY,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (item_id, question)
  ) STRICT, WITHOUT ROWID;
  -- Each time someone said how long what they had would last.
  CREATE TABLE supply_check (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES item (id),
    days INTEGER NOT NULL,
    said_on TEXT NOT NULL,
    said_at TEXT NOT NULL,
    said_by TEXT NOT NULL REFERENCES person (id)
  ) STRICT;
  CREATE INDEX supply_check_item ON supply_check (item_id);
  `,
  // 9: the day given for an order, such as an appointment
  `
  ALTER TABLE item_order ADD COLUMN expected_on TEXT;
  ALTER TABLE item_order ADD COLUMN expected_set_at TEXT;
  ALTER TABLE item_order ADD COLUMN expected_set_by TEXT REFERENCES person (id);
  `,
  // 10: what was known at the time, so changing an answer never changes what came before it
  `
  CREATE TABLE past_answer (
    item_id TEXT NOT NULL REFERENCES item (id),
    question TEXT NOT NULL,
    set_at TEXT NOT NULL,
    value ANY,
    PRIMARY KEY (item_id, question, set_at)
  ) STRICT, WITHOUT ROWID;
  -- When earlier ones changed is not known, so these count as always having been so.
  INSERT INTO past_answer SELECT item_id, question, '', value FROM item_answer;
  -- When nobody was sure which day it arrived, the day estimated then.
  ALTER TABLE item_order ADD COLUMN arrived_about TEXT;
  `,
  // 11: the Person whose order it is took it back while someone else's stood
  `
  ALTER TABLE item_order ADD COLUMN given_up INTEGER NOT NULL DEFAULT 0;
  `,
  // 12: Routines
  `
  CREATE TABLE routine (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES household (id),
    name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL REFERENCES person (id),
    -- Null until someone says. remind_at is null for the Daily summary.
    remind_days_before INTEGER,
    remind_at TEXT,
    remind_set_at TEXT,
    remind_set_by TEXT REFERENCES person (id),
    -- A time of day, or 'never'.
    cut_off TEXT,
    cut_off_set_at TEXT,
    cut_off_set_by TEXT REFERENCES person (id),
    removed_at TEXT,
    removed_by TEXT REFERENCES person (id)
  ) STRICT;
  CREATE INDEX routine_household ON routine (household_id);
  -- Its pattern. Changing one ends a row and adds another, so what came before stays as it was.
  CREATE TABLE routine_part (
    version TEXT PRIMARY KEY,
    routine_id TEXT NOT NULL REFERENCES routine (id),
    part_id TEXT NOT NULL,
    name TEXT,
    every INTEGER NOT NULL,
    unit TEXT NOT NULL,
    starts_on TEXT NOT NULL,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    -- The first day it no longer applies.
    until_on TEXT,
    ended_at TEXT,
    ended_by TEXT REFERENCES person (id)
  ) STRICT;
  CREATE INDEX routine_part_routine ON routine_part (routine_id);
  -- Each Person's own, so one undoing theirs leaves another's.
  CREATE TABLE routine_done (
    id TEXT PRIMARY KEY,
    routine_id TEXT NOT NULL REFERENCES routine (id),
    -- The day it was for.
    on_date TEXT NOT NULL,
    done_at TEXT NOT NULL,
    done_by TEXT NOT NULL REFERENCES person (id),
    undone_at TEXT
  ) STRICT;
  CREATE INDEX routine_done_routine ON routine_done (routine_id, on_date);
  `,
  // 13: reminders at a Routine's own time
  `
  ALTER TABLE reminder ADD COLUMN routine_id TEXT REFERENCES routine (id);
  -- The day it is for.
  ALTER TABLE reminder ADD COLUMN on_date TEXT;
  -- When it was dismissed or replaced on that device, so it is not cleared from there later.
  ALTER TABLE reminder_device ADD COLUMN gone_at TEXT;
  `,
  // 14: Portions, in halves. Changing one ends a row and adds another, like a Routine's pattern.
  `
  CREATE TABLE routine_portion (
    version TEXT PRIMARY KEY,
    routine_id TEXT NOT NULL REFERENCES routine (id),
    portion_id TEXT NOT NULL,
    name TEXT,
    item_id TEXT NOT NULL REFERENCES item (id),
    halves INTEGER NOT NULL,
    from_on TEXT NOT NULL,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    until_on TEXT,
    ended_at TEXT,
    ended_by TEXT REFERENCES person (id)
  ) STRICT;
  CREATE INDEX routine_portion_routine ON routine_portion (routine_id);
  -- Set if someone said how many there were, rather than for how long.
  ALTER TABLE supply_check ADD COLUMN halves INTEGER;
  `,
  // 15: one occurrence moved to another day, or with other parts due
  `
  CREATE TABLE routine_once (
    routine_id TEXT NOT NULL REFERENCES routine (id),
    -- The day the pattern says.
    on_date TEXT NOT NULL,
    to_date TEXT NOT NULL,
    -- A JSON list of part ids, or null for those the pattern says.
    parts TEXT,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (routine_id, on_date)
  ) STRICT, WITHOUT ROWID;
  `,
  // 16: which parts a phone was told are due, so a swap can put that right
  `
  ALTER TABLE reminder_device ADD COLUMN told_parts TEXT;
  `,
  // 17: putting right something recorded wrongly
  `
  CREATE TABLE fix (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES household (id),
    -- What was corrected: an order, a report, an Item and so on.
    about TEXT NOT NULL,
    kind TEXT NOT NULL,
    -- A JSON list of the rows changed, each as it was and as it was left.
    edits TEXT NOT NULL,
    fixed_at TEXT NOT NULL,
    fixed_by TEXT NOT NULL REFERENCES person (id),
    undone_at TEXT
  ) STRICT;
  CREATE INDEX fix_about ON fix (about);
  ALTER TABLE supply_check ADD COLUMN undone_at TEXT;
  ALTER TABLE supply_check ADD COLUMN undone_by TEXT REFERENCES person (id);
  -- 1 if what dealt with it turned out not to have happened, so how it ended is not known.
  ALTER TABLE running_low ADD COLUMN not_got INTEGER NOT NULL DEFAULT 0;
  -- From the day a Routine was removed to the day it was brought back, when it wasn't due.
  CREATE TABLE routine_away (
    id TEXT PRIMARY KEY,
    routine_id TEXT NOT NULL REFERENCES routine (id),
    from_on TEXT NOT NULL,
    until_on TEXT NOT NULL,
    removed_at TEXT NOT NULL,
    undone_at TEXT
  ) STRICT;
  CREATE INDEX routine_away_routine ON routine_away (routine_id);
  `,
  // 18: what someone said about an order, such as who it was from. The latest answer to each counts.
  `
  CREATE TABLE order_fact (
    order_id TEXT NOT NULL REFERENCES item_order (id),
    what TEXT NOT NULL,
    -- Null if it was taken back.
    value ANY,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (order_id, what)
  ) STRICT, WITHOUT ROWID;
  -- 1 if it was bought there and then, so ordering it was never a step.
  ALTER TABLE item_order ADD COLUMN got INTEGER NOT NULL DEFAULT 0;
  UPDATE item_order SET got = 1 WHERE arrived_on = ordered_on AND arrived_by = ordered_by
    AND julianday(arrived_at) - julianday(ordered_at) <= 15.0 / 86400;
  `,
  // 19: a note on a Routine. An Item's is one of its answers.
  `
  ALTER TABLE routine ADD COLUMN note TEXT;
  ALTER TABLE routine ADD COLUMN note_set_at TEXT;
  ALTER TABLE routine ADD COLUMN note_set_by TEXT REFERENCES person (id);
  `,
  // 20: a photo of an Item, in here so that a backup is still one file
  `
  CREATE TABLE photo (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES item (id),
    -- When it was replaced or taken away. It is kept for a while, to undo that.
    unused_at TEXT,
    -- Last, so nothing else has to read past it.
    bytes BLOB NOT NULL
  ) STRICT;
  CREATE INDEX photo_item ON photo (item_id);
  ALTER TABLE item ADD COLUMN photo_id TEXT REFERENCES photo (id);
  ALTER TABLE item ADD COLUMN photo_set_at TEXT;
  ALTER TABLE item ADD COLUMN photo_set_by TEXT REFERENCES person (id);
  CREATE INDEX item_photo ON item (photo_id);
  `,
  // 21: the day someone said it is needed by. lasts_days is still how long it usually lasts.
  `
  ALTER TABLE running_low ADD COLUMN needed_on TEXT;
  `,
  // 22: what a Routine is to do with. '' is nothing in particular. An Item's is one of its answers.
  `
  ALTER TABLE routine ADD COLUMN topic TEXT;
  ALTER TABLE routine ADD COLUMN topic_set_at TEXT;
  ALTER TABLE routine ADD COLUMN topic_set_by TEXT REFERENCES person (id);
  `,
  // 23: inviting people. Until now everyone here was the one who set Orbit up.
  `
  ALTER TABLE household_person ADD COLUMN can_invite INTEGER NOT NULL DEFAULT 0;
  UPDATE household_person SET can_invite = 1;
  CREATE TABLE invitation (
    id TEXT PRIMARY KEY,
    household_id TEXT NOT NULL REFERENCES household (id),
    name TEXT NOT NULL,
    code_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    made_by TEXT NOT NULL REFERENCES person (id),
    -- Removing the device it was made on cancels it.
    device_id TEXT NOT NULL REFERENCES device (id),
    -- Who it became, once used.
    person_id TEXT REFERENCES person (id)
  ) STRICT;
  `,
  // 24: what someone can do. Everyone could change things until now, and still can.
  `
  ALTER TABLE household_person ADD COLUMN can_change INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE invitation ADD COLUMN can_change INTEGER NOT NULL DEFAULT 1;
  `,
  // 25: when something that needs ordering can't be yet. The latest counts, until it has been got.
  `
  CREATE TABLE held_up (
    id TEXT PRIMARY KEY,
    item_id TEXT NOT NULL REFERENCES item (id),
    -- The report it is about, and ends with. Null if nobody had noticed.
    low_id TEXT REFERENCES running_low (id),
    -- Null if it can be ordered after all.
    until_on TEXT,
    -- 1 if nobody knows, so that is only when to ask again.
    unsure INTEGER NOT NULL DEFAULT 0,
    why TEXT,
    why_set_at TEXT,
    said_at TEXT NOT NULL,
    said_by TEXT NOT NULL REFERENCES person (id),
    undone_at TEXT
  ) STRICT;
  CREATE INDEX held_up_item ON held_up (item_id);
  `,
  // 26: a Got it on something reported is an order that arrived at once too, so what it cost can be said
  `
  INSERT INTO item_order (id, item_id, ordered_on, ordered_at, ordered_by,
      arrived_on, arrived_at, arrived_by, low_id, got)
    SELECT new_id(), item_id, day_in(time_zone, got_at), got_at, got_by,
      day_in(time_zone, got_at), got_at, got_by, running_low.id, 1
    FROM running_low JOIN item ON item.id = item_id JOIN household ON household.id = household_id
    WHERE undone_at IS NULL AND got_at IS NOT NULL AND got_by IS NOT NULL AND not_got = 0
      AND NOT EXISTS (SELECT 1 FROM item_order
        WHERE low_id = running_low.id AND item_order.undone_at IS NULL)
    ORDER BY got_at, running_low.rowid;
  `,
  // 27: earlier Lead times too, with the other past answers. '' is from before when it was set was kept.
  `
  INSERT INTO past_answer (item_id, question, set_at, value)
    SELECT id, 'leadDays', coalesce(lead_set_at, ''), lead_days FROM item WHERE lead_days IS NOT NULL;
  `,
  // 28: who does a Routine (for an Item it is an answer), and who hears about what others are doing
  `
  ALTER TABLE routine ADD COLUMN assigned TEXT REFERENCES person (id);
  ALTER TABLE routine ADD COLUMN assigned_set_at TEXT;
  ALTER TABLE routine ADD COLUMN assigned_set_by TEXT REFERENCES person (id);
  ALTER TABLE household_person ADD COLUMN hears_others INTEGER NOT NULL DEFAULT 1;
  `,
  // 29: who does a Routine just this once, and when everyone is told that one still isn't done
  `
  CREATE TABLE routine_turn (
    routine_id TEXT NOT NULL REFERENCES routine (id),
    -- The day the pattern says.
    on_date TEXT NOT NULL,
    -- A Person's id, '' for anyone, or null if it is as usual after all.
    assigned TEXT,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (routine_id, on_date)
  ) STRICT, WITHOUT ROWID;
  -- Both null for never.
  ALTER TABLE routine ADD COLUMN tell_days_before INTEGER;
  ALTER TABLE routine ADD COLUMN tell_at TEXT;
  ALTER TABLE routine ADD COLUMN tell_set_at TEXT;
  ALTER TABLE routine ADD COLUMN tell_set_by TEXT REFERENCES person (id);
  `,
  // 30: what only one Person sees. Null is everyone.
  `
  ALTER TABLE item ADD COLUMN only_for TEXT REFERENCES person (id);
  ALTER TABLE item ADD COLUMN only_for_set_at TEXT;
  ALTER TABLE item ADD COLUMN only_for_set_by TEXT REFERENCES person (id);
  ALTER TABLE routine ADD COLUMN only_for TEXT REFERENCES person (id);
  ALTER TABLE routine ADD COLUMN only_for_set_at TEXT;
  ALTER TABLE routine ADD COLUMN only_for_set_by TEXT REFERENCES person (id);
  -- Whose id it was. Not known for those from before.
  ALTER TABLE same_as ADD COLUMN said_by TEXT REFERENCES person (id);
  `,
  // 31: who has left, and the devices they had, so that what only they saw is there if they come back
  `
  CREATE TABLE leaver (
    household_id TEXT NOT NULL REFERENCES household (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    left_at TEXT NOT NULL,
    PRIMARY KEY (household_id, person_id)
  ) STRICT, WITHOUT ROWID;
  CREATE TABLE leaver_device (
    token_hash TEXT NOT NULL,
    household_id TEXT NOT NULL REFERENCES household (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    left_at TEXT NOT NULL,
    PRIMARY KEY (token_hash, household_id)
  ) STRICT, WITHOUT ROWID;
  -- 1 if whoever used it was coming back, so using it again takes one of their devices too.
  ALTER TABLE invitation ADD COLUMN back INTEGER NOT NULL DEFAULT 0;
  `,
  // 32: telling someone what others gave them, and dealt with
  `
  ALTER TABLE household_person ADD COLUMN hears_given INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE household_person ADD COLUMN hears_dealt INTEGER NOT NULL DEFAULT 1;
  -- Nothing from before then is news to them.
  ALTER TABLE household_person ADD COLUMN watching_since TEXT;
  -- What is theirs ('given'), or would matter to them if someone else dealt with it ('dealt').
  CREATE TABLE watched (
    person_id TEXT NOT NULL REFERENCES person (id),
    household_id TEXT NOT NULL REFERENCES household (id),
    kind TEXT NOT NULL,
    -- One of these.
    item_id TEXT REFERENCES item (id),
    routine_id TEXT REFERENCES routine (id),
    -- The day a Routine is for. '' if it doesn't matter.
    on_date TEXT NOT NULL,
    -- What is no longer news, and when each was done.
    known TEXT NOT NULL,
    -- What is, until they are told, with who did it and when Orbit first saw it.
    act TEXT,
    act_by TEXT REFERENCES person (id),
    seen_at TEXT,
    -- When it stopped being theirs, or mattering. Kept a while, as what was done before then can come late.
    ended_at TEXT
  ) STRICT;
  CREATE UNIQUE INDEX watched_once
    ON watched (person_id, household_id, kind, coalesce(item_id, routine_id), on_date);
  -- Who did what it tells of. Null for a reminder.
  ALTER TABLE reminder ADD COLUMN about_person TEXT REFERENCES person (id);
  CREATE TABLE reminder_about (
    reminder_id TEXT NOT NULL REFERENCES reminder (id),
    item_id TEXT REFERENCES item (id),
    routine_id TEXT REFERENCES routine (id),
    on_date TEXT NOT NULL,
    act TEXT NOT NULL
  ) STRICT;
  CREATE INDEX reminder_about_reminder ON reminder_about (reminder_id);
  -- The Done that what took its place on that device told of.
  ALTER TABLE reminder_device ADD COLUMN told_done TEXT REFERENCES routine_done (id);
  `,
  // 33: who sees only what is shared with them, and what is
  `
  ALTER TABLE household_person ADD COLUMN sees_all INTEGER NOT NULL DEFAULT 1;
  ALTER TABLE invitation ADD COLUMN sees_all INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE shared_with (
    -- One of these.
    item_id TEXT REFERENCES item (id),
    routine_id TEXT REFERENCES routine (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    -- 0 once it no longer is, so that something said earlier but sent later doesn't share it again.
    value INTEGER NOT NULL,
    set_at TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id)
  ) STRICT;
  CREATE UNIQUE INDEX shared_with_once ON shared_with (coalesce(item_id, routine_id), person_id);
  CREATE TABLE topic_shared (
    household_id TEXT NOT NULL REFERENCES household (id),
    person_id TEXT NOT NULL REFERENCES person (id),
    topic TEXT NOT NULL,
    set_by TEXT NOT NULL REFERENCES person (id),
    PRIMARY KEY (household_id, person_id, topic)
  ) STRICT, WITHOUT ROWID;
  `,
  // 34: when someone last said how long it will last, which a day it is Needed by doesn't replace
  `
  ALTER TABLE running_low ADD COLUMN some_left_at TEXT;
  UPDATE running_low SET some_left_at = lasts_set_at WHERE needed_on IS NULL;
  `,
  // 35: one emoji for a Routine. An Item's is one of its answers.
  `
  ALTER TABLE routine ADD COLUMN emoji TEXT;
  ALTER TABLE routine ADD COLUMN emoji_set_at TEXT;
  ALTER TABLE routine ADD COLUMN emoji_set_by TEXT REFERENCES person (id);
  `,
  // 36: the report a Got it was about, where something that came earlier is what dealt with it. And what
  // dealt with a report that whoever got it didn't know of.
  `
  ALTER TABLE item_order ADD COLUMN said_of TEXT REFERENCES running_low (id);
  ALTER TABLE running_low ADD COLUMN unaware_got TEXT;
  `,
  // 37: the reporter has taken a report back, but someone who reported it too has not
  `
  ALTER TABLE running_low ADD COLUMN given_up INTEGER NOT NULL DEFAULT 0;
  `,
  // 38: what a reminder email said something due is to cost, and who it is with, until it is done
  `
  ALTER TABLE running_low ADD COLUMN says TEXT;
  `,
  // 39: the day something that keeps its day was due, as whoever did it saw it
  `
  ALTER TABLE item_order ADD COLUMN due_on TEXT;
  `,
];
