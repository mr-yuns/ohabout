import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { avatarRow, focusTarget, guideSummary, jumpTargets, readFolds, recordSummary, writeFolds } from '../src/lib/infoPanel.js';
import { cardsForMe, checkLists } from '../src/lib/flow.js';

const memory = () => { const m = new Map(); return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m }; };

const shut = { guide: false, members: false, files: false, flow: false, activities: false, records: false };

test('방 정보: 접힘 기억은 방마다, 처음과 읽지 못할 때는 모두 접힘, 저장소가 없거나 실패해도 그대로', () => {
  const s = memory();
  assert.deepEqual(readFolds(s, 1), { ...shut });
  writeFolds(s, 1, { guide: true, members: false, records: true, extra: true });
  assert.deepEqual(readFolds(s, 1), { ...shut, guide: true, records: true });
  assert.deepEqual(readFolds(s, 2), { ...shut });
  s.setItem('infoOpen:3', '{깨진 값');
  assert.deepEqual(readFolds(s, 3), { ...shut });
  const broken = { getItem: () => { throw new Error('막힘'); }, setItem: () => { throw new Error('막힘'); } };
  assert.deepEqual(readFolds(broken, 1), { ...shut });
  assert.doesNotThrow(() => writeFolds(broken, 1, { guide: true }));
  assert.deepEqual(readFolds(null, 1), { ...shut });
});

test('방 정보: 접힌 구역의 요약(지침 첫 줄, 아바타 6명 + N, 산출물·판정 수)', () => {
  assert.equal(guideSummary('\n# 주문 취소 개선\n\n- 목표'), '주문 취소 개선');
  assert.equal(guideSummary('**굵게** 쓴 `첫 줄`'), '굵게 쓴 첫 줄');
  assert.equal(guideSummary(''), '');
  const people = Array.from({ length: 9 }, (_, i) => ({ userId: i + 1 }));
  assert.deepEqual([avatarRow(people).shown.length, avatarRow(people).more], [6, 3]);
  assert.deepEqual([avatarRow(people.slice(0, 2)).shown.length, avatarRow(people.slice(0, 2)).more], [2, 0]);
  assert.equal(recordSummary(2, 3), '자료 2 · 판정 3');
  assert.equal(recordSummary(0, 0), '없음');
});

test('방 정보: 들어온 곳에 맞는 구역과 바로 가기 줄', () => {
  assert.equal(focusTarget('flow', { feature: true, checks: 2 }), 'info-checks');
  assert.equal(focusTarget('flow', { feature: true, checks: 0 }), 'info-stages');
  assert.equal(focusTarget('stages', { feature: true, checks: 2 }), 'info-stages');
  assert.equal(focusTarget('flow', { feature: false, checks: 0 }), null); // 자유 논의 방·1:1 대화는 흐름 구역 없음
  assert.equal(focusTarget('guide', { feature: false, checks: 0 }), 'info-guide');
  assert.deepEqual(jumpTargets({ feature: true, checks: 1 }).map((x) => x[1]), ['확인할 것', '진행 단계', '구성원', '파일·링크', '기록']);
  assert.deepEqual(jumpTargets({ feature: true, checks: 0 }).map((x) => x[1]), ['진행 단계', '구성원', '파일·링크', '기록']);
  assert.deepEqual(jumpTargets({ feature: false, checks: 0 }).map((x) => x[1]), ['구성원', '파일·링크', '기록']);
  assert.equal(focusTarget('files', { feature: false, checks: 0 }), 'info-files'); // 채널 메뉴의 파일·링크
});

test('판정 종류는 현재 메시지 페이지 밖에서도 원 요청 종류를 우선하고 옛 응답은 기술 검토로 보완한다', () => {
  const info = readFileSync(new URL('../src/components/InfoPanel.jsx', import.meta.url), 'utf8');
  assert.match(info, /const kindOf = \(requestId\) => messages\.find\(\(m\) => m\.id === requestId\)\?\.meta\?\.decisionKind \|\| 'tech';/);
  assert.match(info, /outcomeLabel\(d\.decisionKind \|\| kindOf\(d\.requestId\), d\.outcome, d\.choice\)/);
});

