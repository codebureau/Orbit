import type { Everything, Item } from './api.ts';
import { cleanName, sameName } from './names.ts';
import { onlyFor, usedBy } from './pairs.ts';
import type { Routine } from './routines.ts';
import { sentence } from './runningLow.ts';
import { isOneOff } from './supply.ts';

// What a thing is to do with, such as Pets or the Car. Each has at most one.

export const TOPIC_LENGTH = 20;
/** Said to be nothing in particular, which is not the same as nobody having said. */
export const NO_TOPIC = '';

/** As it should be kept, or undefined if it isn't one. Null takes it back. */
export function checkTopic(value: unknown): string | null | undefined {
  if (value === null || value === NO_TOPIC) return value;
  const words = typeof value === 'string' ? sentence(cleanName(value)) : '';
  return words && [...words].length <= TOPIC_LENGTH ? words : undefined;
}

type Thing = Item | Routine;
const isRoutine = (thing: Thing): thing is Routine => 'parts' in thing;

/** All that is one need with it, itself too: a Routine, then what only that Routine uses. */
export function sharing(thing: Thing, { items, routines }: Everything): Thing[] {
  const [routine, ...others] = isRoutine(thing) ? [thing] : usedBy(thing.id, routines);
  if (!routine || others.length > 0) return [thing];
  return [routine, ...onlyFor(routine, items, routines)];
}

/**
 * What it is to do with. Those that are one need share it, whichever it was said of. If different
 * things were said before they were linked, the Routine's counts, so they never disagree.
 */
export function topicOf(thing: Thing, all: Everything): string | undefined {
  return sharing(thing, all)
    .map(({ topic }) => topic)
    .find((topic) => typeof topic === 'string');
}

/** Those in use, most used first. */
export function topicsIn(all: Everything): string[] {
  const counts: { name: string; count: number }[] = [];
  for (const thing of [...all.items, ...all.routines]) {
    const name = topicOf(thing, all);
    if (!name) continue;
    const known = counts.find((one) => sameName(one.name, name));
    if (known) known.count += 1;
    else counts.push({ name, count: 1 });
  }
  return counts
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .map(({ name }) => name);
}

/** Offered before a Household has any of its own, with words that make each likely. */
const COMMON: Record<string, string> = {
  Pets: 'pet cat dog kitten puppy rabbit hamster gerbil guinea ferret fish aquarium bird parrot budgie chicken hen duck horse pony tortoise litter kennel hutch flea tick worm wormer vet',
  Car: 'car van motorbike tyre tire wiper windscreen windshield screenwash antifreeze registration mot audi bmw citroen dacia fiat ford honda hyundai jaguar jeep kia lexus mazda mercedes nissan peugeot polestar porsche renault skoda subaru suzuki tesla toyota vauxhall volkswagen volvo',
  Garden:
    'garden lawn mower plant compost hedge pond seed fern weed shed grass flower tree greenhouse patio hose fertiliser fertilizer slug',
  Kitchen:
    'kitchen tea coffee milk bread flour rice pasta cereal foil dish dishwasher oven hob fridge freezer kettle descaler sponge',
  Bathroom: 'bathroom soap shampoo conditioner toothpaste toothbrush razor deodorant shower toilet',
  Home: 'home house window boiler bulb smoke gutter bin battery chimney heating radiator carpet vacuum laundry detergent roof drain',
};

/** Its words, without the s that makes one several. */
const wordsOf = (name: string) =>
  cleanName(name)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 2)
    .map((word) =>
      word
        .replace(/ies$/, 'y')
        .replace(/(?<=ch|sh|ss|x)es$/, '')
        .replace(/(?<!s)s$/, ''),
    );

const suppliersOf = (thing: Thing) =>
  isRoutine(thing)
    ? []
    : [...(thing.order ? [thing.order] : []), ...(thing.past ?? [])].flatMap(
        ({ supplier }) => supplier?.toLowerCase() ?? [],
      );

/** The one all of them agree on. */
const agreed = (topics: string[]) => {
  const [first, ...others] = topics;
  return first && others.every((topic) => sameName(topic, first)) ? first : undefined;
};

/**
 * What it is most likely to do with. What was said of similar things counts for most, then what the
 * words of its name usually mean, then where it is from. Only ever offered, never recorded.
 */
export function likelyTopic(thing: Thing, all: Everything): string | undefined {
  const others = [...all.items, ...all.routines].flatMap((other) => {
    const topic = other.id === thing.id ? undefined : topicOf(other, all);
    return topic ? [{ other, topic }] : [];
  });
  const words = wordsOf(thing.name);
  for (const word of words) {
    const alike = agreed(
      others.filter(({ other }) => wordsOf(other.name).includes(word)).map(({ topic }) => topic),
    );
    if (alike) return alike;
  }
  for (const word of words) {
    const common = Object.keys(COMMON).find((name) => COMMON[name]?.split(' ').includes(word));
    if (common) return others.find(({ topic }) => sameName(topic, common))?.topic ?? common;
  }
  const from = suppliersOf(thing);
  return agreed(
    others
      .filter(({ other }) => suppliersOf(other).some((supplier) => from.includes(supplier)))
      .map(({ topic }) => topic),
  );
}

/** More than this is slower than typing one. */
const MOST_OFFERED = 6;

/** What to offer: the likeliest, then those in use, then the usual ones. */
export function topicChoices(thing: Thing, all: Everything): string[] {
  const likely = likelyTopic(thing, all);
  const now = topicOf(thing, all);
  const every = [...(likely ? [likely] : []), ...(now ? [now] : []), ...topicsIn(all)];
  for (const name of [...every.splice(0), ...Object.keys(COMMON)]) {
    if (!every.some((one) => sameName(one, name))) every.push(name);
  }
  return every.slice(0, Math.max(MOST_OFFERED, 1 + topicsIn(all).length));
}

/** Fewer than this is quicker to say of the thing itself. */
const FEWEST_ALIKE = 2;
/** More than this at once is a list to read, not a question. */
const MOST_ALIKE = 6;

/** Someone said this isn't what it is to do with, so it isn't asked again. */
export const notAbout = (need: Thing[], topic: string) =>
  `${need[0]?.id} ${cleanName(topic).toLowerCase()}`;

/**
 * Those nobody has said it of that look alike, most first, to be asked about together. Each is all that
 * is one need. Only ever offered. One-offs are left out, as they will be gone.
 */
export function alike(
  all: Everything,
  declined: readonly string[],
): { topic: string; needs: Thing[][] } | undefined {
  const groups: { topic: string; needs: Thing[][] }[] = [];
  const seen = new Set<string>();
  for (const thing of [...all.routines, ...all.items]) {
    if (seen.has(thing.id)) continue;
    const need = sharing(thing, all);
    for (const { id } of need) seen.add(id);
    if (topicOf(thing, all) !== undefined || (!isRoutine(thing) && isOneOff(thing))) continue;
    const topic = need.map((one) => likelyTopic(one, all)).find((likely) => likely);
    if (!topic || declined.includes(notAbout(need, topic))) continue;
    const known = groups.find((one) => sameName(one.topic, topic));
    if (known) known.needs.push(need);
    else groups.push({ topic, needs: [need] });
  }
  const [most] = groups.sort((a, b) => b.needs.length - a.needs.length);
  if (!most || most.needs.length < FEWEST_ALIKE) return undefined;
  return { ...most, needs: most.needs.slice(0, MOST_ALIKE) };
}
