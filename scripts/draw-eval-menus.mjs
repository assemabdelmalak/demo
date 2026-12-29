#!/usr/bin/env node
// Draws the pictures of the sample menus of the accuracy tests (ADR-081) from their `menu.json`:
//   node scripts/draw-eval-menus.mjs <folder with fonts> [menu …]
// Run it only after changing a sample, look at every picture, and commit them: the tests read the
// files, so everyone measures the same pictures. The folder holds TTF files (SIL Open Font
// License, from the @fontsource packages) of the families named below; they are not in the
// repository, and neither is anything drawn by hand: every line comes from here.
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const samples = join(root, 'packages/ai/evals/import/menus');
const [fonts, ...only] = process.argv.slice(2);
if (!fonts) {
  console.error('usage: node scripts/draw-eval-menus.mjs <folder with fonts> [menu …]');
  process.exit(1);
}
// Read by the text renderer inside sharp when it is loaded, so before the import below.
// In a new folder of its own, which nobody else on the machine can have put a file in.
const scratch = mkdtempSync(join(tmpdir(), 'radd-eval-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
const fontConfig = join(scratch, 'fonts.conf');
writeFileSync(
  fontConfig,
  `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>` +
    `<dir>${resolve(fonts)}</dir><cachedir>${join(scratch, 'cache')}</cachedir></fontconfig>`,
);
process.env.FONTCONFIG_FILE = fontConfig;
const sharp = createRequire(join(root, 'apps/worker/package.json'))('sharp');

/** A4 at 200 dots an inch. */
const WIDTH = 1654;
const HEIGHT = 2339;

const STYLES = {
  'arabic-only': { row: 'arabic', arabic: 'Amiri', latin: 'Amiri', size: 40, paper: '#fbf6ea' },
  'both-languages': { row: 'middle', arabic: 'Cairo', latin: 'Lato', size: 36, mirrored: [1] },
  'two-columns': {
    row: 'latin',
    latin: 'Playfair Display',
    size: 36,
    columns: 2,
    heads: true,
    turnAt: [2, 2],
  },
  'lbp-thousands': { row: 'middle', arabic: 'Tajawal', latin: 'Lato', size: 44, paper: '#fff4dc' },
  'dense-print': {
    row: 'latin',
    latin: 'Lato',
    size: 26,
    columns: 2,
    together: true,
    turnAt: [1, 2],
  },
  'tilted-photo': {
    row: 'middle',
    arabic: 'Noto Naskh Arabic',
    latin: 'Lato',
    size: 37,
    photo: true,
  },
  'pdf-cafe': { row: 'latin', latin: 'Playfair Display', size: 36, together: true },
  'handwritten-notebook': {
    row: 'arabic',
    arabic: 'Aref Ruqaa',
    latin: 'Caveat',
    size: 50,
    ink: '#23408f',
    lined: true,
    shaky: true,
    // Written first, crossed out, and written again beside it.
    crossedOut: { 'كبّة لبنيّة': '٨٥٠ ألف', 'متبّل باذنجان': '٢٣٠ ألف', 'عرايس كفتة': '٦٧٠ ألف' },
  },
  chalkboard: {
    row: 'latin',
    arabic: 'Aref Ruqaa',
    latin: 'Caveat Brush',
    size: 54,
    ink: '#f3f1e7',
    paper: '#26352f',
    shaky: true,
  },
};

const escape = (text) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
const isArabic = (text) => /\p{Script=Arabic}/u.test(text);

/** The same "random" numbers every time, so that a picture only changes with its menu. */
function shaker(seed) {
  let state = [...seed].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) % 2147483647, 7);
  return (range) => {
    state = (state * 48271) % 2147483647;
    return (state / 2147483647 - 0.5) * 2 * range;
  };
}

