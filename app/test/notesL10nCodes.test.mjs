// 앱이 쓴 서비스 봇 카드·요약·상태 글이 문장 대신 코드와 날것의 값을 실어, 보는 사람 언어로 다시 그려지는지(3.3a 고침 1회차).
// ko 글은 예전 글과 한 글자도 같고, en 글에는 한국어 문장이 섞이지 않아요(봇이 쓴 답 같은 날것은 그대로).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './support/flowHarness.mjs'; // electron 대역(조정부를 가져오기 전에)
import * as e2ee from '../electron/e2ee.mjs';
import { KeyVault } from '../electron/keys.mjs';
import { Content } from '../electron/content.mjs';
import { createI18n, getLocale, koT, setLocale } from '../core/i18n/index.mjs';
import { L10N_PARAMS_MAX, cleanL10n } from '../core/l10n.mjs';
import { cardNote, summaryL10n, noteText } from '../electron/serviceBots/post.mjs';
import { cardOf } from '../src/lib/serviceBots.js';
import { runSummaryView } from '../core/serviceBotText.mjs';
import { runDid } from '../src/lib/svcText.js';
import { claudeStatus, codexStatus } from '../electron/ai/statusLine.mjs';
import { clipShell } from '../electron/ai/shell.mjs';
import { aiLimitOf } from '../electron/soloRunner.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const original = getLocale();
after(() => setLocale(original));
const HANGUL = /[가-힣]/;
const tEn = createI18n('en').t;
const tKo = createI18n('ko').t;
const view = (lang, n) => { const was = getLocale(); setLocale(lang); try { return cardOf(n.text, {}, n.l10n).text; } finally { setLocale(was); } };

test('끝 카드: 원본 답 한 줄만 있어도, 작업 폴더 메모와 함께여도 번역 칸으로 보는 사람 언어로 그려요(I1)', () => {
  const replyOnly = cardNote({ state: 'done', result: '', reply: { reply: 'sent', rSrc: 'mail' } });
  assert.equal(replyOnly.text, '끝났어요.\n\n(그 이메일에 답했어요.)');
  assert.equal(view('ko', replyOnly), replyOnly.text);
  assert.equal(view('en', replyOnly), 'Done.\n\n(Replied on that email.)');

  const both = cardNote({ state: 'done', result: '답이에요', noteCode: 'pushFailed', nBranch: 'svc/x', reply: { reply: 'held', rSrc: 'mail', rCode: 'owner' } });
  assert.equal(both.text, '답이에요\n\n(브랜치 svc/x를 올리지 못했어요(주인 git 로그인을 확인해 주세요).\n그 이메일에 답하지 않았어요(주인 확인).)');
  assert.equal(view('ko', both), both.text);
  assert.equal(view('en', both), "답이에요\n\n(Couldn't push branch svc/x (check the owner's git sign-in).\nDidn't reply on that email (not confirmed by the owner).)");
});

test('결과 코드·덧붙임 코드: ko 글은 예전 문장과 같고 en 글에 한국어 문장이 없어요(I2)', () => {
  const suggested = cardNote({ state: 'done', result: '@suggested', rN: 3 });
  assert.equal(suggested.text, '제안 3개를 남겼어요.');
  assert.equal(view('en', suggested), 'Left 3 suggestions.');
  const noLook = cardNote({ state: 'done', result: '@noLook' });
  assert.equal(noLook.text, '둘러볼 연결·저장소가 없어 에이전트를 부르지 않았어요.');
  assert.ok(!HANGUL.test(view('en', noLook)));
  // 덧붙임(tail): 예전 실행기가 봇 답 끝에 붙이던 한국어 줄과 한 글자도 같아요
  const denied = cardNote({ state: 'done', result: '봇 답', tail: 'pcDenied' });
  assert.equal(denied.text, '봇 답\n\n(봇 주인이 이 Mac에서 하는 작업을 허용하지 않았어요.)');
  assert.equal(view('en', denied), "봇 답\n\n(The bot's owner didn't allow the work on this Mac.)");
  const acp = koT('notes.svc.runText', { result: '답', tail: 'acpSafe' });
  assert.equal(acp, '답\n\n(남의 글로 시작한 실행은 ACP 에이전트로 이 Mac에서 이어 일하지 않아요. 이 일을 PC에서 하려면 봇 플랫폼을 Claude Code·Codex 로 바꿔 주세요.)');
});

