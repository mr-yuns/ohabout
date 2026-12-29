// 승인된 이슈 묶음(2026-11-12)의 앱 쪽 확인(순수 함수). 서버 쪽은 server/test/batch1.test.js 에 있습니다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bytesOf } from '../src/lib/attachNotice.js';
import { aiFiles, roomFiles, soloFiles } from '../src/lib/fileSource.js';
import { splitConfirmTitle, updateAskText } from '../src/lib/confirmText.js';
import { latestGate } from '../src/lib/latest.js';
import { deliverNotify } from '../electron/notifyRules.mjs';
import { forgetMenuAnchor, rememberMenuAnchor, rememberOutside, takeOpener } from '../src/lib/focusReturn.js';
import { blockedAttachKind, blockedAttachNotice, executableKind } from '../electron/fileKinds.mjs';
import { bumpsRoom } from '../src/lib/roomItems.js';

test('#7 파일 고르기: 끌어다 놓은 것과 같게, 걸린 파일만 빼고 나머지는 붙이며 무엇이 왜 빠졌는지 알림', async () => {
  for (const source of [roomFiles(7), aiFiles(7), soloFiles('solo:claude:a')]) assert.equal(source.pick, undefined, '고르기 창도 끌어다 놓은 것과 같은 길');
  assert.equal(await bytesOf({ name: 'a.txt', arrayBuffer: async () => 'ok' }), 'ok');
  await assert.rejects(bytesOf({ name: '폴더', arrayBuffer: async () => { throw new Error('The requested file could not be read'); } }), { message: '폴더 파일을 읽을 수 없어 첨부하지 못했어요.' });
});

