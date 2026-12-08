/**
 * A full navigation that takes this page's place in the history, so Back does not return to it (findings r1 F2): the
 * sign-in page, once it has signed someone in, hands over to the student app this way. A module of its own so the
 * tests can watch it (jsdom's location cannot be replaced).
 */
export function replaceLocation(to: string): void {
  window.location.replace(to);
}