test('실행 요약: 잠근 코드로 열 때 보는 사람 언어로 그리고, 재료가 없는 옛 요약은 그대로(I2)', () => {
  const outcome = { code: '@tidied', text: koT('notes.svc.runText', { result: '@tidied' }), reply: { reply: 'sent', rSrc: 'event' } };
  const sealed = { text: outcome.text, note: noteText(outcome), l10n: summaryL10n(outcome) };
  assert.equal(sealed.text, '기억을 정리했어요.');
  assert.equal(sealed.note, '그 일정에 답했어요.');
  const en = runSummaryView(sealed, tEn);
  assert.equal(en.text, 'Tidied up the memory.');
  assert.equal(en.note, 'Replied on that event.');
  // 봇이 쓴 답 + 덧붙임: 한국어 덧붙임 줄을 떼고 결과로 쓴 뒤 덧붙임만 보는 사람 언어로
  const answer = { text: koT('notes.svc.runText', { result: '봇의 답', tail: 'pcDenied' }), note: '', l10n: summaryL10n({ tail: 'pcDenied' }) };
  assert.equal(answer.l10n.lang, 'ko');
  assert.equal(runSummaryView(answer, tEn).text, "봇의 답\n\n(The bot's owner didn't allow the work on this Mac.)");
  // 영어 Mac 이 쓴 요약: 영어 덧붙임 줄을 lang 으로 떼어 내고, ko 로 보는 사람에게는 한국어 덧붙임으로
  setLocale('en');
  const enAnswer = { text: createI18n('en').t('notes.svc.runText', { result: 'The answer', tail: 'pcDenied' }), note: '', l10n: summaryL10n({ tail: 'pcDenied' }) };
  setLocale('ko');
  assert.equal(enAnswer.l10n.lang, 'en');
  assert.equal(runSummaryView(enAnswer, tKo).text, 'The answer\n\n(봇 주인이 이 Mac에서 하는 작업을 허용하지 않았어요.)');
  assert.equal(runSummaryView(enAnswer, tEn).text, enAnswer.text);
  // 모르는 언어(lang)면 덧붙임 줄을 떼지 못하니 두 번 그리지 않아요
  const odd = { ...enAnswer, l10n: { ...enAnswer.l10n, lang: 'xx' } };
  assert.equal(runSummaryView(odd, tKo).text, enAnswer.text);
  // 옛 요약(lang 없음)은 한국어로 보고 떼어 내요
  const { lang: _drop, ...oldL10n } = answer.l10n;
  assert.equal(runSummaryView({ ...answer, l10n: oldL10n }, tEn).text, "봇의 답\n\n(The bot's owner didn't allow the work on this Mac.)");
  const old = { text: '옛 요약', note: '옛 덧붙임' };
  assert.equal(runSummaryView(old, tEn), old);
  assert.deepEqual(runSummaryView(sealed, tKo), sealed);
  assert.equal(runSummaryView(answer, tKo).text, answer.text);
});

test('원본 답 보류·작업 폴더 메모·Google 오류: 코드로 싣고, 모르는 코드는 옛 글이나 일반 문구로(I3)', () => {
  // 쓴 사람이 en 이면 카드 글은 영어로 잠기고(lang 'en'), ko 로 보는 사람은 번역 칸으로 한국어를 봐요
  setLocale('en');
  const held = cardNote({ state: 'done', result: '', reply: { reply: 'held', rSrc: 'mail', rCode: 'outbound', rProblems: '메일 주소' } });
  setLocale('ko');
  // 모르는 이름(옛 카드의 한국어 이름 등)은 모든 팩이 그대로 보여요(core/l10n.mjs: 모든 팩이 같은 글자 params 를 보여야 해요)
  assert.equal(held.text, "Done.\n\n(Didn't reply on that email (it may share 메일 주소).)");
  assert.equal(held.l10n.lang, 'en');
  assert.equal(view('ko', held), '끝났어요.\n\n(그 이메일에 답하지 않았어요(메일 주소).)');
  assert.equal(view('en', held), held.text);
  assert.equal(view('en', cardNote({ state: 'done', result: '', reply: { reply: 'held', rSrc: 'mail', rCode: 'outbound', rProblems: '' } })), "Done.\n\n(Didn't reply on that email (it may share something private).)");
  // ko 로 쓴 카드는 예전 글과 한 글자도 같아요(lang 'ko')
  const heldKo = cardNote({ state: 'done', result: '', reply: { reply: 'held', rSrc: 'mail', rCode: 'outbound', rProblems: '메일 주소' } });
  assert.equal(heldKo.text, '끝났어요.\n\n(그 이메일에 답하지 않았어요(메일 주소).)');
  assert.equal(heldKo.l10n.lang, 'ko');
  const legacyHeld = cardNote({ state: 'done', result: '', reply: { reply: 'held', rSrc: 'mail', rReason: '@secret' } });
  assert.equal(view('en', legacyHeld), "Done.\n\n(Didn't reply on that email (couldn't hide the secrets).)");
  for (const code of ['blocked', 'noRemote', 'pushHeld', 'pushFailed', 'notForge', 'noPrUrl', 'prFailed']) {
    const n = cardNote({ state: 'done', result: '', noteCode: code, nBranch: 'svc/x', nProblem: 'p' });
    assert.ok(HANGUL.test(n.text), code);
    assert.ok(!HANGUL.test(view('en', n)), `${code}: ${view('en', n)}`);
  }
  const google = cardNote({ state: 'done', result: '', reply: { reply: 'googleError', rSrc: 'event', rError: '@scope' } });
  assert.match(view('en', google), /no consent to edit events/);
  const unknown = cardNote({ state: 'done', result: '', reply: { reply: 'googleError', rSrc: 'event', rError: '@zzz' } });
  assert.match(view('en', unknown), /\(Google error\)/);
  setLocale('ko');
});

