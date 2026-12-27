import { useCallback, useEffect, useState } from 'react';
import type { Session } from '../../shared/src/api.ts';
import { explain, getSession } from './api.ts';
import { Orbit } from './Orbit.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { Welcome } from './Welcome.tsx';

export function App() {
  const [session, setSession] = useState<Session>();
  const [problem, setProblem] = useState('');
  const [sheetOpen, setSheetOpen] = useState(false);

  const refresh = useCallback(async () => setSession(await getSession()), []);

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

  if (!session) {
    return (
      <main className="home">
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

  return (
    <main className="home">
      <button className="who" type="button" onClick={() => setSheetOpen(true)}>
        {session.person.name}
      </button>
      <div className="calm">
        <Orbit />
        <h1>All quiet</h1>
        <p>Nothing needs you right now.</p>
      </div>
      {sheetOpen && (
        <PersonSheet
          person={session.person}
          households={session.households}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </main>
  );
}
