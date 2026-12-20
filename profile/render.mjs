import { readFile, writeFile, mkdir, readdir, unlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CONFIG_PATH = path.join(ROOT, 'profile', 'config.json');
const DATA_PATH = path.join(ROOT, 'profile', 'data', 'github.json');
const CARDS_DIR = path.join(ROOT, 'profile', 'cards');
const README_PATH = path.join(ROOT, 'README.md');
const FONT_DIR = path.join(ROOT, 'node_modules', '@fontsource', 'jetbrains-mono', 'files');

const FONT_400_PATH = path.join(FONT_DIR, 'jetbrains-mono-latin-400-normal.woff2');
const FONT_700_PATH = path.join(FONT_DIR, 'jetbrains-mono-latin-700-normal.woff2');

const font400Buffer = await readFile(FONT_400_PATH);
const font700Buffer = await readFile(FONT_700_PATH);

function esc(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function shortHash(text) {
  return createHash('sha1').update(text).digest('hex').slice(0, 7);
}

function slugify(text) {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function seededRand(seed) {
  let x = (seed >>> 0) || 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return ((x >>> 0) % 10000) / 10000;
  };
}

function wrapText(text, maxChars, maxLines = 4) {
  const words = String(text).trim().split(/\s+/);
  const lines = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ' ' + word;
    } else {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    }
  }
  const usedWords = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const remaining = words.slice(usedWords).join(' ');
  if (remaining) {
    if (remaining.length > maxChars) {
      lines.push(remaining.slice(0, Math.max(0, maxChars - 1)).trimEnd() + '…');
    } else {
      lines.push(remaining);
    }
  } else if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines.slice(0, maxLines);
}

function hamiltonPercent(items, target = 100) {
  const total = items.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return items.map((x) => ({ ...x, intPct: 0 }));
  const exact = items.map((x, idx) => {
    const raw = (x.value / total) * target;
    return { idx, item: x, floored: Math.floor(raw), rem: raw - Math.floor(raw) };
  });
  let sum = exact.reduce((s, e) => s + e.floored, 0);
  exact.sort((a, b) => b.rem - a.rem || a.idx - b.idx);
  for (let i = 0; i < target - sum && i < exact.length; i++) {
    exact[i].floored += 1;
  }
  exact.sort((a, b) => a.idx - b.idx);
  return exact.map((e) => ({ ...e.item, intPct: e.floored }));
}

function formatNumber(n) {
  return Number(n).toLocaleString('en-US');
}

function formatShortDate(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
}

function formatShortMonthDay(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function formatMonthLabel(isoDate) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  return d.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' });
}

const fontCache = new Map();

async function buildFontFaceCSS(textRegular, textBold = '') {
  const regChars = [...new Set((' ' + textRegular + textBold).split(''))].sort().join('');
  const boldChars = textBold ? [...new Set((' ' + textBold).split(''))].sort().join('') : '';

  const key400 = `400:${regChars}`;
  let b64_400 = fontCache.get(key400);
  if (!b64_400) {
    const out = await subsetFont(font400Buffer, regChars, { targetFormat: 'woff2' });
    b64_400 = Buffer.from(out).toString('base64');
    fontCache.set(key400, b64_400);
  }

  let css = `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:400;src:url('data:font/woff2;base64,${b64_400}') format('woff2');}`;

  if (boldChars) {
    const key700 = `700:${boldChars}`;
    let b64_700 = fontCache.get(key700);
    if (!b64_700) {
      const out = await subsetFont(font700Buffer, boldChars, { targetFormat: 'woff2' });
      b64_700 = Buffer.from(out).toString('base64');
      fontCache.set(key700, b64_700);
    }
    css += `@font-face{font-family:'JetBrains Mono';font-style:normal;font-weight:700;src:url('data:font/woff2;base64,${b64_700}') format('woff2');}`;
  }

  return css;
}

function wrapSVG({ width, height, title, css, body, defs = '' }) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="${esc(title)}">
<title>${esc(title)}</title>
${defs ? `<defs>${defs}</defs>` : ''}
<style>
${css}
text { font-family: 'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after { animation: none !important; transition: none !important; }
}
</style>
${body}
</svg>
`;
}

function cardFrame(width, height, theme, rx = 16) {
  return `<rect x="0.75" y="0.75" width="${width - 1.5}" height="${height - 1.5}" rx="${rx}" fill="${theme.card}" stroke="${theme.border}" stroke-width="1.5"/>`;
}

function sampleBadge(x, y, theme) {
  const label = 'Sample data';
  const w = 96;
  const h = 22;
  return `<g transform="translate(${x}, ${y})">
    <rect width="${w}" height="${h}" rx="11" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
    <circle cx="12" cy="11" r="3" fill="${theme.squares[3]}"/>
    <text x="21" y="14.5" font-size="10.5" font-weight="400" fill="${theme.secondary}">${label}</text>
  </g>`;
}

const SIMPLE_ICON_MAP = {
  typescript: 'siTypescript',
  javascript: 'siJavascript',
  'next.js': 'siNextdotjs',
  nextjs: 'siNextdotjs',
  react: 'siReact',
  'tailwind css': 'siTailwindcss',
  tailwindcss: 'siTailwindcss',
  'node.js': 'siNodedotjs',
  nodejs: 'siNodedotjs',
  firebase: 'siFirebase',
  vercel: 'siVercel',
  ollama: 'siOllama',
  python: 'siPython',
  jupyter: 'siJupyter',
  'jupyter notebook': 'siJupyter',
  c: 'siC',
  git: 'siGit',
  github: 'siGithub',
  kaggle: 'siKaggle',
  instagram: 'siInstagram',
  email: 'siGmail',
  gmail: 'siGmail',
};

const LINE_ICON_FALLBACKS = {
  linkedin: `<g fill="none" stroke="COLOR" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="18" height="18" rx="4"/>
    <line x1="8" y1="10" x2="8" y2="16.5"/>
    <circle cx="8" cy="7.3" r="0.6" fill="COLOR"/>
    <path d="M12 16.5v-6.5m0 2.5a2.6 2.6 0 0 1 5.2 0v4"/>
  </g>`,
  email: `<g fill="none" stroke="COLOR" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="5" width="18" height="14" rx="2.5"/>
    <path d="M3.5 6.5l8.5 6 8.5-6"/>
  </g>`,
  mappin: `<g fill="none" stroke="COLOR" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M12 21s7-6.2 7-11.2a7 7 0 1 0-14 0C5 14.8 12 21 12 21z"/>
    <circle cx="12" cy="9.8" r="2.4"/>
  </g>`,
  repo: `<g fill="none" stroke="COLOR" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
    <path d="M5 4.5A2.5 2.5 0 0 1 7.5 2H19v16H7.5A2.5 2.5 0 0 0 5 20.5V4.5z"/>
    <path d="M5 19.5A2.5 2.5 0 0 1 7.5 17H19v4.5H7.5A2.5 2.5 0 0 1 5 19.5z"/>
  </g>`,
  arrowupright: `<g fill="none" stroke="COLOR" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <path d="M7 17L17 7"/>
    <path d="M9 7h8v8"/>
  </g>`,
  lock: `<g fill="none" stroke="COLOR" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <rect x="5" y="11" width="14" height="10" rx="2.5"/>
    <path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>
  </g>`,
  codeFallback: `<g fill="none" stroke="COLOR" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
    <polyline points="8 7 3 12 8 17"/>
    <polyline points="16 7 21 12 16 17"/>
    <line x1="13.5" y1="5" x2="10.5" y2="19"/>
  </g>`,
};

function renderIcon(key, x, y, size, color) {
  const normalized = String(key).toLowerCase().trim();
  const siKey = SIMPLE_ICON_MAP[normalized];
  const icon = siKey ? simpleIcons[siKey] : null;
  const scale = size / 24;
  if (icon?.path) {
    return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})"><path d="${icon.path}" fill="${color}"/></g>`;
  }
  const fallback = LINE_ICON_FALLBACKS[normalized] || LINE_ICON_FALLBACKS.codeFallback;
  return `<g transform="translate(${x}, ${y}) scale(${scale.toFixed(4)})">${fallback.replaceAll('COLOR', color)}</g>`;
}

