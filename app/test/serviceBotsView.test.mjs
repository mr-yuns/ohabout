// 서비스 봇 화면의 계산(src/lib/serviceBots.js)과 대화 설정 카드 규칙(core/serviceBotSetup.mjs): 상태 한 줄의 우선순위, 목록 묶음, 예약 글·폼 왕복,
// 진행 카드 읽기, 멘션 후보·부를 수 없는 봇, 제안 받기·버리기·"이미 바뀌었어요", 카드 문구, 템플릿 이벤트 이름.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  TEMPLATES, askKindName, botStatus, canRetryRun, cardFailLine, cardOf, cardRun, chipOf, groupBots, freeHandle, freeName, handleFrom, handleProblem, lastFailed, scheduleForm, scheduleFromForm, scheduleText, setupCard, svcMentionCandidates, svcMentionRole, svcMentionsOf, svcCallRows,
  setupCardsOf, took, triggerFilter, triggerTitle, weekUsage, askRow, postedCard } from '../src/lib/serviceBots.js';
import { cleanSetup, setupDone, setupRules, setupsOf, takeSetups } from '../core/serviceBotSetup.mjs';
import { cleanSchedule } from '../core/serviceBotSchedule.mjs';
import { EVENTS } from '../core/hookPresets/events.mjs';
import { cardNote, cardText, chips } from '../electron/serviceBots/post.mjs';
import { l10nMatches, messageText, renderL10n } from '../core/l10n.mjs';
import { setLocale, t } from '../core/i18n/index.mjs';
import { failText } from '../core/serviceBotText.mjs';

const NOW = Date.parse('2026-12-02T09:00:00+09:00');

test('상태 한 줄: 확인 필요 > 일하는 중 > 기다리는 중 > 실패 > 멈춤 > 다음 실행', () => {
  const bot = { state: 'on', places: [{ roomId: 1 }] };
  assert.equal(botStatus(bot, { asks: 2, runs: [{ state: 'running' }] }).key, 'asks');
  assert.equal(botStatus(bot, { asks: 2 }).text, '승인을 기다려요', '수는 줄 끝 빨간 숫자 하나로(MF-08: 같은 줄에 같은 수 두 번 없음)');
  assert.equal(botStatus(bot, { runs: [{ state: 'needs_owner' }] }).text, '승인을 기다려요', '홈의 "내 승인을 기다려요"와 같은 뜻(다른 Mac 에서 묻는 중이어도)');
  assert.equal(botStatus(bot, { active: [{ runId: 9, state: 'needs_owner' }], runs: [{ id: 9, state: 'running' }] }).key, 'asks', '이 Mac 이 먼저 아는 기다림');
  assert.equal(botStatus(bot, { active: [{ step: '' }], runs: [{ state: 'needs_owner' }] }).key, 'running', '답한 뒤 이어서 하는 중');
  assert.equal(botStatus(bot, { active: [{ step: '테스트 돌리는 중' }], runs: [{ state: 'waiting_mac' }] }).text, '일하는 중 · 테스트 돌리는 중');
  assert.equal(botStatus(bot, { runs: [{ state: 'waiting_mac' }, { state: 'waiting_mac' }] }).text, '기다리는 중 · 2개');
  assert.equal(botStatus(bot, { lastFailed: true, next: '2026-12-03T00:00:00Z' }).key, 'failed');
  const last = (hours, state = 'failed') => ({ state, endedAt: new Date(NOW - hours * 3600e3).toISOString() });
  assert.deepEqual([last(1), last(200), last(1, 'done'), null].map((x) => lastFailed(bot, x, NOW)), [true, true, false, false], '하루가 지나도 다시 해낼 때까지 남아요(S5P-46)');
  assert.deepEqual([1, 25].map((h) => lastFailed({ ...bot, state: 'paused' }, last(h), NOW)), [true, false], '멈춰 둔 봇은 하루가 지나면 멈춤');
  assert.match(readFileSync(new URL('../src/components/ServiceBots.jsx', import.meta.url), 'utf8'), /lastFailed: lastFailed\(b, last, now\)/);
  assert.equal(botStatus({ ...bot, state: 'paused' }, { next: '2026-12-03T00:00:00Z' }).text, '멈춤');
  assert.match(botStatus(bot, { next: '2026-12-03T00:00:00Z' }, NOW).text, /^다음 실행 /);
  assert.equal(botStatus({ state: 'on', places: [] }).text, '아직 채널에 없어요');
});

