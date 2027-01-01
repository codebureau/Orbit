import { cleanName, sameName, wordsOf } from './names.ts';

// One emoji that helps to pick a thing out. Kept apart from its name, so the name is still plain words.

const PICTURE = '(?![©®™‼⁉〰〽])\\p{Extended_Pictographic}(?:\\uFE0F|\\p{Emoji_Modifier})?';
/** A flag, a number in a box, or a picture, which may be several joined into one. */
const ONE = `(?:\\p{Regional_Indicator}{2}|[0-9#*]\\uFE0F?\\u20E3|${PICTURE}[\\u{E0020}-\\u{E007F}]{0,8}(?:\\u200D${PICTURE}){0,8})`;
const ONLY = new RegExp(`^${ONE}$`, 'u');
const ANY = new RegExp(ONE, 'gu');
const FIRST = new RegExp(`^(${ONE})\\s*(.+)$`, 'u');
const LAST = new RegExp(`^(.+?)\\s*(${ONE})$`, 'u');

/** As it should be kept, or undefined if it isn't just one. Null takes it away. */
export function checkEmoji(value: unknown): string | null | undefined {
  if (value === null) return null;
  const one = typeof value === 'string' ? value.trim() : '';
  if (!ONLY.test(one)) return undefined;
  // Some, such as scissors, are drawn as plain text unless it says otherwise.
  return [...one].length === 1 && !/\p{Emoji_Presentation}/u.test(one) ? `${one}\uFE0F` : one;
}

/** Some keyboards leave out what says to draw it in colour. */
export const bareEmoji = (words: string) => words.replaceAll('\uFE0F', '');

/** A name without any emoji typed into it, unless that is all there is. */
export const plainName = (name: string): string => cleanName(name.replace(ANY, ' ')) || name;

/** An emoji typed at either end of a name, and the name without it. */
export function typedEmoji(name: string): { emoji: string; name: string } | undefined {
  const clean = cleanName(name);
  const [, first, after] = FIRST.exec(clean) ?? [];
  const [, before, last] = LAST.exec(clean) ?? [];
  const emoji = checkEmoji(first ?? last);
  const rest = cleanName((first ? after : before) ?? '');
  return emoji && /[\p{L}\p{N}]/u.test(plainName(rest)) ? { emoji, name: rest } : undefined;
}

/**
 * Whether two names mean the same Item or Routine, with or without an emoji in either. Two that differ
 * only in which emoji they have are different things: someone may tell them apart by it.
 */
export function sameThing(a: string, b: string): boolean {
  if (sameName(a, b)) return true;
  const [one, other] = [a, b].map((name) => bareEmoji((name.match(ANY) ?? []).join('')));
  return (!one || !other || one === other) && sameName(plainName(a), plainName(b));
}