const PIXEL_FONT_5X7 = {
  A: ['01110', '10001', '10001', '11111', '10001', '10001', '10001'],
  B: ['11110', '10001', '10001', '11110', '10001', '10001', '11110'],
  C: ['01110', '10001', '10000', '10000', '10000', '10001', '01110'],
  D: ['11110', '10001', '10001', '10001', '10001', '10001', '11110'],
  E: ['11111', '10000', '10000', '11110', '10000', '10000', '11111'],
  F: ['11111', '10000', '10000', '11110', '10000', '10000', '10000'],
  G: ['01110', '10001', '10000', '10111', '10001', '10001', '01110'],
  H: ['10001', '10001', '10001', '11111', '10001', '10001', '10001'],
  I: ['01110', '00100', '00100', '00100', '00100', '00100', '01110'],
  J: ['00111', '00010', '00010', '00010', '10010', '10010', '01100'],
  K: ['10001', '10010', '10100', '11000', '10100', '10010', '10001'],
  L: ['10000', '10000', '10000', '10000', '10000', '10000', '11111'],
  M: ['10001', '11011', '10101', '10101', '10001', '10001', '10001'],
  N: ['10001', '11001', '10101', '10011', '10001', '10001', '10001'],
  O: ['01110', '10001', '10001', '10001', '10001', '10001', '01110'],
  P: ['11110', '10001', '10001', '11110', '10000', '10000', '10000'],
  Q: ['01110', '10001', '10001', '10001', '10101', '10010', '01101'],
  R: ['11110', '10001', '10001', '11110', '10100', '10010', '10001'],
  S: ['01111', '10000', '10000', '01110', '00001', '00001', '11110'],
  T: ['11111', '00100', '00100', '00100', '00100', '00100', '00100'],
  U: ['10001', '10001', '10001', '10001', '10001', '10001', '01110'],
  V: ['10001', '10001', '10001', '10001', '10001', '01010', '00100'],
  W: ['10001', '10001', '10001', '10101', '10101', '11011', '10001'],
  X: ['10001', '10001', '01010', '00100', '01010', '10001', '10001'],
  Y: ['10001', '10001', '01010', '00100', '00100', '00100', '00100'],
  Z: ['11111', '00001', '00010', '00100', '01000', '10000', '11111'],
  '0': ['01110', '10011', '10101', '10101', '11001', '10001', '01110'],
  '1': ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  '2': ['01110', '10001', '00001', '00110', '01000', '10000', '11111'],
  '3': ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  '4': ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  '5': ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  '6': ['01110', '10000', '10000', '11110', '10001', '10001', '01110'],
  '7': ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  '8': ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  '9': ['01110', '10001', '10001', '01111', '00001', '00001', '01110'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  '.': ['00000', '00000', '00000', '00000', '00000', '01100', '01100'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

function buildNameBitmap(text) {
  const chars = String(text).toUpperCase().split('');
  const glyphWidth = 5;
  const glyphHeight = 7;
  const gap = 1;
  const padX = 2;
  const padY = 2;
  const innerCols = chars.length * glyphWidth + Math.max(0, chars.length - 1) * gap;
  const cols = innerCols + padX * 2;
  const rows = glyphHeight + padY * 2;
  const grid = Array.from({ length: rows }, () => Array(cols).fill(false));

  chars.forEach((ch, ci) => {
    const glyph = PIXEL_FONT_5X7[ch] ?? PIXEL_FONT_5X7[' '];
    const startCol = padX + ci * (glyphWidth + gap);
    for (let r = 0; r < glyphHeight; r++) {
      for (let c = 0; c < glyphWidth; c++) {
        if (glyph[r][c] === '1') {
          grid[padY + r][startCol + c] = true;
        }
      }
    }
  });
  return { grid, rows, cols };
}

async function buildPortraitGrid(config) {
  const SIZE = 40;
  const photoPath = path.join(ROOT, config.photo || 'profile/photo.jpg');
  if (!existsSync(photoPath)) {
    return { isPlaceholder: true, levels: buildPlaceholderPortrait(SIZE) };
  }

  let pipeline = sharp(photoPath).rotate();
  if (config.photoCrop && typeof config.photoCrop === 'object') {
    pipeline = pipeline.extract(config.photoCrop);
  }
  const { data, info } = await pipeline
    .resize(SIZE, SIZE, { fit: 'cover', position: 'attention' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const ch = info.channels;
  const rgb = [];
  const lum = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    const r = data[i * ch];
    const g = data[i * ch + 1];
    const b = data[i * ch + 2];
    rgb.push([r, g, b]);
    lum.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }

  const threshold = Number(config.photoBackgroundThreshold ?? 40);
  const gamma = Number(config.photoGamma ?? 1);
  const isBg = new Uint8Array(SIZE * SIZE);

  const colorDist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const isPlainBorder = (x, y) => {
    const c = rgb[y * SIZE + x];
    let maxDiff = 0;
    for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
      if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
      maxDiff = Math.max(maxDiff, colorDist(rgb[ny * SIZE + nx], c));
    }
    return maxDiff < 16;
  };

  const floodFromBorderPixel = (startX, startY) => {
    const startIdx = startY * SIZE + startX;
    if (isBg[startIdx]) return;
    const ref = rgb[startIdx];
    const queue = [startIdx];
    isBg[startIdx] = 1;
    let head = 0;
    while (head < queue.length) {
      const idx = queue[head++];
      const x = idx % SIZE;
      const y = (idx / SIZE) | 0;
      const cur = rgb[idx];
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || nx >= SIZE || ny < 0 || ny >= SIZE) continue;
        const ni = ny * SIZE + nx;
        if (isBg[ni]) continue;
        if (colorDist(rgb[ni], ref) <= threshold && colorDist(rgb[ni], cur) <= Math.max(12, threshold * 0.55)) {
          isBg[ni] = 1;
          queue.push(ni);
        }
      }
    }
  };

  for (let x = 0; x < SIZE; x++) {
    if (isPlainBorder(x, 0)) floodFromBorderPixel(x, 0);
  }
  for (let y = 0; y < Math.floor(SIZE * 0.75); y++) {
    if (isPlainBorder(0, y)) floodFromBorderPixel(0, y);
    if (isPlainBorder(SIZE - 1, y)) floodFromBorderPixel(SIZE - 1, y);
  }

  const seam = [];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const idx = y * SIZE + x;
      if (isBg[idx]) continue;
      const bgL = x > 0 ? isBg[idx - 1] : 0;
      const bgR = x < SIZE - 1 ? isBg[idx + 1] : 0;
      const bgU = y > 0 ? isBg[idx - SIZE] : 0;
      const bgD = y < SIZE - 1 ? isBg[idx + SIZE] : 0;
      if ((bgL && bgR) || (bgL + bgR + bgU + bgD >= 3)) {
        seam.push(idx);
      }
    }
  }
  for (const idx of seam) isBg[idx] = 1;

  const fgLums = [];
  for (let i = 0; i < SIZE * SIZE; i++) {
    if (!isBg[i]) fgLums.push(lum[i]);
  }
  fgLums.sort((a, b) => a - b);
  const low = fgLums.length > 20 ? fgLums[Math.floor(fgLums.length * 0.03)] : 0;
  const high = fgLums.length > 20 ? fgLums[Math.floor(fgLums.length * 0.97)] : 255;
  const span = Math.max(1, high - low);

  const levels = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const idx = y * SIZE + x;
      if (isBg[idx]) {
        levels[y][x] = 0;
        continue;
      }

      let norm = Math.max(0, Math.min(1, (lum[idx] - low) / span));
      if (gamma !== 1) norm = Math.pow(norm, gamma);

      const darkInkLevel = 1 + Math.round((1 - norm) * 5);
      levels[y][x] = Math.max(1, Math.min(6, darkInkLevel));
    }
  }

  return { isPlaceholder: false, levels };
}

function buildPlaceholderPortrait(size) {

  const levels = Array.from({ length: size }, () => Array(size).fill(0));
  const cx = (size - 1) / 2;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = x - cx;

      const hdy = y - 14.5;
      const headD = (dx * dx) / (7.6 * 7.6) + (hdy * hdy) / (9.0 * 9.0);

      const sdy = y - 35.5;
      const shoulderD = (dx * dx) / (15.0 * 15.0) + (sdy * sdy) / (11.5 * 11.5);

      const inNeck = y >= 21 && y <= 27 && Math.abs(dx) <= 3.6;

      if (headD <= 1) {
        const shade = Math.max(1, Math.min(6, Math.round(2.5 + (dx + 7.6) / 15.2 * 2.2 + (y - 6) / 18 * 1.4)));

        const eyeY = y >= 13 && y <= 14;
        const leftEye = eyeY && dx >= -4.2 && dx <= -1.4;
        const rightEye = eyeY && dx >= 1.4 && dx <= 4.2;
        const hair = y < 10.5 && headD > 0.25;
        levels[y][x] = hair ? 6 : (leftEye || rightEye) ? 6 : Math.min(4, shade);
      } else if (inNeck) {
        levels[y][x] = 3;
      } else if (shoulderD <= 1 && y >= 25) {
        const rim = Math.max(0, 1 - shoulderD);
        levels[y][x] = Math.max(2, Math.min(5, Math.round(2.4 + rim * 2.4 + (dx > 0 ? 0.6 : -0.4))));
      }
    }
  }
  return levels;
}

