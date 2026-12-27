export function App() {
  return (
    <main className="home">
      <div className="calm">
        <svg className="calm-orbit" viewBox="0 0 120 120" aria-hidden="true">
          <circle className="ring" cx="60" cy="60" r="44" />
          <circle className="planet" cx="60" cy="60" r="16" />
          <circle className="moon" cx="60" cy="16" r="7" />
        </svg>
        <h1>All quiet</h1>
        <p>Nothing needs you right now.</p>
      </div>
    </main>
  );
}
