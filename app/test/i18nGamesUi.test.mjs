// Mac 게임 화면: 영어로 그리면 영어 글이 나오고 한글이 남지 않으며, 한국어로 그리면 그대로다.
// i18nAiUi.test.mjs 와 같은 방식(esbuild 로 묶어 renderToStaticMarkup). 게임 이름·맵 이름 같은 core/games 문구는 4단계라 여기서는 영어 견본으로 둔다.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-i18n-games-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const src = (p) => new URL(`../src/${p}`, import.meta.url).pathname;
const entry = path.join(dir, 'entry.jsx');
fs.writeFileSync(entry, [
  `export { I18nProvider } from ${JSON.stringify(src('lib/i18n.jsx'))};`,
  `export { GameSetupDialog, GamePicker, GameTimer } from ${JSON.stringify(src('components/Game.jsx'))};`,
  `export { SecretBody, HostPicker } from ${JSON.stringify(src('components/SecretGames.jsx'))};`,
  `export { GameRecordBody } from ${JSON.stringify(src('components/GameRecord.jsx'))};`,
  `export { RefereePicker } from ${JSON.stringify(src('components/WordGames.jsx'))};`,
  `export { gameFoot, gamePreviewLine, setupDesc, setupModeHint, gameActions } from ${JSON.stringify(src('lib/games.js'))};`,
  `export { setLocale } from ${JSON.stringify(new URL('../core/i18n/index.mjs', import.meta.url).pathname)};`,
].join('\n'));
const out = path.join(dir, 'bundle.mjs');
await build({ entryPoints: [entry], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty', '.svg': 'dataurl', '.png': 'dataurl' } });
globalThis.window = globalThis.window || { room: {}, addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) };
const m = await import(pathToFileURL(out).href);
const React = (await import('react')).default;
const { renderToStaticMarkup } = await import('react-dom/server');

const draw = (locale, Comp, props = {}) => {
  m.setLocale(locale);
  try { return renderToStaticMarkup(React.createElement(m.I18nProvider, { locale }, React.createElement(Comp, props))); } finally { m.setLocale('ko'); }
};
// 사람이 쓴 글(이름)은 번역하지 않으므로 견본 이름은 영어. 게임 이름(core/games)은 4단계까지 한국어라 그 낱말은 걸러 본다.
const noHangul = (html, what) => assert.deepEqual(html.replace(/돌림판|주사위|제비뽑기|가위바위보|끝말잇기|초성 퀴즈|퀴즈|스무고개|라이어|마피아|오목|핀볼 경주|사다리/g, '').match(/.{0,30}[가-힣]+.{0,20}/g), null, what);

const members = [
  { userId: 1, name: 'Mina' },
  { userId: 2, name: 'Joon' },
];
const me = { id: 1, name: 'Mina' };
const base = { roomId: 7, members, me, onClose() {} };

test('게임 설정 창: 영어에는 한글이 없고 한국어는 그대로', () => {
  for (const type of ['wheel', 'lots', 'rps', 'dice']) {
    noHangul(draw('en', m.GameSetupDialog, { ...base, type }), `setup ${type} en`);
  }
  const en = draw('en', m.GameSetupDialog, { ...base, type: 'lots' });
  assert.match(en, /Prize names/);
  assert.match(en, /Post sign-up/);
  const ko = draw('ko', m.GameSetupDialog, { ...base, type: 'lots' });
  assert.match(ko, /당첨 이름/);
  assert.match(ko, /모집 올리기/);
  assert.match(draw('en', m.GameSetupDialog, { ...base, type: 'wheel' }), /Anyone can spin again/);
  assert.match(draw('ko', m.GameSetupDialog, { ...base, type: 'wheel' }), /누구나 다시 돌리기/);
});

test('게임 고르기 창', () => {
  const en = draw('en', m.GamePicker, { roomId: 7, dm: false, onPick() {}, onClose() {} });
  assert.match(en, /Choose a game to play together here/);
  assert.match(en, /Checking games in progress/);
  // 고르기 창의 게임 이름·묶음 이름(core/games)은 4단계에서 옮겨요.
  const ko = draw('ko', m.GamePicker, { roomId: 7, dm: false, onPick() {}, onClose() {} });
  assert.match(ko, /채널에서 함께 할 게임을 선택해요/);
  assert.match(ko, /<b>\/게임<\/b>을 쳐도 열려요/);
});

test('숨은 역할 카드(라이어·마피아)와 진행자 고르기', () => {
  const liar = { id: 5, roomId: 7, type: 'liar', status: 'open', phase: 'open', players: [{ userId: 1 }, { userId: 2 }], state: {}, createdBy: 1 };
  const nameOf = (id) => (id === 1 ? 'Mina' : 'Joon');
  const face = () => null;
  const common = { game: liar, nameOf, face, meId: 1, live: true, now: Date.now(), api: async () => ({}), toast() {} };
  const en = draw('en', m.SecretBody, common);
  assert.match(en, /Press \[Start\] once everyone has joined/);
  noHangul(en, 'liar open en');
  assert.match(draw('ko', m.SecretBody, common), /모이면 \[시작\]을 눌러요/);
  const run = { ...liar, status: 'running', phase: 'describe-1', state: { order: [1, 2], turn: 2, lines: [{ by: 1, text: 'round' }], round: 1, rounds: 2, category: 'any' } };
  const enRun = draw('en', m.SecretBody, { ...common, game: run });
  noHangul(enRun, 'liar running en');
  assert.match(enRun, /Joon · round 1/);
  const host = draw('en', m.HostPicker, { members, meId: 1, value: 'none', onChange() {} });
  assert.match(host, /No Host/);
  assert.match(draw('ko', m.HostPicker, { members, meId: 1, value: 'none', onChange() {} }), /진행자 없이/);
});
