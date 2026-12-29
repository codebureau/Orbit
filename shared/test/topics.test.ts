import { expect, test } from 'vitest';
import type { Everything, Item } from '../src/api.ts';
import { found } from '../src/find.ts';
import type { Routine } from '../src/routines.ts';
import {
  alike,
  checkTopic,
  likelyTopic,
  notAbout,
  sharing,
  topicChoices,
  topicOf,
  topicsIn,
} from '../src/topics.ts';

const item = (name: string, topic?: string, changes: Partial<Item> = {}): Item => ({
  id: name,
  name,
  leadDays: null,
  usualDays: 7,
  kind: 'buy',
  orderLasts: null,
  pack: null,
  packs: null,
  supply: null,
  low: null,
  order: null,
  ...(topic !== undefined && { topic }),
  ...changes,
});
const routine = (name: string, topic?: string, uses: string[] = []): Routine => ({
  id: `r ${name}`,
  name,
  parts: [],
  remind: null,
  cutOff: null,
  done: [],
  portions: uses.map((itemId) => ({
    id: itemId,
    itemId,
    name: null,
    halves: 2,
    from: '2026-03-01',
    until: null,
  })),
  ...(topic !== undefined && { topic }),
});
const all = (items: Item[], routines: Routine[] = []): Everything => ({ items, routines });

test('a topic is a few words, nothing in particular, or taken back', () => {
  expect(checkTopic('  pets ')).toBe('Pets');
  expect(checkTopic('')).toBe('');
  expect(checkTopic(null)).toBeNull();
  for (const wrong of ['   ', 'x'.repeat(21), 5, undefined]) {
    expect(checkTopic(wrong)).toBeUndefined();
  }
});

test('a pair shares it, whichever half it was said of', () => {
  const [tablets, said] = [item('Tablets'), item('Tablets', 'Pets')];
  const treats = routine('Treatment', undefined, ['Tablets']);
  expect(topicOf(treats, all([said], [treats]))).toBe('Pets');
  expect(topicOf(tablets, all([tablets], [{ ...treats, topic: 'Pets' }]))).toBe('Pets');
  // Said differently before they were linked, they still agree. Nothing in particular counts too.
  for (const topic of ['Health', '']) {
    const pair = all(
      [said, item('Wipes', 'Home')],
      [{ ...routine('T', topic, ['Tablets', 'Wipes']) }],
    );
    for (const one of [...pair.items, ...pair.routines]) expect(topicOf(one, pair)).toBe(topic);
  }
  // Saying it of one reaches all of them.
  const three = all([tablets, item('Wipes')], [routine('T', undefined, ['Tablets', 'Wipes'])]);
  expect(sharing(tablets, three).map(({ name }) => name)).toEqual(['T', 'Tablets', 'Wipes']);
  // Something several use says nothing about any of them.
  const other = routine('Other', undefined, ['Tablets']);
  expect(topicOf(treats, all([said], [treats, other]))).toBeUndefined();
  expect(topicOf(tablets, all([tablets], [{ ...treats, topic: 'Pets' }, other]))).toBeUndefined();
});

test('those in use are listed once each, most used first', () => {
  const things = all(
    [item('a', 'Car'), item('b', 'Pets'), item('c', 'pets'), item('d', ''), item('e')],
    [routine('f', 'Garden')],
  );
  expect(topicsIn(things)).toEqual(['Pets', 'Car', 'Garden']);
});

test('the likeliest is what was said of similar things, then what its name usually means', () => {
  const none = all([]);
  expect(likelyTopic(item('Cat litter'), none)).toBe('Pets');
  expect(likelyTopic(item('Winter tyres'), none)).toBe('Car');
  for (const [name, topic] of [
    ['Hen feed', 'Pets'],
    ['Rabbit hay', 'Pets'],
    ['Toyota check', 'Car'],
    ['Rice', 'Kitchen'],
    ['Radiators', 'Home'],
  ] as const) {
    expect(likelyTopic(item(name), none)).toBe(topic);
  }
  expect(likelyTopic(item('Batteries'), none)).toBe('Home');
  expect(likelyTopic(item('Toothbrushes'), none)).toBe('Bathroom');
  expect(likelyTopic(item('Dish soap'), none)).toBe('Kitchen'); // Its first word says most.
  expect(likelyTopic(item('Printer ink'), none)).toBeUndefined();
  expect(likelyTopic(item('Catalogue'), none)).toBeUndefined();
  // Their own words for it.
  expect(likelyTopic(item('Cat litter'), all([item('Cat bed', 'Miso')]))).toBe('Miso');
  expect(likelyTopic(item('Printer ink'), all([item('Printer paper', 'Study')]))).toBe('Study');
  expect(likelyTopic(item('Cat litter'), all([item('Fish food', 'PETS')]))).toBe('PETS');
  // They disagree, so what it usually means is the better guess.
  const mixed = all([item('Cat bed', 'Miso'), item('Cat door', 'Home')]);
  expect(likelyTopic(item('Cat litter'), mixed)).toBe('Pets');
  // Nothing in particular is no reason to think so of another.
  expect(likelyTopic(item('Printer ink'), all([item('Printer paper', '')]))).toBeUndefined();
  // Not from what was said of this one.
  expect(likelyTopic(item('Zed', 'Car'), all([item('Zed', 'Car')]))).toBeUndefined();
});

