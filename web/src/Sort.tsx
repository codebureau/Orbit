import { useState } from 'react';
import type { Everything } from '../../shared/src/api.ts';
import { sameName } from '../../shared/src/names.ts';
import { alike, notAbout, topicOf } from '../../shared/src/topics.ts';
import { Glyph } from './Glyph.tsx';
import { load, save } from './saved.ts';

type Need = NonNullable<ReturnType<typeof alike>>['needs'][number];

interface Props {
  all: Everything;
  /** Null takes it back. */
  onTopic: (thing: Need[number], topic: string | null) => void;
}

const nameOf = (need: Need) => need.map(({ name }) => name).join(' and ');

/** Says of a few things at once what they are to do with. Only a line until someone wants to. */
export function Sort({ all, onTopic }: Props) {
  /** Kept on this phone, as it says nothing about the thing. */
  const [declined, setDeclined] = useState(() => load<string[]>('not-about') ?? []);
  const [open, setOpen] = useState(false);
  /** Kept while it is asked, so nothing joins it under someone's thumb. */
  const [asked, setAsked] = useState<{ topic: string; ids: string[]; out: string[] }>();
  const [done, setDone] = useState<{ topic: string; needs: Need[] }>();

  const offer = alike(all, declined);
  if (open && !asked && offer) {
    setAsked({ topic: offer.topic, ids: offer.needs.map(([one]) => one?.id ?? ''), out: [] });
  }
  /** Someone else may have said it of some of them since. */
  const needs = offer?.needs.filter(([one]) => one && asked?.ids.includes(one.id)) ?? [];
  const current = offer && asked && sameName(offer.topic, asked.topic) && needs.length > 0;
  if (asked && !current) setAsked(undefined);

  function answer(yes: Need[]) {
    if (!asked) return;
    const { topic } = asked;
    const no = needs.filter((need) => !yes.includes(need)).map((need) => notAbout(need, topic));
    const next = [...declined, ...no];
    setDeclined(next);
    save('not-about', next);
    for (const [one] of yes) if (one) onTopic(one, topic);
    setDone(yes.length > 0 ? { topic, needs: yes } : undefined);
    setAsked(undefined);
  }

  return (
    <div className="sort">
      <div className="sorted" role="status">
        {done && (
          <>
            <span>
              {done.needs.length === 1 ? '1 thing is' : `${done.needs.length} things are`} now to do
              with {done.topic}.
            </span>
            <button
              className="chip"
              type="button"
              onClick={() => {
                const now = [...all.items, ...all.routines];
                for (const [was] of done.needs) {
                  const one = now.find(({ id }) => id === was?.id);
                  // Unless someone has said something else since.
                  if (one && sameName(topicOf(one, all) ?? '', done.topic)) onTopic(one, null);
                }
                setDone(undefined);
                setOpen(false);
                setAsked(undefined);
              }}
            >
              Undo
            </button>
          </>
        )}
      </div>
      {offer && !open && (
        <button className="chip" type="button" aria-expanded={false} onClick={() => setOpen(true)}>
          {offer.needs.length} things look like {offer.topic}
          <Glyph of="open" />
        </button>
      )}
      {open && asked && current && (
        <div className="card asking">
          <fieldset className="choices">
            <legend>Are these to do with {asked.topic}?</legend>
            <p className="hint">Tap any that aren’t.</p>
            <div className="row">
              {needs.map((need) => {
                const id = need[0]?.id ?? '';
                const out = asked.out.includes(id);
                return (
                  <button
                    key={id}
                    className="chip"
                    type="button"
                    aria-pressed={!out}
                    onClick={() =>
                      setAsked({
                        ...asked,
                        out: out ? asked.out.filter((one) => one !== id) : [...asked.out, id],
                      })
                    }
                  >
                    {nameOf(need)}
                  </button>
                );
              })}
            </div>
          </fieldset>
          <div className="row">
            {asked.out.length < needs.length && (
              <button
                className="primary"
                type="button"
                onClick={() => answer(needs.filter(([one]) => one && !asked.out.includes(one.id)))}
              >
                {asked.out.length > 0 ? 'Yes, the rest' : 'Yes'}
              </button>
            )}
            <button className="chip" type="button" onClick={() => answer([])}>
              {asked.out.length > 0 ? 'None of them' : 'No'}
            </button>
            <button
              className="quiet"
              type="button"
              onClick={() => {
                setOpen(false);
                setAsked(undefined);
              }}
            >
              Not now
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
