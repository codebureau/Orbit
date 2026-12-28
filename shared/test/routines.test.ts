import { expect, test } from 'vitest';
import { applyTo, type RoutineChange } from '../src/changes.ts';
import { clockIn } from '../src/dates.ts';
import {
  adviseRoutine,
  dueNow,
  everyName,
  isPattern,
  isTime,
  occurrences,
  type Part,
  type Routine,
  routinePlan,
  routineStanding,
  timeName,
} from '../src/routines.ts';

const part = (name: string | null, changes: Partial<Part> = {}): Part => ({
  id: name ?? 'all',
  name,
  every: 1,
  unit: 'week',
  startsOn: '2026-03-05', // A Thursday.
  until: null,
  ...changes,
});
const bins: Routine = {
  id: 'bins',
  name: 'Bins',
  parts: [part('general waste'), part('recycling', { every: 2, startsOn: '2026-03-12' })],
  remind: { daysBefore: 1, at: '19:00' },
  cutOff: '10:00',
  done: [],
};
const treatment: Routine = {
  id: 'treatment',
  name: 'Cat treatment',
  parts: [part(null, { unit: 'month', startsOn: '2026-01-31' })],
  remind: null,
  cutOff: null,
  done: [],
};
const at = (today: string, time = '09:00') => {
  const [hours = 0, minutes = 0] = time.split(':').map(Number);
  return { today, minutes: hours * 60 + minutes };
};
const days = (routine: Pick<Routine, 'parts' | 'once' | 'away'>, from: string, to: string) =>
  occurrences(routine, from, to).map(({ on, parts }) => [on, ...parts.map(({ name }) => name)]);

test('each part comes round at its own frequency, across a clock change', () => {
  expect(days(bins, '2026-03-05', '2026-04-10')).toEqual([
    ['2026-03-05', 'general waste'],
    ['2026-03-12', 'general waste', 'recycling'],
    ['2026-03-19', 'general waste'],
    ['2026-03-26', 'general waste', 'recycling'],
    ['2026-04-02', 'general waste'],
    ['2026-04-09', 'general waste', 'recycling'], // Sydney's clocks changed on 5 April.
  ]);
  expect(days(bins, '2026-03-01', '2026-03-04')).toEqual([]);
  // Starting to look years later finds the same days.
  expect(days(bins, '2028-03-02', '2028-03-02')).toEqual([['2028-03-02', 'general waste']]);
});

test('a month end is the last day of a short month, and comes back afterwards', () => {
  expect(days(treatment, '2026-01-01', '2026-05-31').map(([on]) => on)).toEqual([
    '2026-01-31',
    '2026-02-28',
    '2026-03-31',
    '2026-04-30',
    '2026-05-31',
  ]);
  expect(days(treatment, '2028-02-01', '2028-02-29').map(([on]) => on)).toEqual(['2028-02-29']);
  const quarterly = { parts: [part(null, { unit: 'month', every: 3, startsOn: '2026-11-30' })] };
  expect(days(quarterly, '2026-12-01', '2027-06-30').map(([on]) => on)).toEqual([
    '2027-02-28',
    '2027-05-30',
  ]);
});

test('it comes up the day before if that is when to be reminded, and drops off at its Cut-off', () => {
  expect(dueNow(bins, at('2026-03-10', '23:59'))).toBeUndefined();
  expect(dueNow(bins, at('2026-03-11', '00:00'))?.on).toBe('2026-03-12');
  expect(dueNow(bins, at('2026-03-12', '09:59'))?.on).toBe('2026-03-12');
  expect(dueNow(bins, at('2026-03-12', '10:00'))).toBeUndefined();
  expect(dueNow({ ...bins, done: ['2026-03-12'] }, at('2026-03-11'))).toBeUndefined();
});

test('without a Cut-off it stays a few days, or until the next one, and doing it late moves nothing', () => {
  for (const day of ['2026-02-28', '2026-03-01', '2026-03-03']) {
    expect(dueNow(treatment, at(day))?.on).toBe('2026-02-28');
  }
  expect(dueNow(treatment, at('2026-03-04'))).toBeUndefined();
  expect(dueNow({ ...treatment, done: ['2026-02-28'] }, at('2026-03-02'))).toBeUndefined();
  const daily = { ...treatment, parts: [part(null, { unit: 'day' })] };
  expect(dueNow(daily, at('2026-03-06'))?.on).toBe('2026-03-06');
  // Yesterday's is Not confirmed, and doesn't come back once today's is done.
  expect(dueNow({ ...daily, done: ['2026-03-06'] }, at('2026-03-06'))).toBeUndefined();
});