test('사용 한도: 코드(ai_limit·resetAt)로 먼저 알아보고, 옛 한국어 글은 대비로만(I4)', () => {
  const at = new Date(2026, 11, 8, 14, 40).getTime();
  assert.deepEqual(aiLimitOf({ code: 'ai_limit', resetAt: at }, new Error('Claude usage limit')), { aiLimit: true, limitWhen: '14:40', limitUntil: at + 60e3 });
  assert.deepEqual(aiLimitOf({ code: 'ai_limit' }, new Error('x')), { aiLimit: true });
  assert.equal(aiLimitOf(new Error('x'), new Error('x')), null);
  assert.deepEqual(aiLimitOf({ code: 'ai_limit', resetAt: at }, null), { aiLimit: true, limitWhen: '14:40', limitUntil: at + 60e3 }); // friendlyAiError 가 실행부 오류(e)에 코드를 달아요
  assert.equal(aiLimitOf({}, new Error('Claude 사용 한도에 걸렸어요. 오후 2:40 이후에 다시 할 수 있어요.')).limitWhen, '14:40'); // hangul-ok: legacy text
});

test('진행 줄: 도구를 쓰는 중(kind tool)은 글과 상관없이 가리고, 키가 있으면 방에 알리는 글은 한국어 사전 글(I4)', () => {
  const sent = [];
  const fake = Object.create(Orchestrator.prototype);
  Object.assign(fake, { running: new Map([[1, { awaiting: 0 }]]), conn: { send: (m) => sent.push(m.label) }, emit() {} });
  const shared = (label, info) => { sent.length = 0; Orchestrator.prototype.progress.call(fake, 1, label, { info }); return sent[0]; };
  assert.equal(shared('Using a tool: Bash ls ~/private', { key: null, params: {}, kind: 'tool' }), '도구로 확인하고 있어요'); // hangul-ok: shared label
  assert.equal(shared('Retrying · attempt 2', { key: 'notes.local.status.retryingN', params: { n: 2 }, kind: 'status' }), '다시 시도하고 있어요 · 2번째'); // hangul-ok: shared label
  assert.equal(shared('Thinking', { key: null, params: {}, kind: 'status' }), 'Thinking');
  assert.equal(shared('도구를 쓰고 있어요 · Bash'), '도구로 확인하고 있어요'); // hangul-ok: legacy label without info
});

test('상태 줄: 알림은 지금 앱 언어로 쓰고 같은 키·params 를 함께 내요', () => {
  setLocale('en');
  const at = Date.UTC(2026, 10, 17, 6, 0) / 1000;
  const hit = claudeStatus({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'five_hour', resetsAt: at } }, new Set());
  assert.match(hit.notice.text, /^Reached the 5-hour usage limit\. It resets .+\.$/);
  assert.equal(hit.notice.key, 'notes.local.status.limitHit');
  assert.match(koT(hit.notice.key, hit.notice.params), /^5시간 사용 한도에 닿았어요\. .+에 풀려요\.$/);
  const retry = claudeStatus({ type: 'system', subtype: 'api_retry', attempt: 2 });
  assert.equal(retry.progress, 'Retrying · attempt 2');
  assert.equal(koT(retry.progressKey, retry.progressParams), '다시 시도하고 있어요 · 2번째');
  assert.equal(codexStatus('model/rerouted', { fromModel: 'a', toModel: 'b' }).notice.text, 'Answering with b instead of a.');
  assert.equal(codexStatus('configWarning', { summary: 'Codex is ignoring 2 unrecognized configuration settings. `x` is ignored.' }).notice.text, '2 unknown Codex settings (x) will be ignored.');
  for (const s of [codexStatus('thread/compacted', {}), claudeStatus({ type: 'system', subtype: 'status', status: null, compact_result: 'failed' })]) assert.ok(!HANGUL.test(s.notice.text));
  setLocale('ko');
});

