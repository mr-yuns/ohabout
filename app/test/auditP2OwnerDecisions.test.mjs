// 전수 검사 P2 소유자 결정(Mac 화면): PH-023 기기 이름 바꾸기 · C-007 리뷰 [모두 지우기] 확인 · C-009 봇 기억 삭제 뒤 [되돌리기].
// MF-01(홈 '오늘 끝난 작업' 카드)은 homeBoard.test.mjs, 서버 API 는 server/test/mobile.test.js, 되살리기 규칙은 botMemoryMerge.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import { confirmAction } from '../src/lib/confirmText.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const ko = createI18n('ko').t;
const en = createI18n('en').t;

test('PH-023 설정 › 로그인한 기기: [이름 바꾸기]는 작은 창에서 서버로 바꾸고(이 기기 포함), 옛 서버면 까닭, 다른 기기에서 바꾸면 다시 읽음', () => {
  const src = read('src/dialogs/Settings.jsx');
  const group = src.slice(src.indexOf('function DeviceRename('), src.indexOf('function SelfHide('));
  assert.ok(group.length > 0);
  assert.doesNotMatch(group, /renameHint/, '알림만 띄우지 않아요');
  assert.match(group, /window\.room\.api\('PATCH', `\/api\/me\/devices\/\$\{d\.id\}`, \{ name: name\.trim\(\) \}\)/);
  assert.match(group, /e\?\.code === 'not_found' \? t\('account\.devices\.renameOldServer'\)/, '옛 서버(경로 없음)는 까닭을 알려요');
  assert.match(group, /maxLength=\{60\}/, '서버의 기기 이름 규칙과 같은 60자');
  assert.match(group, /<Modal lockOutside size="sm" title=\{t\('account\.devices\.renameTitle'\)\}/, '내 방식 이름 바꾸기와 같은 작은 창');
  assert.match(group, /m\?\.type === 'devices\.changed'/);
  // ⋯ 는 이 기기 줄에도 있고, 이 기기 줄의 메뉴에는 로그아웃이 없어요
  assert.doesNotMatch(group, /\{!d\.current && <button type="button" className="icon-btn"/);
  assert.match(group, /\{!menu\.d\.current && <MenuItem danger icon=\{<Icon\.Exit size=\{15\} \/>\}/);
  assert.match(group, /onDone=\{\(\) => \{ setRenaming\(null\); onToast\(t\('account\.devices\.renamed'\)\); load\(\); \}\}/);
  assert.equal(ko('account.devices.renameOldServer'), '서버가 새 버전으로 올라가면 기기 이름을 바꿀 수 있어요.');
  assert.equal(en('account.devices.renamed'), 'Device renamed.');
  assert.equal(ko('account.devices.renameHint'), 'account.devices.renameHint', '쓰지 않는 안내 문구는 사전에서 뺐어요');
  // 비우고 저장하면 자동 이름으로(서버가 label 을 비움), 그 안내 한 줄은 폰 시트와 같은 글
  assert.match(group, /const changed = name\.trim\(\) !== \(d\.device \|\| ''\);/);
  assert.match(group, /: <span className="hint">\{t\('account\.devices\.renameAutoHint'\)\}<\/span>\}/);
  assert.equal(ko('account.devices.renameAutoHint'), '비워 두고 저장하면 기기가 알려 주는 이름으로 돌아가요.');
  assert.equal(en('account.devices.renameAutoHint'), 'Leave it empty and save to go back to the name the device reports.');
});

test('C-007 리뷰 칸 [모두 지우기]: 바로 지우지 않고 확인 창(질문의 동사로 빨간 [삭제])', () => {
  const src = read('src/components/ReviewPane.jsx');
  assert.match(src, /<button type="button" className="btn sm text" onClick=\{\(\) => setAskClear\(true\)\}>\{t\('review\.tray\.clear'\)\}<\/button>/);
  assert.match(src, /<Confirm title=\{t\('review\.tray\.askClear', \{ n: comments\.length \}\)\} danger onClose/);
  assert.match(src, /onConfirm=\{\(\) => \{ setReviewComments\(scopeKey, \[\]\); setDraft\(null\); setAskClear\(false\); \}\}/);
  assert.equal(ko('review.tray.askClear', { n: 3 }), '쓴 의견 3개를 모두 삭제할까요?\n되돌릴 수 없어요.');
  assert.equal(confirmAction(ko('review.tray.askClear', { n: 3 })).label, ko('misc.confirm.delete'));
  assert.equal(en('review.tray.askClear', { n: 1 }), "Delete your comment?\nThis can't be undone.");
  assert.equal(en('review.tray.askClear', { n: 3 }), "Delete all 3 comments?\nThis can't be undone.");
});

test('C-009 봇 기억 삭제: 묻지 않고 지운 뒤 알림 줄에 [되돌리기], 누르면 지우기 전 줄을 그대로 다시 넣음', () => {
  const src = read('src/components/BotMemory.jsx');
  assert.match(src, /const gone = op === 'remove' \? \(state\?\.lines \|\| \[\]\)\.find\(\(l\) => l\.id === id\) : null;/);
  assert.match(src, /if \(gone\) onToast\?\.\(t\(r\.pending \? 'ai\.memory\.savedLocally' : 'ai\.memory\.erased'\), null, 'info', \{ label: t\('ai\.memory\.undo'\), run: \(\) => restore\(gone\) \}\);/);
  assert.match(src, /window\.room\.botMemoryEdit\(\{ roomId, op: 'restore', line \}\)/);
  const main = read('electron/main.mjs');
  assert.match(main, /\['add', 'edit', 'remove', 'restore'\]\.includes\(req\?\.op\)/);
  assert.match(main, /const line = op === 'restore' \? restoreInput\(req\.line\) : null;/);
  assert.equal(ko('ai.memory.erased'), '기억 한 줄을 삭제했어요.');
  assert.equal(en('ai.memory.undo'), 'Undo');
});
