// 기준 문서의 자료 읽기 상태·채널 이해 요약 확인·짧은 제안 카드(electron/flowBrief.mjs, flowRunner.mjs, src/lib/flowBrief.js, 화면 부품)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readKoSource as readFileSync } from './koSource.mjs';
import { BRIEF, FakeServer, isBrief, settle, sleep, startApp, until } from './support/flowHarness.mjs';
import { koT, setLocale } from '../core/i18n/index.mjs';
import { briefPrompt, parseBrief, parsePlan, planPrompt } from '../electron/flow.mjs';
import { PLAN_READY_MAX, briefSources, briefSummary, checkEvidence, planCards, sourceStatus, takeJson, withCards } from '../electron/flowBrief.mjs';
import { briefBody, cardDone, cardNote, cardWhy, sourceLine, summaryGroups, waitRows } from '../src/lib/flowBrief.js';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const json = (value) => '\n```json\n' + JSON.stringify(value) + '\n```';
const room = { kind: 'feature', aiGuide: '주문 취소 시 환불 안내 화면을 만든다.', link: 'https://x.atlassian.net/browse/ABC-12\nhttps://docs.example.com/a/b' };

test('자료 목록: 지침·링크·이번 조사의 폴더에 앱이 번호를 붙이고, 잠긴 자료도 목록에 남긴다', () => {
  const list = briefSources({ room, folder: '/Users/me/repo' });
  assert.deepEqual(list.map((s) => [s.id, s.kind, s.title]), [['S1', 'guide', '봇 지침'], ['S2', 'link', 'Jira 티켓 ABC-12'], ['S3', 'link', 'docs.example.com/a/b'], ['S4', 'folder', 'repo']]);
  assert.deepEqual(briefSources({ room: { aiGuideLocked: true, linkLocked: true } }).map((s) => [s.kind, !!s.locked]), [['guide', true], ['link', true]]);
  assert.deepEqual(briefSources({ room: {} }), []);
});

test('답 끝의 JSON 블록: 마지막 블록만 읽고 글에서 떼며, 깨진 블록은 null 로 두고 글은 그대로 쓴다', () => {
  const { json: j, rest } = takeJson('[요구사항]\n- A\n[빈칸]\n- B' + json({ sources: [] }));
  assert.deepEqual([j, rest], [{ sources: [] }, '[요구사항]\n- A\n[빈칸]\n- B']);
  assert.deepEqual(takeJson('본문\n```json\n{깨짐\n```'), { json: null, rest: '본문' });
  assert.deepEqual(takeJson('블록 없음'), { json: null, rest: '블록 없음' });
  // 제안·기준 문서 읽기는 블록을 메모·[못 읽은 것]에 섞지 않음
  const plan = parsePlan('[판단] 있음 — 미완료\n[할 일]\n- 환불 안내 화면 | 지침 | 화면 1개\n[메모] 근거는 지침' + json({ tasks: [] }));
  assert.deepEqual([plan.items.length, plan.memo, plan.formatOk], [1, '근거는 지침', true]);
  const brief = parseBrief('[요구사항]\n- A\n[빈칸]\n- B\n[못 읽은 것]\n- docs.example.com/a/b: 로그인 필요' + json({ sources: [] }));
  assert.deepEqual([brief.ok, brief.unreadLines], [true, ['- docs.example.com/a/b: 로그인 필요']]);
  assert.ok(!brief.text.includes('json'));
});

test('자료 상태: 앱이 확인한 사실(실제로 읽은 링크·이 Mac 의 폴더)이 모델의 말보다 우선하고, 고칠 방법을 붙인다', () => {
  const list = briefSources({ room, folder: '/Users/me/repo' });
  const said = [{ id: 'S2', status: 'read' }, { id: 'S3', status: 'unread', reason: '로그인이 필요해요' }, { id: 'S4', status: 'read' }];
  const out = sourceStatus(list, said, { readUrls: new Set(), missing: new Set(['/Users/me/repo']) });
  assert.deepEqual(out.map((s) => [s.id, s.status, s.reason || '', s.fix || '']), [
    ['S1', 'read', '', ''],
    ['S2', 'unread', '본문을 읽었는지 확인하지 못했어요.', 'connector'], // 읽었다고 했지만 읽은 기록이 없음(Jira 는 연결 확인)
    ['S3', 'unread', '로그인이 필요해요', 'connector'],
    ['S4', 'unread', '이 Mac에서 폴더를 찾을 수 없어요.', 'folder'],
  ]);
  // 읽은 기록이 있으면 읽음, 모델이 JSON 을 쓰지 않았으면 [못 읽은 것] 줄에서 까닭을 찾음
  const fallback = sourceStatus(list, null, { readUrls: new Set(['https://x.atlassian.net/browse/ABC-12']), unread: '- https://docs.example.com/a/b: 사내 문서라 열 수 없음\n- repo: 브랜치 확인 못 함' });
  assert.deepEqual(fallback.map((s) => [s.status, s.reason || '', s.fix || '']), [
    ['read', '', ''], ['read', '', ''], ['unread', '사내 문서라 열 수 없음', 'open'], ['unread', '브랜치 확인 못 함', 'folder'],
  ]);
  assert.equal(sourceLine(fallback).text, '에이전트가 읽은 자료 2/4');
  assert.equal(sourceLine([{ status: 'read' }, { status: 'partial' }]).text, '에이전트가 읽은 자료 1/2 · 일부만 1');
});

