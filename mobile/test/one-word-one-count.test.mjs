// 같은 것은 같은 수와 같은 말로, 바꿀 수 없는 것은 바꿀 수 있는 것처럼 보이지 않게(2026-12-27 소유자가 폰에서 짚은 것). 화면 부품을 작은 문서 흉내 위에 띄워 봐요.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { plainPreview } from '../../app/core/notificationPreview.mjs';
import { ko } from './support/dict.mjs';
import { load, phone, quietRoom } from './support/screen.mjs';
import { waitingTotal } from '../src/ui/aiState.js';
import { mentionsElsewhere, tabCounts } from '../src/ui/navLists.js';

const noop = () => {};
const read = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');
const tool = (id, key, more) => ({ id, ai: 'claude', kind: 'tool', tool: 'Bash', canRespond: true, scope: { kind: 'solo', key }, roomTitle: `에이전트 · ${key}`, summary: 'npm test', detail: 'npm test', ...more });
// 작업 k 는 두 건을 물었고, 작업 j 와 채널 하나, 서비스 봇 하나: 요청 5건, 답을 기다리는 작업 4개
const LIST = [tool(1, 'k'), tool(2, 'k'), tool(3, 'j'), tool(4, '', { scope: { kind: 'room', roomId: 7 }, kind: 'choice', questions: [{ question: '어느 색?' }] }), tool(5, '', { scope: null, svcBot: { botId: 2, botName: '리뷰 봇' } })];

test('기다리는 수: 탭 배지·알림 단추·띠·목록 띠가 요청 건수(5)가 아니라 같은 작업 수(4)를 같은 말로', async (t) => {
  const n = waitingTotal(LIST);
  assert.equal(n, 4);
  const said = ko('mobile.approvals.waitTasks', { n });
  assert.equal(said, '답을 기다리는 작업 4개');
  const counts = tabCounts({ rooms: [], tasks: n });
  assert.deepEqual([counts.tasks, counts.activity], [4, 4]);
  const { ApprovalStrip } = await load('ui/Approvals.jsx');
  const { WaitBand } = await load('ui/HomeAi.jsx');
  const { TabBar } = await load('ui/Tabs.jsx');
  const s = await phone(t);
  const strip = () => s.all('.ap-strip-text')[0].textContent;
  await s.open(ApprovalStrip, { list: LIST, onOpen: noop });
  assert.equal(strip(), said);
  await s.open(WaitBand, { n, onOpen: noop });
  assert.equal(strip(), said);
  await s.open(TabBar, { tab: 'chat', counts, onTab: noop });
  assert.ok(s.all('button').some((b) => b.getAttribute('aria-label') === `에이전트, ${said}`));
  // 에이전트 쪽의 점·알림 줄·목록 머리도 같은 함수로 세요
  for (const [file, call] of [['ListRoot.jsx', 'waitingTotal(taskAsks(asks))'], ['HomeAi.jsx', 'waitingTotal(taskApprovals)'], ['Activity.jsx', 'waitingTotal(approvalRows)'], ['MobileApp.jsx', 'waitingTotal(approvals.list)'], ['Approvals.jsx', 'tasks: waitingTotal(list), n: list.length']]) assert.ok(read(`ui/${file}`).includes(call), file);
});

test('작업 안의 띠: 지금 연 작업을 뺀 수라는 것이 글에 드러나요', async (t) => {
  const { ApprovalStrip } = await load('ui/Approvals.jsx');
  const s = await phone(t);
  await s.open(ApprovalStrip, { list: LIST.filter((a) => a.scope?.key !== 'k'), elsewhere: true, onOpen: noop });
  assert.equal(s.all('.ap-strip-text')[0].textContent, '다른 작업 3개가 답을 기다려요');
});

test('뒤로 단추의 빨간 수: 다른 채널에서 나를 부른 글만. 안 읽은 글과 이 채널의 몫은 빼요', () => {
  const rooms = [{ id: 1, joined: true, unread: 9, mentions: 2 }, { id: 2, joined: true, unread: 4 }, { id: 3, joined: true, dm: { userId: 5 }, unread: 3, mentions: 3 }];
  const { mentions } = tabCounts({ rooms });
  assert.equal(mentionsElsewhere(mentions, rooms, 1), 0, '나머지 채널은 안 읽은 글뿐');
  assert.equal(mentionsElsewhere(mentions, rooms, 2), 2);
  assert.equal(mentionsElsewhere(mentions, rooms, 3), 2, '다이렉트 메시지에서 봐도 채널의 멘션');
  assert.equal(mentionsElsewhere(undefined, rooms, 2), 0);
});