function generateSampleData(config) {
  const rng = seededRand(20261221);
  const today = new Date();
  today.setUTCHours(0, 0, 0, 0);

  const start = new Date(today);
  start.setUTCDate(start.getUTCDate() - (52 * 7 + today.getUTCDay()));

  const weeks = [];
  let totalContributions = 0;
  const cursor = new Date(start);
  let dayIndex = 0;

  for (let w = 0; w < 53; w++) {
    const days = [];
    for (let d = 0; d < 7; d++) {
      if (cursor > today) break;
      const iso = cursor.toISOString().slice(0, 10);

      const inShowcaseStreak = dayIndex >= 248 && dayIndex <= 265;
      const inRecentStreak = dayIndex >= 358;
      let count = 0;
      if (inShowcaseStreak) {
        count = 2 + Math.floor(rng() * 8);
      } else if (inRecentStreak) {
        count = 1 + Math.floor(rng() * 5);
      } else {
        const roll = rng();
        if (roll > 0.68) count = 1 + Math.floor(rng() * 2);
        else if (roll > 0.56) count = 3 + Math.floor(rng() * 3);
        else if (roll > 0.49) count = 6 + Math.floor(rng() * 5);
      }
      totalContributions += count;
      const level = count === 0 ? 'NONE' : count <= 2 ? 'FIRST_QUARTILE' : count <= 5 ? 'SECOND_QUARTILE' : count <= 8 ? 'THIRD_QUARTILE' : 'FOURTH_QUARTILE';
      days.push({ date: iso, contributionCount: count, contributionLevel: level, weekday: d });
      cursor.setUTCDate(cursor.getUTCDate() + 1);
      dayIndex++;
    }
    if (days.length) weeks.push({ contributionDays: days });
  }

  return {
    username: config.username,
    fetchedAt: null,
    stats: {
      commits: 184,
      prs: 9,
      issues: 6,
      stars: 14,
      repos: 12,
      followers: 18,
      totalContributions,
    },
    languages: [
      { name: 'TypeScript', size: 41000, percent: 41, color: '#3178C6' },
      { name: 'JavaScript', size: 28000, percent: 28, color: '#F1E05A' },
      { name: 'Jupyter Notebook', size: 15000, percent: 15, color: '#DA5B0B' },
      { name: 'Python', size: 9000, percent: 9, color: '#3572A5' },
      { name: 'C', size: 4000, percent: 4, color: '#555555' },
      { name: 'CSS', size: 3000, percent: 3, color: '#663399' },
    ],
    calendar: {
      totalContributions,
      weeks,
    },
  };
}

async function loadData(config) {
  if (existsSync(DATA_PATH)) {
    const raw = await readFile(DATA_PATH, 'utf8');
    console.log('Loaded real GitHub data from profile/data/github.json');
    return { data: JSON.parse(raw), isSample: false };
  }
  console.log('No profile/data/github.json found — using clearly-labeled sample data.');
  return { data: generateSampleData(config), isSample: true };
}

function levelToIndex(levelStr, count) {
  if (count <= 0 || levelStr === 'NONE') return 0;
  if (levelStr === 'FIRST_QUARTILE') return 1;
  if (levelStr === 'SECOND_QUARTILE') return 2;
  if (levelStr === 'THIRD_QUARTILE') return 3;
  if (levelStr === 'FOURTH_QUARTILE') return 4;
  return count <= 2 ? 1 : count <= 5 ? 2 : count <= 8 ? 3 : 4;
}

function computeStreaks(calendar) {
  const days = [];
  for (const week of calendar.weeks ?? []) {
    for (const day of week.contributionDays ?? []) {
      days.push(day);
    }
  }
  if (!days.length) {
    return {
      days: [],
      longest: { length: 0, start: null, end: null, dates: new Set() },
      current: { length: 0, start: null, end: null },
      rangeStart: null,
      rangeEnd: null,
    };
  }

  let longestLen = 0;
  let longestStart = null;
  let longestEnd = null;
  let runLen = 0;
  let runStart = null;

  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    if (d.contributionCount > 0) {
      if (runLen === 0) runStart = d.date;
      runLen++;
      if (runLen >= longestLen) {
        longestLen = runLen;
        longestStart = runStart;
        longestEnd = d.date;
      }
    } else {
      runLen = 0;
      runStart = null;
    }
  }

  const longestDates = new Set();
  if (longestStart && longestEnd) {
    for (const d of days) {
      if (d.date >= longestStart && d.date <= longestEnd) longestDates.add(d.date);
    }
  }

  let endIdx = days.length - 1;
  if (days[endIdx].contributionCount === 0 && endIdx > 0 && days[endIdx - 1].contributionCount > 0) {
    endIdx -= 1;
  }
  let curLen = 0;
  let curStart = null;
  let curEnd = null;
  for (let i = endIdx; i >= 0; i--) {
    if (days[i].contributionCount > 0) {
      if (curLen === 0) curEnd = days[i].date;
      curStart = days[i].date;
      curLen++;
    } else {
      break;
    }
  }

  return {
    days,
    longest: { length: longestLen, start: longestStart, end: longestEnd, dates: longestDates },
    current: { length: curLen, start: curStart, end: curEnd },
    rangeStart: days[0].date,
    rangeEnd: days[days.length - 1].date,
  };
}