test('목록 하나(r3 D6): 확인할 게 있어도 자리 그대로, 이 Mac에서 실행하지 않는 봇만 작은 묶음, 찾기는 이름·핸들', () => {
  const bots = [{ id: 1, name: 'CI 지킴이', handle: 'ci-guard', thisMac: true }, { id: 2, name: '주간 보고 봇', handle: 'weekly', thisMac: true }, { id: 3, name: '배포 알림 봇', handle: 'deploy', thisMac: false }];
  const g = groupBots(bots);
  assert.deepEqual(g.map((x) => [x.key, x.label, x.bots.map((b) => b.id)]), [['main', '', [1, 2]], ['other', '이 Mac에서 실행하지 않음', [3]]]);
  assert.deepEqual(groupBots(bots, 'GUARD').map((x) => x.bots.map((b) => b.id)), [[1]]);
  assert.deepEqual(groupBots(bots, '없는').length, 0);
});

test('예약 글과 폼 왕복: 서버가 저장한 cron 을 폼으로 열어 다시 보내면 같은 예약', () => {
  for (const raw of [{ every: 'weekdays', time: '09:00', tz: 'Asia/Seoul' }, { every: 'day', time: '18:30', tz: 'Asia/Seoul' }, { every: 'week', day: 1, time: '09:00', tz: 'Asia/Seoul' }, { every: 'hour', minute: 15, tz: 'Asia/Seoul' }, { cron: '0 9 1 * *', tz: 'Asia/Seoul' }]) {
    const saved = cleanSchedule(raw, NOW);
    assert.deepEqual(cleanSchedule(scheduleFromForm(scheduleForm(saved)), NOW), saved, JSON.stringify(raw));
  }
  assert.equal(scheduleText({ cron: '0 9 * * 1-5', tz: 'Asia/Seoul' }, 'Asia/Seoul'), '평일 오전 9:00');
  // 보는 사람의 시간대가 다르면 예약의 시간대를 붙여요(이 기기의 시간대에 기대지 않게 보는 시간대를 넘겨 확인)
  assert.equal(scheduleText({ cron: '0 9 * * 1-5', tz: 'Asia/Seoul' }, 'UTC'), '평일 오전 9:00 (Asia/Seoul)');
  assert.equal(scheduleText({ cron: '15 * * * *', tz: 'Asia/Seoul' }, 'America/New_York'), '매시 15분 (Asia/Seoul)');
  assert.equal(scheduleText({ cron: '30 18 * * *', tz: 'Asia/Seoul' }, 'Asia/Seoul'), '매일 오후 6:30');
  assert.equal(scheduleText({ cron: '0 9 * * 1', tz: 'Asia/Seoul' }, 'Asia/Seoul'), '매주 월요일 오전 9:00');
  assert.equal(scheduleText({ cron: '15 * * * *', tz: 'Asia/Seoul' }, 'Asia/Seoul'), '매시 15분');
  assert.equal(scheduleText({ cron: '0 9 1 * *', tz: 'Asia/Seoul' }, 'Asia/Seoul'), 'cron 0 9 1 * *');
  assert.match(scheduleText({ cron: '0 9 * * *', tz: 'America/New_York' }), /\(America\/New_York\)$/);
});

test('트리거 이름·거르기·미리 보기 문장', () => {
  assert.equal(triggerTitle({ kind: 'webhook', action: 'raw', hook: { preset: 'gitlab' } }), 'GitLab 웹훅 · 그대로 올리기');
  assert.equal(triggerTitle({ kind: 'mention' }, 'CI 지킴이'), '멘션 @CI 지킴이');
  const runs = [{ triggerId: 1, state: 'failed' }];
  assert.ok(triggerFilter({ id: 1, state: 'on' }, runs, 'failed'));
  assert.ok(triggerFilter({ id: 2, state: 'paused' }, runs, 'never'));
  assert.ok(!triggerFilter({ id: 2, state: 'paused' }, runs, 'on'));
});