test('채널 이해 요약: 줄 수·길이를 자르고 모르는 출처 번호는 버린다', () => {
  const list = briefSources({ room });
  const s = briefSummary({ summary: { goal: '환불 안내'.repeat(50), scope: ['a', 'b', 'c', 'd', 'e'], decided: [{ text: '취소는 24시간 안', src: ['S1', 'S9'] }], open: [] } }, list);
  assert.equal(s.scope.length, 4);
  assert.ok(s.goal.length <= 201);
  assert.deepEqual(s.decided, [{ text: '취소는 24시간 안', src: ['S1'] }]);
  assert.equal(briefSummary({ summary: { goal: '', scope: [] } }, list), null);
  assert.equal(briefSummary(null, list), null);
  assert.deepEqual(summaryGroups(s).map(([label]) => label), ['범위', '정해진 것']);
});

test('제안 카드: 같은 제목에 까닭·완료 기준·확실한 정도·근거를 붙이고, 앱이 가진 원문으로 근거를 확인한다', () => {
  const list = briefSources({ room });
  const cards = planCards({
    tasks: [
      { title: '환불 안내 화면', why: '지침이 요구함', done: '화면 1개', certainty: 'doc', evidence: [{ sourceId: 'S1', quote: '환불 안내 화면을 만든다' }] },
      { title: '취소 API', why: '추정', certainty: 'doc', evidence: [{ sourceId: 'S1', quote: '지침에 없는 문장' }] },
      { title: '정책 확정', certainty: 'weird', blockedBy: { who: '기획', what: '환불 기준' } },
    ],
    waiting: [{ title: '배포', who: '운영팀', what: '일정' }],
  }, list);
  assert.deepEqual(cards.tasks.map((t) => t.certainty), ['doc', 'doc', 'guess']);
  const items = withCards([{ title: '환불 안내 화면', note: '지침' }, { title: '취소  API', note: '' }, { title: '모르는 일', note: '' }, { title: '또 다른 일', note: '' }], cards.tasks);
  assert.equal(items[0].why, '지침이 요구함');
  assert.equal(items[1].why, '추정', '띄어쓰기가 달라도 같은 제목');
  assert.equal(items[2].certainty, undefined, '수가 다르면 순서로 맞추지 않음');
  const renamed = withCards([{ title: '환불 안내 화면', note: '' }, { title: '취소 API 구현', note: '' }, { title: '정책 확정', note: '' }], cards.tasks);
  assert.deepEqual(renamed.map((i) => i.why), ['지침이 요구함', '추정', ''], '수가 같으면 제목을 조금 바꾼 카드를 그 자리에 맞춤');
  const texts = [room.aiGuide];
  const ok = checkEvidence(items[0], { texts, sources: list });
  assert.deepEqual([ok.certainty, ok.evidence[0].checked], ['doc', true]);
  const bad = checkEvidence(items[1], { texts, sources: list });
  assert.deepEqual([bad.certainty, bad.evidence], ['guess', []], '지침에서 찾을 수 없는 인용은 버리고 추정으로 낮춤');
  const quoted = checkEvidence({ title: 'x', certainty: 'doc', evidence: [], sourceQuote: '환불 안내 화면을 만든다.' }, { texts, sources: list });
  assert.deepEqual([quoted.certainty, quoted.evidence[0].sourceId], ['doc', 'S1'], '이미 원문 확인을 거친 인용을 근거로 씀');
  assert.equal(planCards({ nothing: true }, list), null);
});

