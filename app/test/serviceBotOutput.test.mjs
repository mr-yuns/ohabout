// 서비스 봇이 끝낸 일이 어디 있는지(S2B-19): PR·브랜치·바뀐 파일과 올리지 못한 까닭을 봇 홈·대화·지난 실행이 채널 카드와 같은 모양으로 보여요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bundle, screen } from './botScreen.mjs';
import { setLocale } from '../core/i18n/index.mjs';
import { runOutput } from '../src/lib/serviceBots.js';
import { noteText, summaryL10n } from '../electron/serviceBots/post.mjs';
import { wtNote } from '../electron/serviceBots/runner.mjs';

const UI = await bundle({ Bots: ['components/ServiceBots.jsx', 'default'], clearKept: 'lib/keptDraft.js' });
const BRANCH = 'ohabout/sb3-run-r9';
const PR = { number: 12, url: 'https://github.com/o/r/pull/12' };
// 실행기(runner.mjs)가 잠그는 요약과 같은 값
const summaryOf = ({ text = '찾기 시험을 더했어요.', worktree = {}, reply } = {}) => {
  const o = { text, ...wtNote(worktree), pr: worktree.pr || null, branch: worktree.branch || '', files: worktree.files || 0, reply };
  return { text, note: noteText(o), pr: o.pr, branch: o.branch, files: o.files, l10n: summaryL10n(o) };
};
const noOrigin = { commits: 1, files: 2, branch: BRANCH, pushed: false, pr: null, note: `원격 저장소(origin)가 없어 브랜치 ${BRANCH}에만 커밋했어요.`, code: 'noOrigin', params: { branch: BRANCH } };
const run = (extra = {}) => ({ id: 9, botId: 3, kind: 'chat', state: 'done', createdAt: '2026-12-27T01:00:00Z', startedAt: '2026-12-27T01:00:00Z', endedAt: '2026-12-27T01:05:00Z', ...extra });

test('남긴 것: PR 이면 링크 칩과 파일 수, 올리지 못했으면 까닭 줄. 줄이 말한 브랜치는 칩으로 또 보이지 않아요', () => {
  const pr = runOutput(run({ summary: summaryOf({ worktree: { pr: PR, branch: BRANCH, files: 3, pushed: true } }) }));
  assert.deepEqual(pr, { note: '', chips: [{ kind: 'pr', label: 'PR #12', url: PR.url }, { kind: 'plain', label: '파일 3개 바뀜' }] });
  const mr = runOutput(run({ summary: summaryOf({ worktree: { pr: { number: 4, url: 'https://gitlab.com/t/a/-/merge_requests/4' }, branch: BRANCH } }) }));
  assert.deepEqual(mr.chips.map((c) => c.label), ['MR !4'], 'GitLab 은 GitLab 의 말로');
  const kept = runOutput(run({ summary: summaryOf({ worktree: noOrigin }) }));
  assert.equal(kept.note, noOrigin.note);
  assert.deepEqual(kept.chips.map((c) => c.label), ['파일 2개 바뀜']);
  const plain = runOutput(run({ summary: { text: 'x', note: '', branch: BRANCH, files: 1 } }));
  assert.deepEqual(plain.chips.map((c) => c.label), [`브랜치 ${BRANCH}`, '파일 1개 바뀜'], '까닭 줄이 없으면 브랜치 이름을 칩으로');
  assert.deepEqual(runOutput(run({ summary: null })), { note: '', chips: [] });
  assert.equal(runOutput(run({ summary: { text: PR.url, pr: PR, branch: BRANCH } })).chips.length, 0, '답 글이 곧 그 주소면 한 번만');
  assert.deepEqual(runOutput(run({ summary: { text: 'x', pr: { number: 0, url: PR.url }, branch: BRANCH } })).chips.map((c) => c.kind), ['branch'], '번호를 모르는 PR 이면 브랜치라도 보임');
  assert.equal(runOutput(run({ summary: { text: 'x', pr: { number: 1, url: 'javascript:alert(1)' } } })).chips[0].url, '', 'http 주소만 링크로');
});