test('셸 메모: 모델이 읽는 잘린 출력은 앱 언어와 상관없이 한국어 표시를 써요', () => {
  setLocale('en');
  const long = 'x'.repeat(9000);
  assert.match(clipShell(long, 8000, koT), /\n… \(1,000자 생략\) …\n/); // hangul-ok: the model-facing marker
  setLocale('ko');
});

test('번역 칸 크기: 본문 상한(UTF-8)까지 싣고, 넘으면 번역 칸 없이 한국어 글만 올려요(I6)', async () => {
  assert.equal(L10N_PARAMS_MAX, 64 * 1024);
  assert.ok(cleanL10n({ key: 'notes.flow.done', params: { title: 't', summary: '가'.repeat(20000), handoff: false } }));
  assert.equal(cleanL10n({ key: 'notes.flow.done', params: { title: 't', summary: '가'.repeat(22000), handoff: false } }), null);
  const pair = e2ee.generateKeyPair();
  const sign = e2ee.generateSignKeyPair();
  const vault = new KeyVault({ api: async () => { throw new Error('offline'); } });
  vault.open({ userId: 1, publicKey: pair.publicKey, privateKey: pair.privateKey, ...sign });
  vault.roomKeys.set(7, new Map([[1, e2ee.newKey()]]));
  vault.rooms.set(7, { version: 1, stale: false, spaceId: 1, visibility: 'private', joined: true });
  const content = new Content({ vault, api: async () => ({ members: [] }) });
  const post = async (summary) => {
    const params = { title: '할 일', summary, handoff: false };
    const body = koT('notes.flow.done', params);
    const out = await content.seal('POST', '/api/rooms/7/messages', { kind: 'ai_note', asAi: true, body, l10n: { key: 'notes.flow.done', params }, meta: { shared: true } });
    return { body, out, opened: content.openMessage({ id: 9, roomId: 7, kind: 'ai_note', authorId: 1, authorName: 'D', keyVersion: 1, body: out.body, meta: {}, createdAt: '2026-12-08T01:00:00Z' }) };
  };
  const mid = await post('가'.repeat(12000));
  assert.equal(mid.opened.l10n?.key, 'notes.flow.done');
  const ascii = await post('a'.repeat(19900));
  assert.equal(ascii.opened.l10n?.key, 'notes.flow.done');
  // 봉인한 방 메시지 상한(SEALED_MAX 100000자) 안에 글+번역 칸이 들지 않으면 번역 칸만 빼요: 글은 그대로 올라가요
  const big = await post('가'.repeat(19900));
  assert.ok(big.out.body.length <= 100000);
  assert.equal(big.opened.l10n, undefined);
  assert.equal(big.opened.body, big.body);
});

test('실행 기록의 걸음: 남긴 "@…" 코드는 보는 사람 언어의 글로, 에이전트가 알린 글은 그대로(Mac 봇 홈)', () => {
  const steps = ['@work', '@more:1:3', 'Bash 실행'];
  const live = (list, t) => list.map((step) => t('notes.svc.step', { step }));
  assert.deepEqual(live(steps, tKo), ['일하는 중', '앞 메시지를 더 읽는 중 (1/3)', 'Bash 실행']);
  assert.deepEqual(live(steps, tEn), ['Working', 'Reading earlier messages (1/3)', 'Bash 실행']);
  assert.deepEqual(live(['저장소 읽기'], tEn), ['저장소 읽기']); // 옛 기록(한국어 글)은 그대로
  // 끝난 실행(봇 홈의 최근 결과·자동 실행의 지난 기록)은 한 일만 지난 말로: 상태만 알리는 걸음은 빼고 같은 일은 한 번(DM-196)
  const pg = ['@prepare', '@work', '@pg:thinking:', '@pg:readFiles:', '@pg:runCommand:', '@pg:readFiles:', '@pg:mcpTool:Jira%20MCP', '@pg:nope:', '@more:1:3', '@push', '저장소 읽기'];
  assert.deepEqual(runDid(pg, tKo), ['파일을 읽음', '명령을 실행함', 'Jira MCP 도구를 사용함', '앞 메시지를 더 읽음', '바꾼 것을 올림', '저장소 읽기']);
  assert.deepEqual(runDid(pg.slice(0, -1), tEn), ['Read files', 'Ran commands', 'Used Jira MCP tools', 'Read more earlier messages', 'Pushed changes']);
  assert.deepEqual(runDid(undefined, tEn), []);
  assert.match(readFileSync(new URL('../src/components/ServiceBotRuns.jsx', import.meta.url), 'utf8'), /runDid\(log\?\.steps, t\)/);
});