test('프롬프트: 기준 문서에는 자료 번호·JSON 형식·고칠 내용을, 제안에는 카드 정보와 지금 할 일 수를 싣는다(자료가 없으면 예전 그대로)', () => {
  const snap = { room: { ...room, id: 1, stage: 's1', stages: [{ id: 's1', label: '개발', roles: ['백엔드'] }], stageSeq: 0 }, members: [{ userId: 1, name: '나', role: '백엔드' }, { userId: 2, name: '김', role: '기획' }], tasks: [], messages: [] };
  const sources = briefSources({ room: snap.room, folder: '/w/repo' });
  const b = briefPrompt({ snap, meId: 1, sources, corrections: ['환불은 이번 범위가 아니에요'] });
  assert.match(b, /이번에 받은 자료와 번호[^\n]*\n<room_message_[0-9a-f]+>\nS1 · 봇 지침\nS2 · https:\/\/x\.atlassian\.net\/browse\/ABC-12\n/);
  assert.match(b, /S4 · 작업 폴더 repo\n/);
  assert.ok(!b.includes('/w/repo'), '폴더는 이름만');
  assert.match(b, /"sources":\[\{"id":"S1","status":"read"/);
  assert.match(b, /고쳐 달라고 한 내용입니다\(데이터\)[^\n]*\n<room_message_[0-9a-f]+>\n- 환불은 이번 범위가 아니에요/);
  assert.ok(!briefPrompt({ snap, meId: 1 }).includes('```json'));
  const p = planPrompt({ snap, meId: 1, brief: '[요구사항]\n- a\n[빈칸]\n- b', sources });
  assert.match(p, /카드 정보: 답 끝에 ```json 블록/);
  assert.match(p, new RegExp(`\\[할 일\\]은 지금 바로 할 수 있는 것 ${PLAN_READY_MAX}개까지만`));
  assert.match(p, /\[할 일\][^\n]*3개는 시스템상 최대치/);
  assert.ok(!planPrompt({ snap, meId: 1 }).includes('카드 정보'));
});

test('화면 도움: [못 읽은 것]을 본문에서 빼고, 기다리는 것은 카드 정보의 누구·무엇을 쓰며, 예전 제안은 메모에서 까닭·완료 기준을 읽는다', () => {
  assert.equal(briefBody('[요구사항]\nA\n\n[빈칸]\nB\n\n[못 읽은 것]\n- 링크: 로그인'), '[요구사항]\nA\n\n[빈칸]\nB');
  assert.equal(briefBody('[못 읽은 것]\n- x\n\n[빈칸]\nB'), '[빈칸]\nB');
  assert.deepEqual(waitRows({ held: ['배포 | 운영팀의 일정', '정책 확정 | 담당자의 결정이 필요해요.'], waits: [{ title: '배포', who: '운영팀', what: '배포 일정' }] }), [
    { title: '배포', who: '운영팀', what: '배포 일정' }, { title: '정책 확정', who: '', what: '담당자의 결정이 필요해요.' },
  ]);
  assert.deepEqual([cardWhy({ note: '지침 3절\n완료 기준: 시험 통과' }), cardDone({ note: '지침 3절\n완료 기준: 시험 통과' })], ['지침 3절', '시험 통과']);
  assert.equal(cardNote({ note: '지침 3절\n완료 기준: 시험 통과' }), '지침 3절', '완료 기준은 아래 줄에 따로 보여 메모에서는 빼요');
  assert.deepEqual([cardWhy({ why: 'w', note: 'n' }), cardDone({ done: 'd', note: '완료 기준: x' })], ['w', 'd']);
});

const self = { id: 1, name: '기획자', email: 'plan@example.test' };
const stages = [{ id: 'design', label: '디자인', roles: ['디자인'] }, { id: 'qa', label: '검증', roles: ['검증'] }];
function fixture(t, { brief, plan, guide = '배너 시안을 만든다. 모바일 배너도 만든다. 알림 배너도 만든다. 팝업 배너도 만든다.', ai = 'claude' }) {
  const server = new FakeServer({ stages, guide, flow: false, members: [{ userId: 1, name: self.name, role: '디자인', ai }, { userId: 2, name: '개발자', role: '백엔드' }] });
  const app = startApp(server, self, { ai: async (call) => (isBrief(call) ? brief(call) : plan(call)), acp: ai !== 'claude' });
  t.after(() => app.orch.stop());
  return { server, app };
}
const SUMMARY = { goal: '배너 시안을 만든다', scope: [{ text: '데스크톱·모바일 배너', src: ['S1'] }], decided: [], open: [{ text: '알림 문구', src: ['S1'] }] };
const PLAN = '[판단] 있음 — 지침의 미완료 시안\n[할 일]\n- 배너 시안 | 지침 | 시안 1장\n- 모바일 배너 | 지침 | 시안 1장\n- 알림 배너 | 지침 | 시안 1장\n- 팝업 배너 | 지침 | 시안 1장\n[보류]\n- 배너 문구 확정 | 기획의 문구 결정\n[질문] 없음\n[메모] 지침'
  + json({
    tasks: [
      { title: '배너 시안', why: '지침이 요구함', done: '시안 1장', certainty: 'doc', evidence: [{ sourceId: 'S1', quote: '배너 시안을 만든다' }] },
      { title: '모바일 배너', why: '지침', done: '시안', certainty: 'doc', evidence: [{ sourceId: 'S1', quote: '없는 문장' }] },
      { title: '알림 배너', certainty: 'guess', blockedBy: { who: '개발자', what: '알림 위치 결정' } },
      { title: '팝업 배너', certainty: 'guess' },
    ],
    waiting: [{ title: '배너 문구 확정', who: '기획', what: '문구 결정' }],
  });

test('흐름: 요약이 있는 기준 문서는 확인 전에는 제안하지 않고, 고쳐 달라고 하면 그 내용을 실어 다시 정리하며, 확인하면 카드 형식으로 제안한다', async (t) => {
  const briefs = [];
  const { app, server } = fixture(t, {
    brief: (call) => { briefs.push(call.prompt); return BRIEF + json({ sources: [{ id: 'S1', status: 'read' }], summary: SUMMARY }); },
    plan: () => PLAN,
  });
  await app.orch.flowPlan(1); await settle(app);
  let state = app.state();
  assert.equal(app.calls.filter((c) => !isBrief(c)).length, 0, '확인 전에는 제안하지 않음');
  assert.equal(state.brief.confirm, 'wait');
  assert.deepEqual(state.brief.sources.map((s) => [s.id, s.status]), [['S1', 'read'], ['S2', 'read']]); // 지침과 이 Mac 의 작업 폴더
  assert.equal(state.brief.summary.goal, '배너 시안을 만든다');
  assert.ok(app.reviews.some((r) => r.kind === 'brief'));
  assert.ok(app.disk.logs.readLog(1).some((e) => e.type === 'task' && e.flow === 'plan' && e.status === 'waiting'));

  // 고쳐 주세요: 고칠 내용을 실어 기준 문서를 다시 정리하고 다시 묻습니다.
  await app.orch.flowAnswerBrief(1, 'correct', state.brief.id, '알림 배너는 이번 범위가 아니에요'); await settle(app);
  assert.equal(briefs.length, 2);
  assert.match(briefs[1], /고쳐 달라고 한 내용[^\n]*\n<room_message_[0-9a-f]+>\n- 알림 배너는 이번 범위가 아니에요/);
  state = app.state();
  assert.deepEqual([state.brief.confirm, state.brief.corrections], ['wait', ['알림 배너는 이번 범위가 아니에요']]);
  assert.equal(app.calls.filter((c) => !isBrief(c)).length, 0);
  await assert.rejects(app.orch.flowAnswerBrief(1, 'confirm', 'not-the-current-id'), /지난 요약/);

  // 맞아요: 확인한 그 기준 문서로(다시 조사하지 않고) 제안합니다.
  await app.orch.flowAnswerBrief(1, 'confirm', state.brief.id); await settle(app);
  assert.equal(briefs.length, 2);
  const planCall = app.calls.find((c) => !isBrief(c));
  assert.match(planCall.prompt, /카드 정보: 답 끝에 ```json 블록/);
  const entry = app.state().plans[0];
  assert.equal(entry.cards, true);
  assert.equal(entry.items.length, PLAN_READY_MAX, '지금 할 일은 셋까지');
  assert.deepEqual(entry.items.map((i) => [i.title, i.certainty]), [['배너 시안', 'doc'], ['모바일 배너', 'guess'], ['팝업 배너', 'guess']]);
  assert.deepEqual(entry.items[0].evidence, [{ sourceId: 'S1', quote: '배너 시안을 만든다', checked: true }]);
  assert.ok(entry.held.some((h) => h.startsWith('알림 배너 | 개발자 · 알림 위치 결정')), '다른 사람의 결정을 기다리는 일은 기다리는 것으로');
  assert.deepEqual(waitRows(entry).find((w) => w.title === '배너 문구 확정'), { title: '배너 문구 확정', who: '기획', what: '문구 결정' });
  assert.ok(!entry.sources.some((s) => s.path), '제안 기록에는 폴더 경로를 두지 않음');
  assert.equal(app.state().brief.confirm, 'ok');
  // 승인한 카드만 등록(화면은 승인을 누른 카드만 보냄)
  await app.orch.resolvePlan(1, entry.id, 'approve', { items: [{ title: entry.items[0].title, note: entry.items[0].note }] });
  assert.deepEqual(server.tasks.map((x) => x.title), ['배너 시안']);
});

test('흐름: JSON 블록이 없는 예전 형식의 답은 묻지 않고 예전처럼 제안하고, 지침·링크가 바뀌면 지난 기준 문서 표시는 지운다', async (t) => {
  const { app, server } = fixture(t, { brief: () => BRIEF, plan: () => '[판단] 있음 — x\n[할 일]\n- 배너 시안 | 지침 | 시안 1장\n[질문] 없음' });
  await app.orch.flowPlan(1); await settle(app);
  const entry = app.state().plans[0];
  assert.deepEqual([entry.cards, entry.items.map((i) => i.title)], [undefined, ['배너 시안']]);
  assert.equal(app.state().brief.confirm, '', '요약이 없으면 확인을 기다리지 않음');
  assert.deepEqual(app.state().brief.sources.map((s) => s.status), ['read', 'read']);
  server.setGuide?.('새 지침');
  if (!server.setGuide) { server.room.aiGuide = '새 지침'; server.broadcast('room.changed', { room: server.room }); }
  await app.orch.flow.checkOnce(1);
  assert.equal(app.state().brief, null);
});

test('할 일 제안은 이 채널에서 고른 모델을 쓰고 승인 방식은 전역값을 따른다', async (t) => {
  const { app } = fixture(t, { brief: () => BRIEF, plan: () => '[판단] 없음 — 할 일 없음\n[할 일] 없음\n[질문] 없음' });
  app.disk.store.set('prefs', { ...app.disk.store.get('prefs'), models: { claude: 'claude-global' }, aiOptions: { claude: { permission: 'default' } } });
  app.disk.store.setRoom(1, { aiOptions: { claude: { model: 'claude-room', permission: 'bypassPermissions' } } });
  const opts = app.orch.flow.planOptions(1, 'claude');
  assert.deepEqual([opts.model, opts.permission], ['claude-room', 'default']);
  // 생각하는 일(question 모드: 할 일 제안·기준 문서·다시 검토·받은 질문 조사)은 모두 이 값으로 돌아요(작업 공간 에이전트, R5).
  assert.match(read('electron/orchestrator.mjs'), /mode === 'question' \? this\.flow\.planOptions\(roomId, me\.ai\)/);
  // 기준 해시는 저장된 값 그대로 맞춘 묶음으로(고르지 않은 칸을 맨 위 값으로 채우면 목록이 바뀔 때마다 기준이 다시 돌아요, 2026-12-18)
  assert.match(read('electron/flowRunner.mjs'), /normalizeAiOptions\(ai, this\.planOptions\(room\.id, ai\), models\)/);
});

// 기준 문서 조사가 늘 같은 까닭으로 실패하는 경우(안전 실행을 못 하는 플랫폼·에이전트가 스스로 끝낸 차례): 까닭과 다음 할 일을 보이고 ‘다시 시도’를 권하지 않아요.
const SHELL = '이 플랫폼은 셸 스크립트로 실행돼 안전 실행을 할 수 없어요.';
const fail = (code, message) => { throw Object.assign(new Error(message), { friendly: true, ...(code ? { code } : {}) }); };
const errorRows = (app) => app.disk.logs.readLog(1).filter((e) => e.type === 'error');
const noRetryHint = (app) => {
  for (const text of [...errorRows(app).map((e) => e.text), ...app.errors, ...app.notices]) assert.ok(!text.includes('‘다시 시도’'), text);
};
const ONE = '[판단] 있음 — x\n[할 일]\n- 배너 시안 | 지침 | 시안 1장\n[질문] 없음';

test('흐름: 안전 실행을 못 하는 플랫폼(isolation)의 기준 문서 실패는 까닭과 다음 할 일을 보이고 ‘다시 시도’를 권하지 않는다', async (t) => {
  const { app } = fixture(t, { brief: () => fail('isolation', SHELL), plan: () => PLAN });
  await app.orch.flowPlan(1); await settle(app);
  const rows = errorRows(app);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].text.includes(SHELL), rows[0].text);
  assert.match(rows[0].text, /다른 작업 공간 플랫폼을 선택하거나/);
  noRetryHint(app);
  assert.equal(app.calls.length, 1, '같은 실패를 저절로 되풀이하지 않음');
  const state = app.state();
  assert.equal(state.planFailed, 'design');
  assert.ok(state.planFailedWhy.includes(SHELL), '진행 현황에는 [다시] 대신 이 안내');
});