test('진행 카드: 실행기가 쓴 본문(cardText)을 상태·단계·칩으로 읽고, 실행 상태가 더 새로우면 따라요', () => {
  const running = cardOf(cardText({ state: 'running', step: '테스트 돌리는 중', steps: ['로그 읽기', '원인 찾기'] }), { state: 'running' });
  assert.deepEqual([running.state, running.step, running.steps], ['running', '테스트 돌리는 중', ['로그 읽기', '원인 찾기']]);
  assert.equal(cardOf(cardText({ state: 'running', step: 'x' }), { state: 'needs_owner' }).state, 'needs_owner');
  assert.equal(cardOf(cardText({ state: 'needs_owner', waitFor: 'Bash' })).step, 'Bash');
  const done = cardOf(cardText({ state: 'done', result: '원인을 찾았어요.\n- 카드 만료', chips: { pr: { number: 131, url: 'https://github.com/o/r/pull/131' }, files: 2, ms: 360000 } }), { state: 'done' });
  assert.equal(done.state, 'done');
  assert.equal(done.text, '원인을 찾았어요.\n- 카드 만료');
  assert.deepEqual(done.chips.map(chipOf), [{ kind: 'pr', label: 'PR #131', url: 'https://github.com/o/r/pull/131' }, { kind: 'plain', label: '파일 2개 바뀜' }]);
  assert.equal(done.took, '6분');
  assert.equal(cardOf(cardText({ state: 'failed', error: 'secret_withheld' })).error, failText('secret_withheld'));
  assert.equal(cardOf(cardText({ state: 'cancelled' })).state, 'cancelled');
  assert.equal(cardOf(cardText({ state: 'requeued' }), { state: 'waiting_mac' }).state, 'waiting');
  assert.equal(cardOf('그대로 올린 글', null).state, 'plain');
  // 맡은 Mac 이 끝난 글을 쓰지 못한 카드: 서버가 글에 붙인 끝(meta.svcBot.end)을 따라요
  const stuck = cardText({ state: 'running', step: '로그 읽기', steps: ['a'] });
  const ended = (end) => { const c = cardOf(stuck, cardRun({ meta: { svcBot: { run: 1, end } } }, null)); return [c.state, c.step, c.steps, c.error]; };
  assert.deepEqual(ended({ state: 'cancelled', error: 'newer' }), ['cancelled', '', [], '']);
  assert.deepEqual(ended({ state: 'failed', error: 'lease' }), ['failed', '', [], failText('lease')]);
  assert.deepEqual(ended({ state: 'failed', error: 'memory_hold' })[3], failText('run_error'), '부른 사람에게는 다른 실패와 같은 말로');
  assert.deepEqual(ended({ state: 'done', error: '' }), ['done', '', [], '']);
  assert.equal(cardOf(cardText({ state: 'done', result: '답' }), cardRun({ meta: { svcBot: { run: 1, end: { state: 'failed', error: 'lease' } } } })).text, '답', '끝난 글을 쓴 카드는 그 글 그대로');
  assert.equal(chips({ pr: { number: 131, url: 'https://github.com/o/r/pull/131' }, files: 2, ms: 360000 }), 'PR #131 https://github.com/o/r/pull/131 · 파일 2개 바뀜 · 6분');
});

test('진행 카드: 번역 칸(notes.svc.card.*)으로 보는 사람 언어의 카드를 그리고, ko 글은 옛 카드와 같아요', () => {
  const run = (c) => cardNote(c);
  const cases = {
    running: run({ state: 'running', step: '@work', steps: ['@readChat', '로그 읽기', '@more:2:5'] }),
    needs: run({ state: 'needs_owner', waitFor: '@push' }),
    done: run({ state: 'done', result: '원인을 찾았어요.', note: 'owner/api#1에 답했어요.', chips: { pr: { number: 131, url: 'https://github.com/o/r/pull/131' }, files: 1, ms: 3_900_000 } }),
    failed: run({ state: 'failed', error: 'secret_withheld' }),
    cancelled: run({ state: 'cancelled' }),
    requeued: run({ state: 'requeued' }),
  };
  // ko 글(text)은 옛 cardText 가 쓰던 글자 그대로
  assert.equal(cases.running.text, '⏳ 일하는 중 · 일하는 중\n· 앞 대화를 읽는 중\n· 로그 읽기\n· 앞 메시지를 더 읽는 중 (2/5)');
  assert.equal(cases.needs.text, '🟠 주인의 확인을 기다려요 · push·PR 만들기');
  assert.equal(cases.done.text, '원인을 찾았어요.\n\n(owner/api#1에 답했어요.)\n\n— PR #131 https://github.com/o/r/pull/131 · 파일 1개 바뀜 · 1시간 5분');
  assert.equal(cases.failed.text, `❌ 실행하지 못했어요: ${failText('secret_withheld')}`);
  for (const n of Object.values(cases)) assert.ok(l10nMatches(n.l10n, n.text), n.l10n.key);
  // 한국어로 볼 때: 번역 칸으로 그린 카드 = 옛 본문으로 읽은 카드(끝난 걸음만 지난 말, S2B-33)
  const r = { state: 'running' };
  assert.deepEqual(cardOf(cases.running.text, r, cases.running.l10n), { ...cardOf(cases.running.text, r), steps: ['앞 대화를 읽음', '로그 읽기', '앞 메시지를 더 읽음'] });
  assert.deepEqual(cardOf(cases.needs.text, null, cases.needs.l10n).step, 'push·PR 만들기');
  const koDone = cardOf(cases.done.text, { state: 'done' }, cases.done.l10n);
  assert.equal(koDone.text, '원인을 찾았어요.\n\n(owner/api#1에 답했어요.)');
  assert.deepEqual(koDone.chips.map(chipOf).map((c) => c.label), ['PR #131', '파일 1개 바뀜']);
  assert.equal(koDone.took, '1시간 5분', '걸린 시간은 칩이 아니라 이름 줄의 시각 옆');
  assert.equal(cardOf(cases.done.text, { state: 'done' }).took, '1시간 5분', '번역 칸이 없는 옛 카드도');
  // 영어로 볼 때: 같은 한국어 글이 번역 칸으로 영어 카드가 돼요(봇이 쓴 결과·덧붙임은 그대로)
  setLocale('en');
  try {
    const en = cardOf(cases.running.text, r, cases.running.l10n);
    assert.deepEqual([en.state, en.step, en.steps], ['running', 'Working', ['Read earlier chat', '로그 읽기', 'Read more earlier messages']]);
    assert.equal(cardOf(cases.needs.text, null, cases.needs.l10n).step, 'Push and create PR');
    const d = cardOf(cases.done.text, { state: 'done' }, cases.done.l10n);
    assert.equal(d.text, '원인을 찾았어요.\n\n(owner/api#1에 답했어요.)');
    assert.deepEqual(d.chips.map(chipOf).map((c) => c.label), ['PR #131', '1 file changed']);
    assert.equal(d.took, '1 hr 5 min');
    assert.equal(cardOf(cases.failed.text, null, cases.failed.l10n).error, t('bots.fail.secret_withheld'));
    assert.equal(cardOf(cases.cancelled.text, null, cases.cancelled.l10n).state, 'cancelled');
    assert.equal(cardOf(cases.requeued.text, { state: 'waiting_mac' }, cases.requeued.l10n).state, 'waiting');
    // 번역 칸 없는 옛 카드는 영어 화면에서도 한국어 표지로 읽어요
    assert.equal(cardOf(cases.running.text, r).step, '일하는 중');
    assert.equal(renderL10n({ text: cases.done.text, l10n: cases.done.l10n }, t).split('\n').at(-1), '— PR #131 https://github.com/o/r/pull/131 · 1 file changed · 1 hr 5 min');
  } finally { setLocale('ko'); }
});