test('내가 확인할 것: 지금 단계의 것과 지난 단계의 결과를 나누고, 수는 둘을 합함', () => {
  const room = { stage: 's2' };
  const flow = { plans: [{ id: 1 }], results: [{ id: 2, stageId: 's2' }, { id: 3, stageId: 's1' }], answers: [{ id: 4 }], assigned: [{ id: 5, stageId: 's2' }, { id: 6, stageId: 's1' }] };
  const c = checkLists(flow, room);
  assert.deepEqual([c.checks, c.total, c.pastResults.map((r) => r.id), c.assigned.map((a) => a.id)], [4, 5, [3], [5]]);
  assert.deepEqual(checkLists(null, room), { brief: null, plans: [], results: [], pastResults: [], answers: [], assigned: [], checks: 0, total: 0 });
  // 채널 이해 요약은 확인을 기다릴 때만 하나로 셈(확인한 뒤·요약 없는 기준 문서는 세지 않음)
  const summary = { goal: '주문 취소', scope: [], decided: [], open: [] };
  assert.equal(checkLists({ ...flow, brief: { id: 'b', confirm: 'wait', summary } }, room).checks, 5);
  assert.equal(checkLists({ ...flow, brief: { id: 'b', confirm: 'ok', summary } }, room).brief, null);
  assert.equal(checkLists({ ...flow, brief: { id: 'b', confirm: 'wait', summary: null } }, room).checks, 4);
});

test('오른쪽 창은 방 정보 하나: 진행 현황 창·서로 오가는 단추·rightView 기억이 없음', () => {
  const app = readFileSync(new URL('../src/App.jsx', import.meta.url), 'utf8');
  const info = readFileSync(new URL('../src/components/InfoPanel.jsx', import.meta.url), 'utf8');
  const flow = readFileSync(new URL('../src/components/FlowPanel.jsx', import.meta.url), 'utf8');
  assert.ok(!/rightView|<FlowPanel/.test(app));
  assert.ok(!/export default function FlowPanel/.test(flow));
  assert.ok(!/onShowFlow|진행 현황/.test(info));
  // 접는 구역의 제목은 단추(aria-expanded), 화살표 아이콘 14
  assert.match(info, /className="fold-btn" aria-expanded=\{open\}/);
  assert.match(info, /<Icon\.Chevron open=\{open\} size=\{14\} \/>/); // 접힘·펼침 꺾쇠는 한 아이콘을 돌려서 보여 줌
});

test('접힌 진행 단계 묶음의 수: 내가 정할 카드(다시 검토 결과·협의 초안·방향)를 세고, 도는 중이거나 바뀐 것이 없으면 세지 않아요', () => {
  assert.equal(cardsForMe(null), 0);
  assert.equal(cardsForMe({ review: { status: 'running', offer: {} } }), 0);
  assert.equal(cardsForMe({ review: { status: 'none' } }), 0);
  assert.equal(cardsForMe({ review: { status: 'ready', changes: [{}] }, consults: [{ status: 'draft' }, { status: 'sent' }] }), 2);
  assert.equal(cardsForMe({ review: { offer: {} } }), 1);
  assert.equal(cardsForMe({ direction: { draft: { rows: [] } } }), 1);
  assert.equal(cardsForMe({ direction: { draft: { rows: [], solo: true } } }), 0, '혼자인 채널의 초안은 요약 확인 카드가 맡아요');
  assert.equal(cardsForMe({}, { directionRows: 3 }), 1, '방향은 카드 하나라 하나로 세요');
});

test('방향을 제안·수정한 줄의 [보기]는 채널 정보의 방향 카드로 가요', () => {
  assert.equal(focusTarget('direction', { feature: true, checks: 3 }), 'info-direction');
  assert.equal(focusTarget('direction', { feature: false, checks: 0 }), null);
});

test('투표·게임은 끝까지 읽기 전에는 없다고 말하지 않음(아직 읽기 시작하지 않은 첫 장면도)', () => {
  const info = readFileSync(new URL('../src/components/InfoPanel.jsx', import.meta.url), 'utf8');
  assert.match(info, /loading \|\| !history \|\| history\.hasMore \? <LoadingText text=\{t\('room\.info\.collectionLoading'\)\} \/> : t\('room\.info\.collectionNone'\)/);
});

test('구성원이 많은 채널: 얼굴 줄의 "+1,229"가 한 글자씩 세로로 서지 않아요(얼굴을 하나 덜 그리고 줄을 바꾸지 않음)', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8');
  const row = (n, total) => { const r = avatarRow(Array.from({ length: n }, (_, i) => ({ userId: i + 1 })), 6, total); return [r.shown.length, r.more]; };
  assert.deepEqual([row(6), row(15), row(16), row(3, 3)], [[6, 0], [6, 9], [5, 11], [3, 0]]);
  assert.deepEqual(row(245, 1000), [5, 995], '명단을 일부만 받은 채널도 남은 수는 전체에서 세요(구성원 1,000 옆에 +240 이 아니라 +995)');
  assert.match(read('components/InfoPanel.jsx'), /<MemberFaces roomId=\{room\.id\} members=\{memberRows\} total=\{memberTotal\}/);
  assert.match(read('styles.css'), /^\.stack-more \{ flex: none;[^}]*white-space: nowrap; \}/m);
});
