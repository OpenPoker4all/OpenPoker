// The Mac app an operator offers on the sign-in page. Without GGPOKER_MAC_APP_URL nothing is offered.
// Only an https address of a .dmg counts, so a typing mistake hides the link instead of misleading players.
export function macAppUrl(env = process.env) {
  try {
    const url = new URL(String(env.GGPOKER_MAC_APP_URL || '').trim());
    const plain = url.protocol === 'https:' && !url.username && !url.password;
    return plain && url.pathname.toLowerCase().endsWith('.dmg') ? url.href : '';
  } catch {
    return '';
  }
}