test('그대로 올린 소식: 잠긴 글은 그대로 두고, 화면은 제목 링크와 둘째 줄로 그려요. 모르는 것은 본문 그대로(DM-198)', () => {
  const pr = { key: 'hooks.hook.github.pr', params: { repo: 'owner/web', number: 77, title: '결제 단추 고치기', who: 'seojun', action: 'opened', reviewer: '', base: 'main', url: 'https://github.com/owner/web/pull/77' } };
  assert.deepEqual(postedCard(pr), { title: '결제 단추 고치기', ref: '#77', url: 'https://github.com/owner/web/pull/77', sub: 'seojun 님이 열었어요 · main으로 · owner/web', text: '' });
  const ci = { key: 'hooks.event.gitlab', params: { label: 'team/app!4', lk: '', repo: 'team/app', tail: '', event: 'ci.failed', title: '찾기 더하기', who: 'kim', url: '' } };
  assert.deepEqual(postedCard(ci), { title: '찾기 더하기', ref: '!4', url: '', sub: '파이프라인 실패 · kim 님 · team/app', text: '' });
  const slack = { key: 'hooks.event.slack', params: { where: '#dev', who: 'Choi', text: '배포 준비됐어요', url: 'javascript:alert(1)' } };
  assert.deepEqual(postedCard(slack), { title: '#dev 새 메시지', ref: '', url: '', sub: 'Choi 님', text: '배포 준비됐어요' }, 'http 가 아닌 주소는 잇지 않아요');
  for (const l10n of [null, { key: 'notes.svc.card.done', params: {} }, { key: 'hooks.event.nope', params: {} }, { key: 'hooks.when', params: {} }]) assert.equal(postedCard(l10n), null);
  setLocale('en');
  try {
    assert.equal(postedCard(pr).sub, 'seojun opened it · into main · owner/web');
    assert.equal(postedCard(slack).title, 'New message in #dev');
  } finally { setLocale('ko'); }
});

test('실패한 카드의 한 줄은 까닭만 말해요: 끝내지 못했다는 말을 앞에 붙이지 않아요(카드·목록·알림, ko·en)', () => {
  const l10n = (code) => ({ key: 'notes.svc.card.failed', params: { code } });
  try {
    for (const lang of ['ko', 'en']) {
      setLocale(lang);
      for (const code of ['mention_gone', 'secret_withheld', 'expired', 'run_error']) {
        const body = cardText({ state: 'failed', error: code });
        assert.equal(cardFailLine(cardOf(body, null, l10n(code))), failText(code), `${lang} ${code}`);
        assert.equal(messageText({ kind: 'chat', body, l10n: l10n(code) }, t), `❌ ${failText(code)}`, `${lang} ${code}: 목록과 알림`);
      }
      assert.equal(cardFailLine({ error: '' }), failText('run_error'), '까닭을 모를 때');
      const at = { key: 'notes.svc.card.failed', params: { code: 'branch_open', nBranch: 'ohabout/sb3-r1' } }; // 이어 고치던 브랜치의 이름까지
      assert.equal(cardFailLine(cardOf('', null, at)), failText('branch_open', { branch: 'ohabout/sb3-r1' }));
      assert.ok(messageText({ kind: 'chat', body: '', l10n: at }, t).includes('ohabout/sb3-r1'), lang);
    }
  } finally { setLocale('ko'); }
  // 저장되는 글은 옛 앱이 카드로 읽는 모양 그대로예요
  assert.equal(cardText({ state: 'failed', error: 'expired' }), '❌ 실행하지 못했어요: Mac이 꺼져 있어 하지 못했어요.');
});

