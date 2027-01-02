import { amount } from './counting.ts';
import { type DateOnly, dayName, daysFrom } from './dates.ts';
import { muchCompared, muchWords } from './much.ts';
import { type Facts, fromWords, priceName, stop, timingWords } from './past.ts';
import { sentence } from './runningLow.ts';

/** What it happened to. */
export interface Subject {
  id: string;
  name: string;
  kind: 'buy' | 'service' | 'routine';
  unit: string | null;
  /** No longer kept track of. */
  removed: boolean;
  justMe?: true;
}

/** What this Person recorded themselves: `it` if nobody else has said or added to it. */
export type Yours = 'it' | 'ordered' | 'arrived';

/** One thing that was recorded, or one day a Routine came round. `day` is when, for the order. */
export type Happened = { id: string; of: Subject; day: DateOnly; yours?: Yours[] } & (
  | {
      kind: 'low';
      by: string;
      /** Null if nobody has yet, or an order dealt with it, which says so itself. */
      gotOn: DateOnly | null;
      gotBy: string | null;
    }
  | ({
      kind: 'order';
      by: string;
      orderedOn: DateOnly;
      arrived: boolean;
      /** Null when nobody was sure. */
      arrivedOn: DateOnly | null;
      arrivedBy: string | null;
      /** Who last put its days right. */
      fixedBy: string | null;
      /** Bought there and then, so ordering it was never a step. */
      got: boolean;
      /** Who said each of the facts, where it wasn't whoever ordered it. */
      saidBy?: { [What in keyof Facts]?: string };
    } & Facts)
  | { kind: 'left'; by: string; until: DateOnly }
  | { kind: 'count'; by: string; halves: number }
  | { kind: 'day'; parts: string; was: DateOnly | null; doneBy: string[] }
  /** It couldn't be ordered until then, or nobody knew when it could. */
  | { kind: 'heldUp'; by: string; until: DateOnly; unsure: boolean; why: string | null }
  | { kind: 'removed'; by: string }
);

export interface History {
  happened: Happened[];
  /** Whether there is anything older. */
  more: boolean;
}

/** Newest first. Of one day, what was said last comes first. */
export const newestFirst = (a: { day: DateOnly; at: string }, b: { day: DateOnly; at: string }) =>
  b.day.localeCompare(a.day) || b.at.localeCompare(a.at);

/** In plain words. A day a Routine wasn't marked done is never called missed. */
export function historyWords(one: Happened, today: DateOnly): { what: string; detail: string } {
  const on = (day: DateOnly) => dayName(day, today);
  const service = one.of.kind === 'service';
  switch (one.kind) {
    case 'low':
      return {
        what: service ? 'Needs doing soon' : 'Running low',
        detail: join(
          `Said by ${one.by}.`,
          one.gotOn && `${service ? 'Done' : 'Got'} ${on(one.gotOn)}${other(one.gotBy, one.by)}.`,
        ),
      };
    case 'order': {
      const said = [
        one.product,
        muchCompared(one.much),
        fromWords(one.supplier, one.of.kind),
        typeof one.price === 'number' && `${priceName(one.price)}`,
      ].filter((words) => Boolean(words));
      const facts =
        said.length > 0 &&
        stop(
          sentence(said.join(', ')) +
            saidBy(
              one.saidBy?.product,
              muchWords(one.much) ? one.saidBy?.much : undefined,
              one.saidBy?.supplier,
              one.saidBy?.price,
            ),
        );
      const timing = timingWords(one.timing);
      const went = timing?.replace('.', `${saidBy(one.saidBy?.timing)}.`);
      const fixed = join(facts, went, one.fixedBy && `Corrected by ${one.fixedBy}.`);
      if (one.got) {
        return { what: service ? 'Done' : 'Got it', detail: join(`Said by ${one.by}.`, fixed) };
      }
      const ordered = `${service ? 'Booked' : 'Ordered'} ${on(one.orderedOn)} by ${one.by}`;
      if (!one.arrived) {
        return {
          what: service ? 'Booked' : 'Ordered',
          detail: join(`By ${one.by}.`, !service && 'On its way.', fixed),
        };
      }
      const other = one.arrivedBy !== one.by && `Said by ${one.arrivedBy}.`;
      if (!one.arrivedOn) {
        return {
          what: service
            ? 'Done, on a day nobody was sure of'
            : 'Arrived, on a day nobody was sure of',
          detail: join(`${ordered}.`, other, fixed),
        };
      }
      const took = daysFrom(one.orderedOn, one.arrivedOn);
      const later =
        took === 0 ? 'the same day' : took === 1 ? 'a day before' : `${took} days before`;
      return {
        what: service ? 'Done' : 'Arrived',
        detail: join(`${ordered}, ${later}.`, other, fixed),
      };
    }
    case 'left':
      if (!service && one.until === one.day)
        return { what: 'Ran out', detail: `Said by ${one.by}.` };
      return service
        ? { what: `Said to be due about ${on(one.until)}`, detail: `By ${one.by}.` }
        : { what: `Said to last until about ${on(one.until)}`, detail: `By ${one.by}.` };
    case 'count':
      return {
        what: one.halves > 0 ? `About ${amount(one.halves, one.of.unit)} left` : 'None left',
        detail: `Said by ${one.by}.`,
      };
    case 'day':
      return {
        what: one.doneBy.length > 0 ? 'Done' : 'Not confirmed',
        detail: join(
          one.parts && `${sentence(one.parts)}.`,
          one.doneBy.length > 0 && `Said by ${one.doneBy.join(' and ')}.`,
          one.was && `Moved from ${on(one.was)}.`,
        ),
      };
    case 'heldUp':
      return {
        what: one.unsure ? 'Held up, with no day known' : `Held up until ${on(one.until)}`,
        detail: join(one.why && stop(sentence(one.why)), `Said by ${one.by}.`),
      };
    case 'removed':
      return { what: 'Removed', detail: `By ${one.by}.` };
  }
}

const join = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ');
/** " (said by Sam)", each only once. */
function saidBy(...who: (string | undefined)[]) {
  const names = [...new Set(who.filter((one) => one !== undefined))];
  return names.length > 0 ? ` (said by ${names.join(' and ')})` : '';
}
const other = (who: string | null, by: string) => (who && who !== by ? ` by ${who}` : '');
