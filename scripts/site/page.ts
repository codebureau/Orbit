import type { Page, Reader } from '../../web/src/help.ts';

/** What a picture shows, for someone who can't see it. */
export type Pictures = Record<string, string>;

/** Someone who can do everything, and has company. */
const ANYONE: Reader = { mayChange: true, others: true };

/** Who something is for, if it isn't everyone. The app leaves it out for anybody else. */
export function whoFor(is: Page['for']): string {
  if (!is) return '';
  if (!is(ANYONE)) return 'If you can only use things';
  const needs = [
    !is({ ...ANYONE, mayChange: false }) && 'you can add and change things',
    !is({ ...ANYONE, others: false }) && 'someone else is in your home too',
  ].filter(Boolean);
  return needs.length > 0 ? `If ${needs.join(', and ')}` : '';
}

const safe = (words: string) => words.replace(/[&<>"]/g, (one) => `&#${one.charCodeAt(0)};`);

/** What is between stars is a name on the screen. */
const withNames = (words: string) =>
  safe(words)
    .split('*')
    .map((part, at) => (at % 2 ? `<strong>${part}</strong>` : part))
    .join('');

/** One for light and one for dark, as whoever is looking has chosen. */
const picture = (id: string, says: string, eager = false) => `
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="pictures/${id}-dark.png">
        <img src="pictures/${id}-light.png" alt="${safe(says)}" width="390" height="780"${eager ? '' : ' loading="lazy"'}>
      </picture>`;

function section({ id, title, says, for: is }: Page, pictures: Pictures): string {
  const who = whoFor(is);
  const lines = says.map((one) => {
    if (typeof one === 'string') return `<p>${withNames(one)}</p>`;
    const only = whoFor(one.for);
    // Said once, at the top, if it is the same for all of the page.
    const said = only && only !== who ? `<span class="who">${only}:</span> ` : '';
    return `<p>${said}${withNames(one.say)}</p>`;
  });
  const shows = pictures[id];
  return `
    <section id="${id}"${shows ? ' class="pictured"' : ''}>
      <div>
        <h2><a href="#${id}">${safe(title)}</a></h2>
        ${who && `<p class="who">${who}.</p>`}
        ${lines.join('\n        ')}
      </div>${shows ? picture(id, shows) : ''}
    </section>`;
}

/** The whole site: every page of the help, with the pictures there are. */
export function site({
  pages,
  pictures,
  css,
  version,
}: {
  pages: Page[];
  pictures: Pictures;
  css: string;
  version: string;
}): string {
  const lost = Object.keys(pictures).filter(
    (id) => id !== 'orbit' && !pages.some((page) => page.id === id),
  );
  if (lost.length > 0) throw new Error(`No page in the help has a picture of: ${lost.join(', ')}`);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="How to use Orbit, which helps you notice, remember and act on the recurring things in a household.">
<title>How to use Orbit</title>
<link rel="icon" href="icon.svg">
<style>
${css}
</style>
</head>
<body>
  <header class="pictured">
    <div>
      <h1>How to use Orbit</h1>
      <p>Orbit helps you notice, remember and act on the recurring things in a household: what is running low, what is due, and what is already on its way. It suggests; it never decides.</p>
      <p>This is also in the app: tap your name, then <strong>How to use Orbit</strong>. The household in the pictures is invented.</p>
      <nav aria-label="On this page">
        <ul>
          ${pages.map(({ id, title }) => `<li><a href="#${id}">${safe(title)}</a></li>`).join('\n          ')}
        </ul>
      </nav>
    </div>${pictures.orbit ? picture('orbit', pictures.orbit, true) : ''}
  </header>
  <main>${pages.map((page) => section(page, pictures)).join('')}
  </main>
  <footer>
    <p>Orbit ${safe(version)}. <a href="https://github.com/codebureau/Orbit">Its code, and how to run it at home</a>.</p>
  </footer>
</body>
</html>
`;
}
