// 폰: 전체 화면 위에 연 시트·알림이 가려지지 않는지, 내 AI 입력칸이 보내지 못했을 때 쓴 글을 잃지 않는지 확인합니다.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8');
const zOf = (text, selector) => Number(new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{[^}]*z-index:\\s*(\\d+)`).exec(text)?.[1]);

test('구슬 경주·오목 전체 화면은 그 위에서 연 시트·알림보다 아래에 있다', () => {
  const app = read('mobile.css');
  const games = read('ui/games.css');
  const marble = zOf(read('ui/marble.css'), '.mfull');
  // 경주 화면의 [공정성]이 연 시트가 예전(1000)에는 경주 화면 뒤에 가려졌어요.
  assert.ok(marble < zOf(app, '.sheet-back'), `경주 화면 ${marble}`);
  assert.ok(marble < Number(/--toast-z: (\d+);/.exec(app)?.[1]), '알림 줄(@app/ui/toast.css 의 --toast-z)');
  assert.ok(zOf(games, '.omok-full') < zOf(app, '.sheet-back'));
});

test('내 AI 입력칸은 보내지 못하면 쓴 글과 그림을 되돌린다', () => {
  const src = read('ui/AiParts.jsx');
  const submit = src.slice(src.indexOf('const submit = async () => {'), src.indexOf('const stop = async () => {'));
  assert.match(submit, /const typed = text;/);
  assert.match(submit, /catch \(e\) \{[\s\S]*setText\(\(now\) => \(now \? now : typed\)\);[\s\S]*if \(img\) setImage\(/);
});