test('원본에 답한 줄은 그 화면이 따로 보여 주면 빼고, 까닭은 보는 사람 언어로 그려요', () => {
  const r = run({ summary: summaryOf({ worktree: noOrigin, reply: { reply: 'held', rWhere: 'o/r#7', rCode: 'owner' } }) });
  assert.match(runOutput(r).note, /커밋했어요\.\no\/r#7에 답하지 않았어요/);
  assert.equal(runOutput(r, { reply: false }).note, noOrigin.note);
  setLocale('en');
  try {
    assert.match(runOutput(r, { reply: false }).note, new RegExp(BRANCH));
    assert.doesNotMatch(runOutput(r, { reply: false }).note, /[가-힣]/);
  } finally { setLocale('ko'); }
});

const bot = { id: 3, name: '저장소 지기', handle: 'keeper', whoCanAsk: 'me', state: 'on', thisMac: true, hostDevice: 'mac', rev: 1, places: [], settings: { platform: 'claude', permission: 'ask', purpose: '저장소를 봐요' } };
/** 한 시험에서 여러 모습을 차례로: 창(가짜 DOM)은 하나만 만들고 화면만 지웠다 다시 그려요 */
const opener = async (t) => {
  const room = {};
  const ui = await screen(t, room);
  let on = false;
  return async (runs, view = {}, api = {}) => {
    if (on) await ui.hide();
    on = true;
    Object.assign(room, { checkAi: async () => ({ claude: { available: true, connected: true } }), svcBotRunLog: async () => ({ steps: ['@worktree', '@work'] }), ...api });
    UI.clearKept();
    const svc = { scope: `https://a|${Math.random()}`, enabled: true, bots: [{ ...bot, ...view.bot }], triggers: { 3: [] }, runs: { 3: runs }, failed: {}, active: [], asks: [], extAsks: [], device: { device: 'mac' }, askCount: () => 0,
      loadBot: async () => {}, reloadBot: async () => {}, reload: async () => {}, addBot() {}, setBot() {}, dropBot() {}, isCurrent: () => true, making: { current: null }, approveService: async () => true };
    await ui.show(UI.Bots, { svc, view: { botId: 3, tab: 'home', ...view }, onView() {}, onToast() {}, user: { id: 7, features: {} }, rooms: [], roomTitle: () => '' });
    return ui;
  };
};

test('봇 홈: 접힌 줄에는 PR 링크, 펼치면 까닭·칩이 한 번씩. 대화에도 같은 줄이 보여요', async (t) => {
  const show = await opener(t);
  const done = run({ summary: summaryOf({ worktree: { pr: PR, branch: BRANCH, files: 3, pushed: true } }) });
  const home = await show([done]);
  const links = () => home.all((n) => n.tagName === 'A' && n.classList.contains('svc-chip')).map((a) => [a.textContent, a.getAttribute('href')]);
  assert.deepEqual(links(), [['PR #12', PR.url]]);
  assert.doesNotMatch(home.text(), /파일 3개 바뀜/);
  await home.press(home.all((n) => n.classList.contains('svc-res-main'))[0]);
  assert.deepEqual(links(), [['PR #12', PR.url]], '펼친 뒤에도 하나만');
  assert.match(home.text(), /파일 3개 바뀜/);
  const chat = await show([run({ summary: summaryOf({ worktree: noOrigin }) })], { tab: 'chat' });
  assert.equal(chat.text().split(BRANCH).length - 1, 1, '브랜치 이름은 한 번');
  assert.match(chat.text(), /원격 저장소\(origin\)가 없어[\s\S]*파일 2개 바뀜/);
});

test('긴 답의 앞부분만 담긴 실행: 어디까지인지 말하고 이 Mac 의 기록에서 전체를 열어요. 기록이 없으면 어디서 보는지(S2B-27)', async (t) => {
  const show = await opener(t);
  const cut = run({ summary: { text: '앞부분', cut: true } });
  const press = async (ui) => ui.press(ui.all((n) => n.tagName === 'BUTTON' && n.textContent === '전체 보기')[0]);
  const chat = await show([cut], { tab: 'chat' }, { svcBotRunLog: async (botId, runId) => ({ steps: [], text: `${botId}·${runId} 앞부분과 나머지` }) });
  assert.match(chat.text(), /앞 3자까지 보여요\./);
  await press(chat);
  assert.match(chat.text(), /3·9 앞부분과 나머지/);
  assert.doesNotMatch(chat.text(), /까지 보여요/);
  const none = await show([cut], { tab: 'chat' }, { svcBotRunLog: async () => null });
  await press(none);
  assert.match(none.text(), /앞 3자까지 보여요\. 전체는 실행한 Mac에서 볼 수 있어요\./);
  const other = await show([cut], { tab: 'chat', bot: { thisMac: false } });
  assert.match(other.text(), /전체는 실행한 Mac에서 볼 수 있어요\./);
  const home = await show([cut]);
  await home.press(home.all((n) => n.classList.contains('svc-res-main'))[0]);
  assert.match(home.text(), /앞 3자까지 보여요\./);
  const whole = await show([run({ summary: { text: '가'.repeat(9000) } })], { tab: 'chat' });
  assert.doesNotMatch(whole.text(), /까지 보여요/);
  assert.match((await show([run({ summary: { text: '가'.repeat(4000) } })], { tab: 'chat' })).text(), /앞 4,000자까지 보여요/, '4,000자에서 말없이 잘린 옛 실행');
});

test('봇 홈의 긴 답도 접지 않아요: 펼친 실행에 [더 보기] 없이 끝 줄까지(에이전트·봇 글은 어디서도 접지 않음)', async (t) => {
  const show = await opener(t);
  const long = Array.from({ length: 40 }, (_, i) => `줄 ${i}`).join('\n');
  const home = await show([run({ summary: { text: long } })]);
  await home.press(home.all((n) => n.classList.contains('svc-res-main'))[0]);
  assert.match(home.text(), /줄 39/);
  assert.equal(home.all((n) => n.tagName === 'BUTTON' && n.textContent === '더 보기').length, 0);
  assert.equal(home.all((n) => n.classList.contains('svc-run-text') && n.classList.contains('cut')).length, 0);
});
