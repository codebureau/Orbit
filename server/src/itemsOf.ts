import type { Item } from '../../shared/src/api.ts';
import { type DateOnly, todayIn } from '../../shared/src/dates.ts';
import { FIRST_LASTS_DAYS } from '../../shared/src/runningLow.ts';
import { arrivedAbout, type SupplyEvent, supplyFrom } from '../../shared/src/supply.ts';
import type { Db } from './db.ts';

export function itemsOf(db: Db, householdId: string): Item[] {
  const events = supplyEvents(db, householdId);
  const past = pastAnswers(db, householdId);
  return db
    .prepare(
      `SELECT item.id, item.name, item.lead_days,
         low.id AS low_id, low.noticed_on, low.lasts_days,
         item_order.id AS order_id, item_order.ordered_on, item_order.expected_on,
         (SELECT lasts_days FROM running_low
          WHERE item_id = item.id AND undone_at IS NULL
          ORDER BY reported_at DESC, rowid DESC LIMIT 1) AS usual_days,
         (SELECT json_group_object(question, value) FROM item_answer
          WHERE item_id = item.id) AS answers
       FROM item
       LEFT JOIN running_low AS low
         ON low.item_id = item.id AND low.got_at IS NULL AND low.undone_at IS NULL
       LEFT JOIN item_order ON item_order.item_id = item.id
         AND item_order.arrived_at IS NULL AND item_order.undone_at IS NULL
       WHERE item.household_id = ? AND item.removed_at IS NULL
       ORDER BY item.name COLLATE NOCASE, item.id`,
    )
    .all(householdId)
    .map((row) => {
      const id = String(row.id);
      const {
        kind = null,
        orderLasts = null,
        pack = null,
        packs = null,
      } = JSON.parse(String(row.answers));
      return {
        id,
        name: String(row.name),
        leadDays: row.lead_days === null ? null : Number(row.lead_days),
        usualDays: Number(row.usual_days ?? FIRST_LASTS_DAYS),
        kind,
        orderLasts,
        pack,
        packs,
        supply: supplyFrom(events.get(id) ?? [], (at) => answersAt(past.get(id), at)),
        low:
          row.low_id === null
            ? null
            : {
                id: String(row.low_id),
                noticedOn: String(row.noticed_on),
                lastsDays: Number(row.lasts_days),
              },
        order:
          row.order_id === null
            ? null
            : {
                id: String(row.order_id),
                orderedOn: String(row.ordered_on),
                expectedOn: row.expected_on === null ? null : String(row.expected_on),
              },
      };
    });
}

type Past = { question: string; value: unknown; setAt: string }[];

/** Every answer each Item has had, oldest first. */
function pastAnswers(db: Db, householdId: string): Map<string, Past> {
  const past = new Map<string, Past>();
  for (const { item_id, question, value, set_at } of db
    .prepare(
      `SELECT past_answer.* FROM past_answer JOIN item ON item.id = item_id
       WHERE household_id = ? AND removed_at IS NULL AND question IN ('orderLasts', 'kind')
       ORDER BY set_at`,
    )
    .all(householdId)) {
    const answers = past.get(String(item_id)) ?? [];
    past.set(String(item_id), answers);
    answers.push({ question: String(question), value, setAt: String(set_at) });
  }
  return past;
}

function answersAt(past: Past = [], at: string): Pick<Item, 'orderLasts' | 'kind'> {
  const then = past.filter(({ setAt }) => setAt <= at);
  return {
    orderLasts: null,
    kind: null,
    ...Object.fromEntries(then.map(({ question, value }) => [question, value])),
  };
}

/** Everything recorded that says how much of each Item there was. */
function supplyEvents(db: Db, householdId: string): Map<string, SupplyEvent[]> {
  const zone = db.prepare('SELECT time_zone FROM household WHERE id = ?').get(householdId);
  const dayOf = (at: string): DateOnly => todayIn(String(zone?.time_zone), new Date(at));
  const events = new Map<string, SupplyEvent[]>();
  const add = (item: unknown, event: SupplyEvent) => {
    const all = events.get(String(item)) ?? [];
    events.set(String(item), [...all, event]);
  };
  const rows = (from: string) =>
    db.prepare(`${from} AND household_id = ? AND removed_at IS NULL`).all(householdId);

  for (const low of rows(
    // One still open stands on its own. One its order dealt with is counted as that order, on the day it arrived.
    `SELECT running_low.*, EXISTS (SELECT 1 FROM item_order
       WHERE low_id = running_low.id AND item_order.undone_at IS NULL) AS by_order
     FROM running_low JOIN item ON item.id = item_id
     WHERE undone_at IS NULL AND got_at IS NOT NULL`,
  )) {
    const [day, at] = [String(low.noticed_on), String(low.reported_at)];
    add(low.item_id, { day, at, kind: 'left', days: Number(low.lasts_days) });
    if (low.by_order) continue;
    const got = String(low.got_at);
    add(low.item_id, { day: dayOf(got), at: got, kind: 'got' });
  }
  for (const order of rows(
    `SELECT item_order.*, lead_days,
       (SELECT noticed_on FROM running_low WHERE id = low_id) AS noticed_on
     FROM item_order JOIN item ON item.id = item_id
     WHERE undone_at IS NULL AND arrived_at IS NOT NULL`,
  )) {
    const at = String(order.arrived_at);
    const arrived = order.arrived_on ?? order.arrived_about;
    const day = arrivedAbout(
      {
        orderedOn: String(order.ordered_on),
        expectedOn: order.expected_on === null ? null : String(order.expected_on),
      },
      arrived === null ? null : String(arrived),
      dayOf(at),
      order.lead_days === null ? null : Number(order.lead_days),
      order.noticed_on === null ? undefined : String(order.noticed_on),
    );
    add(order.item_id, { day, at, kind: 'got' });
  }
  for (const check of rows(
    'SELECT supply_check.* FROM supply_check JOIN item ON item.id = item_id WHERE 1 = 1',
  )) {
    const [day, at] = [String(check.said_on), String(check.said_at)];
    add(check.item_id, { day, at, kind: 'left', days: Number(check.days) });
  }
  return events;
}