test('today’s can still be done when tomorrow’s is brought up the day before', () => {
  const daily = {
    ...bins,
    parts: [part(null, { unit: 'day' })],
    remind: { daysBefore: 1, at: null },
  };
  const next = (...done: string[]) => dueNow({ ...daily, done }, at('2026-03-09', '08:00'))?.on;
  expect(next()).toBe('2026-03-09');
  expect(next('2026-03-09')).toBe('2026-03-10');
  expect(next('2026-03-10')).toBe('2026-03-09');
  expect(next('2026-03-09', '2026-03-10')).toBeUndefined();
  expect(dueNow(daily, at('2026-03-09', '10:00'))?.on).toBe('2026-03-10');
});

test('it says what is due and when, in plain words', () => {
  const say = (routine: Routine, day: string, time?: string) => {
    const now = dueNow(routine, at(day, time));
    return now && adviseRoutine(routine, now, day);
  };
  expect(say(bins, '2026-03-11')).toEqual({
    headline: 'general waste and recycling tomorrow',
    detail: 'Until about 10am tomorrow.',
  });
  expect(say(bins, '2026-03-12')).toEqual({
    headline: 'general waste and recycling today',
    detail: 'Until about 10am.',
  });
  expect(say(treatment, '2026-02-28')).toEqual({ headline: 'today', detail: '' });
  expect(say(treatment, '2026-03-02')?.headline).toBe('was due Sat 28 Feb');
  expect(routineStanding(bins, at('2026-03-12', '11:00'))).toBe('general waste Thu 19 Mar');
  expect(routineStanding(treatment, at('2026-03-05'))).toBe('due Tue 31 Mar');
  expect(routineStanding({ ...bins, parts: [] }, at('2026-03-05'))).toBe('not set up yet');
});

test('it says what the answers will mean', () => {
  expect(routinePlan({ ...bins, parts: [] }, at('2026-03-06'))).toMatch(/^Say how often/);
  expect(routinePlan(bins, at('2026-03-06'))).toBe(
    'Next is general waste and recycling, Thursday. Orbit will bring it up on Wednesday at 7pm.',
  );
  expect(routinePlan(treatment, at('2026-03-05'))).toBe(
    'Next is Tue 31 Mar. Orbit will bring it up on Tue 31 Mar.',
  );
  expect(routinePlan(bins, at('2026-03-11'))).toBe('General waste and recycling tomorrow.');
});

test('times and patterns read naturally, and nonsense is refused', () => {
  expect(['00:00', '07:30', '12:00', '12:05', '19:00'].map(timeName)).toEqual([
    '12am',
    '7:30am',
    'midday',
    '12:05pm',
    '7pm',
  ]);
  const names = (['1 week', '2 week', '4 week', '1 month', '3 month', '10 day', '1 day'] as const)
    .map((one) => one.split(' '))
    .map(([every, unit]) => everyName({ every: Number(every), unit: unit as Part['unit'] }));
  expect(names).toEqual([
    'Every week',
    'Every two weeks',
    'Every four weeks',
    'Every month',
    'Every three months',
    'Every 10 days',
    'Every day',
  ]);
  expect([isPattern(0, 'week'), isPattern(1.5, 'week'), isPattern(1, 'year')]).toEqual([
    false,
    false,
    false,
  ]);
  expect(isPattern(25, 'month')).toBe(false);
  expect(['24:00', '7:00', '10:60', 'never', null].some(isTime)).toBe(false);
});

test('the clock is the one on the Household’s wall, on both sides of a change', () => {
  const zone = 'Australia/Sydney';
  expect(clockIn(zone, new Date('2026-04-04T15:30:00Z'))).toEqual(at('2026-04-05', '02:30'));
  expect(clockIn(zone, new Date('2026-04-04T16:30:00Z'))).toEqual(at('2026-04-05', '02:30'));
  expect(clockIn(zone, new Date('2026-10-03T16:00:00Z'))).toEqual(at('2026-10-04', '03:00'));
});

test('changing the pattern leaves what came before alone', () => {
  const change = {
    id: 'c',
    at: Date.parse('2026-03-20T01:00:00Z'),
    routineId: 'bins',
    kind: 'setPart',
    version: 'v',
    part: part('recycling', { every: 1, startsOn: '2026-03-26' }),
  } satisfies RoutineChange;
  const [after] = applyTo({ items: [], routines: [bins] }, change, 'Australia/Sydney').routines;
  if (!after) throw new Error('Gone');
  expect(days(after, '2026-03-05', '2026-04-02')).toEqual([
    ['2026-03-05', 'general waste'],
    ['2026-03-12', 'general waste', 'recycling'],
    ['2026-03-19', 'general waste'],
    ['2026-03-26', 'general waste', 'recycling'],
    ['2026-04-02', 'general waste', 'recycling'],
  ]);
});

