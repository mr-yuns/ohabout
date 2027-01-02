// Draws every icon file of the Mac app and the website from core/appIcon.mjs.
// Needs Xcode 26 or later (Icon Composer's ictool draws the glass) and rsvg-convert (brew install librsvg).
// Run from any directory: node app/scripts/app-icons.mjs
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ICONS, DEFAULT_APP_ICON, ICON_TILE, MARK_PATHS, appIcon, markSvg, tileSvg } from '../core/appIcon.mjs';

const app = fileURLToPath(new URL('../', import.meta.url));
const site = fileURLToPath(new URL('../../server/src/ohabout-site/', import.meta.url));
const xcode = execFileSync('xcode-select', ['-p'], { encoding: 'utf8' }).trim();
const ictool = join(xcode, '../Applications/Icon Composer.app/Contents/Executables/ictool');
const SRGB = '/System/Library/ColorSync/Profiles/sRGB Profile.icc';
const work = mkdtempSync(join(tmpdir(), 'ohabout-icons-'));

const write = (file, text) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const png = (svg, file, size) => { mkdirSync(dirname(file), { recursive: true }); execFileSync('rsvg-convert', ['--unlimited', '-w', String(size), '-h', String(size), '-o', file], { input: svg }); };
const canvas = (inner, box = '0 0 1024 1024') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inner}</svg>`;

// ---------- Mac icons, drawn with the system's own glass ----------
const rgb = (hex) => `srgb:${[1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255).toFixed(5)).join(',')},1.00000`;
const fade = ([a, b]) => ({ 'linear-gradient': [rgb(a), rgb(b)], orientation: { start: { x: 0.5, y: 0 }, stop: { x: 0.5, y: 1 } } });
function glass(icon) {
  const dir = join(work, `${icon.id}.icon`);
  MARK_PATHS.forEach((d, i) => write(join(dir, `Assets/${i}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><path fill="#fff" d="${d}"/></svg>`));
  write(join(dir, 'icon.json'), JSON.stringify({
    'fill-specializations': [{ value: fade(ICON_TILE.light) }, { appearance: 'dark', value: fade(ICON_TILE.dark) }],
    groups: [{
      layers: MARK_PATHS.map((_, i) => ({ name: String(i), 'image-name': `${i}.svg`, glass: true, 'fill-specializations': [{ value: { solid: rgb(icon.light[i]) } }, { appearance: 'dark', value: { solid: rgb(icon.dark[i]) } }] })),
      shadow: { kind: 'neutral', opacity: 0.4 }, specular: true, translucency: { enabled: false, value: 0.2 },
    }],
    'supported-platforms': { squares: 'shared' },
  }));
  return dir;
}
// macOS draws app icons with an empty margin: the tile is 824 of 1024.
function macIcon(source, rendition, file, size) {
  const raw = join(work, 'raw.png');
  execFileSync(ictool, [source, '--export-image', '--output-file', raw, '--platform', 'macOS', '--rendition', rendition, '--width', '1024', '--height', '1024', '--scale', '1'], { stdio: 'ignore' });
  execFileSync('sips', ['-m', SRGB, raw], { stdio: 'ignore' });
  png(canvas(`<image x="100" y="100" width="824" height="824" href="data:image/png;base64,${readFileSync(raw).toString('base64')}"/>`), file, size);
}
for (const icon of APP_ICONS) {
  const source = glass(icon);
  for (const [rendition, suffix] of [['Default', ''], ['Dark', '-dark']]) {
    macIcon(source, rendition, join(app, `build/icons/${icon.id}${suffix}.png`), 512); // the largest Dock size on a Retina display is 256
    if (icon.id === DEFAULT_APP_ICON) macIcon(source, rendition, join(app, `build/icon${suffix}.png`), 1024);
  }
}
rmSync(work, { recursive: true, force: true });

// ---------- Drawings ----------
const main = appIcon(DEFAULT_APP_ICON);
const TITLE = '<title>Oh! About</title>';
const edge = (color) => `<rect x="4" y="4" width="1016" height="1016" rx="226" fill="none" stroke="${color}" stroke-width="8"/>`;
const EDGE = { light: '#DCDDE3', dark: '#4A494F' };
const tile = (mode) => `${tileSvg(main.id, mode, 230)}${edge(EDGE[mode])}`;
const framed = (mode) => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">\n  ${TITLE}\n  <svg x="100" y="100" width="824" height="824" viewBox="0 0 1024 1024">${tile(mode)}</svg>\n</svg>\n`;
write(join(app, 'build/icon.svg'), framed('light'));
write(join(app, 'build/icon-dark.svg'), framed('dark'));
const MARK_BOX = '160 160 704 704'; // the mark without the tile
write(join(app, 'src/assets/ohabout-mark.svg'), `${canvas(`${TITLE}${markSvg('#191A1C')}`, MARK_BOX)}\n`);

// ---------- Website and mail ----------
write(join(site, 'mark.svg'), `${canvas(`${TITLE}${markSvg(main.light)}`, MARK_BOX)}\n`);
write(join(site, 'favicon.svg'), `${canvas(`<style>@media (prefers-color-scheme: dark){.light{display:none}}@media not (prefers-color-scheme: dark){.dark{display:none}}</style><g class="light">${tile('light')}</g><g class="dark">${tile('dark').replaceAll('"tile"', '"tile-dark"').replaceAll('#tile)', '#tile-dark)')}</g>`)}\n`);
for (const [name, width, text] of [['lockup', 298, 'y="59" font-family="system-ui, sans-serif" font-weight="700" font-size="36" textLength="186"'], ['site-lockup', 399, 'y="69" font-family="system-ui, sans-serif" font-weight="700" font-size="57" textLength="287"']]) {
  write(join(site, `${name}.svg`), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} 92" width="${width}" height="92">\n  ${TITLE}\n  <svg x="8" y="6" width="80" height="80" viewBox="${MARK_BOX}">${markSvg(main.light)}</svg>\n  <text x="104" ${text} lengthAdjust="spacingAndGlyphs" letter-spacing="-2" fill="#191A1C">Oh! About</text>\n</svg>\n`);
}
png(canvas(tileSvg(main.id)), join(site, 'apple-touch-icon.png'), 180);
png(canvas(tile('light')), join(site, 'mail-logo.png'), 128);