/** What each could stand for. */
const COMMON: Record<string, string> = {
  '🐈': 'cat kitten litter',
  '🐕': 'dog puppy',
  '🐾': 'pet cat dog kitten puppy litter flea tick worm wormer vet',
  '🐇': 'rabbit bunny hutch',
  '🐹': 'hamster gerbil guinea',
  '🐟': 'fish aquarium',
  '🐦': 'bird budgie parrot',
  '🐔': 'chicken hen',
  '🐴': 'horse pony',
  '🐢': 'tortoise turtle',
  '💊': 'tablet pill medicine vitamin treatment prescription painkiller capsule worm wormer',
  '💉': 'vaccine vaccination injection jab',
  '🩹': 'plaster bandage',
  '🩺': 'doctor checkup',
  '🦷': 'dentist dental tooth toothpaste floss',
  '🪥': 'toothbrush toothpaste',
  '👓': 'glass optician eye lens',
  '💇': 'haircut hair hairdresser barber',
  '🧴': 'shampoo conditioner lotion sunscreen moisturiser suncream cream',
  '🧼': 'soap dish dishwasher detergent handwash',
  '🪒': 'razor shaving blade',
  '🧻': 'toilet tissue kitchen roll loo paper',
  '🚿': 'shower bathroom',
  '🧺': 'laundry washing detergent softener basket',
  '🫧': 'washing detergent bubble rinse',
  '🧽': 'sponge clean cleaning cleaner scourer descaler oven',
  '🧹': 'sweep broom brush chimney cleaning',
  '🪣': 'bucket mop',
  '🪟': 'window glazing blind',
  '🗑️': 'bin rubbish waste trash',
  '♻️': 'recycling recycle bin',
  '☕': 'coffee espresso pod bean',
  '🍵': 'tea matcha',
  '🫖': 'tea teapot kettle',
  '🥛': 'milk',
  '🍞': 'bread loaf flour yeast',
  '🧈': 'butter',
  '🧀': 'cheese',
  '🥚': 'egg',
  '🥣': 'cereal porridge oat muesli',
  '🍚': 'rice',
  '🍝': 'pasta spaghetti',
  '🫒': 'olive oil',
  '🧂': 'salt pepper',
  '🍯': 'honey',
  '🍫': 'chocolate',
  '🍪': 'biscuit cookie',
  '🍎': 'apple fruit',
  '🥔': 'potato potatoe',
  '🥕': 'carrot vegetable veg',
  '🥩': 'meat steak',
  '🧃': 'juice squash',
  '🍷': 'wine',
  '🍺': 'beer',
  '💧': 'water filter rinse leak',
  '🧊': 'freezer fridge ice defrost',
  '🍽️': 'dish dishwasher plate',
  '🚗': 'car mot tyre tire service servicing wiper screenwash parking',
  '🔧': 'repair fix service servicing plumber tap boiler maintenance',
  '🛞': 'tyre tire wheel',
  '⛽': 'fuel petrol diesel',
  '🚲': 'bike bicycle cycle',
  '🚌': 'bus',
  '🚆': 'train railcard',
  '✈️': 'flight holiday travel',
  '🛂': 'passport visa',
  '🏠': 'house home mortgage rent roof',
  '🔥': 'boiler heating fire gas chimney firelighter',
  '🪵': 'log wood firewood kindling',
  '💡': 'bulb light lamp electricity',
  '🔋': 'battery',
  '🚨': 'smoke alarm detector',
  '🔑': 'key lock',
  '🚪': 'door gate latch',
  '🔨': 'fix shelf build nail repair',
  '🪛': 'screw screwdriver fix',
  '🎨': 'paint painting decorate',
  '🛏️': 'bed sheet bedding mattress pillow duvet linen',
  '🛋️': 'sofa couch cushion',
  '🌱': 'plant seed garden seedling feed fertiliser fertilizer compost',
  '🪴': 'plant houseplant pot',
  '🌷': 'flower bulb garden',
  '🌳': 'tree hedge prune',
  '🌿': 'grass lawn mower mow weed herb',
  '🖨️': 'printer ink toner cartridge print',
  '📄': 'paper form document',
  '✉️': 'envelope letter post',
  '📮': 'stamp post',
  '📚': 'book library',
  '✏️': 'pencil pen school stationery',
  '🎒': 'school bag',
  '🎁': 'present gift wrapping',
  '🎂': 'birthday cake',
  '🎄': 'christmas',
  '👶': 'baby nappy diaper formula',
  '🧷': 'nappy diaper',
  '👕': 'shirt clothe uniform',
  '👟': 'shoe trainer',
  '🧦': 'sock',
  '💻': 'computer laptop backup',
  '📱': 'phone mobile',
  '📺': 'television licence subscription',
  '💷': 'tax bill insurance payment',
  '🛡️': 'insurance warranty',
  '🏋️': 'gym',
  '🏊': 'swimming swim pool',
  '⚽': 'football',
};

/** More than this is a list to read. */
const MOST_OFFERED = 5;

/** Those that fit the words of its name, for someone to choose from. Only ever offered. */
export function emojiFor(name: string): string[] {
  const typed = typedEmoji(name)?.emoji;
  const likely = wordsOf(name).map((word) =>
    Object.keys(COMMON).filter((emoji) => COMMON[emoji]?.split(' ').includes(word)),
  );
  // One for each word before a second for any, so "Cat treatment" offers a tablet too.
  const most = Math.max(0, ...likely.map(({ length }) => length));
  const turns = Array.from({ length: most }, (_, at) => likely.flatMap((those) => those[at] ?? []));
  return [...new Set([...(typed ? [typed] : []), ...turns.flat()])].slice(0, MOST_OFFERED);
}