async function renderHeaderCard(config, portrait, theme, mode) {
  const W = 1280;
  const H = 420;
  const isDark = mode === 'dark';

  const pSize = 40;
  const pPitch = 8.5;
  const pTile = 7.0;
  const pX0 = 40;
  const pY0 = 40;
  const pFramePad = 6;
  const pTotal = pSize * pPitch;

  const portraitRects = [];
  for (let y = 0; y < pSize; y++) {
    for (let x = 0; x < pSize; x++) {
      let lvl = portrait.levels[y][x];
      if (isDark && lvl > 0) {

        lvl = 7 - lvl;
      }
      const fill = theme.portrait[lvl];
      const rx = (pX0 + x * pPitch + (pPitch - pTile) / 2).toFixed(1);
      const ry = (pY0 + y * pPitch + (pPitch - pTile) / 2).toFixed(1);
      const delay = (((x + y) / (pSize * 2)) * 1.45).toFixed(2);
      portraitRects.push(
        `<rect class="px" x="${rx}" y="${ry}" width="${pTile}" height="${pTile}" rx="1.5" fill="${fill}" style="animation-delay:${delay}s"/>`
      );
    }
  }

  const bitmap = buildNameBitmap(config.name);
  const gridX0 = 426;
  const gridW = 812;
  const pitch = Math.min(gridW / bitmap.cols, 214 / bitmap.rows);
  const tile = pitch * 0.80;
  const totalGridW = bitmap.cols * pitch;
  const totalGridH = bitmap.rows * pitch;
  const gxStart = gridX0 + (gridW - totalGridW) / 2;
  const gyStart = 42 + (214 - totalGridH) / 2;

  const rng = seededRand(1337 + config.name.length * 31);
  const nameRects = [];
  const clipRects = [];
  const activeColor = isDark ? theme.squares[4] : theme.squares[3];
  const emptyColor = theme.squares[0];
  const sheenColor = isDark ? '#FFF2F0' : '#FFFFFF';

  const bgRules = [];
  const nameRules = [];

  for (let r = 0; r < bitmap.rows; r++) {
    for (let c = 0; c < bitmap.cols; c++) {
      const rx = (gxStart + c * pitch + (pitch - tile) / 2).toFixed(1);
      const ry = (gyStart + r * pitch + (pitch - tile) / 2).toFixed(1);
      const isLetter = bitmap.grid[r][c];
      const rndLvl = rng() < 0.25 ? 0 : rng() < 0.55 ? 1 : rng() < 0.78 ? 2 : rng() < 0.93 ? 3 : 4;
      const rndColor = theme.squares[rndLvl];
      const delay = ((c / bitmap.cols) * 1.55 + (r / bitmap.rows) * 0.16).toFixed(2);

      if (isLetter) {
        clipRects.push(`<rect x="${rx}" y="${ry}" width="${tile.toFixed(1)}" height="${tile.toFixed(1)}" rx="3"/>`);
        nameRects.push(
          `<rect class="nm nm-${rndLvl}" x="${rx}" y="${ry}" width="${tile.toFixed(1)}" height="${tile.toFixed(1)}" rx="3" fill="${activeColor}" style="animation-delay:${delay}s"/>`
        );
      } else {
        nameRects.push(
          `<rect class="bg bg-${rndLvl}" x="${rx}" y="${ry}" width="${tile.toFixed(1)}" height="${tile.toFixed(1)}" rx="3" fill="${emptyColor}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  }

  for (let lvl = 0; lvl <= 4; lvl++) {
    const c0 = theme.squares[lvl];
    bgRules.push(`@keyframes bg${lvl}{
      0%,4%{fill:${c0};opacity:0.95;transform:scale(0.95)}
      11%,76%{fill:${emptyColor};opacity:0.58;transform:scale(1)}
      86%,95%{fill:${c0};opacity:0.95;transform:scale(0.95)}
      100%{fill:${c0};opacity:0.95;transform:scale(0.95)}
    }.bg-${lvl}{animation:bg${lvl} 12s ease-in-out infinite both;}`);
    nameRules.push(`@keyframes nm${lvl}{
      0%,4%{fill:${c0};transform:scale(0.9)}
      9%{fill:${activeColor};transform:scale(1.12)}
      13%,76%{fill:${activeColor};transform:scale(1)}
      86%,95%{fill:${c0};transform:scale(0.9)}
      100%{fill:${c0};transform:scale(0.9)}
    }.nm-${lvl}{animation:nm${lvl} 12s ease-in-out infinite both;}`);
  }

  const roleLines = wrapText(config.role, 80, 2);
  const roleFontSize = roleLines.length === 1 ? 15.5 : 15;
  const roleTextY = roleLines.length === 1 ? 316 : 306;
  const locY = roleLines.length === 1 ? 356 : 362;
  const handle = `@${config.username}`;
  const placeholderNote = portrait.isPlaceholder ? 'add profile/photo.jpg' : '';

  const textRegular = `${roleLines.join(' ')} ${config.location} ${handle} ${placeholderNote}`;
  const textBold = `${config.name} ${handle}`;
  const fontCSS = await buildFontFaceCSS(textRegular, textBold);

  const css = `${fontCSS}
  .px { transform-box: fill-box; transform-origin: center; animation: popP 12s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes popP {
    0% { opacity: 0.08; transform: scale(0.35); }
    6%, 80% { opacity: 1; transform: scale(1); }
    91%, 100% { opacity: 0.08; transform: scale(0.35); }
  }
  .nm, .bg { transform-box: fill-box; transform-origin: center; }
  ${bgRules.join('\n  ')}
  ${nameRules.join('\n  ')}
  .sheen { animation: sheenSweep 12s ease-in-out infinite; opacity: 0; }
  @keyframes sheenSweep {
    0%, 24% { transform: translateX(-220px) skewX(-22deg); opacity: 0; }
    30% { opacity: 0.55; }
    46% { transform: translateX(980px) skewX(-22deg); opacity: 0.55; }
    50%, 100% { transform: translateX(980px) skewX(-22deg); opacity: 0; }
  }
  .fadeText { animation: fadeInHold 12s ease-in-out infinite backwards; }
  @keyframes fadeInHold {
    0%, 6% { opacity: 0; transform: translateY(5px); }
    16%, 84% { opacity: 1; transform: translateY(0); }
    94%, 100% { opacity: 0; transform: translateY(4px); }
  }
  `;

  const defs = `<clipPath id="nameClip">${clipRects.join('')}</clipPath>
    <linearGradient id="sheenGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="${sheenColor}" stop-opacity="0"/>
      <stop offset="50%" stop-color="${sheenColor}" stop-opacity="0.82"/>
      <stop offset="100%" stop-color="${sheenColor}" stop-opacity="0"/>
    </linearGradient>`;

  const roleSvg = roleLines
    .map((line, i) => `<text x="430" y="${roleTextY + i * 24}" font-size="${roleFontSize}" font-weight="400" fill="${theme.text}">${esc(line)}</text>`)
    .join('\n    ');

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="${pX0 - pFramePad}" y="${pY0 - pFramePad}" width="${pTotal + pFramePad * 2}" height="${pTotal + pFramePad * 2}" rx="12" fill="${theme.card}" stroke="${theme.border}" stroke-width="1"/>
    <g aria-hidden="true">${portraitRects.join('')}</g>
    ${portrait.isPlaceholder ? `<text x="${pX0 + pTotal / 2}" y="${pY0 + pTotal + 22}" text-anchor="middle" font-size="10" fill="${theme.secondary}">${esc(placeholderNote)}</text>` : ''}
    <g aria-hidden="true">
      ${nameRects.join('')}
      <g clip-path="url(#nameClip)">
        <rect class="sheen" x="${gxStart.toFixed(1)}" y="${(gyStart - 10).toFixed(1)}" width="150" height="${(totalGridH + 20).toFixed(1)}" fill="url(#sheenGrad)"/>
      </g>
    </g>
    <line x1="430" y1="274" x2="1234" y2="274" stroke="${theme.border}" stroke-width="1"/>
    <g class="fadeText">
      ${roleSvg}
      ${renderIcon('mapPin', 429, locY - 14, 17, activeColor)}
      <text x="454" y="${locY}" font-size="14" font-weight="400" fill="${theme.secondary}">${esc(config.location)}</text>
      <text x="1234" y="${locY}" text-anchor="end" font-size="14" font-weight="700" fill="${activeColor}">${esc(handle)}</text>
    </g>
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: `${config.name} — ${config.role}`,
    css,
    defs,
    body,
  });
}

async function renderAboutCard(config, theme, mode) {
  const W = 1280;
  const entries = config.about ?? [];
  const rowH = 50;
  const headerH = 58;
  const H = headerH + entries.length * rowH + 28;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const lineX = 56;
  const firstY = headerH + 28;
  const lastY = firstY + (entries.length - 1) * rowH;
  const lineLen = Math.max(1, lastY - firstY);

  const hashes = entries.map((e) => shortHash(`${e.date}:${e.message}`));
  const headTag = '(HEAD -> main)';
  const cmdLabel = '$ git log --graph --oneline';
  const countLabel = `${entries.length} commits`;

  const textReg = [cmdLabel, countLabel, ...entries.map((e) => `${e.date} ${e.message}`), ...hashes].join(' ');
  const textBold = `${headTag} $`;
  const fontCSS = await buildFontFaceCSS(textReg, textBold);

  const css = `${fontCSS}
  .branch { stroke-dasharray: ${lineLen}; stroke-dashoffset: 0; animation: drawLine 11.5s cubic-bezier(0.25,1,0.5,1) infinite backwards; }
  @keyframes drawLine {
    0%, 2% { stroke-dashoffset: ${lineLen}; }
    24%, 84% { stroke-dashoffset: 0; }
    94%, 100% { stroke-dashoffset: ${lineLen}; }
  }
  .commitRow { animation: rowIn 11.5s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes rowIn {
    0% { opacity: 0; transform: translateX(-10px); }
    8%, 84% { opacity: 1; transform: translateX(0); }
    93%, 100% { opacity: 0; transform: translateX(-6px); }
  }
  .dotPop { transform-box: fill-box; transform-origin: center; animation: popDot 11.5s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes popDot {
    0% { opacity: 0; transform: scale(0.2); }
    7%, 84% { opacity: 1; transform: scale(1); }
    93%, 100% { opacity: 0; transform: scale(0.2); }
  }
  `;

  const rows = entries.map((entry, i) => {
    const y = firstY + i * rowH;
    const isHead = i === 0;
    const hash = hashes[i];
    const delay = (0.15 + i * 0.35).toFixed(2);
    const dotDelay = (0.1 + i * 0.35).toFixed(2);
    const msgX = isHead ? 286 : 162;
    const dateText = entry.date;
    const nodeSvg = isHead
      ? `<rect class="dotPop" x="${lineX - 7}" y="${y - 7}" width="14" height="14" rx="4" fill="${accent}" style="animation-delay:${dotDelay}s"/>`
      : `<rect class="dotPop" x="${lineX - 5.5}" y="${y - 5.5}" width="11" height="11" rx="3" fill="${theme.card}" stroke="${theme.squares[2]}" stroke-width="2.2" style="animation-delay:${dotDelay}s"/>`;
    const headPill = isHead
      ? `<text x="162" y="${y + 5}" font-size="13.5" font-weight="700" fill="${accent}">${esc(headTag)}</text>`
      : '';
    return `
      ${nodeSvg}
      <g class="commitRow" style="animation-delay:${delay}s">
        <text x="84" y="${y + 5}" font-size="13.5" font-weight="400" fill="${theme.squares[mode === 'dark' ? 4 : 4]}">${esc(hash)}</text>
        ${headPill}
        <text x="${msgX}" y="${y + 5}" font-size="14" font-weight="400" fill="${theme.text}">${esc(entry.message)}</text>
        <text x="${W - 40}" y="${y + 5}" text-anchor="end" font-size="13" font-weight="400" fill="${theme.secondary}">${esc(dateText)}</text>
      </g>
    `;
  });

  const body = `
    ${cardFrame(W, H, theme)}
    <text x="40" y="34" font-size="13.5" font-weight="400" fill="${theme.secondary}"><tspan fill="${accent}" font-weight="700">$</tspan> git log --graph --oneline</text>
    <text x="${W - 40}" y="34" text-anchor="end" font-size="12.5" font-weight="400" fill="${theme.secondary}">${esc(countLabel)}</text>
    <line x1="40" y1="48" x2="${W - 40}" y2="48" stroke="${theme.border}" stroke-width="1"/>
    <line class="branch" x1="${lineX}" y1="${firstY}" x2="${lineX}" y2="${lastY}" stroke="${theme.squares[2]}" stroke-width="2.5" stroke-linecap="round"/>
    ${rows.join('\n    ')}
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: 'About — git log graph',
    css,
    body,
  });
}

async function renderStackCard(config, theme, mode) {
  const W = 1280;
  const items = config.stack ?? [];
  const cols = 8;
  const padX = 40;
  const gap = 16;
  const tileSize = Math.floor((W - padX * 2 - gap * (cols - 1)) / cols);
  const rowsCount = Math.ceil(items.length / cols);
  const headerH = 62;
  const H = headerH + rowsCount * tileSize + (rowsCount - 1) * gap + 34;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];

  const titleLabel = 'STACK';
  const countLabel = `${items.length} tools`;
  const textReg = [countLabel, ...items].join(' ');
  const textBold = `${titleLabel}`;
  const fontCSS = await buildFontFaceCSS(textReg, textBold);

  const css = `${fontCSS}
  .tile { transform-box: fill-box; transform-origin: center; animation: flipTile 12s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes flipTile {
    0% { opacity: 0; transform: scaleX(0); }
    6.5%, 83% { opacity: 1; transform: scaleX(1); }
    92%, 100% { opacity: 0; transform: scaleX(0); }
  }
  `;

  const tiles = items.map((name, idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = padX + c * (tileSize + gap);
    const y = headerH + r * (tileSize + gap);
    const delay = (idx * 0.09).toFixed(2);
    const iconSize = 44;
    const iconX = x + (tileSize - iconSize) / 2;
    const iconY = y + 30;
    const labelFont = name.length > 11 ? 11.5 : 12.5;
    return `<g class="tile" style="animation-delay:${delay}s">
      <rect x="${x}" y="${y}" width="${tileSize}" height="${tileSize}" rx="14" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
      ${renderIcon(name, iconX, iconY, iconSize, theme.text)}
      <text x="${x + tileSize / 2}" y="${y + tileSize - 24}" text-anchor="middle" font-size="${labelFont}" font-weight="400" fill="${theme.text}">${esc(name)}</text>
    </g>`;
  });

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="40" y="23" width="10" height="10" rx="2.5" fill="${accent}"/>
    <text x="58" y="33" font-size="14" font-weight="700" letter-spacing="1.2" fill="${theme.text}">${titleLabel}</text>
    <text x="${W - 40}" y="33" text-anchor="end" font-size="12.5" font-weight="400" fill="${theme.secondary}">${esc(countLabel)}</text>
    ${tiles.join('\n    ')}
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: `Tech Stack — ${items.join(', ')}`,
    css,
    body,
  });
}

async function renderStatsCard(data, isSample, theme, mode) {
  const W = 630;
  const H = 360;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const metrics = [
    { label: 'Commits', value: data.stats.commits ?? 0 },
    { label: 'PRs', value: data.stats.prs ?? 0 },
    { label: 'Issues', value: data.stats.issues ?? 0 },
    { label: 'Stars', value: data.stats.stars ?? 0 },
    { label: 'Repos', value: data.stats.repos ?? 0 },
  ];
  const maxVal = Math.max(1, ...metrics.map((m) => m.value));
  const maxBlocks = 11;
  const blockH = 13;
  const blockGap = 4;
  const blockW = 68;
  const baseLineY = 304;
  const colSpan = (W - 72) / metrics.length;

  const subText = isSample ? 'log scale · public summary' : 'log scale';
  const badgeText = isSample ? 'Sample data' : '';
  const textReg = [subText, badgeText, ...metrics.map((m) => `${m.label} ${formatNumber(m.value)}`)].join(' ');
  const textBold = ['STATS', ...metrics.map((m) => formatNumber(m.value))].join(' ');
  const fontCSS = await buildFontFaceCSS(textReg, textBold);

  const css = `${fontCSS}
  .blk { animation: dropIn 12.2s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes dropIn {
    0% { opacity: 0; transform: translateY(-22px); }
    5.5%, 83% { opacity: 1; transform: translateY(0); }
    92%, 100% { opacity: 0; transform: translateY(10px); }
  }
  .num { animation: popNum 12.2s ease-out infinite backwards; }
  @keyframes popNum {
    0% { opacity: 0; transform: translateY(8px); }
    7%, 83% { opacity: 1; transform: translateY(0); }
    92%, 100% { opacity: 0; transform: translateY(6px); }
  }
  `;

  const towers = metrics.map((m, mi) => {
    const cx = 36 + colSpan * mi + colSpan / 2;
    const x = cx - blockW / 2;
    const blocks = m.value <= 0 ? 0 : Math.max(1, Math.min(maxBlocks, Math.round((Math.log10(m.value + 1) / Math.log10(maxVal + 1)) * maxBlocks)));
    const rects = [];
    for (let b = 0; b < blocks; b++) {
      const y = baseLineY - (b + 1) * blockH - b * blockGap;
      const ratio = blocks <= 1 ? 1 : b / (blocks - 1);
      const colorIdx = ratio < 0.25 ? 1 : ratio < 0.55 ? 2 : ratio < 0.85 ? 3 : 4;
      const delay = (mi * 0.16 + b * 0.055).toFixed(2);
      rects.push(`<rect class="blk" x="${x.toFixed(1)}" y="${y}" width="${blockW}" height="${blockH}" rx="3.5" fill="${theme.squares[colorIdx]}" style="animation-delay:${delay}s"/>`);
    }
    const topY = blocks > 0 ? baseLineY - blocks * (blockH + blockGap) - 10 : baseLineY - 12;
    const numDelay = (mi * 0.16 + blocks * 0.055 + 0.08).toFixed(2);
    return `
      <rect x="${x.toFixed(1)}" y="${baseLineY + 2}" width="${blockW}" height="3" rx="1.5" fill="${theme.border}"/>
      ${rects.join('')}
      <text class="num" x="${cx.toFixed(1)}" y="${topY}" text-anchor="middle" font-size="16" font-weight="700" fill="${theme.text}" style="animation-delay:${numDelay}s">${esc(formatNumber(m.value))}</text>
      <text x="${cx.toFixed(1)}" y="${baseLineY + 28}" text-anchor="middle" font-size="12.5" font-weight="400" fill="${theme.secondary}">${esc(m.label)}</text>
    `;
  });

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="34" y="23" width="10" height="10" rx="2.5" fill="${accent}"/>
    <text x="52" y="33" font-size="14" font-weight="700" letter-spacing="1.2" fill="${theme.text}">STATS</text>
    ${isSample ? sampleBadge(W - 130, 17, theme) : `<text x="${W - 34}" y="33" text-anchor="end" font-size="11.5" fill="${theme.secondary}">log scale</text>`}
    <text x="34" y="54" font-size="11" fill="${theme.secondary}">${esc(subText)}</text>
    ${towers.join('\n    ')}
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: 'GitHub Stats',
    css,
    body,
  });
}

