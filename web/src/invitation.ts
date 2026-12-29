/**
 * An invitation's address. The code comes after a #, which a browser keeps to itself: it is never sent
 * to a server, or left in its log.
 */
const START = '#join=';

export const invitationLink = (code: string) => `${location.origin}/${START}${code}`;

/** The code in the address Orbit was opened with, if there is one. */
export function invitationCode(): string | undefined {
  if (!location.hash.startsWith(START)) return undefined;
  const code = location.hash.slice(START.length);
  return /^[A-Za-z0-9-]{8,12}$/.test(code) ? code : undefined;
}

/** So reloading, or going back, doesn't ask again. */
export const forgetInvitation = () => history.replaceState(null, '', location.pathname);

/** When it stops working, such as "Thursday 9:15 am". It is never more than a day away. */
export const until = (at: string) =>
  new Date(at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' });
