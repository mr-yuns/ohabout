// The app mark (an O whose last piece is an exclamation mark) and the colour choices people can pick in settings.
// Every app icon file, the in-app mark and the website mark come from the paths below: node app/scripts/app-icons.mjs, node mobile/scripts/icons.mjs.
// Drawn on a 1024 square that is the icon tile itself (no outer margin).

/** Painted in this order: bottom, left and top pieces of the ring, then the exclamation mark. */
export const MARK_PATHS = Object.freeze([
  'M488.3 851.2A340 340 0 0 1 216.7 680.5A101 101 0 0 0 376 603.7A164 164 0 0 0 500.6 675.6A88 88 0 0 1 488.3 851.2Z',
  'M192.5 628.3A340 340 0 0 1 245.1 301.3A101 101 0 0 0 376 420.3A164 164 0 0 0 357.9 568.1A88 88 0 0 1 192.5 628.3Z',
  'M284.5 259.3A340 340 0 0 1 595.9 182.5A101 101 0 0 0 540.5 350.5A164 164 0 0 0 402.3 390.1A88 88 0 0 1 284.5 259.3Z',
  'M650.3 201.4C709.9 232.9 758.5 281.8 788.9 339C819.3 396.1 831.5 461.2 824.8 522.9A61 61 0 0 1 702.9 518.7C699.7 480.8 685 445.3 662.5 417.9C640.1 390.5 610.2 371.3 578.7 362.2A88 88 0 0 1 650.3 201.4ZM603.7 703.6a72 72 0 1 0 144 0a72 72 0 1 0 -144 0Z',
]);

/** Tile behind the mark, top to bottom. */
export const ICON_TILE = Object.freeze({ light: ['#FFFFFF', '#F3F3F6'], dark: ['#2B2A2E', '#151417'] });

const icon = (id, light, dark = light) => Object.freeze({ id, light: Object.freeze(light), dark: Object.freeze(dark) });
/** Colours follow MARK_PATHS. Names people see: settings.appIcon.<id>. */
export const APP_ICONS = Object.freeze([
  icon('sea', ['#A9CDFF', '#4C8DFF', '#2450DB', '#FF6244']),
  icon('blue', ['#2F66F2', '#2F66F2', '#2F66F2', '#FF6244'], ['#3F78FF', '#3F78FF', '#3F78FF', '#FF6244']),
  icon('violet', ['#D0C2FF', '#8F6EF7', '#5A3BD8', '#FFB31A'], ['#D6CAFF', '#9D80FB', '#6F51EC', '#FFB31A']),
  icon('sunset', ['#FFC857', '#FF8A5B', '#F0608A', '#3D4EE6'], ['#FFC857', '#FF8A5B', '#F0608A', '#6474FF']),
  icon('candy', ['#37CFA6', '#35B4F7', '#3557F0', '#FF4F86']),
  icon('aurora', ['#3DD6B0', '#3D8BFF', '#7A55F5', '#FFBE2E']),
  icon('forest', ['#9EDFC6', '#1FA98C', '#0B6E63', '#FF6B4D'], ['#A9E6CF', '#2BBE9F', '#158A7C', '#FF6B4D']),
  icon('ink', ['#C4C4CE', '#77777F', '#26262C', '#FF5A3C'], ['#6C6C78', '#B0B0BC', '#F4F4F7', '#FF5A3C']),
]);
export const APP_ICON_IDS = Object.freeze(APP_ICONS.map((i) => i.id));
export const DEFAULT_APP_ICON = 'sea';
/** A saved or received choice; anything unknown is the default icon. */
export const cleanAppIcon = (id) => (APP_ICON_IDS.includes(id) ? id : DEFAULT_APP_ICON);
export const appIcon = (id) => APP_ICONS.find((i) => i.id === cleanAppIcon(id));

// ---------- SVG pieces for the icon scripts ----------
export const markSvg = (colors) => MARK_PATHS.map((d, i) => `<path fill="${typeof colors === 'string' ? colors : colors[i]}" d="${d}"/>`).join('');
/** The tile with its mark as SVG content on the 1024 square. radius 0 is for stores and systems that cut the corners themselves. */
export const tileSvg = (id, mode = 'light', radius = 0) => `<defs><linearGradient id="tile" x1="0" y1="0" x2="0" y2="1"><stop stop-color="${ICON_TILE[mode][0]}"/><stop offset="1" stop-color="${ICON_TILE[mode][1]}"/></linearGradient></defs><rect width="1024" height="1024" rx="${radius}" fill="url(#tile)"/>${markSvg(appIcon(id)[mode])}`;