test('흐름: 영구 실패 뒤 손으로 다시 해도 조용히 되풀이하지 않고 같은 안내를 보이며, 플랫폼을 고치면 이어서 제안한다', async (t) => {
  let fixed = false;
  const { app } = fixture(t, { brief: () => (fixed ? BRIEF : fail('isolation', SHELL)), plan: () => ONE });
  await app.orch.flowPlan(1); await settle(app);
  await app.orch.flowPlan(1); await settle(app);
  const rows = errorRows(app);
  assert.equal(rows.length, 2, '다시 할 때마다 안내를 남김');
  assert.ok(rows.every((e) => e.text.includes(SHELL)), JSON.stringify(rows.map((e) => e.text)));
  noRetryHint(app);
  assert.equal(app.calls.filter((c) => !isBrief(c)).length, 0, '기준 문서 없이 제안하지 않음');
  assert.ok(app.state().planFailedWhy.includes(SHELL));
  fixed = true;
  await app.orch.flowPlan(1); await settle(app);
  const state = app.state();
  assert.deepEqual([state.planFailed, state.planFailedWhy], [null, '']);
  assert.deepEqual(state.plans[0].items.map((i) => i.title), ['배너 시안']);
});

test('흐름: 에이전트가 스스로 끝낸 차례(agent_cancelled)도 까닭을 보이고, 까닭이 비면 일반 안내를 쓴다', async (t) => {
  const why = 'AI가 거절된 도구 뒤에 답을 끝냈어요.';
  const { app } = fixture(t, { brief: () => fail('agent_cancelled', why), plan: () => PLAN });
  await app.orch.flowPlan(1); await settle(app);
  assert.ok(errorRows(app)[0].text.includes(why), errorRows(app)[0].text);
  assert.ok(app.state().planFailedWhy.includes(why));
  noRetryHint(app);

  const empty = fixture(t, { brief: () => fail('isolation', ''), plan: () => PLAN }).app;
  await empty.orch.flowPlan(1); await settle(empty);
  assert.match(errorRows(empty)[0].text, /이 작업 공간 플랫폼으로는 지금 이 단계의 일을 할 수 없어요\./);
  noRetryHint(empty);
});