test('멘션: 후보는 이름·핸들로, 부를 수 있는 봇만(r3 D6), 직접 적은 부를 수 없는 봇은 보낼 때 막고 긴 이름부터 맞춤', () => {
  const bots = [{ id: 1, name: 'CI 지킴이', handle: 'ci-guard', ownerName: '김하늘', canAsk: false }, { id: 2, name: 'CI', handle: 'ci', ownerName: '나주인', canAsk: true }];
  const c = svcMentionCandidates(bots, 'ci');
  assert.deepEqual(c.map((x) => x.id), [2]);
  assert.equal(svcMentionRole(c[0]), '서비스 봇 · 나주인 님');
  assert.equal(svcMentionRole({ ...c[0], paused: true }), '서비스 봇 · 나주인 님 · 멈춤');
  assert.match(svcMentionsOf('@CI 지킴이 봐 줘', bots).error, /김하늘 님만/);
  assert.deepEqual(svcMentionsOf('@CI 봐 줘', bots), { ids: [2], error: '' });
  assert.deepEqual(svcMentionsOf('그냥 글', bots), { ids: [], error: '' });
});

test('멘션: 봇이나 @부르기 자동 실행을 멈춰 두면 후보에 멈춤이 보이고, 부르면 묻기 전에 채널 봇과 같은 말로 막아요(정함 176)', () => {
  const on = { id: 2, name: 'CI', handle: 'ci', ownerName: '나주인', canAsk: true, state: 'on', triggers: [{ kind: 'mention', state: 'on' }, { kind: 'schedule', state: 'paused' }] };
  const resting = { ids: [], error: '쉬고 있어서 부를 수 없는 봇이 있어요.' };
  for (const [bot, off] of [[on, false], [{ ...on, state: 'paused' }, true], [{ ...on, triggers: [{ kind: 'mention', state: 'paused' }] }, true], [{ ...on, triggers: undefined }, false]]) {
    assert.equal(svcMentionCandidates([bot], 'ci')[0].paused, off);
    assert.deepEqual(svcMentionsOf('@CI 봐 줘', [bot]), off ? resting : { ids: [2], error: '' });
    assert.deepEqual(svcMentionsOf('CI 봐 줘', [bot]), { ids: [], error: '' }, '부르지 않은 글은 그대로 보내요');
  }
  assert.match(svcMentionsOf('@CI 봐 줘', [{ ...on, state: 'paused', canAsk: false }]).error, /나주인 님만/, '부를 수 없는 사람에게는 그 까닭');
});

test('부른 글 아래의 줄: 기다리는 까닭과 끝난 까닭, 멈추기는 부른 사람에게만(정함 176)', () => {
  const m = (calls, more = {}) => ({ id: 1, authorId: 1, meta: { svcMentions: [3], svcCalls: calls }, ...more });
  const rows = (calls, meId = 1, features = { svcBotStop: true }) => svcCallRows(m(calls), { meId, features });
  const wait = { bot: 3, name: '정리 봇', run: 40, state: 'waiting', until: '2026-12-02T00:20:00Z' };
  const [w] = rows([wait]);
  assert.match(w.text, /^정리 봇\u00a0· 주인 Mac이 꺼져 있어 기다려요 · .+까지$/);
  assert.deepEqual([w.run, w.bad, w.stop], [40, false, true]);
  assert.deepEqual([rows([wait], 2)[0].stop, rows([wait], 1, {})[0].stop], [false, false], '남이 부른 것 · 멈추기를 모르는 옛 서버');
  const ended = (state, error) => rows([{ bot: 3, name: '정리 봇', run: 40, state, error }]).map((r) => [r.text.split('· ')[1], r.bad, r.stop])[0];
  assert.deepEqual(ended('failed', 'expired'), ['Mac이 꺼져 있어 하지 못했어요.', true, false]);
  assert.deepEqual(ended('cancelled', 'cancelled'), ['실행을 멈췄어요.', false, false]);
  assert.deepEqual(ended('cancelled', 'unplaced'), ['채널에서 봇을 빼서 멈췄어요.', false, false]);
  assert.deepEqual(ended('failed', 'memory_hold')[0], failText('run_error'), '주인의 Mac 사정은 채널에 말하지 않아요');
  for (const none of [{}, { meta: {} }, { meta: { svcCalls: 'x' } }, m([wait], { deleted: true }), m([wait], { pending: 'sending' }), null]) assert.deepEqual(svcCallRows(none, { meId: 1 }), []);
});

