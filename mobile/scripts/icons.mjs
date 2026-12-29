// Run from any directory with node mobile/scripts/icons.mjs (requires rsvg-convert).
// Use the website's approved parallax silhouette for every native app size and mask.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ios = fileURLToPath(new URL('../ios/App/App/Assets.xcassets/', import.meta.url));
const android = fileURLToPath(new URL('../android/app/src/main/res/', import.meta.url));
const source = readFileSync(new URL('../../server/src/ohabout-site/mark.svg', import.meta.url), 'utf8');
const view = source.match(/viewBox="([^"]+)"/)[1];
const paths = Array.from(source.matchAll(/<path\s+d="([^"]+)"/g), ([, path]) => path.replace(/\s+/g, ' ').trim());
if (paths.length !== 2) throw new Error('시차 심볼의 두 면을 찾을 수 없습니다.');
const [first, second] = paths;
const ink = '#191A1C', paper = '#FAF9F6';
const canvas = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${inner}</svg>`;
function mark(size, color) {
  const offset = (1024 - size) / 2;
  return `<svg x="${offset}" y="${offset}" width="${size}" height="${size}" viewBox="${view}" fill="${color}"><path transform="translate(-2 -1)" d="${first}"/><path transform="translate(2 1)" d="${second}"/></svg>`;
}
function icon(bg, fg, radius = 0) {
  return canvas(`<rect width="1024" height="1024" rx="${radius}" fill="${bg}"/>${mark(798, fg)}`);
}
function png(svg, target, size) {
  mkdirSync(dirname(target), { recursive: true });
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', target], { input: svg });
}
const full = icon(ink, paper);
const rounded = icon(ink, paper, 211);
const round = icon(ink, paper, 512);
const foreground = canvas(mark(555, paper)); // 108dp adaptive foreground, within the central 66dp safe zone.

for (const [name, svg] of [
  ['AppIcon-1024.png', full], ['AppIcon-1024-dark.png', full],
  ['AppIcon-1024-tinted.png', icon('#000000', '#ffffff')],
]) png(svg, join(ios, 'AppIcon.appiconset', name), 1024);

for (const [name, background] of [['splash.png', '#fcfcfb'], ['splash-dark.png', '#1f1f1d']]) {
  const badge = rounded.replace('<svg ', '<svg x="1156" y="1156" width="420" height="420" ');
  png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2732 2732"><rect width="2732" height="2732" fill="${background}"/>${badge}</svg>`,
    join(ios, 'Splash.imageset', name), 2732);
}

for (const [density, factor] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  const mipmap = join(android, 'mipmap-' + density);
  png(rounded, join(mipmap, 'ic_launcher.png'), 48 * factor);
  png(round, join(mipmap, 'ic_launcher_round.png'), 48 * factor);
  png(foreground, join(mipmap, 'ic_launcher_foreground.png'), 108 * factor);
  for (const mode of ['', '-night']) png(rounded, join(android, `drawable${mode}-${density}`, 'splash_icon.png'), 120 * factor);
}

// Android notification icons use only the alpha mask. Center the same two paths on their square viewport.
const [x, y, width, height] = view.split(/\s+/).map(Number);
const size = Math.max(width, height);
const dx = (size - width) / 2 - x, dy = (size - height) / 2 - y;
writeFileSync(join(android, 'drawable/ic_stat_ohabout.xml'), `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="24dp" android:height="24dp" android:viewportWidth="${size}" android:viewportHeight="${size}">
    <group android:translateX="${dx - 2}" android:translateY="${dy - 1}">
        <path android:fillColor="#FFFFFFFF" android:pathData="${first}"/>
    </group>
    <group android:translateX="${dx + 2}" android:translateY="${dy + 1}">
        <path android:fillColor="#FFFFFFFF" android:pathData="${second}"/>
    </group>
</vector>
`);