test('it says so if the reminder would come too late to matter', () => {
  const plan = (at: string | null, daysBefore = 0) =>
    routinePlan({ ...bins, remind: { daysBefore, at } }, { today: '2026-03-02', minutes: 540 });
  expect(plan('19:00')).toContain('there won’t be one');
  expect(plan('10:00')).toContain('there won’t be one');
  expect(plan('09:59')).toContain('bring it up on Thursday at 9:59am');
  expect(plan(null)).toContain('bring it up on Thursday');
  expect(plan('19:00', 1)).toContain('bring it up on Wednesday at 7pm');
});

test('one occurrence can be moved, and the pattern carries on', () => {
  const moved: Routine = { ...bins, once: [{ on: '2026-03-12', to: '2026-03-13', parts: null }] };
  expect(days(moved, '2026-03-05', '2026-03-26')).toEqual([
    ['2026-03-05', 'general waste'],
    ['2026-03-13', 'general waste', 'recycling'],
    ['2026-03-19', 'general waste'],
    ['2026-03-26', 'general waste', 'recycling'],
  ]);
  // Whichever side of the days asked about it was moved from or to.
  expect(days(moved, '2026-03-13', '2026-03-13')).toHaveLength(1);
  expect(days(moved, '2026-03-12', '2026-03-12')).toEqual([]);
  expect(dueNow(moved, at('2026-03-11', '19:00'))).toBeUndefined();
  const due = dueNow(moved, at('2026-03-12', '19:00'));
  expect(due).toMatchObject({ on: '2026-03-13', was: '2026-03-12' });
  if (!due) return;
  expect(adviseRoutine(moved, due, '2026-03-12').detail).toBe(
    'Until about 10am tomorrow. Moved from today, just this time.',
  );
});

test('the parts due can be swapped for one time, even for one that has not started', () => {
  const once = (parts: string[], to = '2026-03-05') => ({
    ...bins,
    once: [{ on: '2026-03-05', to, parts }],
  });
  expect(days(once(['recycling']), '2026-03-05', '2026-03-12')).toEqual([
    ['2026-03-05', 'recycling'],
    ['2026-03-12', 'general waste', 'recycling'],
  ]);
  // A part removed since leaves what the pattern says.
  expect(days(once(['gone']), '2026-03-05', '2026-03-05')).toEqual([
    ['2026-03-05', 'general waste'],
  ]);
  const [waste, recycling] = bins.parts as [Part, Part];
  const ended = { ...once(['recycling']), parts: [waste, { ...recycling, until: '2026-03-02' }] };
  expect(days(ended, '2026-03-05', '2026-03-05')).toEqual([['2026-03-05', 'general waste']]);
  // Moved to a day that has its own, they are done together.
  expect(days(once(['recycling'], '2026-03-12'), '2026-03-05', '2026-03-12')).toEqual([
    ['2026-03-12', 'general waste', 'recycling'],
  ]);
});

test('one moved onto another says so, whichever was changed, so it can be put back', () => {
  const moved = { on: '2026-03-05', to: '2026-03-12', parts: null };
  const swapped = { on: '2026-03-12', to: '2026-03-12', parts: ['recycling'] };
  for (const once of [[moved], [moved, swapped], [swapped, moved]]) {
    const [both, ...others] = occurrences({ ...bins, once }, '2026-03-05', '2026-03-12');
    expect(both).toMatchObject({ on: '2026-03-12', joined: '2026-03-05' });
    expect(both?.was).toBeUndefined();
    expect(both?.parts).toHaveLength(2);
    expect(others).toEqual([]);
  }
});

test('a part changed without moving its day is still due once', () => {
  const monthly = part('filter', { unit: 'month', startsOn: '2026-01-31' });
  const parts = [
    { ...monthly, until: '2026-03-10' },
    { ...monthly, name: 'big filter' },
  ];
  expect(days({ parts }, '2026-02-01', '2026-03-31')).toEqual([
    ['2026-02-28', 'big filter'],
    ['2026-03-31', 'big filter'],
  ]);
});

test('a move is forgotten if the pattern no longer comes round that day', () => {
  const once = [{ on: '2026-03-12', to: '2026-03-13', parts: null }];
  const parts = [part('general waste', { startsOn: '2026-03-03' })];
  expect(days({ parts, once }, '2026-03-10', '2026-03-17')).toEqual([
    ['2026-03-10', 'general waste'],
    ['2026-03-17', 'general waste'],
  ]);
});

test('nothing is due while it was away, by the day it is really on', () => {
  const back = {
    parts: [part(null)],
    away: [{ from: '2026-03-10', until: '2026-03-25' }],
    once: [
      { on: '2026-03-12', to: '2026-03-09', parts: null },
      { on: '2026-03-19', to: '2026-03-27', parts: null },
      { on: '2026-04-02', to: '2026-03-24', parts: null },
    ],
  };
  expect(days(back, '2026-03-01', '2026-04-10')).toEqual([
    ['2026-03-05', null],
    ['2026-03-09', null],
    ['2026-03-26', null],
    ['2026-03-27', null],
    ['2026-04-09', null],
  ]);
});
