import { useCallback, useEffect, useState } from 'react';
import type { Session } from '../../shared/src/api.ts';
import { explain, getSession } from './api.ts';
import { Home } from './Home.tsx';
import { Loading } from './Orbit.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { keepPush } from './push.ts';
import { SettingsSheet } from './SettingsSheet.tsx';
import { load as loadSaved, save } from './saved.ts';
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
  const [sheet, setSheet] = useState<'person' | 'settings'>();

  // Kept on the phone so Orbit opens at once, and with no connection.
  const refresh = useCallback(async () => {
    const latest = await getSession();
    save('session', latest.state === 'signed_in' ? latest : undefined);
    if (latest.state !== 'signed_in') setSheet(undefined);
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

  const signedOut = session !== undefined && session.state !== 'signed_in';
  useEffect(() => {
    if (signedOut) dropShared();
  }, [signedOut]);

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
    return <Welcome isNew={session.state === 'new'} onDone={refresh} />;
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
        />
      )}
      {sheet === 'person' && (
        <PersonSheet
          person={session.person}
          households={session.households}
          current={household}
          onChoose={(id) => setChosen(id)}
          onSettings={() => setSheet('settings')}
          onClose={() => setSheet(undefined)}
        />
      )}
      {sheet === 'settings' && (
        <SettingsSheet
          backup={session.backup}
          version={session.version}
          onClose={() => setSheet('person')}
        />
      )}
    </main>
  );
}