function draw(menu, page, index) {
  const style = { ink: '#2b2622', paper: '#ffffff', columns: 1, ...STYLES[menu.id] };
  const { size, columns } = style;
  const shake = shaker(menu.id + index);
  const out = [];
  const put = (text, x, y, { anchor = 'start', scale = 1, bold = false, color, strike } = {}) => {
    const arabic = isArabic(text);
    // `start` is the reading side: the right one for Arabic, so it is turned round for `x`.
    const side = arabic && anchor !== 'middle' ? (anchor === 'start' ? 'end' : 'start') : anchor;
    const turn = style.shaky ? ` transform="rotate(${shake(1.1).toFixed(2)} ${x} ${y})"` : '';
    const dy = style.shaky ? shake(size * 0.09) : 0;
    out.push(
      `<text x="${x.toFixed(1)}" y="${(y + dy).toFixed(1)}" font-family="${arabic ? style.arabic : style.latin}"` +
        ` font-size="${(size * scale * (style.shaky ? 1 + shake(0.05) : 1)).toFixed(1)}" font-weight="${bold ? 700 : 400}"` +
        ` fill="${color ?? style.ink}" text-anchor="${side}"${arabic ? ' direction="rtl"' : ''}` +
        `${strike ? ' text-decoration="line-through"' : ''}${turn}>${escape(text)}</text>`,
    );
  };

  const margin = style.photo ? 200 : 110;
  const gap = 80;
  const width = (WIDTH - 2 * margin - gap * (columns - 1)) / columns;
  const top = style.photo ? 260 : 170;
  const bottom = HEIGHT - (style.photo ? 260 : 170);
  let column = 0;
  let y = top;
  const left = () => margin + column * (width + gap);
  const room = (height) => {
    if (y + height <= bottom) return;
    column += 1;
    y = top;
    if (column >= columns) throw new Error(`${menu.id}, page ${index + 1}: does not fit`);
  };
  const line = size * 1.45;
  const mirrored = style.mirrored?.includes(index) === true;
  const priceText = ({ label, text }, bare) => (label && !bare ? `${label} ${text}` : text);

  page.categories.forEach(({ names, dishes }, at) => {
    // The second column starts here (`turnAt`, for each page).
    if (style.turnAt?.[index] === at) {
      column += 1;
      y = top;
    }
    const labels = style.heads ? (dishes[0]?.prices ?? []).map(({ label }) => label) : [];
    const headed = labels.length > 1;
    const longest = Math.max(0, ...labels.map((label) => label?.length ?? 0));
    const step = headed ? size * Math.max(2.75, longest * 0.75) : 0;
    const heading = Object.values(names);
    room(line * 4);
    y += line * 0.5;
    if (style.row === 'middle') {
      put(names.en, left(), y, { scale: 1.25, bold: true });
      put(names.ar, left() + width, y, { scale: 1.25, bold: true, anchor: 'end' });
    } else if (style.row === 'arabic') {
      put(names.ar, left() + width / 2, y, { scale: 1.35, bold: true, anchor: 'middle' });
    } else put(heading.join(' · '), left(), y, { scale: 1.3, bold: true });
    if (headed) {
      labels.forEach((label, at) => {
        put(label, left() + width - (labels.length - 1 - at) * step, y, {
          anchor: 'end',
          bold: true,
        });
      });
    }
    y += line * 0.35;
    if (!style.shaky) {
      out.push(
        `<path d="M${left()} ${y} h${width}" stroke="${style.ink}" stroke-opacity="0.5" stroke-width="2"/>`,
      );
    }
    y += line * 0.95;

    dishes.forEach((dish) => {
      const { names: own, descriptions = {}, prices, options = [], allergens = [] } = dish;
      const extra = Object.values(descriptions);
      room(line * (1 + (extra.length + options.length + allergens.length) * 0.75));
      const price = prices.map((one) => priceText(one, headed)).join('  /  ');
      const right = left() + width;
      if (style.row === 'middle') {
        const middle = left() + width / 2;
        put(own.en, left(), y);
        put(own.ar, right, y, { anchor: 'end' });
        if (mirrored) {
          put(price, middle - 60, y, { anchor: 'end', bold: true });
          put(price, middle + 60, y, { bold: true });
        } else put(price, middle, y, { anchor: 'middle', bold: true });
      } else if (style.row === 'arabic') {
        put(own.ar, right, y, { anchor: 'end' });
        const old = style.crossedOut?.[own.ar];
        put(price, left(), y);
        if (old) {
          const x = left() + size * 4.4;
          put(old, x, y);
          out.push(
            `<path d="M${x - 8} ${y - size * 0.05} L${x + size * 3.1} ${y - size * 0.42}" stroke="${style.ink}" stroke-width="6"/>`,
            `<path d="M${x - 4} ${y - size * 0.35} L${x + size * 3} ${y - size * 0.1}" stroke="${style.ink}" stroke-width="5"/>`,
          );
        }
      } else {
        put(style.together ? Object.values(own).join(' / ') : (own.en ?? ''), left(), y, {
          scale: style.together ? 0.94 : 1,
        });
        if (!style.together && own.ar) put(own.ar, left() + width * 0.7, y, { anchor: 'end' });
        if (headed) {
          prices.forEach(({ text }, at) => {
            put(text, right - (prices.length - 1 - at) * step, y, { anchor: 'end' });
          });
        } else put(price, right, y, { anchor: 'end', bold: !style.shaky });
      }
      const small = (text, end) => {
        y += line * 0.72;
        if (isArabic(text)) put(text, right, y, { anchor: 'end', scale: 0.74 });
        else put(text, left(), y, { scale: 0.74 });
        if (end) put(end, style.row === 'latin' ? right : left(), y, { anchor: 'end', scale: 0.8 });
      };
      extra.forEach((text) => small(text));
      options.forEach(({ name, price: own }) => small(`+ ${name}`, own?.text));
      allergens.forEach(({ words }) => small(words));
      y += line * (style.shaky ? 1.12 : 1.02);
    });
  });

  const foot = [...(page.priceNotes ?? []), ...(page.otherLines ?? [])];
  foot.forEach((text, at) => {
    put(text, WIDTH / 2, bottom + 45 + at * size * 1.3, { anchor: 'middle', scale: 0.85 });
  });

  const rules = style.lined
    ? Array.from(
        { length: 40 },
        (_, at) =>
          `<path d="M0 ${120 + at * 58} H${WIDTH}" stroke="#9db7d8" stroke-width="2" stroke-opacity="0.7"/>`,
      ).join('') + `<path d="M${WIDTH - 90} 0 V${HEIGHT}" stroke="#d88" stroke-width="3"/>`
    : '';
  const sheet = `<rect width="${WIDTH}" height="${HEIGHT}" fill="${style.paper}"/>${rules}${out.join('')}`;
  if (!style.photo) return { style, svg: sheet };
  // A sheet lying on a table, seen from one side, the light coming from the other.
  const turn = index % 2 === 0 ? 'rotate(4.5) skewX(-3)' : 'rotate(-6) skewY(2)';
  return {
    style,
    svg: `<defs><linearGradient id="shade" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0.35" stop-color="#000" stop-opacity="0"/><stop offset="0.6" stop-color="#000" stop-opacity="0.48"/>
      <stop offset="1" stop-color="#000" stop-opacity="0.6"/></linearGradient></defs>
      <rect width="${WIDTH}" height="${HEIGHT}" fill="#6d5038"/>
      <g transform="translate(${WIDTH / 2} ${HEIGHT / 2}) scale(0.94) ${turn} translate(${-WIDTH / 2} ${-HEIGHT / 2})">
      <g transform="translate(90 120) scale(0.89 0.9)"><rect x="14" y="18" width="${WIDTH}" height="${HEIGHT}" fill="#000" fill-opacity="0.35"/>${sheet}</g></g>
      <rect width="${WIDTH}" height="${HEIGHT}" fill="url(#shade)"/>`,
  };
}

