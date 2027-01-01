import { useEffect, useRef, useState } from 'react';
import type { Item } from '../../shared/src/api.ts';
import { addDays, type DateOnly, dayName } from '../../shared/src/dates.ts';
import { readOrderEmail } from '../../shared/src/orderEmail.ts';
import { toldApart } from '../../shared/src/pairs.ts';
import type { SaidFact } from '../../shared/src/past.ts';
import { readReminderEmail } from '../../shared/src/reminderEmail.ts';
import { type Asked, Asks } from './Asks.tsx';
import { DayAsk } from './DayAsk.tsx';
import { canBeDue, type Due, DueSheet } from './DueSheet.tsx';
import { factAsks, type Known } from './OrderFacts.tsx';
import { Sheet } from './Sheet.tsx';

/** What a Person says was ordered, after checking it. */
export interface Checked {
  items: Item[];
  supplier?: string | null;
  link?: string | null;
  price?: number | null;
  orderedOn?: DateOnly;
  expectedOn?: DateOnly;
  /** What the Person said themselves, so it replaces what was known. */
  put: SaidFact['what'][];
}

interface Props {
  /** Shared from another app, so it needn't be pasted. */
  shared?: string;
  /** The one it is for, where someone has said. */
  about?: Item;
  items: Item[];
  known: Known;
  today: DateOnly;
  timeZone: string;
  /** Who else would see something new, if there is anyone. */
  others: string | false;
  onOrdered: (order: Checked) => void;
  /** Answers with what is wrong with it, if anything. */
  onDue: (due: Due) => string | undefined;
  onClose: () => void;
}

/** Reads an email on this phone, then asks whether that is right. The email goes no further. */
export function OrderSheet({ shared, ...props }: Props) {
  const [text, setText] = useState(shared);
  if (text) return <Read key={text} text={text} {...props} />;
  return (
    <Sheet title="From an email" onClose={props.onClose}>
      <form
        className="add"
        onSubmit={(event) => {
          event.preventDefault();
          setText(String(new FormData(event.currentTarget).get('email') ?? '').trim());
        }}
      >
        <label className="field">
          Paste the words of the email
          <span className="hint">
            Something you ordered or booked, or that is due, such as a renewal. It is read on this
            device, and never kept or sent. On a phone, you can also select them and share them to
            Orbit.
          </span>
          <textarea name="email" rows={5} required data-first />
        </label>
        <button className="primary" type="submit">
          Read it
        </button>
      </form>
    </Sheet>
  );
}

/** An order, or something due. Whoever shared it can say which, if it was taken for the other. */
function Read({ others, onDue, ...props }: Omit<Props, 'shared'> & { text: string }) {
  const { text, about, items, known, today, timeZone, onClose } = props;
  const [due] = useState(() =>
    readReminderEmail(text, {
      services: items.filter(canBeDue),
      suppliers: known.names,
      today,
      timeZone,
    }),
  );
  const [isDue, setIsDue] = useState(!about && due !== undefined);
  if (!isDue) return <Check {...props} onIsDue={about ? undefined : () => setIsDue(true)} />;
  return (
    <DueSheet
      read={due}
      items={items}
      known={known}
      others={others}
      today={today}
      onOrder={() => setIsDue(false)}
      onDue={onDue}
      onClose={onClose}
    />
  );
}