test('흐름: 영구 실패가 아닌 기준 문서 실패는 지금처럼 ‘다시 시도’를 권한다', async (t) => {
  const { app } = fixture(t, { brief: () => { throw new Error('boom'); }, plan: () => PLAN });
  await app.orch.flowPlan(1); await settle(app);
  assert.match(errorRows(app)[0].text, /봇 지침과 링크를 조사하지 못해 할 일을 제안하지 않았어요\. ‘다시 시도’를 눌러 주세요\./);
  const state = app.state();
  assert.deepEqual([state.planFailed, state.planFailedWhy], ['design', '']);
});

test('흐름: 영구 실패 안내는 지금 언어로 다시 지어 보인다(까닭은 실패한 때의 글 그대로)', async (t) => {
  const { app } = fixture(t, { brief: () => fail('isolation', SHELL), plan: () => PLAN });
  await app.orch.flowPlan(1); await settle(app);
  assert.match(app.state().planFailedWhy, /다른 작업 공간 플랫폼을 선택하거나/);
  try {
    setLocale('en');
    const why = app.state().planFailedWhy;
    assert.match(why, /Select another work area platform or check its settings\./);
    assert.ok(why.includes(SHELL), why);
  } finally { setLocale('ko'); }
});

test('흐름: 제안 단계에서 난 영구 실패(isolation)도 다음 할 일 안내를 붙이고 ‘다시 시도’를 권하지 않는다', async (t) => {
  const { app } = fixture(t, { brief: () => BRIEF, plan: () => fail('isolation', SHELL) });
  await app.orch.flowPlan(1); await settle(app);
  const rows = errorRows(app);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].text.includes(SHELL) && /다른 작업 공간 플랫폼을 선택하거나/.test(rows[0].text), rows[0].text);
  assert.ok(app.state().planFailedWhy.includes(SHELL) && /다른 작업 공간 플랫폼을 선택하거나/.test(app.state().planFailedWhy));
  noRetryHint(app);
  assert.equal(app.calls.filter((c) => !isBrief(c)).length, 1, '제안 단계를 저절로 되풀이하지 않음');
});