test('멘션: 긴 구성원 이름, 봇 이름이 포함된 단어, 주소와 코드에서 봇을 부르지 않아요', () => {
  const bots = [{ id: 1, name: '배포', canAsk: false }, { id: 2, name: '배포 지킴이' }];
  const members = [{ name: '배포 담당' }];
  const none = { ids: [], error: '' };
  assert.deepEqual(svcMentionsOf('@배포담당 확인 부탁', bots), none);
  assert.deepEqual(svcMentionsOf('@배포 담당 확인 부탁', bots, members), none);
  assert.deepEqual(svcMentionsOf('팀@배포.com, `@배포`, https://local/@배포', bots), none);
  assert.deepEqual(svcMentionsOf('(@배포 지킴이), 확인해 줘. @배포 지킴이도 아님.', bots), { ids: [2], error: '' });
  assert.match(svcMentionsOf('@배포: 확인 부탁', bots).error, /부를 수 있어요/);
});

test('설정 제안 받기: 알려 준 방·사람만, 맞지 않으면 버림, 주인 대화가 아니면 모두 버리고 글에서는 늘 뺌', () => {
  const known = { rooms: [50], people: [8], now: NOW };
  assert.equal(cleanSetup({ type: 'place', room: 99 }, known), null);
  assert.deepEqual(cleanSetup({ type: 'place', room: 50, extra: 1 }, known), { type: 'place', room: 50 });
  assert.equal(cleanSetup({ type: 'schedule', schedule: { every: 'hour', minute: 99, tz: 'Asia/Seoul' } }, known), null);
  assert.equal(cleanSetup({ type: 'schedule', schedule: { cron: '* * * * *', tz: 'Asia/Seoul' } }, known), null, '5분보다 잦은 예약');
  assert.equal(cleanSetup({ type: 'who', whoCanAsk: 'list', people: [9] }, known), null);
  assert.equal(cleanSetup({ type: 'permission', permission: 'root' }, known), null);
  assert.equal(cleanSetup({ type: 'connect', provider: 'google' }, known), null, '아직 연결을 제안할 수 없는 공급자(Google 은 PR 12)');
  assert.deepEqual(cleanSetup({ type: 'webhook', preset: 'evil', action: 'raw', instructions: 'x', room: 50 }, known), { type: 'webhook', title: '', preset: 'generic', action: 'raw', room: 50, instructions: '' });
  const text = '켤게요.\n<ohabout-setup>{"type":"mention"}</ohabout-setup>\n<OHABOUT-SETUP >{"type":"place","room":50}</ohabout-setup>\n끝.';
  assert.deepEqual(takeSetups(text, { keep: true, known }), { text: '켤게요.\n끝.', setups: [{ type: 'mention' }, { type: 'place', room: 50 }], dropped: false });
  assert.deepEqual(takeSetups(text, { keep: false, known }), { text: '켤게요.\n끝.', setups: [], dropped: true });
  const many = Array.from({ length: 8 }, () => '<ohabout-setup>{"type":"mention"}</ohabout-setup>').join('\n');
  assert.equal(takeSetups(many, { keep: true }).setups.length, 5);
  assert.deepEqual(setupsOf([{ type: 'place', room: 50 }, { type: 'place', room: 77 }, 'x'], known), [{ type: 'place', room: 50 }]);
  const rules = setupRules({ rooms: [{ id: 50, title: '배포\n준비', placed: true }], people: [{ id: 8, name: '이동료' }] });
  assert.match(rules, /50: 배포 준비 \(채널\) · 봇을 둠/);
  assert.match(rules, /외부 연결은 아직 이 서버에서 쓸 수 없어요/);
});

test('대화 카드: 확인한 구성원만 남기고 연결 기능을 끌 때도 다른 카드의 상태를 유지해요', () => {
  const saved = [
    { type: 'connect', provider: 'gitlab' },
    { type: 'who', whoCanAsk: 'list', people: [8, 9] },
    { type: 'mention' },
  ];
  assert.deepEqual(setupCardsOf(saved, { extOn: false, people: null }), [{ index: 2, setup: { type: 'mention' } }]);
  assert.deepEqual(setupCardsOf(saved, { extOn: false, people: [8] }), [
    { index: 1, setup: { type: 'who', whoCanAsk: 'list', people: [8] } },
    { index: 2, setup: { type: 'mention' } },
  ]);
  assert.equal(setupCardsOf(saved, { extOn: true, people: [] })[0].setup.type, 'connect');
});

