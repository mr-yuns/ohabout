// 새 기기 로그인 요청을 쓰던 기기에 바로 알리기(QA MR-09·PA7-29): 언제 다시 묻는지, 어떤 알림을 띄우는지, 언제 창으로 묻는지(소유자 결정 61번).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { asksChanged, nextAskCheck } from '../src/lib/useDeviceAsks.js';
import { shouldNotify } from '../electron/notifyRules.mjs';
import { NOTIFY_TITLE } from '../electron/notifyTitle.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('요청이 생기고·승인되고·거절되고·끝나면 다시 묻고, 승인한 기기만 아는 소식과 다른 소식에는 묻지 않음', () => {
  for (const state of ['waiting', 'approved', 'rejected', 'gone']) assert.equal(asksChanged({ type: 'key.replacement', state }), true, state);
  assert.equal(asksChanged({ type: 'key.replacement', state: 'carry_stale' }), false);
  assert.equal(asksChanged({ type: 'notify' }), false);
  assert.equal(asksChanged(null), false);
});

test('요청이 끝나는 시각이 지나면 다시 물어 내리고, 이 기기의 시계가 틀리거나 시각이 없어도 15초보다 자주 묻지 않음', () => {
  const at = (ms) => new Date(ms).toISOString();
  assert.equal(nextAskCheck([{ expiresAt: at(600e3) }, { expiresAt: at(100e3) }], 0), 101e3);
  assert.equal(nextAskCheck([{ expiresAt: at(0) }], 1e9), 15e3);
  assert.equal(nextAskCheck([{ expiresAt: 'x' }], 0), 15e3);
});

test('macOS 알림: 알림 받는 시간 밖이어도 띄우고, 알림을 끄거나 방해 금지면 띄우지 않음', () => {
  const m = { kind: 'device_request' };
  assert.equal(NOTIFY_TITLE.device_request(m), '새 기기에서 로그인하려고 해요.');
  const night = { notifyHours: { mode: 'daily', start: '09:00', end: '18:00' } };
  const now = new Date(2026, 11, 22, 23, 0);
  assert.equal(shouldNotify(m, night, { now }), true);
  assert.equal(shouldNotify({ kind: 'mention' }, night, { now }), false);
  assert.equal(shouldNotify(m, { ...night, dnd: true }, { now }), false);
  assert.equal(shouldNotify(m, { notifications: false }, { now }), false);
});

test('두 앱 모두 새 요청이 오면 창·시트로 묻고, 글을 쓰는 중이거나 다른 창이 열려 있으면 띠·알림 줄과 배지로만 알려요', () => {
  const mac = read('../src/App.jsx');
  const phone = read('../../mobile/src/ui/MobileApp.jsx');
  assert.match(mac, /if \(msg\.type === 'key\.replacement'\) return onDeviceServer\(msg\);/);
  assert.match(mac, /onNew: \(ask\) => \{ window\.room\.keyReplacementShow\(ask\.requestId, true\)/, '저절로 여는 것은 치던 글쇠가 답이 되지 않게 조용해진 뒤에(useDeviceAsk)');
  assert.match(mac, /className="approval-strip" onClick=\{openDeviceAsk\}/);
  assert.match(mac, /if \(cmd === 'newDevice'\) openDeviceAsk\(\);/);
  assert.match(mac, /\{!config\.windowRoomId && <NewDeviceDialog /, '따로 뗀 창에는 띄우지 않아요');
  assert.match(phone, /onNew: \(ask\) => \{ room\.deviceAsk\.show\(ask\.requestId, \{ auto: true \}\)\.catch\(deviceLine\); \}/);
  assert.match(phone, /<NewDeviceSheet room=\{room\} toast=\{toast\} onHeld=\{deviceLine\} \/>/);
  assert.match(phone, /if \(r\.to === 'device'\) \{ showDevice\(\); return undefined; \}/);
  assert.match(read('../electron/main.mjs'), /raw\.state === 'waiting' && !raw\.quiet && vault\.me && !\(win && !win\.isDestroyed\(\) && win\.isFocused\(\)\)\) notify\(\{ kind: 'device_request'/);
});

test('짧은 사이에 되풀이된 요청(quiet)은 목록만 바꾸고 창을 다시 띄우지 않아요', () => {
  const hook = read('../src/lib/useDeviceAsks.js');
  assert.match(hook, /if \(asksChanged\(msg\)\) void load\(!!msg\.quiet\);/);
  assert.match(hook, /if \(fresh && quiet !== true\) live\.current\.onNew\?\.\(fresh\);/);
});