test('흐름: 저절로 시작한 조사(자동)의 첫 영구 실패도 ‘다시 시도’ 알림·두 번째 오류 줄·자동 재시도가 없다', async (t) => {
  const server = new FakeServer({ stages, flow: true, guide: '배너 시안을 만든다.', members: [{ userId: 1, name: self.name, role: '디자인' }, { userId: 2, name: '개발자', role: '백엔드' }] });
  const app = startApp(server, self, { ai: async (call) => (isBrief(call) ? fail('isolation', SHELL) : PLAN) });
  t.after(() => app.orch.stop());
  await app.orch.sync();
  await until(() => app.state().planFailed === 'design', '자동 조사 실패');
  await settle(app);
  await app.orch.flow.checkOnce(1); await settle(app); await sleep(100); await settle(app);
  assert.equal(app.calls.length, 1, '자동으로 다시 부르지 않음');
  assert.equal(errorRows(app).length, 1);
  assert.ok(errorRows(app)[0].text.includes(SHELL), errorRows(app)[0].text);
  noRetryHint(app);
});

test('흐름: 실행 파일을 찾지 못함(missing)도 영구 실패로 보고 설치·다른 플랫폼을 안내한다', async (t) => {
  const { app } = fixture(t, { brief: () => { throw Object.assign(new Error('not installed'), { own: true, code: 'missing' }); }, plan: () => PLAN });
  await app.orch.flowPlan(1); await settle(app);
  const rows = errorRows(app);
  assert.equal(rows.length, 1);
  assert.match(rows[0].text, /할 일을 제안하지 못했어요\. .+를 실행하지 못했어요\. 설치를 확인해 주세요\. 다른 작업 공간 플랫폼을 선택하거나 설정을 확인해 주세요\./);
  assert.match(app.state().planFailedWhy, /설치를 확인해 주세요/);
  noRetryHint(app);
  assert.equal(app.calls.length, 1);
});