test('where it is from counts if everything from there is to do with the same', () => {
  const past = (supplier: string) => ({
    past: [{ id: 'o', orderedOn: '2026-03-01', arrivedOn: null, supplier }],
  });
  const brush = item('Brush', undefined, past('Example Pets'));
  const food = item('Biscuits', 'Pets', past('example pets'));
  expect(likelyTopic(brush, all([brush, food]))).toBe('Pets');
  const mug = item('Mug', 'Kitchen', past('Example Pets'));
  expect(likelyTopic(brush, all([brush, food, mug]))).toBeUndefined();
  expect(likelyTopic(item('Brush'), all([food]))).toBeUndefined();
});

test('the likeliest is offered first, then those in use, and never one twice', () => {
  const things = all([item('a', 'Study'), item('b', 'pets')]);
  const offered = topicChoices(item('Cat litter'), things);
  expect(offered.slice(0, 2)).toEqual(['pets', 'Study']);
  expect(offered).toHaveLength(6);
  expect(offered).not.toContain('Pets');
  // However many are in use, all of them are there.
  const many = all(Array.from({ length: 9 }, (_, n) => item(`${n}`, `Topic ${n}`)));
  expect(topicChoices(item('x'), many)).toEqual(expect.arrayContaining(topicsIn(many)));
});

test('it can be found by what it is to do with', () => {
  expect(found(item('Biscuits'), 'pets', 'Pets')).toEqual({ because: 'Pets' });
  expect(found(item('Biscuits'), 'pets')).toBeUndefined();
});

const asks = (things: Everything, declined: string[] = []) => {
  const offer = alike(things, declined);
  return (
    offer && [offer.topic, ...offer.needs.map((need) => need.map(({ name }) => name).join('+'))]
  );
};

test('those that look alike are asked about together, a pair as one', () => {
  const [litter, tablets, bulbs] = [item('Cat litter'), item('Tablets'), item('Light bulbs')];
  const treats = routine('Cat treatment', undefined, ['Tablets']);
  const things = all([litter, tablets, bulbs], [treats]);
  expect(asks(things)).toEqual(['Pets', 'Cat treatment+Tablets', 'Cat litter']);
  // Its other half says enough.
  const wipes = all([litter, item('Cat wipes')], [routine('Monthly', undefined, ['Cat wipes'])]);
  expect(asks(wipes)).toEqual(['Pets', 'Monthly+Cat wipes', 'Cat litter']);
  // One alone is quicker to say of the thing itself.
  expect(asks(all([litter, bulbs]))).toBeUndefined();
  // Not once anyone has said, even that it is nothing in particular.
  for (const said of ['Pets', 'Car', '']) {
    expect(asks(all([litter, item('Cat bed', said)]))).toBeUndefined();
  }
});

test('One-offs are not asked about, and no more than a few are at once', () => {
  const once = item('Cat flap', undefined, { kind: 'service', oneOff: 1 });
  expect(asks(all([item('Cat litter'), once]))).toBeUndefined();
  const many = Array.from({ length: 9 }, (_, n) => item(`Cat toy ${n}`));
  expect(asks(all([item('Tyres'), item('Car wax'), ...many]))).toHaveLength(7);
});

test('no is about that one only, and not asked again', () => {
  const things = all([item('Cat litter'), item('Cat bed'), item('Dog lead'), item('Tyres')]);
  const no = notAbout([item('Cat bed')], 'Pets');
  expect(asks(things, [no])).toEqual(['Pets', 'Cat litter', 'Dog lead']);
  expect(asks(things, [no, notAbout([item('Dog lead')], 'pets')])).toBeUndefined();
  // It may still be to do with something else.
  const study = all([item('Cat bed'), item('Cat book'), item('Cat map', 'Study')]);
  expect(asks(study, [no])).toEqual(['Study', 'Cat bed', 'Cat book']);
});
