import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { muteCandidates, mutedRooms } from '../core/notifyRooms.mjs';
import { readKoSource } from './koSource.mjs';

const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8');

test('알림 예외 목록은 알림을 끈 채널만, 이름 순', () => {
  const rooms = [
    { id: 1, title: '점심', joined: true, muted: true },
    { id: 2, title: '배포', joined: true, muted: true },
    { id: 3, title: '철수', joined: true, muted: true, dm: { userId: 9, name: '철수' } },
    { id: 4, title: '공지', joined: true, muted: false },
    { id: 5, title: '옛 채널', joined: true, muted: true, archived: true },
    { id: 6, title: '안 들어감', joined: false, muted: true },
  ];
  assert.deepEqual(mutedRooms(rooms).map((r) => r.id), [2, 1]); // 다이렉트 메시지는 뺌
  assert.deepEqual(mutedRooms(undefined), []);
});

test('예외로 더할 수 있는 대화는 알림을 안 끈 채널뿐', () => {
  const rooms = [
    { id: 1, title: '점심', joined: true, muted: true },
    { id: 2, title: '배포', joined: true },
    { id: 3, title: '철수', joined: true, dm: { userId: 9, name: '철수' } },
    { id: 4, title: '공지', joined: true },
  ];
  assert.deepEqual(muteCandidates(rooms).map((r) => r.id), [4, 2]);
});

test('시험 알림·글자 크기 줄은 메인·다리·설정 화면이 이어져 있다', () => {
  const main = read('electron/main.mjs');
  const pre = read('electron/preload.cjs');
  const ui = read('src/dialogs/Settings.jsx');
  assert.match(main, /handle\('notify:test'/);
  assert.match(main, /handle\('chatFont:step'/);
  assert.match(pre, /notifyTest: \(\) => call\('notify:test'\)/);
  assert.match(pre, /chatFontStep: \(command\) => call\('chatFont:step', command\)/);
  assert.match(ui, /시험 알림/);
  assert.match(ui, /채널별 알림 예외/);
  assert.match(ui, /title="글자 크기"/);
  assert.match(ui, /LookPreview/);
});

test('채널별 알림 예외 화면은 세 가지 방식(모든 글·멘션만·알림 끔)을 서버 mute 값으로 바꾼다', () => {
  const ui = read('src/dialogs/Settings.jsx');
  const app = read('src/App.jsx');
  assert.match(ui, /알림 끔<\/MenuItem>/);
  assert.match(ui, /run\(menu\.id, 'off'\)/);
  assert.match(app, /\{ mute, muted: mute !== 'on' \}\)/); // 옛 서버는 muted 만 저장
});