test('"이미 바뀌었어요": 폼에서 먼저 바꿨으면 카드가 흐려짐(웹훅은 여러 개라 늘 새로)', () => {
  const sched = cleanSetup({ type: 'schedule', schedule: { every: 'weekdays', time: '09:00', tz: 'Asia/Seoul' }, room: 50 }, { now: NOW });
  const state = { bot: { whoCanAsk: 'list', askList: [8, 9], places: [{ roomId: 50 }] }, settings: { permission: 'acceptEdits' }, triggers: [{ kind: 'schedule', schedule: { cron: '0 9 * * 1-5', tz: 'Asia/Seoul' }, targetRoom: 50 }, { kind: 'mention', state: 'paused' }] };
  assert.equal(setupDone(sched, state), true);
  assert.equal(setupDone({ ...sched, room: null }, state), false);
  assert.equal(setupDone({ type: 'mention' }, state), false, '멈춘 멘션은 아직 아님');
  assert.equal(setupDone({ type: 'place', room: 50 }, state), true);
  assert.equal(setupDone({ type: 'who', whoCanAsk: 'list', people: [9, 8] }, state), true);
  assert.equal(setupDone({ type: 'who', whoCanAsk: 'list', people: [8] }, state), false);
  assert.equal(setupDone({ type: 'permission', permission: 'acceptEdits' }, state), true);
  assert.equal(setupDone({ type: 'webhook', preset: 'generic' }, state), false);
});

test('카드 문구: 꼬리표·제목·단추·결과 줄', () => {
  const t = (id) => (id === 50 ? '배포 준비' : `#${id}`);
  const c = setupCard(cleanSetup({ type: 'schedule', title: '평일 아침 요약', schedule: { every: 'weekdays', time: '09:00', tz: 'Asia/Seoul' }, room: 50 }, { now: NOW }), { roomTitle: t, settings: { permission: 'ask' } });
  assert.deepEqual([c.kind, c.title, c.action], ['되풀이 켜기', '평일 아침 요약', '켜기']);
  assert.deepEqual(c.rows[1], ['결과', { id: 50, title: '배포 준비' }]);
  assert.equal(setupCard({ type: 'place', room: 50 }, { roomTitle: t, botName: 'CI 지킴이' }).title, '배포 준비에 CI 지킴이를 넣을까요?');
  assert.equal(setupCard({ type: 'who', whoCanAsk: 'me', people: [] }).action, '나만 남기기');
  assert.equal(setupCard({ type: 'permission', permission: 'bypass' }, { settings: { permission: 'ask' } }).title, '매번 묻기 → 묻지 않기');
});

test('사용량·핸들·알림 줄', () => {
  const runs = [{ state: 'done', endedAt: '2026-12-01T00:00:00Z', usage: { ms: 360000, inputTokens: 300000, outputTokens: 110000 } }, { state: 'running', startedAt: '2026-12-02T00:00:00Z' }, { state: 'done', endedAt: '2026-11-01T00:00:00Z', usage: { ms: 1 } }];
  assert.equal(weekUsage(runs, NOW).text, '이번 주 1번 · 6분 · 41만 토큰');
  assert.equal(weekUsage([], NOW).text, '이번 주 실행 없음');
  assert.equal(handleFrom('CI Guard!'), 'ci-guard');
  assert.equal(handleFrom('CI 지킴이'), '');
  assert.equal(handleProblem('ab'), '영문 소문자·숫자·-로 3~30자예요.');
  assert.equal(handleProblem('ci-guard'), '');
  // 서버가 거절하는 이름은 누르기 전에 알려요
  assert.equal(handleProblem('ci--guard'), '영문 소문자·숫자·-로 3~30자예요.');
  assert.equal(handleProblem('here'), '앱에서 사용하는 이름이라 선택할 수 없어요.');
  // 영어 이름: 한글 이름이면 번호, 겹치면 -2, 길어도 30자 안(MA6a-05·18)
  assert.equal(freeHandle('CI 지킴이'), 'bot-1');
  assert.equal(freeHandle('CI 지킴이', ['bot-1']), 'bot-2');
  assert.equal(freeHandle('ci-guard', ['ci-guard', 'ci-guard-2']), 'ci-guard-3');
  assert.equal(freeHandle('here'), 'here-2');
  const long = freeHandle('a'.repeat(30), ['a'.repeat(30)]);
  assert.equal(long, `${'a'.repeat(28)}-2`);
  assert.equal(handleProblem(long), '');
  assert.equal(freeName('CI 지킴이', ['ci 지킴이']), 'CI 지킴이 2');
  assert.equal(freeName('CI 지킴이', []), 'CI 지킴이');
  assert.equal(askRow({ id: 1, botName: '릴리스 봇', kind: 'tool', tool: 'Bash', createdAt: new Date(Date.now() - 180e3).toISOString() }, '배포 준비').title, '릴리스 봇 · 명령 실행 승인');
  assert.match(askRow({ id: 2, botName: 'x', kind: 'svcRun' }).title, /Mac 작업 확인/);
});

test('다시 하기와 걸린 시간·읽지 못한 봇의 상태 줄', () => {
  assert.equal(canRetryRun({ state: 'failed', kind: 'webhook', again: true }), true, '서버가 다시 할 수 있다고 하면');
  assert.equal(canRetryRun({ state: 'failed', kind: 'webhook', again: false }), false);
  assert.equal(canRetryRun({ state: 'failed', kind: 'webhook' }), false, '옛 서버: 받은 글이 남았는지 모르면 보이지 않음');
  assert.equal(canRetryRun({ state: 'cancelled', kind: 'chat' }), true);
  assert.equal(canRetryRun({ state: 'done', kind: 'chat', again: true }), false);
  assert.equal(took(3 * 86400e3 + 2 * 3600e3), '3일 2시간');
  const st = botStatus({ state: 'on', places: [{ roomId: 1 }] }, { unread: true });
  assert.notEqual(st.key, 'idle', '읽지 못한 봇을 쉬는 것처럼 보이지 않음');
});