test('#10 업데이트 확인 창: 질문 한 줄. 내 AI 가 일하는 중이면 이 창을 건너뛰고 메인 프로세스가 하던 일과 고를 길을 보여 줌', () => {
  const ask = updateAskText({ version: '0.6.1', canInstall: true });
  assert.equal(ask, '0.6.1 버전으로 업데이트할까요?');
  assert.deepEqual(splitConfirmTitle(ask), { q: ask, sub: '' }); // 부가 설명 없이 질문만
  assert.match(updateAskText({ version: '0.6.1', canInstall: false, command: 'curl …' }), /^0\.6\.1 버전 설치 명령을 복사할까요\?\n터미널에 붙여 넣어 실행해 주세요\.\ncurl …$/);
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  assert.match(app, /onUpdate=\{\(\) => \(update\?\.moveNeeded \? moveApp\(\) : update\?\.canInstall && \[\.\.\.Object\.values\(activity\), \.\.\.Object\.values\(soloActivity\)\]\.some\(Boolean\) \? startUpdate\(true\) : setOverlay/); // 홈 세션이 일하는 중이어도 같음
});

test('#11 방 다시 읽기가 겹치면 마지막 요청의 응답만 반영하고, 마지막 요청이 실패하면 앞서 성공한 가장 최근 응답을 반영(방마다 따로)', () => {
  const gate = latestGate();
  // 느린 옛 응답은 버리고 마지막 요청의 응답만
  let a = gate.begin(7);
  let b = gate.begin(7);
  const other = gate.begin(8);
  assert.deepEqual(gate.done(7, b, 'B'), { value: 'B' });
  assert.equal(gate.done(7, a, 'A'), null);
  assert.deepEqual(gate.done(8, other, 'X'), { value: 'X' }); // 다른 방의 요청과는 상관없음
  // 앞 요청이 먼저 성공하고 마지막 요청이 실패 → 들고 있던 앞 응답을 반영
  a = gate.begin(7);
  b = gate.begin(7);
  assert.equal(gate.done(7, a, 'A2'), null);
  assert.deepEqual(gate.fail(7, b), { value: 'A2' });
  // 마지막 요청이 먼저 실패하고 앞 요청이 뒤늦게 성공 → 그 응답을 반영
  a = gate.begin(7);
  b = gate.begin(7);
  assert.equal(gate.fail(7, b), null);
  assert.deepEqual(gate.done(7, a, 'A3'), { value: 'A3' });
  // 셋이 겹침: 가운데가 성공, 마지막이 실패 → 가운데를 반영하고, 뒤늦게 온 첫 응답은 버림
  a = gate.begin(7);
  b = gate.begin(7);
  const c = gate.begin(7);
  assert.equal(gate.done(7, b, 'B4'), null);
  assert.deepEqual(gate.fail(7, c), { value: 'B4' });
  assert.equal(gate.done(7, a, 'A4'), null);
  // 모두 실패하면 반영할 것이 없음
  a = gate.begin(7);
  assert.equal(gate.fail(7, a), null);
});

test('#12 서버 알림: 글을 채우지 못하거나 한 단계가 실패해도 나머지 알림은 그대로 띄움', async () => {
  const raw = { type: 'notify', kind: 'mention', roomId: 1, messageId: 2 };
  const seen = [];
  // 화면에 넘기다 예외(닫힌 창) → macOS 알림은 그대로
  await deliverNotify(async (m) => ({ ...m, body: '불렀어요' }), raw, [() => { throw new Error('닫힌 창'); }, (m) => seen.push(['os', m.body])]);
  assert.deepEqual(seen, [['os', '불렀어요']]);
  // 글을 채우다 실패 → 받은 그대로 두 곳에 알림
  await deliverNotify(async () => { throw new Error('offline'); }, raw, [(m) => seen.push(['ui', m]), (m) => seen.push(['os2', m])]);
  assert.deepEqual(seen.slice(1), [['ui', raw], ['os2', raw]]);
  // 마지막 단계가 실패해도 처리되지 않은 오류로 새지 않음
  await assert.doesNotReject(deliverNotify(async (m) => m, raw, [() => { throw new Error('알림 생성 오류'); }]));
});

test('#78 대화상자를 닫으면 열었던 단추로: 메뉴 항목으로 열었으면 그 메뉴를 연 단추가 돌아갈 곳', () => {
  const body = { tag: 'body' };
  const more = { tag: '더 보기 단추' };
  const other = { tag: '다른 단추' };
  // 단추에서 바로 연 대화상자: 그 단추
  assert.equal(takeOpener(other, body), other);
  // 메뉴 항목으로 연 대화상자: 메뉴가 사라져 포커스가 body 에 있어도, 메뉴를 연 단추로
  rememberMenuAnchor(more);
  assert.equal(takeOpener(body, body), more);
  assert.equal(takeOpener(body, body), null); // 한 번 쓰면 버림
  // 메뉴를 닫은 뒤 사람이 다른 것을 눌렀으면 옛 단추로 보내지 않음
  rememberMenuAnchor(more);
  forgetMenuAnchor();
  assert.equal(takeOpener(body, body), null);
  // 포커스가 어딘가에 있으면 그곳이 먼저이고, 적어 둔 단추는 버림
  rememberMenuAnchor(more);
  assert.equal(takeOpener(other, body), other);
  assert.equal(takeOpener(body, body), null);
  // 대화상자 안의 칸이 뜨자마자 포커스를 가져간 경우: 안의 칸이 아니라, 메뉴를 연 단추나 포커스를 내준 바깥 요소로
  const inner = { tag: '대화상자 안 입력칸' };
  const inBox = (el) => el === inner;
  rememberMenuAnchor(more);
  assert.equal(takeOpener(inner, body, inBox), more);
  rememberOutside(other);
  assert.equal(takeOpener(inner, body, inBox), other);
  assert.equal(takeOpener(inner, body, inBox), null);
});

test('#87 실행 파일은 방 첨부로 붙일 수 없음(소스 코드와 문서는 붙일 수 있음)', () => {
  for (const n of ['setup.exe', 'run.sh', 'RUN.SH', 'a.bat', 'tool.command', 'App.app', 'x.pkg', 'disk.dmg', 'a.jar', 'a.png.sh', 'run.sh ', 'x\u202egnp.sh', 'a.ps1', 'a.msi']) assert.ok(blockedAttachKind(n), n);
  for (const n of ['a.png', '보고서.pdf', 'notes.txt', 'archive.zip', 'main.py', 'index.js', 'app.mjs', 'sh', 'run.sh.txt', '']) assert.equal(blockedAttachKind(n), '', n);
  assert.ok(executableKind('main.py')); // 저장할 때 묻는 종류에는 그대로 들어 있음
  assert.equal(blockedAttachNotice('배포.sh'), '배포.sh 파일은 실행 파일이라 첨부할 수 없어요.');
  assert.equal(blockedAttachNotice('메모.txt'), '');
});

test('#86 검토: 안내 줄(system)로는 방을 목록 위로 올리지 않음', () => {
  assert.equal(bumpsRoom('system'), false);
  for (const kind of ['chat', 'question', 'ai_draft', 'decision_request', 'decision']) assert.equal(bumpsRoom(kind), true);
});