test('Google 원본 답 실패: 코드와 HTTP 상태로 싣고, ko 글은 google/service.mjs 의 오류 글과 같아요', () => {
  const card = (rError) => cardNote({ state: 'done', result: '', reply: { reply: 'googleError', rSrc: 'event', rError } });
  assert.equal(card('@google:403').text, '끝났어요.\n\n(그 일정에 답하지 못했어요(Google이 403로 답했어요.).)');
  assert.equal(card('@google').text, '끝났어요.\n\n(그 일정에 답하지 못했어요(Google에 닿지 못했어요.).)');
  assert.equal(card('@keychain').text, '끝났어요.\n\n(그 일정에 답하지 못했어요(이 Mac 키체인을 쓸 수 없어 Google 연결을 열 수 없어요.).)');
  assert.equal(view('en', card('@google:403')), "Done.\n\n(Couldn't reply on that event (Google answered with 403).)");
  assert.equal(view('en', card('@scope')), "Done.\n\n(Couldn't reply on that event (the Google sign-in has no consent to edit events).)");
  setLocale('ko');
});

test('Google 연결 오류·모르는 오류: 날것(detail·Google 쪽 글)으로 ko 글은 예전과 한 글자도 같고, en 은 모르는 오류만 날것의 글 그대로', () => {
  // 실행기(runner.mjs)가 Google 오류 e 로 싣는 재료와 같은 모양, 예전 ko 글은 `${where}에 답하지 못했어요(${e.message || 'Google 오류'}).`
  const paramsOf = (e) => ({ reply: 'googleError', rWhere: '‘주간 회의’ 일정', rSrc: 'event', rError: e?.code ? `@${e.code}${/^\d{3}$/.test(String(e.status ?? '')) ? `:${e.status}` : ''}` : '', rDetail: e?.detail ?? '', rReason: String(e?.message || '') });
  const errors = [
    Object.assign(new Error('Google에 닿지 못했어요(20초).'), { code: 'network', detail: 20 }),
    Object.assign(new Error('Google에 닿지 못했어요(ECONNRESET).'), { code: 'network', detail: 'ECONNRESET' }),
    Object.assign(new Error('Google에 닿지 못했어요(network).'), { code: 'network', detail: 'network' }),
    Object.assign(new Error('로그인한 뒤에 Google 을 이을 수 있어요.'), { code: 'logged_out' }),
    Object.assign(new Error('Google이 500로 답했어요.'), { code: 'google', status: 500 }),
    new Error('fetch failed'),
  ];
  for (const e of errors) {
    const n = cardNote({ state: 'done', result: '', reply: paramsOf(e) });
    assert.equal(n.text, `끝났어요.\n\n(‘주간 회의’ 일정에 답하지 못했어요(${e.message || 'Google 오류'}).)`, e.message);
    assert.equal(view('ko', n), n.text);
    // en 은 아는 코드면 영어 글, 모르는 오류면 ko 처럼 날것의 글(Mac 의 오류 글)을 그대로 보여요(모든 팩이 같은 글자 params 를 보임, core/l10n.mjs hidesParam).
    const shown = view('en', n).replace('‘주간 회의’ 일정', '');
    assert.ok(!HANGUL.test(shown) || shown.includes(`(${e.message}).`), shown);
  }
  assert.equal(cardNote({ state: 'done', result: '', reply: { reply: 'googleError', rSrc: 'event' } }).text, '끝났어요.\n\n(그 일정에 답하지 못했어요(Google 오류).)');
  setLocale('ko');
});

test('요약의 글 언어는 답 글을 그린 때 적어 둔 언어(outcome.lang)를 따르고, 없으면 지금 언어', () => {
  assert.equal(summaryL10n({ tail: 'pcDenied', lang: 'en' }).lang, 'en');
  assert.equal(typeof summaryL10n({ tail: 'pcDenied' }).lang, 'string');
});