test('플랫폼 칩: 자물쇠와 ⌄ 가 함께 서지 않아요. 바꿀 것이 없으면 ⌄ 도 없어요', async (t) => {
  const { AiChip } = await load('ui/AiChip.jsx');
  const s = await phone(t);
  const marks = async (still) => { await s.open(AiChip, { icon: 'claude', name: 'Claude Code', model: 'Opus', still, onOpen: noop }); return s.all('.ai-chip')[0].children.at(-1).tagName.toLowerCase(); };
  assert.equal(await marks(false), 'svg');
  assert.equal(await marks(true), 'b', '끝이 모델 이름');
  assert.doesNotMatch(read('ui/AiChip.jsx'), /Icon\.Lock/);
});

test('비밀번호 화면: [저장]은 머리 오른쪽 하나, 다 채우기 전에는 꺼져 있고 그 칸들의 양식을 보내요', async (t) => {
  const { PasswordPage } = await load('ui/Me.jsx');
  const s = await phone(t);
  await s.open(PasswordPage, { room: quietRoom({ health: async () => ({ passwordMin: 8 }) }), toast: noop, onBack: noop });
  await s.settle();
  const saves = s.all('button').filter((b) => b.getAttribute('type') === 'submit');
  assert.deepEqual(saves.map((b) => [b.textContent, b.getAttribute('form'), !!s.propsOf(b).disabled]), [['저장', 'pw-form', true]]);
  assert.equal(s.all('form')[0].getAttribute('id'), 'pw-form');
  const [cur, next, again] = s.all('input');
  await s.type(cur, 'old-pass-1'); await s.type(next, 'new-pass-12'); await s.type(again, 'new-pass-12');
  assert.equal(!!s.propsOf(saves[0]).disabled, false);
});

test('찾는 칸: 어디서나 보이는 말은 "검색" 하나, 무엇을 찾는지는 화면 읽기 이름에', async (t) => {
  const { SearchField } = await load('ui/tabParts.jsx');
  const s = await phone(t);
  await s.open(SearchField, { value: '', onChange: noop, label: ko('room.browse.searchPh') });
  const box = s.all('input')[0];
  assert.deepEqual([box.getAttribute('placeholder'), box.getAttribute('aria-label')], ['검색', ko('room.browse.searchPh')]);
});

test('찾기 결과의 여러 줄 글: 줄바꿈은 빈칸 하나로, 번호가 앞말에 붙지 않아요', () => {
  assert.equal(plainPreview('정리했어요.\n\n1. 결제 확인\n2. 되돌리기').replace(/\s+/g, ' ').trim(), '정리했어요. 1. 결제 확인 2. 되돌리기');
});

test('바뀐 파일: 0 은 적지 않아요(시트의 합계와 파일 줄, 기록의 수정 줄이 같은 부품)', async (t) => {
  const { DiffN } = await load('ui/Review.jsx');
  const s = await phone(t);
  const said = async (added, removed) => { await s.open(DiffN, { added, removed }); return s.all('.ai-diff-n').map((x) => x.textContent).join(); };
  assert.deepEqual([await said(22, 2), await said(5, 0), await said(0, 3), await said(0, 0)], ['+22 −2', '+5', '−3', '']);
  assert.doesNotMatch(read('ui/Review.jsx') + read('ui/AiSteps.jsx'), /className="add">\+\{num\((res|f|p)\.added/);
});

test('주 단추의 ::after 는 빛 훑기(glass.css) 하나만 써요: 덮으면 빛줄이 단추 위에 멈춰 보여요', () => {
  const dir = new URL('../src/', import.meta.url);
  const css = readdirSync(dir, { recursive: true }).filter((f) => f.endsWith('.css'));
  assert.ok(css.length > 10);
  assert.deepEqual(css.filter((f) => /\.btn\.primary(?:\.[\w-]+)*::after/.test(readFileSync(new URL(f, dir), 'utf8'))), []);
});

test('머리의 [저장]·[보내기]가 실패하면 까닭은 거절된 칸 아래나 맨 위에 보여요', async (t) => {
  const { FeedbackPage } = await load('ui/SettingsApp.jsx');
  const s = await phone(t);
  await s.open(FeedbackPage, { room: quietRoom({ api: async () => { throw Object.assign(new Error('x'), { status: 500, code: 'server_error' }); } }), toast: noop, onBack: noop });
  await s.type(s.all('input')[0], '제목'); await s.type(s.all('textarea')[0], '길게 적은 내용이에요');
  await s.on(s.all('.bar-save')[0], 'onClick'); await s.settle();
  const [why] = s.all('.inline-error');
  assert.ok(why);
  assert.equal(why.closest('.section'), null, '양식 카드 안이 아니라 맨 위');
  assert.match(readFileSync(new URL('../src/ui/Me.jsx', import.meta.url), 'utf8'), /\{bad \? null : why\}[\s\S]*\{bad === 'current' \? why : null\}[\s\S]*\{bad === 'next' \? why : null\}/);
});