function Check({
  text,
  about,
  items,
  known,
  today,
  timeZone,
  onOrdered,
  onIsDue,
  onClose,
}: Omit<Props, 'shared' | 'others' | 'onDue'> & { text: string; onIsDue?: () => void }) {
  const [read] = useState(() =>
    readOrderEmail(text, { items, suppliers: known.names, today, timeZone }),
  );
  const [chosen, setChosen] = useState(() => {
    const found = read.found.map(({ itemId }) => itemId);
    return about && !found.includes(about.id) ? [about.id] : found;
  });
  const [facts, setFacts] = useState<Omit<Checked, 'items' | 'put'>>(() => ({
    supplier: read.supplier,
    price: read.price,
    orderedOn: read.orderedOn,
    expectedOn: read.expectedOn,
  }));
  const [put, setPut] = useState<Checked['put']>([]);
  const found =
    read.found.length + (about && !read.found.some(({ itemId }) => itemId === about.id) ? 1 : 0);
  /** Those it doesn't mention, once asked for. */
  const [all, setAll] = useState(read.found.length === 0 && !about);

  // The button just used has gone, so carry on from the first it brought.
  const list = useRef<HTMLDivElement>(null);
  const asked = useRef(all);
  useEffect(() => {
    if (all && !asked.current) list.current?.querySelectorAll('button')[found]?.focus();
    asked.current = all;
  });

  const picked = items.filter(({ id }) => chosen.includes(id));
  const services = picked.length > 0 && picked.every(({ kind }) => kind === 'service');
  const [did, due] = services ? ['Booked', 'Booked for'] : ['Ordered', 'Due'];
  const coming = picked.filter(({ order }) => order).map(({ name }) => name);
  const fresh = picked.length > coming.length;
  // What someone has already said about the one order stands, and is what shows, unless it is changed here.
  const only = picked.length === 1 ? picked[0]?.order : undefined;
  const supplier = put.includes('supplier') ? facts.supplier : (only?.supplier ?? facts.supplier);
  const price = put.includes('price') ? facts.price : (only?.price ?? facts.price);
  const isFound = ({ id }: Item) =>
    id === about?.id || read.found.some(({ itemId }) => itemId === id);
  const shown = [...items.filter(isFound), ...(all ? items.filter((item) => !isFound(item)) : [])];
  const toggle = (id: string) =>
    setChosen(chosen.includes(id) ? chosen.filter((one) => one !== id) : [...chosen, id]);

  const day = (
    id: 'orderedOn' | 'expectedOn',
    fact: string,
    known: string | undefined,
    question: string,
    from: DateOnly,
  ): Asked => ({
    id,
    fact,
    known,
    ask: (folded) => (
      <DayAsk
        label={question}
        from={from}
        to={id === 'orderedOn' ? today : undefined}
        chosen={facts[id]}
        onChoose={(on) => {
          folded();
          // It can't come before it was ordered.
          const early = id === 'orderedOn' && facts.expectedOn && facts.expectedOn < on;
          setFacts({ ...facts, ...(early && { expectedOn: undefined }), [id]: on });
        }}
      />
    ),
  });
  const link = put.includes('supplier') || !only?.supplier ? facts.link : only.link;
  const [who, where, cost] = factAsks(
    { supplier, link, price },
    services ? 'service' : 'buy',
    known,
    (said: SaidFact) => {
      const { what, value } = said;
      setFacts({
        ...facts,
        [what]: value,
        ...(what === 'supplier' && { link: said.link }),
      });
      setPut([...put, what]);
    },
  );
  const { orderedOn = today, expectedOn } = facts;
  const asks: Asked[] = [
    who,
    // What it all cost says nothing about each of several things, nor does where one of them is.
    ...(picked.length > 1 ? [] : [where, cost]),
    ...(fresh || picked.length === 0
      ? [
          day(
            'orderedOn',
            did,
            dayName(orderedOn, today),
            `When was it ${did.toLowerCase()}?`,
            addDays(today, -90),
          ),
        ]
      : []),
    day(
      'expectedOn',
      due,
      expectedOn && dayName(expectedOn, today),
      services ? 'When is it booked for?' : 'Which day should it come?',
      orderedOn,
    ),
  ];

  return (
    <Sheet title="Is this right?" onClose={onClose}>
      {read.cancelled ? (
        <p>This looks like something cancelled or refunded, so Orbit hasn’t read it as an order.</p>
      ) : (
        read.found.length === 0 &&
        !about && <p>Orbit couldn’t tell what this is for. Choose it, and check the rest.</p>
      )}
      <fieldset className="choices">
        <legend>What is it for?</legend>
        <div className="row" ref={list}>
          {shown.map(({ id, name, justMe }) => (
            <button
              key={id}
              className="chip"
              type="button"
              aria-pressed={chosen.includes(id)}
              onClick={() => toggle(id)}
            >
              {toldApart({ name, justMe })}
            </button>
          ))}
          {!all && (
            <button className="quiet" type="button" onClick={() => setAll(true)}>
              Something else
            </button>
          )}
        </div>
      </fieldset>
      {read.found
        .filter(({ itemId }) => chosen.includes(itemId))
        .map(({ itemId, line }) => (
          <p key={itemId} className="said">
            It says “{line}”
          </p>
        ))}
      <Asks all={asks} />
      {picked.length > 1 && <p>The cost is left out, because it covers more than one thing.</p>}
      {coming.length > 0 && (
        <p>
          {coming.join(' and ')} {coming.length > 1 ? 'are' : 'is'} already on the way, so this adds
          to what is known.
        </p>
      )}
      <button
        className="primary"
        type="button"
        disabled={picked.length === 0}
        onClick={() =>
          onOrdered({
            ...facts,
            items: picked,
            supplier,
            link: picked.length > 1 ? undefined : link,
            price: picked.length > 1 ? undefined : price,
            put,
          })
        }
      >
        {fresh || picked.length === 0 ? did : 'Save'}
      </button>
      {onIsDue && (
        <button className="quiet" type="button" onClick={onIsDue}>
          It says something is due
        </button>
      )}
    </Sheet>
  );
}