async function renderLanguagesCard(data, isSample, config, theme, mode) {
  const W = 630;
  const H = 360;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];

  const rawLangs = (data.languages ?? []).filter((l) => l.size > 0).sort((a, b) => b.size - a.size);
  const top = rawLangs.slice(0, 6);
  const restSize = rawLangs.slice(6).reduce((s, l) => s + l.size, 0);
  if (restSize > 0) {
    top.push({ name: 'Other', size: restSize, color: mode === 'dark' ? '#A98F8B' : '#9C837E' });
  }
  const withPct = hamiltonPercent(top.map((l) => ({ ...l, value: l.size })), 100);

  const cells = [];
  for (const lang of withPct) {
    const color = config.languageColors?.[lang.name] || lang.color || accent;
    for (let i = 0; i < lang.intPct; i++) cells.push({ color, name: lang.name });
  }
  while (cells.length < 100) cells.push({ color: theme.squares[0], name: '' });

  const gx0 = 36;
  const gy0 = 76;
  const cell = 21;
  const gap = 3.5;

  const legendItems = withPct.filter((l) => l.intPct > 0);
  const displayNames = legendItems.map((l) => (l.name.length > 18 ? l.name.slice(0, 17) + '…' : l.name));
  const subText = isSample ? 'each square = 1% · by repo bytes' : 'by repo bytes';
  const topRightText = isSample ? 'Sample data' : 'each square = 1%';
  const textReg = [subText, topRightText, ...displayNames, ...legendItems.map((l) => `${l.intPct}%`)].join(' ');
  const textBold = ['LANGUAGES', ...legendItems.map((l) => `${l.intPct}%`)].join(' ');
  const fontCSS = await buildFontFaceCSS(textReg, textBold);

  const css = `${fontCSS}
  .sq { transform-box: fill-box; transform-origin: center; animation: sqPop 12.6s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes sqPop {
    0% { opacity: 0; transform: scale(0.2); }
    5.5%, 83% { opacity: 1; transform: scale(1); }
    92%, 100% { opacity: 0; transform: scale(0.2); }
  }
  .lgRow { animation: lgIn 12.6s ease-out infinite backwards; }
  @keyframes lgIn {
    0% { opacity: 0; transform: translateX(8px); }
    7%, 83% { opacity: 1; transform: translateX(0); }
    92%, 100% { opacity: 0; transform: translateX(6px); }
  }
  `;

  const gridSvg = cells.slice(0, 100).map((c, idx) => {
    const r = Math.floor(idx / 10);
    const col = idx % 10;
    const x = gx0 + col * (cell + gap);
    const y = gy0 + r * (cell + gap);
    const delay = (idx * 0.015).toFixed(3);
    const strokeAttr = c.color.toUpperCase() === '#F1E05A' && mode === 'light'
      ? ` stroke="#D4C23F" stroke-width="0.6"`
      : '';
    return `<rect class="sq" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${cell}" height="${cell}" rx="4" fill="${c.color}"${strokeAttr} style="animation-delay:${delay}s"/>`;
  });

  const legendStartY = 96;
  const legendStep = 34;
  const legendSvg = legendItems.map((l, i) => {
    const y = legendStartY + i * legendStep;
    const color = config.languageColors?.[l.name] || l.color || accent;
    const displayName = l.name.length > 18 ? l.name.slice(0, 17) + '…' : l.name;
    const delay = (0.35 + i * 0.14).toFixed(2);
    return `<g class="lgRow" style="animation-delay:${delay}s">
      <rect x="314" y="${y - 11}" width="13" height="13" rx="3.5" fill="${color}"/>
      <text x="336" y="${y}" font-size="13" font-weight="400" fill="${theme.text}">${esc(displayName)}</text>
      <text x="${W - 36}" y="${y}" text-anchor="end" font-size="13" font-weight="700" fill="${theme.text}">${l.intPct}%</text>
    </g>`;
  });

  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="34" y="23" width="10" height="10" rx="2.5" fill="${accent}"/>
    <text x="52" y="33" font-size="14" font-weight="700" letter-spacing="1.2" fill="${theme.text}">LANGUAGES</text>
    ${isSample ? sampleBadge(W - 130, 17, theme) : `<text x="${W - 34}" y="33" text-anchor="end" font-size="11.5" fill="${theme.secondary}">each square = 1%</text>`}
    <text x="34" y="54" font-size="11" fill="${theme.secondary}">${esc(subText)}</text>
    <g aria-hidden="true">${gridSvg.join('')}</g>
    ${legendSvg.join('\n    ')}
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: 'Languages Breakdown',
    css,
    body,
  });
}

