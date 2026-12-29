// SPDX-License-Identifier: AGPL-3.0-only
/* A club's own link (<slug>.openplayers.live) is the organizer's casino: the browser tab, the
   link preview on WhatsApp, Telegram or Facebook, and the icon of the installed app all carry
   the club's name instead of the platform's. */
import { readFileSync, statSync } from 'node:fs';
import { HTML_CSP, SECURITY_HEADERS } from './security.js';

const DESCRIPTION_MAX = 200;
// A renamed club reaches new installs within five minutes.
const MANIFEST_MAX_AGE_SECONDS = 300;
// Android shows about twelve characters under a home-screen icon.
const SHORT_NAME_MAX = 12;
const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
const oneLine = (value) => String(value || '').replace(/\s+/g, ' ').trim();

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/** The longest start of `text` within `maxUnits` UTF-16 units that ends between whole characters. */
function sliceWhole(text, maxUnits) {
  let end = 0;
  for (const { segment } of GRAPHEMES.segment(text)) {
    if (end + segment.length > maxUnits) break;
    end += segment.length;
  }
  return text.slice(0, end);
}

function clip(text, max) {
  if (text.length <= max) return text;
  const cut = sliceWhole(text, max - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > max / 2 ? cut.slice(0, lastSpace) : cut).replace(/[\s,.;:–—-]+$/, '')}…`;
}

/** The home-screen label: the club's name without a trailing "Club", in whole words that fit. */
export function clubShortName(name) {
  const full = oneLine(name);
  const trimmed = full.replace(/\s+(club|casino)$/i, '') || full;
  if (trimmed.length <= SHORT_NAME_MAX) return trimmed;
  let label = '';
  for (const word of trimmed.split(' ')) {
    const next = label ? `${label} ${word}` : word;
    if (next.length > SHORT_NAME_MAX) break;
    label = next;
  }
  // One character longer than the whole label (a family emoji with skin tones) keeps its first code point.
  return label || sliceWhole(trimmed, SHORT_NAME_MAX) || [...trimmed][0];
}

/** Title, description and names for a club's own link; `site` comes from describeClubSite(). */
export function clubSiteMeta(site) {
  const name = oneLine(site.name);
  const description = clip(
    oneLine(site.description) || `Join ${name}, hosted by ${oneLine(site.ownerNick)}: club cash tables, tournaments and Spin & Go on OpenPlayers.`,
    DESCRIPTION_MAX,
  );
  return { name, title: `${name} · Poker club`, description, url: site.url, shortName: clubShortName(name) };
}

// Each tag of index.html that names the site, and the meta value that replaces its content.
const BRANDED_TAGS = [
  [/(<title>)[^<]*(<\/title>)/, 'title'],
  [/(<meta name="description" content=")[^"]*(")/, 'description'],
  [/(<meta property="og:url" content=")[^"]*(")/, 'url'],
  [/(<meta property="og:title" content=")[^"]*(")/, 'title'],
  [/(<meta property="og:description" content=")[^"]*(")/, 'description'],
  [/(<meta name="twitter:title" content=")[^"]*(")/, 'title'],
  [/(<meta name="twitter:description" content=")[^"]*(")/, 'description'],
  [/(<meta name="apple-mobile-web-app-title" content=")[^"]*(")/, 'shortName'],
];

/** The app's index.html with the club's name in the tab, the link preview and the iPhone icon label. */
export function brandClubHtml(html, site) {
  const meta = clubSiteMeta(site);
  // A function replacer, so a "$" in a club's name is never read as a replacement pattern.
  return BRANDED_TAGS.reduce(
    (page, [tag, field]) => page.replace(tag, (_, open, close) => `${open}${escapeHtml(meta[field])}${close}`),
    html,
  );
}

/** The install manifest for a club's own link: the installed app is named after the club and opens on its page. */
export function clubWebManifest(base, site) {
  const meta = clubSiteMeta(site);
  return {
    ...base,
    id: '/',
    name: meta.name,
    short_name: meta.shortName,
    description: meta.description,
    start_url: '/#/',
    scope: '/',
  };
}

export const BRANDED_TAG_PATTERNS = BRANDED_TAGS.map(([tag]) => tag);

/** Reads a file again only after it changes on disk, so a deploy is picked up without a read per request. */
function textReader() {
  const cache = new Map();
  return (file) => {
    const { mtimeMs } = statSync(file);
    const hit = cache.get(file);
    if (hit?.mtimeMs === mtimeMs) return hit.text;
    const text = readFileSync(file, 'utf8');
    cache.set(file, { mtimeMs, text });
    return text;
  };
}

/** The page and install manifest of a club's own link, each as { headers, body }. */
export function clubSiteResponses() {
  const read = textReader();
  return {
    page: (indexFile, site) => ({
      headers: {
        ...SECURITY_HEADERS,
        'content-security-policy': HTML_CSP,
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      },
      body: brandClubHtml(read(indexFile), site),
    }),
    manifest: (manifestFile, site) => ({
      headers: {
        ...SECURITY_HEADERS,
        'content-type': 'application/manifest+json; charset=utf-8',
        'cache-control': `public, max-age=${MANIFEST_MAX_AGE_SECONDS}`,
      },
      body: JSON.stringify(clubWebManifest(JSON.parse(read(manifestFile)), site)),
    }),
  };
}