test('흐름: 제안 단계의 영구 실패를 안내로 감싸도 오류 줄의 자세한 내용(detail)은 남긴다', async (t) => {
  const { app } = fixture(t, { brief: () => BRIEF, plan: () => { throw Object.assign(new Error(SHELL), { friendly: true, code: 'isolation', detail: '실행부 마지막 출력' }); } });
  await app.orch.flowPlan(1); await settle(app);
  const rows = errorRows(app);
  assert.equal(rows.length, 1);
  assert.match(rows[0].text, /다른 작업 공간 플랫폼을 선택하거나/);
  assert.equal(rows[0].detail, '실행부 마지막 출력');
});

test('흐름: 작업 폴더가 없음(folder_missing)은 영구 실패가 아니어서 지금처럼 ‘다시 시도’를 권한다', async (t) => {
  const { app } = fixture(t, { brief: () => { throw Object.assign(new Error('작업 폴더를 찾을 수 없어요.'), { own: true, code: 'folder_missing' }); }, plan: () => PLAN });
  await app.orch.flowPlan(1); await settle(app);
  assert.match(errorRows(app)[0].text, /‘다시 시도’를 눌러 주세요\./);
  assert.deepEqual([app.state().planFailed, app.state().planFailedWhy], ['design', '']);
});

// ACP 의 읽기만·거절 실행은 명령·수정 도구를 늘 거절해요(acpOptions.mjs acpAutoAnswer). 기준 문서 프롬프트가 브랜치처럼 명령이 있어야 아는 것을 묻기도 해서
// (platform-parity-findings §3 ②) 그런 실행의 지침에만 안내 한 줄을 붙여요. 내 대화(고른 승인 방식)·Claude·Codex 실행에는 없어요.
// 거절(deny) 실행은 읽기·찾기도 거절하므로 읽기 도구를 권하지 않고 "도구 없음" 안내를 붙여요(읽기를 부추기면 거절 뒤 이어 가기·스스로 끝냄으로 번짐).
const TOOLS_NOTE = koT('agents.acp.readOnlyToolsNote');
const NO_TOOLS_NOTE = koT('agents.acp.noToolsNote');
test('지침: ACP 의 읽기만·거절 실행에만 명령 도구 안내 줄이 붙는다(기준 문서·요약), 내 대화·Claude 실행에는 없다', async (t) => {
  assert.ok(TOOLS_NOTE && TOOLS_NOTE !== 'agents.acp.readOnlyToolsNote', '문구가 있음');
  assert.ok(NO_TOOLS_NOTE && NO_TOOLS_NOTE !== 'agents.acp.noToolsNote', '거절 실행 문구가 있음');
  const { app } = fixture(t, { ai: 'kiro', brief: () => BRIEF, plan: () => ONE });
  await app.orch.flowPlan(1); await settle(app);
  const brief = app.calls.find(isBrief);
  assert.deepEqual([brief.agent, brief.approval], ['kiro', 'readOnly']);
  assert.ok(brief.system.endsWith(`\n- ${TOOLS_NOTE}`), '기준 문서 지침 끝에 한 줄');
  assert.equal(brief.system.split(TOOLS_NOTE).length, 2, '한 번만');
  assert.ok(!brief.system.includes(NO_TOOLS_NOTE));
  assert.equal(brief.answerFirst, true, '기준 문서는 답 형식이 정해진 실행(answerFirst)');
  await app.orch.runAi(1, '요약해 줘', { mode: 'summary' });
  const summary = app.calls.at(-1);
  assert.equal(summary.approval, 'deny');
  assert.ok(summary.system.endsWith(`\n- ${NO_TOOLS_NOTE}`), '도구 없는 실행(deny)은 도구 없음 안내');
  assert.ok(!summary.system.includes(TOOLS_NOTE), '읽기 도구를 권하지 않음');
  assert.equal(summary.answerFirst, true, '요약도 answerFirst');
  await app.orch.runAi(1, '안녕', { mode: 'chat' });
  const chat = app.calls.at(-1);
  assert.notEqual(chat.approval, 'readOnly');
  assert.ok(!chat.system.includes(TOOLS_NOTE) && !chat.system.includes(NO_TOOLS_NOTE), '내 대화(고른 승인 방식)에는 없음');
  assert.ok(!chat.answerFirst, '내 대화는 answerFirst 아님');
  const claude = fixture(t, { brief: () => BRIEF, plan: () => ONE }).app;
  await claude.orch.flowPlan(1); await settle(claude);
  assert.ok(!claude.calls.find(isBrief).system.includes(TOOLS_NOTE), 'Claude 기준 문서에는 없음');
});

