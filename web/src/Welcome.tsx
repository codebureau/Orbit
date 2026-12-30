import { type FormEvent, type ReactNode, useState } from 'react';
import { explain, setUp, signIn } from './api.ts';
import { Orbit } from './Orbit.tsx';

interface Props {
  isNew: boolean;
  /** From an invitation someone opened. */
  code?: string;
  onDone: () => Promise<void>;
}

/** The first thing a device shows: set up Orbit if nobody has, otherwise sign this device in. */
export function Welcome({ isNew, code: given, onDone }: Props) {
  const invited = given !== undefined && !isNew;
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? '').trim();
    setBusy(true);
    setProblem('');
    try {
      const code = value('code');
      if (isNew) {
        await setUp({ code, personName: value('person'), householdName: value('household') });
      } else {
        await signIn(code);
      }
      await onDone();
      // Only seen if this screen is still here, so the sign-in didn't stick.
      setProblem('This device didn’t stay signed in. Allow cookies for Orbit, then try again.');
    } catch (error) {
      setProblem(explain(error));
      // An earlier try may have worked, with only the answer lost. Then this screen goes.
      if (!isNew) await onDone().catch(() => undefined);
    }
    setBusy(false);
  }

  return (
    <main className="home">
      <form className="welcome" onSubmit={submit}>
        <Orbit />
        <h1>
          {isNew ? 'Welcome to Orbit' : invited ? 'You’re invited to Orbit' : 'Sign in this device'}
        </h1>
        <p>
          {isNew
            ? 'A few words and it’s yours. The setup code is in the server’s log.'
            : invited
              ? 'It keeps track of what a home needs, together. Once you’re in, tap your name to get notifications on this phone, and to see how to use it.'
              : 'On a device that already has Orbit, tap your name, then “Add a device”. If you were invited, use the code you were given.'}
        </p>
        {isNew && (
          <>
            <Field label="Your name" name="person" autoComplete="given-name" />
            <Field label="What do you call your home?" name="household" />
          </>
        )}
        <Field
          label={isNew ? 'Setup code' : 'Code'}
          name="code"
          code
          given={given}
          autoComplete="one-time-code"
        />
        <p className="problem" role="alert">
          {problem}
        </p>
        <button className="primary" type="submit" disabled={busy}>
          {isNew ? 'Start' : invited ? 'Join' : 'Sign in'}
        </button>
      </form>
    </main>
  );
}

function Field(props: {
  label: ReactNode;
  name: string;
  code?: boolean;
  given?: string;
  autoComplete?: string;
}): ReactNode {
  return (
    <label className="field">
      {props.label}
      <input
        name={props.name}
        required
        defaultValue={props.given}
        maxLength={props.code ? 40 : 60}
        className={props.code ? 'code' : undefined}
        autoComplete={props.autoComplete ?? 'off'}
        autoCapitalize={props.code ? 'characters' : 'words'}
        spellCheck={false}
      />
    </label>
  );
}