async function renderStreakCard(data, isSample, theme, mode) {
  const W = 1280;
  const H = 316;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const streakGlow = mode === 'dark' ? '#FFF0EE' : '#1E0B0C';
  const streaks = computeStreaks(data.calendar);
  const weeks = data.calendar.weeks ?? [];

  const gx0 = 40;
  const gy0 = 96;
  const pitch = 16;
  const tile = 13;

  const monthLabels = [];
  let prevMonth = '';
  let lastLabelWeek = -4;
  weeks.forEach((week, wi) => {
    const firstDay = week.contributionDays?.[0];
    if (!firstDay) return;
    const m = formatMonthLabel(firstDay.date);
    if (m !== prevMonth && wi < weeks.length - 1 && wi - lastLabelWeek >= 3) {
      monthLabels.push({ x: gx0 + wi * pitch, label: m });
      prevMonth = m;
      lastLabelWeek = wi;
    }
  });

  const orderedLongest = [...streaks.longest.dates].sort();
  const longestIndexMap = new Map(orderedLongest.map((d, i) => [d, i]));
  const longestCount = orderedLongest.length;

  const totalText = formatNumber(data.calendar.totalContributions ?? 0);
  const curText = `${streaks.current.length}`;
  const longText = `${streaks.longest.length}`;

  const rangeText = streaks.rangeStart && streaks.rangeEnd
    ? `${formatShortDate(streaks.rangeStart)} – ${formatShortDate(streaks.rangeEnd)}`
    : '';
  const curSub = streaks.current.length > 0
    ? `${formatShortMonthDay(streaks.current.start)} – ${formatShortMonthDay(streaks.current.end)}`
    : 'no active streak';
  const longSub = streaks.longest.length > 0
    ? `${formatShortMonthDay(streaks.longest.start)} – ${formatShortMonthDay(streaks.longest.end)}`
    : '—';

  const textReg = [
    'Sample data', 'Less', 'More', 'Total contributions', 'Current streak', 'Longest streak', 'days',
    rangeText, curSub, longSub, ...monthLabels.map((m) => m.label),
  ].join(' ');
  const textBold = `STREAK ${totalText} ${curText} ${longText}`;
  const fontCSS = await buildFontFaceCSS(textReg, textBold);

  const streakStepCSS = [];
  const streakFill = mode === 'dark' ? '#FF5A5E' : '#E1141A';
  const cycleSec = 13;

  const css = `${fontCSS}
  .cal { transform-box: fill-box; transform-origin: center; animation: calPop ${cycleSec}s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes calPop {
    0% { opacity: 0; transform: scale(0.25); }
    4%, 84% { opacity: 1; transform: scale(1); }
    93%, 100% { opacity: 0; transform: scale(0.25); }
  }
  .stRing { transform-box: fill-box; transform-origin: center; animation: ringLight ${cycleSec}s ease-out infinite backwards; }
  @keyframes ringLight {
    0%, 2% { opacity: 0; transform: scale(0.3); }
    5%, 84% { opacity: 1; transform: scale(1); }
    93%, 100% { opacity: 0; transform: scale(0.3); }
  }
  .stPulse { transform-box: fill-box; transform-origin: center; animation: dayPulse ${cycleSec}s ease-out infinite backwards; }
  @keyframes dayPulse {
    0%, 1.5% { opacity: 0; transform: scale(0.4); }
    4% { opacity: 1; transform: scale(1.24); fill: ${streakGlow}; }
    7%, 84% { opacity: 1; transform: scale(1); fill: ${streakFill}; }
    93%, 100% { opacity: 0; transform: scale(0.35); }
  }
  .statFade { animation: stFade ${cycleSec}s ease-out infinite backwards; }
  @keyframes stFade {
    0% { opacity: 0; transform: translateX(8px); }
    7%, 84% { opacity: 1; transform: translateX(0); }
    93%, 100% { opacity: 0; transform: translateX(6px); }
  }
  ${streakStepCSS.join('\n  ')}
  `;

  const squaresSvg = [];
  weeks.forEach((week, wi) => {
    for (const day of week.contributionDays ?? []) {
      const x = gx0 + wi * pitch;
      const y = gy0 + day.weekday * pitch;
      const lvl = levelToIndex(day.contributionLevel, day.contributionCount);
      const isStreakDay = longestIndexMap.has(day.date);

      if (isStreakDay) {
        const sIdx = longestIndexMap.get(day.date);
        const sDelay = (1.55 + (sIdx / Math.max(1, longestCount)) * Math.min(2.2, longestCount * 0.095)).toFixed(2);
        const ringDelay = sDelay;
        squaresSvg.push(
          `<rect class="cal" x="${x}" y="${y}" width="${tile}" height="${tile}" rx="2.8" fill="${theme.squares[lvl]}" style="animation-delay:${(wi * 0.018).toFixed(2)}s"/>`,
          `<rect class="stPulse" x="${x}" y="${y}" width="${tile}" height="${tile}" rx="2.8" fill="${streakFill}" style="animation-delay:${sDelay}s"/>`,
          `<rect class="stRing" x="${x - 1}" y="${y - 1}" width="${tile + 2}" height="${tile + 2}" rx="3.4" fill="none" stroke="${streakGlow}" stroke-opacity="0.45" stroke-width="1" style="animation-delay:${ringDelay}s"/>`
        );
      } else {
        const delay = (wi * 0.018 + day.weekday * 0.015).toFixed(2);
        squaresSvg.push(
          `<rect class="cal" x="${x}" y="${y}" width="${tile}" height="${tile}" rx="2.8" fill="${theme.squares[lvl]}" style="animation-delay:${delay}s"/>`
        );
      }
    }
  });

  const monthsSvg = monthLabels.map((m) =>
    `<text x="${m.x}" y="82" font-size="11" fill="${theme.secondary}">${esc(m.label)}</text>`
  );

  const legendX = gx0;
  const legendY = gy0 + 7 * pitch + 24;
  const legendSquares = theme.squares.map((col, i) =>
    `<rect x="${legendX + 40 + i * 16}" y="${legendY - 10}" width="12" height="12" rx="2.5" fill="${col}"/>`
  ).join('');

  const mx = 928;
  const body = `
    ${cardFrame(W, H, theme)}
    <rect x="40" y="23" width="10" height="10" rx="2.5" fill="${accent}"/>
    <text x="58" y="33" font-size="14" font-weight="700" letter-spacing="1.2" fill="${theme.text}">STREAK</text>
    ${isSample ? sampleBadge(W - 134, 17, theme) : `<text x="${W - 40}" y="33" text-anchor="end" font-size="12" fill="${theme.secondary}">${esc(rangeText)}</text>`}
    <line x1="40" y1="50" x2="${W - 40}" y2="50" stroke="${theme.border}" stroke-width="1"/>
    ${monthsSvg.join('')}
    <g aria-hidden="true">${squaresSvg.join('')}</g>
    <text x="${legendX}" y="${legendY}" font-size="11" fill="${theme.secondary}">Less</text>
    ${legendSquares}
    <text x="${legendX + 128}" y="${legendY}" font-size="11" fill="${theme.secondary}">More</text>
    <line x1="900" y1="68" x2="900" y2="${H - 28}" stroke="${theme.border}" stroke-width="1"/>
    <g class="statFade" style="animation-delay:0.25s">
      <text x="${mx}" y="86" font-size="11.5" fill="${theme.secondary}">Total contributions</text>
      <text x="${mx}" y="118" font-size="30" font-weight="700" fill="${theme.text}">${esc(totalText)}</text>
      <text x="${mx}" y="135" font-size="11" fill="${theme.secondary}">${esc(rangeText)}</text>
    </g>
    <line x1="${mx}" y1="150" x2="${W - 40}" y2="150" stroke="${theme.border}" stroke-width="1"/>
    <g class="statFade" style="animation-delay:0.4s">
      <text x="${mx}" y="172" font-size="11.5" fill="${theme.secondary}">Current streak</text>
      <text x="${mx}" y="201" font-size="24" font-weight="700" fill="${theme.text}">${esc(curText)} <tspan font-size="13" font-weight="400" fill="${theme.secondary}">days</tspan></text>
      <text x="${mx}" y="218" font-size="11" fill="${theme.secondary}">${esc(curSub)}</text>
    </g>
    <line x1="${mx}" y1="231" x2="${W - 40}" y2="231" stroke="${theme.border}" stroke-width="1"/>
    <g class="statFade" style="animation-delay:0.55s">
      <text x="${mx}" y="253" font-size="11.5" fill="${accent}">Longest streak</text>
      <text x="${mx}" y="282" font-size="24" font-weight="700" fill="${accent}">${esc(longText)} <tspan font-size="13" font-weight="400" fill="${theme.secondary}">days</tspan></text>
      <text x="${mx}" y="299" font-size="11" fill="${theme.secondary}">${esc(longSub)}</text>
    </g>
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: 'Contribution Streak',
    css,
    body,
  });
}

async function renderProjectsHeaderCard(config, theme, mode) {
  const W = 1280;
  const H = 68;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const count = (config.projects ?? []).length;
  const sub = `${String(count).padStart(2, '0')} selected repositories`;

  const fontCSS = await buildFontFaceCSS(sub, 'PROJECTS');
  const css = `${fontCSS}
  .sqP { transform-box: fill-box; transform-origin: center; animation: sqBeat 11s ease-in-out infinite backwards; }
  @keyframes sqBeat {
    0% { opacity: 0.25; transform: scale(0.5); }
    8%, 82% { opacity: 1; transform: scale(1); }
    92%, 100% { opacity: 0.25; transform: scale(0.5); }
  }
  `;

  const miniBar = theme.squares.slice(1).map((col, i) =>
    `<rect class="sqP" x="${W - 108 + i * 18}" y="28" width="12" height="12" rx="3" fill="${col}" style="animation-delay:${(i * 0.1).toFixed(2)}s"/>`
  ).join('');

  const body = `
    ${cardFrame(W, H, theme, 14)}
    <rect x="40" y="29" width="10" height="10" rx="2.5" fill="${accent}"/>
    <text x="58" y="39" font-size="14" font-weight="700" letter-spacing="1.2" fill="${theme.text}">PROJECTS</text>
    <text x="160" y="39" font-size="13" font-weight="400" fill="${theme.secondary}">${esc(sub)}</text>
    <g aria-hidden="true">${miniBar}</g>
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: 'Projects Heading',
    css,
    body,
  });
}