test('템플릿 8개: 웹훅 거르기 이벤트는 프리셋이 아는 이름, 예약은 서버가 받는 모양', () => {
  assert.equal(TEMPLATES.length, 8);
  for (const t of TEMPLATES) {
    assert.equal(handleProblem(t.handle), '', t.id);
    for (const tr of t.triggers) {
      if (tr.kind === 'webhook') for (const e of tr.filter?.events || []) assert.ok(EVENTS[tr.preset].includes(e), `${t.id}: ${e}`);
      if (tr.kind === 'schedule') assert.ok(cleanSchedule({ ...tr.schedule, tz: 'Asia/Seoul' }, NOW));
    }
  }
});

test('승인 창: 서비스 봇 실행의 확인은 봇 이름·기한 없음·남이 시작한 실행 경고로 보여요', async () => {
  const { approvalNotice, approvalQuestion, approvalSubject, approveLabel } = await import('../src/lib/aiParts.js');
  const { approvalContext } = await import('../src/lib/flow.js');
  const req = { kind: 'svcRun', tool: '서비스 봇 PC 작업', svcBot: { botId: 3, botName: 'CI 지킴이', runId: 9, askId: 1 }, roomId: 5, roomTitle: '배포 준비' };
  assert.equal(approvalQuestion(req), '서비스 봇이 이 Mac에서 일해도 될까요?');
  assert.equal(approvalSubject(req), '서비스 봇이');
  const c = approvalContext(req);
  assert.match(c.sub, /서비스 봇 ‘CI 지킴이’가 실행하는 중이에요\.$/);
  assert.match(c.warn, /파일 수정은 묻지 않고/);
  assert.equal(approvalContext({ ...req, kind: 'tool', tool: 'Bash' }).warn, '');
  assert.equal(approvalQuestion({ ...req, kind: 'command', tool: 'Bash' }), '이 명령을 실행할까요?');
  const git = { ...req, kind: 'svcGitConfig', tool: 'git 설정 확인' };
  assert.equal(approvalQuestion(git), '바뀐 git 설정을 사용할까요?');
  const codex = { ...req, kind: 'svcCodexConfig', tool: 'Codex 저장소 설정으로 실행' };
  for (const [lang, title, once] of [['ko', '저장소의 Codex 설정을 사용할까요?', '이번만 승인'], ['en', "Use the repository's Codex settings?", 'Approve once']]) {
    setLocale(lang);
    try { assert.deepEqual([approvalQuestion(codex), approveLabel(codex)], [title, once], '실행할 때마다 물어 이번만'); } finally { setLocale('ko'); }
  }
  assert.equal(approvalContext(git).warn, '', '남이 시작한 실행의 경고는 Mac 작업 확인에만');
  assert.equal(askKindName(git), 'git 설정 확인');
  // 허용한 설정은 다음부터 묻지 않아 "이번만"이라고 하지 않아요
  for (const [lang, always, once] of [['ko', '승인', '이번만 승인'], ['en', 'Approve', 'Approve once']]) {
    setLocale(lang);
    try { assert.deepEqual([approveLabel(git), approveLabel(req)], [always, once]); } finally { setLocale('ko'); }
  }
  assert.equal(askKindName({ kind: 'tool', tool: 'x', svcBot: { ...req.svcBot, gitConfig: true } }), 'git 설정 확인', '폰으로 넘긴 모양');
  // 승인 방식을 넓히는 확인: 허용하면 이 Mac 이 기억하는 일이라 'Mac에서 일해도 될까요'·'이번만'이라고 하지 않아요
  const wide = { ...req, kind: 'svcPermission', tool: '승인 방식 확인', reason: '승인 방식이 넓어졌어요.' };
  assert.deepEqual([askKindName(wide), askKindName({ kind: 'tool', tool: 'x', svcBot: { ...req.svcBot, permission: true } })], ['승인 방식 확인', '승인 방식 확인']);
  assert.equal(approvalContext(wide).warn, '');
  assert.equal(approvalNotice(wide), '봇의 승인 방식을 바꿀까요?', '시스템 알림도 같은 물음');
  for (const [lang, title, button] of [['ko', '봇의 승인 방식을 바꿀까요?', '승인'], ['en', "Change the bot's approval mode?", 'Approve']]) {
    setLocale(lang);
    try { assert.deepEqual([approvalQuestion(wide), approveLabel(wide)], [title, button]); } finally { setLocale('ko'); }
  }
});
