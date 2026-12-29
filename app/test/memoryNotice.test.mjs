// 작업 기억 안내의 [확인]: 화면이 기억을 연 때의 지문을 함께 보내요(그 뒤로 또 바뀐 줄까지 확인한 것이 되지 않게). 폰은 mobile/test/memory-notice.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadMac, mac } from './support/macScreen.mjs';
import { workspaceNoticeOf } from '../core/flowStart.mjs';
import { i18nFor } from '../core/i18n/index.mjs';

const UI = await loadMac({ WorkspaceNotes: 'src/components/WorkspaceParts.jsx#WorkspaceNotes' });

test('Mac: 연 때의 지문을 보내고, 그사이 또 바뀌었으면 줄이 남아 그렇다고 말해요', async (t) => {
  const sent = [];
  let ws = { has: true, memoryTaint: 'members', memoryMark: 'm1' };
  let next = null;
  const ui = await mac(t, UI, { room: { wsMemoryOk: async (...a) => { sent.push(a); return next; } } });
  const show = () => ui.open(UI.WorkspaceNotes, { ws, roomId: 7, onChanged: (w) => { ws = w; } });
  await show();
  next = { has: true, memoryTaint: 'members', memoryMark: 'm2', memoryAgain: true };
  await ui.press('확인');
  await show();
  assert.match(ui.text(), /확인하는 사이 작업 기억이 또 바뀌었어요/);
  assert.ok(ui.button('파일 보기') && ui.button('확인'), '다시 보고 누를 수 있음');
  await new Promise((r) => setTimeout(r, 450)); // 처리 중 표시의 최소 시간
  await show();
  next = { has: true };
  await ui.press('확인');
  await show();
  assert.equal(ui.text(), '');
  assert.deepEqual(sent, [[7, 'm1'], [7, 'm2']]);
});

test('안내 글: 또 바뀌었다는 말은 표시가 있을 때만, ko·en 모두', () => {
  for (const [lang, again] of [['ko', '확인하는 사이 작업 기억이 또 바뀌었어요'], ['en', 'Work memory changed again while you were checking']]) {
    const { t } = i18nFor(lang);
    assert.equal(workspaceNoticeOf({ memoryTaint: 'members', memoryAgain: true }, t).short, again);
    assert.notEqual(workspaceNoticeOf({ memoryTaint: 'members' }, t).short, again);
    assert.equal(workspaceNoticeOf({ memoryAgain: true }, t), null);
  }
});