async function renderProjectCard(project, index, config, theme, mode) {
  const W = 630;
  const H = 252;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const langColor = config.languageColors?.[project.language] || accent;
  const descLines = wrapText(project.description, 60, 4);
  const titleFont = project.name.length > 26 ? 15.5 : 17.5;
  const tags = project.tags ?? [];
  const isPrivate = Boolean(project.private);

  const textReg = [
    descLines.join(' '), project.language, ...tags, isPrivate ? 'Private' : '',
  ].join(' ');
  const textBold = project.name;
  const fontCSS = await buildFontFaceCSS(textReg, textBold);

  const css = `${fontCSS}
  .pIn { animation: pSlide 12s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes pSlide {
    0% { opacity: 0; transform: translateY(7px); }
    8%, 84% { opacity: 1; transform: translateY(0); }
    93%, 100% { opacity: 0; transform: translateY(5px); }
  }
  .pBar { transform-box: fill-box; transform-origin: center; animation: barPop 12s ease-out infinite backwards; }
  @keyframes barPop {
    0% { opacity: 0; transform: scale(0.3); }
    7%, 84% { opacity: 1; transform: scale(1); }
    93%, 100% { opacity: 0; transform: scale(0.3); }
  }
  `;

  const baseDelay = index * 0.14;
  const descSvg = descLines.map((line, i) =>
    `<text x="34" y="${88 + i * 24}" font-size="13.5" font-weight="400" fill="${theme.secondary}">${esc(line)}</text>`
  ).join('\n    ');

  let cursorRight = W - 34;
  const tagSvgs = [];
  for (let i = tags.length - 1; i >= 0; i--) {
    const t = tags[i];
    const tw = Math.round(t.length * 7.2 + 20);
    cursorRight -= tw;
    tagSvgs.unshift(
      `<g class="pBar" style="animation-delay:${(baseDelay + 0.25 + i * 0.08).toFixed(2)}s">
        <rect x="${cursorRight}" y="${H - 54}" width="${tw}" height="24" rx="12" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
        <text x="${cursorRight + tw / 2}" y="${H - 38}" text-anchor="middle" font-size="11" font-weight="400" fill="${theme.text}">${esc(t)}</text>
      </g>`
    );
    cursorRight -= 8;
  }

  const miniSquares = theme.squares.slice(1).map((col, i) =>
    `<rect class="pBar" x="${34 + i * 11}" y="11" width="7" height="3.5" rx="1.5" fill="${col}" style="animation-delay:${(baseDelay + i * 0.06).toFixed(2)}s"/>`
  ).join('');

  const privateBadge = isPrivate
    ? `<g transform="translate(${W - 140}, 28)">
        <rect width="78" height="22" rx="11" fill="${theme.squares[0]}" stroke="${theme.border}" stroke-width="1"/>
        ${renderIcon('lock', 9, 4.5, 13, accent)}
        <text x="27" y="14.5" font-size="10.5" font-weight="400" fill="${theme.secondary}">Private</text>
      </g>`
    : '';

  const body = `
    ${cardFrame(W, H, theme)}
    <g aria-hidden="true">${miniSquares}</g>
    <g class="pIn" style="animation-delay:${baseDelay.toFixed(2)}s">
      ${renderIcon('repo', 34, 30, 19, accent)}
      <text x="61" y="45" font-size="${titleFont}" font-weight="700" fill="${theme.text}">${esc(project.name)}</text>
      ${privateBadge}
      ${renderIcon('arrowUpRight', W - 52, 29, 18, theme.secondary)}
      <line x1="34" y1="62" x2="${W - 34}" y2="62" stroke="${theme.border}" stroke-width="1"/>
      ${descSvg}
      <line x1="34" y1="${H - 68}" x2="${W - 34}" y2="${H - 68}" stroke="${theme.border}" stroke-width="1"/>
      <circle cx="40" cy="${H - 42}" r="5.5" fill="${langColor}"/>
      <text x="53" y="${H - 38}" font-size="12.5" font-weight="400" fill="${theme.text}">${esc(project.language)}</text>
    </g>
    ${tagSvgs.join('\n    ')}
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: `${project.name}${isPrivate ? ' (private)' : ''} — ${project.description}`,
    css,
    body,
  });
}

async function renderLinkCard(link, index, theme, mode) {
  const W = 294;
  const H = 84;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const fontCSS = await buildFontFaceCSS(link.label, link.label);
  const delay = (index * 0.14).toFixed(2);

  const css = `${fontCSS}
  .lk { transform-box: fill-box; transform-origin: center; animation: lkIn 11.5s cubic-bezier(0.22,1,0.36,1) infinite backwards; }
  @keyframes lkIn {
    0% { opacity: 0; transform: translateY(6px) scale(0.95); }
    8%, 84% { opacity: 1; transform: translateY(0) scale(1); }
    93%, 100% { opacity: 0; transform: translateY(5px) scale(0.95); }
  }
  .lkSq { transform-box: fill-box; transform-origin: center; animation: lkDot 11.5s ease-out infinite backwards; }
  @keyframes lkDot {
    0% { opacity: 0.15; transform: scale(0.4); }
    9%, 84% { opacity: 1; transform: scale(1); }
    93%, 100% { opacity: 0.15; transform: scale(0.4); }
  }
  `;

  const dots = theme.squares.slice(1).map((col, i) =>
    `<rect class="lkSq" x="${W / 2 - 20 + i * 11}" y="${H - 15}" width="7" height="4" rx="1.5" fill="${col}" style="animation-delay:${(Number(delay) + i * 0.06).toFixed(2)}s"/>`
  ).join('');

  const iconKey = link.icon || link.label.toLowerCase();
  const body = `
    ${cardFrame(W, H, theme, 14)}
    <g class="lk" style="animation-delay:${delay}s">
      ${renderIcon(iconKey, 30, 26, 26, accent)}
      <text x="70" y="45" font-size="16" font-weight="700" fill="${theme.text}">${esc(link.label)}</text>
      ${renderIcon('arrowUpRight', W - 44, 30, 17, theme.secondary)}
    </g>
    <g aria-hidden="true">${dots}</g>
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: `${link.label} link`,
    css,
    body,
  });
}

