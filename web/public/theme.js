// Light or dark, if someone chose. Here rather than in the app so it is settled before anything is
// drawn, and never flashes the other one.
{
  // The browser's own bar: the light one comes first.
  const bars = [...document.querySelectorAll('meta[name="theme-color"]')];
  const [light, dark] = bars.map((bar) => bar.content);

  const apply = (theme) => {
    const chosen = { light, dark }[theme];
    // A rule for each, as the build works out the colours from those.
    document.documentElement.dataset.theme = chosen ? theme : '';
    for (const [n, bar] of bars.entries()) bar.content = chosen ?? [light, dark][n];
  };
  const kept = () => {
    try {
      return JSON.parse(localStorage.getItem('orbit:1:theme'));
    } catch {
      return null;
    }
  };

  apply(kept());
  addEventListener('orbit-theme', (event) => apply(event.detail));
  // Chosen in another tab.
  addEventListener('storage', () => apply(kept()));
}
