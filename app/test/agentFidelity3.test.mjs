import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AGENT_NARROW } from '../src/lib/layout.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('좁은 창: 목록 칸을 펼친 채로는 본문이 640보다 좁아지는 창에서 목록을 접어 두고 겹쳐 열어요', () => {
  assert.equal(AGENT_NARROW, 640);
  const app = read('../src/App.jsx');
  assert.match(app, /winW - RAIL_W - sideColW < AGENT_NARROW/);
  assert.match(app, /slotNarrow=\{agentNarrow\}/);
  const home = read('../src/components/Home.jsx');
  assert.match(home, /const narrow = inSlot \? !!slotNarrow : narrowSelf;/);
  assert.match(home, /else if \(!wasNarrow\.current && narrow\) setListOpenState\(false\)/);
});

test('서비스 봇 Codex 저장소 설정 확인: 전용 창, 늘 묻고 기억하지 않음(체크·계속 승인 없음, 답은 once/deny)', () => {
  const dlg = read('../src/dialogs/ApprovalDialog.jsx');
  const body = dlg.slice(dlg.indexOf('function SvcCodexConfigApproval'), dlg.indexOf('export default function ApprovalDialog'));
  assert.match(dlg, /req\.kind === 'svcCodexConfig'\) return <SvcCodexConfigApproval/);
  assert.match(body, /onAnswer\('once'\)/);
  assert.match(body, /onAnswer\('deny'\)/);
  assert.doesNotMatch(body, /RememberChoice|rule:|'room'/);
  assert.match(body, /항상 묻기 · 다시 묻지 않기는 없어요/);
});