async function renderFooterCard(theme, mode) {
  const W = 1280;
  const H = 84;
  const accent = mode === 'dark' ? theme.squares[4] : theme.squares[3];
  const cmd = '$ git push origin main';
  const doneMsg = 'Everything up-to-date';
  const fontCSS = await buildFontFaceCSS(`${cmd} ${doneMsg}`, `$ ${doneMsg}`);

  const barCount = 30;
  const bx0 = 348;
  const bSize = 15;
  const bGap = 5;
  const emptyColor = theme.squares[0];

  const barRules = [];
  const barRects = [];
  for (let i = 0; i < barCount; i++) {
    const ratio = i / (barCount - 1);
    const fillColor = ratio < 0.25 ? theme.squares[1] : ratio < 0.55 ? theme.squares[2] : ratio < 0.85 ? theme.squares[3] : theme.squares[4];
    const startPct = 5 + (i / barCount) * 21;
    const endPct = startPct + 2.0;
    barRules.push(`@keyframes bf${i}{
      0%,${startPct.toFixed(1)}%{fill:${emptyColor};transform:scale(0.86)}
      ${endPct.toFixed(1)}%,84%{fill:${fillColor};transform:scale(1)}
      93%,100%{fill:${emptyColor};transform:scale(0.86)}
    }.bf${i}{animation:bf${i} 11.5s ease-out infinite both;}`);
    barRects.push(
      `<rect class="bf bf${i}" x="${bx0 + i * (bSize + bGap)}" y="34.5" width="${bSize}" height="${bSize}" rx="3.5" fill="${fillColor}"/>`
    );
  }

  const css = `${fontCSS}
  .bf { transform-box: fill-box; transform-origin: center; }
  ${barRules.join('\n  ')}
  .doneTxt { animation: doneFade 11.5s ease-out infinite backwards; }
  @keyframes doneFade {
    0%, 26% { opacity: 0; transform: translateX(-6px); }
    32%, 84% { opacity: 1; transform: translateX(0); }
    93%, 100% { opacity: 0; transform: translateX(4px); }
  }
  `;

  const body = `
    ${cardFrame(W, H, theme, 14)}
    <text x="40" y="47" font-size="14.5" font-weight="400" fill="${theme.text}"><tspan fill="${accent}" font-weight="700">$</tspan> git push origin main</text>
    <g aria-hidden="true">${barRects.join('')}</g>
    <text class="doneTxt" x="${W - 40}" y="47" text-anchor="end" font-size="14" font-weight="700" fill="${accent}">${doneMsg}</text>
  `;

  return wrapSVG({
    width: W,
    height: H,
    title: 'git push origin main — Everything up-to-date',
    css,
    body,
  });
}

function pictureTag(name, alt, width) {
  return [
    `<picture>`,
    `<source media="(prefers-color-scheme: dark)" srcset="profile/cards/${name}-dark.svg">`,
    `<source media="(prefers-color-scheme: light)" srcset="profile/cards/${name}-light.svg">`,
    `<img alt="${esc(alt)}" src="profile/cards/${name}-light.svg" width="${width}">`,
    `</picture>`,
  ].join('');
}

function generateReadme(config, projectSlugs, linkSlugs) {
  const projectRows = [];
  for (let i = 0; i < config.projects.length; i += 2) {
    const pair = config.projects.slice(i, i + 2).map((p, j) => {
      const slug = projectSlugs[i + j];
      return `<a href="${esc(p.url)}">${pictureTag(`project-${slug}`, `${p.name}: ${p.description}`, '49%')}</a>`;
    });
    projectRows.push(`<p align="center">\n${pair.join('\n')}\n</p>`);
  }

  const linkRow = config.links
    .map((l, i) => `<a href="${esc(l.url)}">${pictureTag(`link-${linkSlugs[i]}`, `${l.label}`, '23%')}</a>`)
    .join('\n');

  return `<p align="center">
${pictureTag('header', `${config.name} — ${config.role} in ${config.location}`, '100%')}
</p>

<p align="center">
${pictureTag('about', `About ${config.name} as a git log graph`, '100%')}
</p>

<p align="center">
${pictureTag('stack', `Tech stack: ${config.stack.join(', ')}`, '100%')}
</p>

<p align="center">
${pictureTag('stats', `${config.username} GitHub statistics`, '49%')}
${pictureTag('languages', `${config.username} top programming languages`, '49%')}
</p>

<p align="center">
${pictureTag('streak', `${config.username} contribution streak graph`, '100%')}
</p>

<p align="center">
${pictureTag('projects-header', 'Featured projects', '100%')}
</p>

${projectRows.join('\n\n')}

<p align="center">
${linkRow}
</p>

<p align="center">
${pictureTag('footer', 'git push origin main — Everything up-to-date', '100%')}
</p>
`;
}

async function main() {
  const config = JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
  const { data, isSample } = await loadData(config);
  const portrait = await buildPortraitGrid(config);
  if (portrait.isPlaceholder) {
    console.log(`Photo "${config.photo}" not found — using placeholder portrait. Add your photo and re-run npm run render.`);
  } else {
    console.log(`Loaded photo "${config.photo}" and converted to 40x40 halftone grid.`);
  }

  await mkdir(CARDS_DIR, { recursive: true });

  for (const file of await readdir(CARDS_DIR)) {
    if (file.endsWith('.svg')) await unlink(path.join(CARDS_DIR, file));
  }

  const projectSlugs = config.projects.map((p) => slugify(p.name));
  const linkSlugs = config.links.map((l) => slugify(l.label));

  let count = 0;
  for (const mode of ['light', 'dark']) {
    const theme = config.theme[mode];
    const writeCard = async (name, svg) => {
      await writeFile(path.join(CARDS_DIR, `${name}-${mode}.svg`), svg, 'utf8');
      count++;
    };

    await writeCard('header', await renderHeaderCard(config, portrait, theme, mode));
    await writeCard('about', await renderAboutCard(config, theme, mode));
    await writeCard('stack', await renderStackCard(config, theme, mode));
    await writeCard('stats', await renderStatsCard(data, isSample, theme, mode));
    await writeCard('languages', await renderLanguagesCard(data, isSample, config, theme, mode));
    await writeCard('streak', await renderStreakCard(data, isSample, theme, mode));
    await writeCard('projects-header', await renderProjectsHeaderCard(config, theme, mode));

    for (let i = 0; i < config.projects.length; i++) {
      await writeCard(
        `project-${projectSlugs[i]}`,
        await renderProjectCard(config.projects[i], i, config, theme, mode)
      );
    }

    for (let i = 0; i < config.links.length; i++) {
      await writeCard(
        `link-${linkSlugs[i]}`,
        await renderLinkCard(config.links[i], i, theme, mode)
      );
    }

    await writeCard('footer', await renderFooterCard(theme, mode));
  }

  await writeFile(README_PATH, generateReadme(config, projectSlugs, linkSlugs), 'utf8');
  console.log(`Rendered ${count} SVGs into profile/cards/ and updated README.md (sample=${isSample}).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
