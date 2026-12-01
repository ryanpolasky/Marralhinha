const fs = require('fs');
const path = require('path');
const { Resvg } = require('@resvg/resvg-js');

const WIDTH = 1200;
const HEIGHT = 630;
const CACHE_LIMIT = 32;
const CODE_RE = /^[A-HJ-NP-Z2-9]{4}$/;
const FONT_FILE = path.join(__dirname, 'assets', 'Fredoka.ttf');
const ROOT = path.join(__dirname, '..');
const BACKGROUND_CANDIDATES = [
  path.join(ROOT, 'build', 'og-image.jpg'),
  path.join(ROOT, 'public', 'og-image.jpg'),
];
const BRAND_COLORS = ['#ff4d5f', '#4d95ff', '#ffc633', '#46c977'];

const imageCache = new Map();
let background64;
let backgroundMissing = false;

const xml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const regexEscape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const roomCode = (value) => {
  const code = String(value ?? '').trim().toUpperCase();
  return CODE_RE.test(code) ? code : null;
};

const background = () => {
  if (background64 || backgroundMissing) return background64;
  const file = BACKGROUND_CANDIDATES.find((candidate) => fs.existsSync(candidate));
  if (!file) {
    backgroundMissing = true;
    return null;
  }
  background64 = fs.readFileSync(file).toString('base64');
  return background64;
};

const colored = (text, offset = 0) =>
  [...text]
    .map((char, index) => `<tspan fill="${BRAND_COLORS[(index + offset) % BRAND_COLORS.length]}">${xml(char)}</tspan>`)
    .join('');

const fallbackBackdrop = () => `
  <rect width="${WIDTH}" height="${HEIGHT}" fill="#0b1f24"/>
  <circle cx="1050" cy="130" r="440" fill="#1f6a59" opacity="0.38"/>
  <circle cx="930" cy="650" r="360" fill="#d28b45" opacity="0.16"/>
`;

const roomSvg = (code) => {
  const image = background();
  const logo = colored('Marralhinha!');
  const codeText = colored(code, 1);
  const inviteUrl = `marralhinha.app/?room=${code}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}">
  <defs>
    <linearGradient id="shade" x1="0" y1="0" x2="850" y2="0" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#061619" stop-opacity="1"/>
      <stop offset="0.73" stop-color="#061619" stop-opacity="1"/>
      <stop offset="1" stop-color="#061619" stop-opacity="0"/>
    </linearGradient>
    <linearGradient id="floor" x1="0" y1="430" x2="0" y2="630" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#061619" stop-opacity="0"/>
      <stop offset="1" stop-color="#061619" stop-opacity="0.72"/>
    </linearGradient>
  </defs>
  ${image ? `<image href="data:image/jpeg;base64,${image}" x="0" y="0" width="${WIDTH}" height="${HEIGHT}" preserveAspectRatio="xMidYMid slice"/>` : fallbackBackdrop()}
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#shade)"/>
  <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#floor)"/>
  <rect x="36" y="34" width="576" height="562" rx="38" fill="#061619" opacity="0.96" stroke="#2c675e" stroke-opacity="0.35" stroke-width="2"/>
  <text x="68" y="112" font-family="Fredoka" font-weight="700" font-size="58" letter-spacing="-1">${logo}</text>
  <text x="71" y="181" font-family="Fredoka" font-weight="600" font-size="27" letter-spacing="4" fill="#9ed7ca">YOU&apos;RE INVITED TO ROOM</text>
  <text x="67" y="390" font-family="Fredoka" font-weight="700" font-size="164" letter-spacing="5" fill="#02090a" opacity="0.62">${xml(code)}</text>
  <text x="65" y="383" font-family="Fredoka" font-weight="700" font-size="164" letter-spacing="5">${codeText}</text>
  <text x="72" y="508" font-family="Fredoka" font-weight="600" font-size="29" fill="#fff6e8" opacity="0.84">${xml(inviteUrl)}</text>
  <text x="72" y="556" font-family="Fredoka" font-weight="500" font-size="25" fill="#9ed7ca" opacity="0.9">open the link to grab a seat</text>
</svg>`;
};

const renderRoomPngUncached = (code) =>
  new Resvg(roomSvg(code), {
    fitTo: { mode: 'width', value: WIDTH },
    font: { fontFiles: [FONT_FILE], loadSystemFonts: false, defaultFontFamily: 'Fredoka' },
  })
    .render()
    .asPng();

const renderRoomPng = (value) => {
  const key = roomCode(value);
  if (!key) throw new Error('Invalid room code');
  const hit = imageCache.get(key);
  if (hit) {
    imageCache.delete(key);
    imageCache.set(key, hit);
    return hit;
  }
  const png = renderRoomPngUncached(key);
  imageCache.set(key, png);
  if (imageCache.size > CACHE_LIMIT) imageCache.delete(imageCache.keys().next().value);
  return png;
};

const setMeta = (html, attr, name, content) =>
  html.replace(new RegExp(`<meta[^>]*${attr}=["']${regexEscape(name)}["'][^>]*>`), `<meta ${attr}="${name}" content="${xml(content)}" />`);

const roomMeta = (html, code, pageUrl, imageUrl) => {
  const title = `Join Marralhinha room ${code}`;
  const description = `You've been invited to race marbles in room ${code}. Free online Marralhinha for 2–4 players.`;
  const alt = `Marralhinha room code ${code}`;
  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${xml(title)}</title>`);
  out = setMeta(out, 'name', 'description', description);
  out = setMeta(out, 'property', 'og:url', pageUrl);
  out = setMeta(out, 'property', 'og:title', title);
  out = setMeta(out, 'property', 'og:description', description);
  out = setMeta(out, 'property', 'og:image', imageUrl);
  out = setMeta(out, 'property', 'og:image:width', String(WIDTH));
  out = setMeta(out, 'property', 'og:image:height', String(HEIGHT));
  out = setMeta(out, 'property', 'og:image:alt', alt);
  out = setMeta(out, 'name', 'twitter:title', title);
  out = setMeta(out, 'name', 'twitter:description', description);
  out = setMeta(out, 'name', 'twitter:image', imageUrl);
  out = setMeta(out, 'name', 'twitter:image:alt', alt);
  return out;
};

module.exports = { WIDTH, HEIGHT, roomCode, renderRoomPng, renderRoomPngUncached, roomMeta };
