import { useCallback, useEffect, useState } from 'react';
import type { Session } from '../../shared/src/api.ts';
import { explain, getSession } from './api.ts';
import { Home } from './Home.tsx';
import { PersonSheet } from './PersonSheet.tsx';
import { Welcome } from './Welcome.tsx';

export function App() {
  const [session, setSession] = useState<Session>();
  const [problem, setProblem] = useState('');
  const [chosen, setChosen] = useState<string>();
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

  const household = session.households.find((h) => h.id === chosen) ?? session.households[0];

  return (
    <main className="home">
      <button className="who" type="button" onClick={() => setSheetOpen(true)}>
        {session.person.name}
      </button>
      {household && <Home key={household.id} household={household} />}
      {sheetOpen && (
        <PersonSheet
          person={session.person}
          households={session.households}
          current={household}
          onChoose={(id) => setChosen(id)}
          onClose={() => setSheetOpen(false)}
        />
      )}
    </main>
  );
}
