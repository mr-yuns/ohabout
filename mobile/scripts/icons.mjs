// Draws every phone icon from app/core/appIcon.mjs: the iOS and Android app icons in all colour choices, splash screens and the Android status icon.
// Run from any directory with node mobile/scripts/icons.mjs (requires rsvg-convert).
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APP_ICONS, DEFAULT_APP_ICON, MARK_PATHS, markSvg, tileSvg } from '../../app/core/appIcon.mjs';

const ios = fileURLToPath(new URL('../ios/App/App/Assets.xcassets/', import.meta.url));
const android = fileURLToPath(new URL('../android/app/src/main/res/', import.meta.url));
const canvas = (inner) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024">${inner}</svg>`;
function write(target, text) { mkdirSync(dirname(target), { recursive: true }); writeFileSync(target, text); }
function png(svg, target, size) {
  mkdirSync(dirname(target), { recursive: true });
  execFileSync('rsvg-convert', ['-w', String(size), '-h', String(size), '-o', target], { input: svg });
}

// ---------- iOS: one icon set per choice, each with light, dark and tinted looks ----------
// The tinted look is a grey picture the system colours, so the ring is slightly dimmer than the exclamation mark.
const tinted = canvas(`<rect width="1024" height="1024" fill="#000000"/>${markSvg(['#8C8C8C', '#ADADAD', '#CFCFCF', '#FFFFFF'])}`);
const look = (value) => ({ appearances: [{ appearance: 'luminosity', value }] });
for (const { id } of APP_ICONS) {
  const name = id === DEFAULT_APP_ICON ? 'AppIcon' : `AppIcon-${id}`;
  const dir = join(ios, `${name}.appiconset`);
  const file = (suffix) => `${name}-1024${suffix}.png`;
  png(canvas(tileSvg(id)), join(dir, file('')), 1024);
  png(canvas(tileSvg(id, 'dark')), join(dir, file('-dark')), 1024);
  png(tinted, join(dir, file('-tinted')), 1024);
  const image = (suffix, more = {}) => ({ ...more, filename: file(suffix), idiom: 'universal', platform: 'ios', size: '1024x1024' });
  write(join(dir, 'Contents.json'), `${JSON.stringify({ images: [image(''), image('-dark', look('dark')), image('-tinted', look('tinted'))], info: { author: 'xcode', version: 1 } }, null, 2)}\n`);
}

const badge = (mode) => canvas(`${tileSvg(DEFAULT_APP_ICON, mode, 230)}<rect x="4" y="4" width="1016" height="1016" rx="226" fill="none" stroke="${mode === 'dark' ? '#4A494F' : '#DCDDE3'}" stroke-width="8"/>`);
for (const [name, background, mode] of [['splash.png', '#fcfcfb', 'light'], ['splash-dark.png', '#1f1f1d', 'dark']]) {
  png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2732 2732"><rect width="2732" height="2732" fill="${background}"/>${badge(mode).replace('<svg ', '<svg x="1156" y="1156" width="420" height="420" ')}</svg>`,
    join(ios, 'Splash.imageset', name), 2732);
}

// ---------- Android ----------
const vector = (size, view, inner) => `<?xml version="1.0" encoding="utf-8"?>
<vector xmlns:android="http://schemas.android.com/apk/res/android"
    android:width="${size}dp" android:height="${size}dp" android:viewportWidth="${view}" android:viewportHeight="${view}">
${inner}
</vector>
`;
const vectorPaths = (colors, pad) => `    <group android:translateX="${pad}" android:translateY="${pad}">
${MARK_PATHS.map((d, i) => `        <path android:fillColor="${colors[i]}" android:pathData="${d}"/>`).join('\n')}
    </group>`;
const white = ['#FFFFFFFF', '#FFFFFFFF', '#FFFFFFFF', '#FFFFFFFF'];
// Adaptive icons are 108dp with a safe circle of 66dp in the middle; the mark is 704 of 1024 wide, so a 1280 canvas keeps it inside.
const ADAPTIVE = 1280, ADAPTIVE_PAD = (ADAPTIVE - 1024) / 2;
write(join(android, 'drawable/ic_launcher_mono.xml'), vector(108, ADAPTIVE, vectorPaths(white, ADAPTIVE_PAD)));
for (const { id, light } of APP_ICONS) {
  const suffix = id === DEFAULT_APP_ICON ? '' : `_${id}`;
  write(join(android, `drawable/ic_launcher_fore${suffix}.xml`), vector(108, ADAPTIVE, vectorPaths(light, ADAPTIVE_PAD)));
  const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@drawable/ic_launcher_background"/>
    <foreground android:drawable="@drawable/ic_launcher_fore${suffix}"/>
    <monochrome android:drawable="@drawable/ic_launcher_mono"/>
</adaptive-icon>
`;
  const rounded = canvas(tileSvg(id, 'light', 211)), round = canvas(tileSvg(id, 'light', 512));
  for (const [name, svg] of [[`ic_launcher${suffix}`, rounded], [`ic_launcher${suffix}_round`, round]]) {
    write(join(android, `mipmap-anydpi-v26/${name}.xml`), adaptive);
    // Android 7 has no adaptive icons. The default icon keeps every density; the other choices scale one picture down.
    for (const [density, factor] of Object.entries(suffix ? { xxxhdpi: 4 } : { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) png(svg, join(android, `mipmap-${density}`, `${name}.png`), 48 * factor);
  }
}
for (const [density, factor] of Object.entries({ mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 })) {
  png(badge('light'), join(android, `drawable-${density}`, 'splash_icon.png'), 120 * factor);
  png(badge('dark'), join(android, `drawable-night-${density}`, 'splash_icon.png'), 120 * factor);
}
// Notification icons use only the alpha mask: the mark alone, filling the square.
write(join(android, 'drawable/ic_stat_ohabout.xml'), vector(24, 720, vectorPaths(white, -152)));
