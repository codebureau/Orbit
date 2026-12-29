import { expect, test } from 'vitest';
import { addDays, dayName, daysFrom, todayIn } from '../src/dates.ts';
import { adviseDue } from '../src/due.ts';
import { advise, duration } from '../src/runningLow.ts';

test('today is the date in the Household, not in UTC', () => {
  const now = new Date('2026-03-01T20:00:00Z');
  expect(todayIn('Australia/Sydney', now)).toBe('2026-03-02');
  expect(todayIn('Europe/London', now)).toBe('2026-03-01');
  expect(todayIn('America/New_York', now)).toBe('2026-03-01');
});

test('today is right on both sides of midnight when daylight saving starts and ends', () => {
  // Sydney: ends 5 April 2026 (UTC+11 to +10), starts 4 October 2026 (+10 to +11).
  expect(todayIn('Australia/Sydney', new Date('2026-04-04T12:59:00Z'))).toBe('2026-04-04');
  expect(todayIn('Australia/Sydney', new Date('2026-04-04T13:00:00Z'))).toBe('2026-04-05');
  expect(todayIn('Australia/Sydney', new Date('2026-04-05T13:59:00Z'))).toBe('2026-04-05');
  expect(todayIn('Australia/Sydney', new Date('2026-04-05T14:00:00Z'))).toBe('2026-04-06');
  expect(todayIn('Australia/Sydney', new Date('2026-10-03T14:00:00Z'))).toBe('2026-10-04');
  expect(todayIn('Australia/Sydney', new Date('2026-10-04T12:59:00Z'))).toBe('2026-10-04');
  expect(todayIn('Australia/Sydney', new Date('2026-10-04T13:00:00Z'))).toBe('2026-10-05');
});

test('days add up across daylight saving, month ends, leap days and new year', () => {
  expect(addDays('2026-04-04', 2)).toBe('2026-04-06');
  expect(addDays('2026-10-03', 2)).toBe('2026-10-05');
  expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
  expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
  expect(addDays('2027-01-02', -3)).toBe('2026-12-30');
  expect(daysFrom('2026-03-28', '2026-04-11')).toBe(14);
});

test('days are named the way people say them', () => {
  const monday = '2026-03-02';
  expect(dayName('2026-03-01', monday)).toBe('yesterday');
  expect(dayName(monday, monday)).toBe('today');
  expect(dayName('2026-03-03', monday)).toBe('tomorrow');
  expect(dayName('2026-03-08', monday)).toBe('Sunday');
  // A week ahead would share today's name, so it gets a date.
  expect(dayName('2026-03-09', monday)).toBe('Mon 9 Mar');
  expect(dayName('2026-02-27', monday)).toBe('Fri 27 Feb');
});

// Monday 2 March 2026, cat litter, 3-day Lead time.
const low = { noticedOn: '2026-03-02', lastsDays: 6 };

test('says when to order and when it runs out', () => {
  expect(advise(low, 3, '2026-03-02')).toEqual({
    neededBy: '2026-03-08',
    actBy: '2026-03-05',
    soon: true,
    headline: 'order by Thursday',
    detail: 'Runs out about Sunday. Usually takes about 3 days to arrive.',
  });
  expect(advise(low, 3, '2026-03-04').headline).toBe('order by tomorrow');
  expect(advise(low, 3, '2026-03-05').headline).toBe('order today');
});

test('says plainly when an order can no longer arrive in time', () => {
  const late = advise(low, 3, '2026-03-06');
  expect(late.headline).toBe('too late to arrive in time');
  expect(advise(low, 7, '2026-03-07').detail).toMatch(/^Probably runs out tomorrow\./);
  expect(late.detail).toBe('Runs out about Sunday. Buy it locally, or order today.');
  // Too late from the moment it was noticed.
  expect(advise({ ...low, lastsDays: 3 }, 7, '2026-03-02').headline).toBe(late.headline);
});

test('never claims it has run out, only that it probably has', () => {
  expect(advise(low, 3, '2026-03-08').headline).toBe('too late to arrive in time');
  expect(advise(low, 3, '2026-03-09')).toMatchObject({
    headline: 'probably run out',
    detail: 'Expected to run out yesterday. Buy it locally, or order today.',
  });
});

test('without a Lead time it gives no date to act', () => {
  const advice = advise(low, null, '2026-03-02');
  expect(advice.actBy).toBeUndefined();
  expect(advice.headline).toBe('runs out about Sunday');
});

test('something bought locally is bought by the day it runs out', () => {
  expect(advise(low, 0, '2026-03-02').headline).toBe('buy by Sunday');
  expect(advise(low, 0, '2026-03-08').headline).toBe('buy today');
  expect(advise(low, 0, '2026-03-10').detail).toBe('Expected to run out Sun 8 Mar. Buy it today.');
});

test('it needs attention within a week of the day to act', () => {
  const slow = { noticedOn: '2026-03-02', lastsDays: 14 };
  expect(advise(slow, 7, '2026-03-02').soon).toBe(false);
  expect(advise(slow, 7, '2026-03-02').detail).toContain('takes about a week to arrive');
  expect(advise(slow, 7, '2026-03-03').soon).toBe(true);
});

test('a length of time is said the way people say it', () => {
  const said = [1, 3, 7, 14, 30, 35, 42, 60, 84, 365].map(duration);
  expect(said).toEqual([
    'a day',
    '3 days',
    'a week',
    'two weeks',
    'a month',
    'five weeks',
    'six weeks',
    'two months',
    '12 weeks',
    'a year',
  ]);
});

test('a day someone gave is said as that day, and ordering follows from it', () => {
  // The last tablet was given on Friday 20 February, and the next is due on 20 March.
  const given = { noticedOn: '2026-02-20', lastsDays: 28, neededOn: '2026-03-20' };
  expect(advise(given, 3, '2026-02-20')).toEqual({
    neededBy: '2026-03-20',
    actBy: '2026-03-17',
    soon: false,
    headline: 'order by Tue 17 Mar',
    detail: 'Needed by Fri 20 Mar. Usually takes about 3 days to arrive.',
  });
  // With a month's notice it is brought up that same day.
  expect(advise(given, 3, '2026-02-20', false, 30).soon).toBe(true);
  expect(advise(given, null, '2026-02-20').headline).toBe('needed by Fri 20 Mar');
  expect(advise(given, 3, '2026-03-18')).toMatchObject({
    headline: 'too late to arrive in time',
    detail: 'Needed by Friday. Buy it locally, or order today.',
  });
  expect(advise(given, 3, '2026-03-22')).toMatchObject({
    headline: 'was needed by Fri 20 Mar',
    detail: 'Buy it locally, or order today.',
  });
  expect(advise(given, 0, '2026-03-22').detail).toBe('Buy it today.');
  // About a month is not a day.
  const about = { noticedOn: '2026-02-20', lastsDays: 28 };
  expect(advise(about, null, '2026-02-20').headline).toBe('runs out about Fri 20 Mar');
});

test('something to be done by a day someone gave says so too', () => {
  const given = { noticedOn: '2026-02-20', lastsDays: 28, neededOn: '2026-03-20' };
  expect(adviseDue(given, 7, '2026-02-20')).toMatchObject({
    headline: 'book by Fri 13 Mar',
    detail: 'It needs doing by Fri 20 Mar. Usually booked about a week ahead.',
  });
});
