import { useCallback, useEffect, useState } from 'react';
import type { Session } from '../../shared/src/api.ts';
import { explain, getSession } from './api.ts';
import { HelpSheet } from './HelpSheet.tsx';
import { Home } from './Home.tsx';
import { forgetInvitation, invitationCode } from './invitation.ts';
import { Loading } from './Orbit.tsx';
import { PeopleSheet } from './PeopleSheet.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { keepPush } from './push.ts';
import { SettingsSheet } from './SettingsSheet.tsx';
import { Sheet } from './Sheet.tsx';
import { forgetEverything, forgetOthers, load as loadSaved, save } from './saved.ts';
import { dropShared } from './shared.ts';
import { Welcome } from './Welcome.tsx';

function savedSession(): Session | undefined {
  const saved = loadSaved<Session>('session');
  const usable =
    saved?.state === 'signed_in' &&
    saved.person?.id &&
    Array.isArray(saved.households) &&
    saved.households.every(Boolean);
  return usable ? saved : undefined;
}

export function App() {
  const [session, setSession] = useState(savedSession);
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState<string>();
  const [sheet, setSheet] = useState<'person' | 'settings' | 'people' | 'help'>();
  const [code, setCode] = useState(invitationCode);
  const [unsent, setUnsent] = useState(0);

  // Kept on the phone so Orbit opens at once, and with no connection.
  const refresh = useCallback(async (joined = false) => {
    const latest = await getSession();
    save('session', latest.state === 'signed_in' ? latest : undefined);
    if (latest.state !== 'signed_in') setSheet(undefined);
    // In the same moment, so the invitation is never taken for someone else's.
    if (joined && latest.state === 'signed_in') {
      forgetInvitation();
      setCode(undefined);
      setUnsent(forgetOthers(latest.person.id));
    }
    setSession(latest);
  }, []);

  const load = useCallback(async () => {
    try {
      await refresh();
      setProblem('');
    } catch (error) {
      setProblem(explain(error));
    }
  }, [refresh]);

  useEffect(() => {
    load();
  }, [load]);

  // Someone may have changed what this Person can do. `focus` is for two windows side by side.
  useEffect(() => {
    const seen = () => document.visibilityState === 'visible' && refresh().catch(() => undefined);
    document.addEventListener('visibilitychange', seen);
    addEventListener('focus', seen);
    return () => {
      document.removeEventListener('visibilitychange', seen);
      removeEventListener('focus', seen);
    };
  }, [refresh]);

  const signedOut = session !== undefined && session.state !== 'signed_in';
  useEffect(() => {
    if (!signedOut) return;
    dropShared();
    forgetEverything();
  }, [signedOut]);

  // Opened from a link while Orbit was already open.
  useEffect(() => {
    const look = () => setCode(invitationCode());
    addEventListener('hashchange', look);
    return () => removeEventListener('hashchange', look);
  }, []);
  const doneWithCode = () => {
    forgetInvitation();
    setCode(undefined);
  };

  const personId = session?.state === 'signed_in' ? session.person.id : undefined;
  useEffect(() => {
    if (personId) keepPush(personId).catch(() => undefined);
  }, [personId]);

  if (!session) {
    return (
      <main className="home">
        {!problem && <Loading />}
        {problem && (
          <div className="calm">
            <p role="alert">{problem}</p>
            <button className="primary" type="button" onClick={load}>
              Try again
            </button>
          </div>
        )}
      </main>
    );
  }

  if (session.state !== 'signed_in') {
    return (
      <Welcome
        key={code}
        isNew={session.state === 'new'}
        code={code}
        onDone={() => refresh(true)}
      />
    );
  }

  function openSheet() {
    setSheet('person');
    refresh().catch(() => undefined);
  }
  const household = session.households.find((h) => h.id === chosen) ?? session.households[0];

  return (
    <main className="home">
      <button className="who" type="button" onClick={openSheet}>
        {session.person.name}
      </button>
      {household && (
        <Home
          key={`${session.person.id} ${household.id}`}
          person={session.person}
          household={household}
          backup={session.backup}
          onSignedOut={load}
          onCannotChange={load}
        />
      )}
      {sheet === 'person' && (
        <PersonSheet
          person={session.person}
          households={session.households}
          current={household}
          onChoose={(id) => setChosen(id)}
          onSettings={() => setSheet('settings')}
          onPeople={() => setSheet('people')}
          onHelp={() => setSheet('help')}
          onClose={() => setSheet(undefined)}
        />
      )}
      {sheet === 'people' && household && (
        <PeopleSheet
          person={session.person}
          household={household}
          onLeft={load}
          onChanged={load}
          onClose={() => setSheet('person')}
        />
      )}
      {unsent > 0 && (
        <Sheet title="Not everything was sent" onClose={() => setUnsent(0)}>
          <p>
            {unsent === 1 ? 'One thing' : `${unsent} things`} recorded on this phone, before you
            signed in, never reached Orbit. If that was you, record {unsent === 1 ? 'it' : 'them'}{' '}
            again.
          </p>
        </Sheet>
      )}
      {code && (
        <Sheet title="Already signed in" onClose={doneWithCode}>
          <p>
            This device is signed in as {session.person.name}. If the invitation is for someone
            else, open it on their phone.
          </p>
        </Sheet>
      )}
      {sheet === 'help' && (
        <HelpSheet
          mayChange={household?.canChange !== false}
          // Missing if nobody else is here.
          others={household?.hearsOthers !== undefined}
          onClose={() => setSheet('person')}
        />
      )}
      {sheet === 'settings' && (
        <SettingsSheet
          personId={session.person.id}
          household={household}
          onChanged={refresh}
          backup={session.backup}
          version={session.version}
          onClose={() => setSheet('person')}
        />
      )}
    </main>
  );
}