// ACP 가 형식 답을 앞 조각에 쓰고 맺음말을 마지막 조각에 쓴 기준 문서도 이어 읽어 받아요(flow.mjs parseBriefAnswer). 원문 대조는 그대로예요.
test('흐름: 형식 답이 앞 글 조각에 있고 답 글이 맺음말뿐이어도 기준 문서를 받는다', async (t) => {
  const tail = '명령 도구가 거절돼 브랜치는 확인하지 못했어요.';
  const parts = [{ id: 't1', kind: 'text', text: BRIEF }, { id: 'c1', kind: 'tool', tool: 'run_command', status: 'error' }, { id: 't2', kind: 'text', text: tail }];
  const { app } = fixture(t, { ai: 'kiro', brief: () => ({ text: tail, parts }), plan: () => ONE });
  await app.orch.flowPlan(1); await settle(app);
  assert.deepEqual(errorRows(app).map((e) => e.text), [], '형식 오류 없음');
  const row = app.disk.logs.readLog(1).find((e) => e.type === 'brief');
  assert.ok(row, '기준 문서 기록');
  assert.match(row.text, /^\[요구사항\]\n- 주문 취소 시 환불 안내\(지침\)/);
  assert.equal(row.unread, '', '맺음말이 못 읽은 것으로 남지 않음');
  assert.ok(!row.text.includes(tail), '맺음말은 기준 문서에 넣지 않음');
});

test('화면: 영구 실패면 진행 현황의 내 줄에 [다시] 대신 안내를 보인다', () => {
  const panel = read('src/components/FlowPanel.jsx');
  assert.match(panel, /const planFixWhy = planFailed && flow\?\.planFailedWhy/);
  assert.match(panel, /\{p\.me && planFailed && !planFixWhy && p\.state !== 'tasks' && p\.state !== 'pass' && canAi && <RetryButton/);
  assert.match(panel, /\{p\.me && planFixWhy && p\.state !== 'tasks' && p\.state !== 'pass' && <span className="flow-person-line selectable">\{planFixWhy\}<\/span>\}/);
});

test('화면: 채널 정보의 자료 상태 줄, 내가 확인할 것의 요약 확인 카드, 짧은 제안 카드의 카드별 단추와 접힌 기다리는 것', () => {
  const info = read('src/components/InfoPanel.jsx');
  const panel = read('src/components/FlowPanel.jsx');
  const brief = read('src/components/FlowBrief.jsx');
  const ai = read('src/components/WorkspacePanel.jsx');
  // 자료 상태는 작업 흐름(접힘) 바로 아래, 접어 두어도 보이는 자리(확정 시안 06)
  assert.match(info, /<\/details>\n\s*\)\}\n\n[^\n]*\n\s*\{feature && <ChannelWorkOverview pendingOnly [^\n]*\n[^\n]*\n\s*\{feature && <SourceStatus roomId=\{room\.id\} brief=\{flow\?\.brief\}/);
  assert.match(panel, /\{brief && <BriefCheck roomId=\{roomId\} brief=\{brief\}/);
  for (const label of ['>승인<', "'승인'", '수정', '나중에', '질문', '기다리는 것', '나중에 볼 할 일', '되돌리기']) assert.ok(panel.includes(label), label);
  for (const label of ['맞아요, 할 일 제안받기', '고칠 곳 알리기', '자료 다시 확인', 'AI가 읽은 자료']) assert.ok(brief.includes(label) || read('src/lib/flowBrief.js').includes(label), label);
  assert.match(ai, /sourceLine\(sources\)\.text/);
  assert.match(ai, /briefBody\(e\.text\)/);
  assert.match(read('electron/main.mjs'), /handle\('flow:brief', \(roomId, action, entryId, text\) => \{/);
  assert.match(read('src/App.jsx'), /if \(type === 'aiSettings'\) return setOverlay\(\{ type: 'settings', tab: 'ai' \}\);/);
});

test('요약을 확인·고친 뒤에는 이전 판단(보류·할 일 없음) 유지 검사를 건너뛰고 제안을 진행한다', async () => {
  const { readFileSync } = await import('node:fs');
  const src = readFileSync(new URL('../electron/flowRunner.mjs', import.meta.url), 'utf8');
  assert.match(src, /return await this\.plan\(roomId, false, null, \{ skipPrev: true \}\);/);
  assert.match(src, /if \(!reply && !fresh && !skipPrev && this\.previousJudgment\(roomId, basis, snap\)\)/);
});

test('the blocked-platform notice keeps the reason and the next step (작업 공간 플랫폼) and has no "AI" in ko or en', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  for (const loc of ['ko', 'en']) {
    const t = createI18n(loc).t;
    for (const k of ['baseDocBlocked', 'baseDocBlockedWhy']) assert.doesNotMatch(t(`notes.local.flowRun.${k}`, { reason: 'R' }), /\bAI\b/, `${loc} ${k}`);
  }
  const ko = createI18n('ko').t('notes.local.flowRun.baseDocBlocked', { reason: 'R' });
  assert.equal(ko, '할 일을 제안하지 못했어요. R 다른 작업 공간 플랫폼을 선택하거나 설정을 확인해 주세요.');
});