// From which right answers each menu was drawn, so that a test notices a menu that was changed and
// not drawn again: its pictures would be measured against prices that are not on them.
const drawnFile = join(samples, '../drawn.json');
const drawn = JSON.parse(readFileSync(drawnFile, 'utf8'));

for (const id of Object.keys(STYLES)) {
  if (only.length > 0 && !only.includes(id)) continue;
  const menu = JSON.parse(readFileSync(join(samples, id, 'menu.json'), 'utf8'));
  drawn[id] = createHash('sha256').update(JSON.stringify(menu.pages)).digest('hex');
  for (const [index, page] of menu.pages.entries()) {
    const { style, svg } = draw(menu, page, index);
    let picture = sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}">${svg}</svg>`,
      ),
    ).flatten({ background: style.paper });
    if (style.photo) {
      picture = sharp(await picture.blur(0.9).png().toBuffer()).composite([
        {
          input: {
            create: {
              width: WIDTH,
              height: HEIGHT,
              channels: 3,
              background: '#808080',
              noise: { type: 'gaussian', mean: 128, sigma: 14 },
            },
          },
          blend: 'soft-light',
        },
      ]);
    }
    const file = join(samples, id, page.file);
    const { size } = await picture.webp({ quality: style.photo ? 72 : 82 }).toFile(file);
    console.log(`${id}/${page.file}: ${Math.round(size / 1000)} KB`);
  }
}
writeFileSync(drawnFile, `${JSON.stringify(drawn, null, 2)}\n`);
