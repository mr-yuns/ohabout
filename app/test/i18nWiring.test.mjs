// Task 3.3d: Mac 쪽 여러 부분이 따로 옮긴 글을 서로 잇는 자리들(영어는 한글이 없고, 한국어는 예전 글과 같아요).
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setLocale, t, koT } from '../core/i18n/index.mjs';
import { mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './support/flowHarness.mjs'; // electron 대역을 먼저 깔아요
import { claudeTurn } from '../electron/ai/claude.mjs';
import { SoloRunner, homeAsk, deleteAsk, narrowedNotice } from '../electron/soloRunner.mjs';
import { soloKey } from '../electron/soloScope.mjs';
import { autoAnswerNotice } from '../electron/autoAnswer.mjs';
import { koSettingName, koOptionName } from '../electron/ai/acpKo.mjs';
import { acpSettings } from '../electron/ai/acpOptions.mjs';
import { ACP_SHAPES } from './fixtures/acp-shapes.mjs';
import { E2eeError } from '../electron/e2ee.mjs';
import { E2eeError as CoreE2eeError } from '../core/e2ee.mjs';
import { PLAN_WHY } from '../electron/flow.mjs';
import { replyBack } from '../electron/serviceBots/connectTools.mjs';
import { outboundCodes, outboundProblem } from '../electron/serviceBots/extGuard.mjs';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const src = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
afterEach(() => setLocale('ko'));

test('1. 상태 줄 진행 글은 키와 함께 알려요: 받는 쪽이 자기 언어로 다시 그려요', () => {
  for (const loc of ['ko', 'en']) {
    setLocale(loc);
    const seen = [];
    const turn = claudeTurn({ onProgress: (label, info) => seen.push([label, info]) });
    turn.handle({ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10, retry_delay_ms: 500, error_status: 529 });
    const [label, info] = seen.at(-1);
    assert.equal(info.key, 'notes.local.status.retryingN');
    assert.deepEqual(info.params, { n: 2 });
    assert.equal(label, t(info.key, info.params));
    assert.equal(koT(info.key, info.params), '다시 시도하고 있어요 · 2번째');
    if (loc === 'en') assert.doesNotMatch(label, HANGUL);
  }
  assert.match(src('../electron/ai/codex.mjs'), /said\.progressKey\) sayProgress\(onProgress, said\.progressKey, said\.progressParams\)/);
});

const C1 = '11111111-1111-4111-8111-111111111111';
const soloRig = (confirm) => {
  const home = mkdtempSync(join(tmpdir(), 'ohabout-wire-'));
  const docs = join(home, 'Documents');
  mkdirSync(docs, { recursive: true });
  const asked = [];
  const marked = [];
  const store = { markFolderOk: (f) => marked.push(f), folderOk: () => false, isFolderOk: () => false };
  const solo = new SoloRunner({ aiOk: {} }, { store, home, exists: (p) => !p.endsWith('/gone'), confirm: async (q) => { asked.push(q.message); return confirm ? confirm(q) : { ok: true }; } });
  solo.folderConfirmed = () => false;
  return { solo, home, docs, asked };
};

test('2. 홈 확인·삭제 확인·좁힘 안내는 쓰는 때에 만들어요: ko 는 예전 글 그대로, en 은 한글이 없어요', () => {
  const rows = (n) => Array.from({ length: n }, (_, i) => soloKey('claude', `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`));
  const ko = [homeAsk(), narrowedNotice(), deleteAsk(rows(1)), deleteAsk(rows(2999), { busy: 3 }), deleteAsk(rows(1), { busy: 1 })];
  assert.deepEqual(ko, ['홈 폴더 전체에서 에이전트를 쓸까요? 승인 방식은 각 에이전트 설정을 따라요.', '전체 접근으로 쓰던 작업이라 읽기 전용·매번 묻기로 이어 가요.',
    '이 작업을 삭제할까요? 되돌릴 수 없어요.', '작업 2,999개를 삭제할까요? 되돌릴 수 없어요. 3개는 일하는 중이라 하던 일을 멈추고 삭제해요.',
    '이 작업을 삭제할까요? 되돌릴 수 없어요. 지금 일하는 중이라 하던 일을 멈추고 삭제해요.']);
  setLocale('en');
  const en = [homeAsk(), narrowedNotice(), deleteAsk(rows(1)), deleteAsk(rows(2999), { busy: 3 }), deleteAsk(rows(2), { busy: 1 })];
  for (const x of en) assert.doesNotMatch(x, HANGUL);
  assert.equal(en[3], "Delete 2,999 tasks? This can't be undone. 3 are working, so they will be stopped and deleted.");
  assert.equal(en[4], "Delete 2 tasks? This can't be undone. 1 is working, so it will be stopped and deleted.");
  assert.equal(homeAsk(koT), '홈 폴더 전체에서 에이전트를 쓸까요? 승인 방식은 각 에이전트 설정을 따라요.'); // t 를 넘기면 그 언어로
});

test('4. 폴더를 쓸 수 없는 까닭은 코드에서 만들어요: 확인 창 글도 한글을 이어 붙이지 않아요', async () => {
  const kos = [];
  const ens = [];
  for (const loc of ['ko', 'en']) {
    setLocale(loc);
    const { solo, home, docs } = soloRig();
    const out = loc === 'ko' ? kos : ens;
    out.push(solo.folderProblem(''), solo.folderProblem('/tmp/gone'), solo.folderProblem('/'), solo.folderIssueText(solo.folderIssue('/tmp/gone'), { here: true }), solo.folderIssueText(solo.folderIssue('/'), { here: true }), solo.folderFlag('/').locked);
    const r = soloRig();
    await r.solo.confirmFolder(r.docs, { resume: true });
    await r.solo.confirmFolder(r.docs, { resume: true, terminal: true });
    await r.solo.confirmFolder(r.home + '/Documents/x', { resume: true }).catch(() => {});
    out.push(...r.asked);
  }
  assert.equal(kos[0], '이 작업의 폴더를 알 수 없어요.');
  assert.equal(kos[1], '이 작업의 폴더를 찾을 수 없어요(옮겼거나 삭제됐어요).');
  assert.equal(kos[2], '이 작업의 폴더에서는 ohabout의 에이전트를 사용할 수 없어요. 디스크 전체는 선택할 수 없어요. 일할 폴더를 선택해 주세요.');
  assert.equal(kos[3], '이 폴더를 찾을 수 없어요(옮겼거나 삭제됐어요).');
  assert.equal(kos[4], '이 폴더에서는 ohabout의 에이전트를 사용할 수 없어요. 디스크 전체는 선택할 수 없어요. 일할 폴더를 선택해 주세요.');
  assert.equal(kos[5], '디스크 전체는 선택할 수 없어요.');
  assert.equal(kos[6], '‘Documents’ 폴더에서 에이전트를 쓸까요? ~/Documents 전체예요.');
  assert.equal(kos[7], '‘Documents’ 폴더에서 터미널을 열까요? ~/Documents 전체예요.');
  for (const x of ens) assert.doesNotMatch(x, HANGUL);
  assert.equal(ens[6], 'Use agents in "Documents"? This is all of ~/Documents.');
});

test('3. 나가는 글 검사에 걸린 것은 코드로 오고, 보여 줄 때 지금 언어의 글로 바뀌어요', async () => {
  const text = '/Users/me/svcbots/3 와 kim@example.com 을 봤어요';
  assert.deepEqual(outboundCodes(text, { paths: ['/Users/me/svcbots/3'] }), ['botPath', 'macPath', 'email']);
  const held = await replyBack({ api: async () => ({}), runId: 1, text, guard: { paths: ['/Users/me/svcbots/3'] }, confirm: async (codes) => { assert.deepEqual(codes, ['botPath', 'macPath', 'email']); return false; } });
  assert.deepEqual([held.state, held.code, held.params], ['held', 'outboundProblems', { problems: 'botPath,macPath,email' }]);
  assert.equal(held.reason, '봇 폴더·저장소 경로, 이 Mac의 사용자 이름·경로, 메일 주소', '실행 기록의 까닭은 늘 한국어');
  const card = { reply: 'held', rWhere: 'owner/repo#3', rCode: held.code, rProblems: held.params.problems };
  const ask = { what: 'PR 본문', where: 'owner/repo#3', problems: 'macPath,email' };
  assert.equal(t('notes.svc.note', card), 'owner/repo#3에 답하지 않았어요(봇 폴더·저장소 경로, 이 Mac의 사용자 이름·경로, 메일 주소).');
  assert.equal(t('notes.local.svc.outboundAsk', ask), 'PR 본문에 이 Mac의 사용자 이름·경로, 메일 주소가 들어 있어요. 그래도 쓸까요?');
  assert.equal(t('notes.local.svc.replyAsk', { ...ask, problems: 'internalHost' }), 'owner/repo#3에 보낼 답에 내부 호스트·IP가 들어 있어요. 그래도 보낼까요?');
  assert.deepEqual(outboundProblem('kim@example.com'), ['메일 주소']);
  setLocale('en');
  const enAsk = { ...ask, what: 'The PR description' };
  const en = [t('notes.svc.note', card), t('notes.local.svc.outboundAsk', enAsk), t('notes.local.svc.replyAsk', enAsk), t('main.connectTools.outboundProblems', held.params), ...outboundProblem(text, { paths: ['/Users/me/svcbots/3'] })];
  for (const x of en) assert.doesNotMatch(x, HANGUL);
  assert.equal(en[1], "The PR description contains this Mac's user name or path, email address. Use it anyway?");
  assert.equal(en[0], "Didn't reply on owner/repo#3 (it may share bot folder or repository path, this Mac's user name or path, email address).");
  // 옛 카드(한국어 이름표 목록)의 모르는 이름은 ko 처럼 그대로 보여요(모든 팩이 같은 글자 params 를 보임, core/l10n.mjs hidesParam)
  assert.equal(t('notes.svc.note', { ...card, rProblems: '메일 주소' }), "Didn't reply on owner/repo#3 (it may share 메일 주소).");
});

test('4. 일할 준비가 안 된 까닭은 코드(notReadyWhy)에서 문장마다 만들어요: ko 는 예전 글 그대로, en 은 한 문장', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const rig = (over = {}) => Object.assign(Object.create(Orchestrator.prototype), { roomUnavailable: () => false, roomDm: () => false, folderState: () => 'ok', localAgentAllowed: () => true, aiOk: {}, roomAi: new Map(), ...over });
  const cases = [
    [rig({ roomUnavailable: () => true }), 'claude', '이 채널에 더 이상 참여하지 않아', 'left'],
    [rig({ roomUnavailable: () => true, roomDm: () => true }), 'claude', '이 다이렉트 메시지에 더 이상 참여하지 않아', 'left'],
    [rig(), 'future-ai', '이 앱에서 지원하지 않는 플랫폼이 선택되어 있어요.', 'badPlatform'],
    [rig({ folderState: () => 'none' }), 'claude', '참고 폴더를 아직 선택하지 않아서', 'noFolder'],
    [rig({ folderState: () => 'missing' }), 'claude', '참고 폴더를 찾을 수 없어서(옮겼거나 삭제됐어요)', 'folderGone'],
    [rig({ aiOk: { codex: false } }), 'codex', '이 Mac에서 Codex를 실행할 수 없어서', 'cantRun'],
  ];
  const sentences = [];
  for (const [o, ai, clause, code] of cases) {
    const why = o.notReadyWhy(1, ai);
    assert.equal(why.code, code);
    assert.equal(o.notReadyReason(1, ai), clause, `ko ${code}`);
    sentences.push(['notReadyCheck', `${clause} 작업 공간에서 확인해 주세요.`], ['notReadyWsUse', `${clause} 지금은 작업 공간을 사용할 수 없어요.`], ['notReadySummary', `${clause} 지금은 요약할 수 없어요.`]);
    assert.equal(t('notes.local.orch.notReadyCheck', why), `${clause} 작업 공간에서 확인해 주세요.`);
    assert.equal(t('notes.local.orch.notReadyWsUse', why), `${clause} 지금은 작업 공간을 사용할 수 없어요.`);
    assert.equal(t('notes.local.orch.notReadySummary', why), `${clause} 지금은 요약할 수 없어요.`);
    assert.equal(t('notes.local.orch.notReadyResearch', { ...why, again: false }), `${clause} 조사할 수 없어요.`);
    assert.equal(t('notes.local.orch.notReadyResearch', { ...why, again: true }), `${clause} 다시 조사할 수 없어요.`);
    assert.equal(t('main.app.workAreaCantUsed', why), `${clause} 지금은 작업 공간을 사용할 수 없어요.`);
    assert.equal(t('main.app.commandsCantRunRight', why), `${clause} 지금은 명령을 실행할 수 없어요.`);
    assert.equal(t('main.app.questionsCantAskedRight', why), `${clause} 지금은 물어볼 수 없어요.`);
    assert.equal(t('notes.local.flow.notReadyPlan', why), `${clause} ${PLAN_WHY.not_ready}`);
  }
  assert.equal(rig().notReadyWhy(1, 'claude'), null);
  assert.equal(rig().notReadyReason(1, 'claude'), '');
  assert.equal(rig().isReady(1, 'claude'), true);
  for (const [k, text] of Object.entries(PLAN_WHY)) if (k !== 'not_ready') assert.equal(t(`notes.local.flow.planWhy.${k}`), text);
  setLocale('en');
  const en = [];
  for (const [o, ai] of cases) {
    const why = o.notReadyWhy(1, ai);
    en.push(o.notReadyReason(1, ai));
    for (const key of ['notes.local.orch.notReadyCheck', 'notes.local.orch.notReadyWsUse', 'notes.local.orch.notReadySummary', 'notes.local.orch.notReadyResearch', 'main.app.workAreaCantUsed', 'main.app.commandsCantRunRight', 'main.app.questionsCantAskedRight', 'notes.local.flow.notReadyPlan']) en.push(t(key, { ...why, again: true }));
  }
  for (const k of [...Object.keys(PLAN_WHY).filter((x) => x !== 'not_ready'), 'other']) en.push(t(`notes.local.flow.planWhy.${k}`));
  for (const x of en) assert.doesNotMatch(x, HANGUL);
  assert.equal(en[0], "You're no longer in this channel.");
  assert.equal(en[1], "You're no longer in this channel. Check it in the work area.");
  assert.equal(t('main.app.workAreaCantUsed', { code: 'cantRun', name: 'Codex' }), "Codex can't run on this Mac. The work area can't be used right now.");
});

test('13. 우리가 쓴 오류는 localError 로 던져 화면이 그대로 보여 줘요(남은 new Error(t(...)) 가 없어요)', () => {
  for (const f of ['orchestrator.mjs', 'soloRunner.mjs', 'serviceBots/home.mjs', 'main.mjs', 'flowRunner.mjs']) assert.doesNotMatch(src(`../electron/${f}`), /new Error\((?:t|tr)\(/, f);
  const main = src('../electron/main.mjs');
  assert.doesNotMatch(main, /new Error\(risk\.reason\)/);
  assert.equal((main.match(/throw localError\(risk\.reason\)/g) || []).length, 2);
  assert.match(src('../electron/serviceBots/home.mjs'), /localError\(tr\('notes\.local\.svc\.home\.badBotId'\)\)/);
});

test('7. 받은 질문 자동 조사 안내는 autoAnswerNotice() 로 쓰는 때에 만들어요', () => {
  assert.doesNotMatch(src('../electron/orchestrator.mjs'), /AUTO_ANSWER_NOTICE/);
  assert.match(src('../electron/orchestrator.mjs'), /this\.emit\('notice', roomId, autoAnswerNotice\(\)\)/);
  assert.equal(autoAnswerNotice(), '받은 질문은 내 봇이 바로 조사하지 않아요. 설정에서 바꿀 수 있어요.');
  setLocale('en');
  assert.doesNotMatch(autoAnswerNotice(), HANGUL);
});

test('8. 위험한 설정을 확인하는 줄은 agents 사전의 설정·값 이름으로 만들어요', () => {
  const lines = (loc) => {
    setLocale(loc);
    const out = [];
    for (const [agent, shape] of Object.entries(ACP_SHAPES)) {
      for (const st of acpSettings(shape)) for (const o of st.options || []) out.push(t('main.app.settingItem', { setting: koSettingName(agent, st), option: koOptionName(agent, st, o.value) }));
    }
    return out;
  };
  const ko = lines('ko');
  const en = lines('en');
  assert.ok(ko.length > 10 && ko.length === en.length);
  assert.ok(ko.some((x) => /‘.+’$/.test(x)) && ko.every((x) => /^.+ ‘.+’$/.test(x)));
  for (const x of en) { assert.doesNotMatch(x, HANGUL); assert.match(x, /^.+ ".+"$/); }
  assert.match(src('../electron/main.mjs'), /t\('main\.app\.settingItem', \{ setting: koSettingName\(ai, s\), option: koOptionName\(ai, s, r\.value\) \}\)/);
});

test('9. 암호 처리 오류의 화면 글은 core.e2ee.* 한 벌만 써요(메인의 main.e2ee.* 는 없어요)', () => {
  const codes = ['bad_format', 'bad_key', 'decrypt_failed', 'swapped', 'key_mismatch', 'key_unlinked', 'trust_broken', 'trust_version', 'login_mismatch', 'bad_replacement_proof'];
  const seen = [];
  E2eeError.localize = (key) => { seen.push(key); return key ? t(key) : ''; };
  try {
    for (const loc of ['ko', 'en']) {
      setLocale(loc);
      for (const code of codes) {
        const mac = new E2eeError(code, 'detail');
        const screen = new CoreE2eeError(code, 'detail');
        assert.match(seen.at(-1), /^core\.e2ee\./, code);
        assert.equal(mac.message, t(screen.key), `${loc} ${code}: Mac 의 글과 화면의 글이 같아요`);
        if (loc === 'en') assert.doesNotMatch(mac.message, HANGUL);
        if (loc === 'en') assert.doesNotMatch(mac.message, /\b(key|fingerprint|signature|cipher|encrypt|decrypt|security number)/i);
      }
    }
    // 한국어는 훅이 없을 때(서버 시험의 사본)의 글과 한 글자도 같아요
    setLocale('ko');
    E2eeError.localize = undefined;
    for (const code of codes) assert.equal(new E2eeError(code, 'detail').message, t(new CoreE2eeError(code, 'detail').key), code);
  } finally { delete E2eeError.localize; }
  assert.match(src('../electron/main.mjs'), /E2eeError\.localize = \(key\) => \(key \? t\(key\) : ''\);/);
  assert.doesNotMatch(src('../electron/main.mjs'), /E2EE_TEXT_KEY|main\.e2ee\./);
});

// 3.3d 14: 한도 풀리는 시각은 읽는 쪽 시간대·ICU 와 무관한 같은 글(훅 달력 when 과 같은 방식)
test('3.3d 14 limitHit/limitWarn reset time is deterministic in ko and en', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const ko = createI18n('ko');
  const en = createI18n('en');
  const at = (iso) => Date.parse(iso);
  const k = (iso, tz) => ko.t('notes.local.status.limitHit', { limit: '', at: at(iso), tz });
  // 같은 순간이 보낸 쪽 시간대로 읽혀요(읽는 쪽 TZ 환경과 무관).
  assert.equal(k('2026-12-08T03:00:00Z', 'Asia/Seoul'), '사용 한도에 닿았어요. 12월 8일 오후 12:00에 풀려요.');
  assert.match(k('2026-12-07T15:00:00Z', 'Asia/Seoul'), /12월 8일 오전 12:00에 풀려요/); // 자정
  assert.match(k('2026-12-08T03:00:00Z', 'Asia/Seoul'), /12월 8일 오후 12:00에 풀려요/); // 정오
  assert.match(k('2026-12-08T03:00:00Z', 'America/Los_Angeles'), /12월 7일 오후 7:00에 풀려요/);
  assert.match(k('2026-12-08T03:05:00Z', 'Asia/Seoul'), /오후 12:05에 풀려요/);
  // tz 가 없거나 잘못되면 Asia/Seoul
  assert.match(k('2026-12-08T03:00:00Z', undefined), /12월 8일 오후 12:00/);
  assert.match(k('2026-12-08T03:00:00Z', 'Not/AZone'), /12월 8일 오후 12:00/);
  assert.match(ko.t('notes.local.status.limitWarn', { limit: '', pct: 90, at: at('2026-12-08T03:00:00Z'), tz: 'Asia/Seoul' }), /12월 8일 오후 12:00에 다시 채워져요/);
  const process_tz = process.env.TZ;
  try {
    process.env.TZ = 'Pacific/Auckland';
    assert.match(k('2026-12-08T03:00:00Z', 'Asia/Seoul'), /12월 8일 오후 12:00/);
  } finally { if (process_tz === undefined) delete process.env.TZ; else process.env.TZ = process_tz; }
  // en: 같은 순간·보낸 쪽 시간대, 한글 없음
  const e = en.t('notes.local.status.limitHit', { limit: '', at: at('2026-12-08T03:00:00Z'), tz: 'America/Los_Angeles' });
  assert.doesNotMatch(e, /[가-힣]/);
  assert.match(e, /December 7/);
  assert.match(e, /7:00/);
});

// 3.3d 15: main.mjs 가 방 말 도우미(roomTerms)를 부를 때 t 를 빼먹지 않아요(en 화면에서 한국어 조사 짝이 새지 않게)
test('3.3d 15 main.mjs passes t to every roomTerms where helper', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../electron/main.mjs', import.meta.url), 'utf8');
  const bare = src.match(/\b(?:thisRoom|roomWord|thatRoom)\((?:[^()]|\([^()]*\))*?, '[^']*'\)/g) || [];
  assert.deepEqual(bare, []);
  assert.deepEqual(src.match(/channelOf\((?:ch|channel)\)/g) || [], []);
  const { createI18n } = await import('../core/i18n/index.mjs');
  const { roomWord } = await import('../core/roomTerms.mjs');
  assert.doesNotMatch(roomWord('dm', '에서', createI18n('en').t), /[가-힣]/);
  assert.equal(roomWord('dm', '에서'), '다이렉트 메시지에서');
});

// 3.3d 11: 폰으로 나가는 기록 줄에 wsSwitch(어느 AI 로, 몇 개)가 실려요. 글(text)은 한국어 그대로.
test('3.3d 11 remote log keeps wsSwitch on session lines', async () => {
  const { slimEntry } = await import('../electron/remoteAi.mjs');
  const line = { id: 's1', type: 'session', text: 'Claude로 바꿨어요 · 그사이 한 일 3개를 넘겨요', wsSwitch: { from: 'kiro', to: 'claude', count: 3 }, at: '2026-12-08T00:00:00Z' };
  const out = slimEntry(line);
  assert.deepEqual(out.wsSwitch, { to: 'claude', name: 'Claude', count: 3 });
  assert.equal(out.text, line.text);
  assert.equal(slimEntry({ id: 's2', type: 'session', text: '옛 줄' }).wsSwitch, undefined);
  assert.equal(slimEntry({ id: 's3', type: 'me', text: 'x', wsSwitch: { to: 'claude', count: 1 } }).wsSwitch, undefined);
  assert.deepEqual(slimEntry({ ...line, wsSwitch: { to: 'codex', count: -2 } }).wsSwitch, { to: 'codex', name: 'Codex', count: 0 });
});

// 3.3d 12: 단계 이름이 든 확인 창·알림은 보는 사람 언어로, 기록(text)은 한국어 그대로(단계 이름은 저장된 이름)
test('3.3d 12 stage labels render in the viewer language, ko text keeps the Korean stage name', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const { advanceQuestion, joinQuestion, planText } = await import('../electron/flow.mjs');
  const { stageLabel } = await import('../electron/stageRoles.mjs');
  const en = createI18n('en').t;
  const label = (name) => stageLabel({ label: name }, en);
  // ko: 한국어 그대로(기본 인자 koT)
  assert.equal(advanceQuestion('주문 취소 개선', '기획 확정'), '‘주문 취소 개선’ 채널을 ‘기획 확정’ 단계로 넘길까요?');
  assert.equal(planText('기획(기술검토 포함)', [{ title: '표 만들기' }], [{}]), '‘기획(기술검토 포함)’ 단계에서 할 일 1개와 질문 1개를 제안했어요.\n- 표 만들기');
  assert.equal(planText('디자인 결정', [], [], [1, 2]), '‘디자인 결정’ 단계에서 보류한 일이 2개 있어요.');
  assert.equal(planText('디자인 결정', [], []), '지금 제안할 할 일이나 질문이 없어요.');
  assert.equal(joinQuestion('개발'), '‘개발’ 채널의 작업 흐름에 내 봇도 참여할까요?');
  // en: 기본 단계 이름은 영어 이름으로, 직접 쓴 이름은 그대로, 한글 없음
  const asks = [
    advanceQuestion('Orders', label('디자인 결정'), {}, en),
    advanceQuestion('Orders', label('디자인 결정'), { empty: true }, en),
    advanceQuestion('Orders', label('검증·확정'), { unanswered: true, judged: true, fromLabel: label('구현') }, en),
    advanceQuestion('Orders', label('검증·확정'), { unanswered: true, fromLabel: label('구현') }, en),
    advanceQuestion('Orders', label('검증·확정'), { reviewer: 'Sam', reviewers: 3 }, en),
    joinQuestion('Orders', en),
    planText(label('기획(기술검토 포함)'), [{ title: 'Write spec' }], [{}, {}], [], en),
    planText(label('구현'), [], [], [1], en),
    planText(label('구현'), [], [], [], en),
  ];
  for (const a of asks) assert.doesNotMatch(a, /[가-힣]/, a);
  assert.match(asks[0], /"Orders" channel to the ".+" stage\?$/);
  assert.equal(asks[0], `Move the "Orders" channel to the "${en('stages.stage.designDecision')}" stage?`);
  assert.match(asks[4], /^Sam and 2 others are reviewing/);
  assert.match(asks[6], /^Suggested 1 to-do and 2 questions for the "/);
  assert.equal(advanceQuestion('Orders', label('내가 쓴 단계'), {}, en), 'Move the "Orders" channel to the "내가 쓴 단계" stage?');
});

// 3.3d 10: 이 Mac 언어로 옮긴 값(비밀값 종류)이 한국어 기록 줄에 섞이지 않고, 영어 화면 글에는 영어로만 들어가요
test('3.3d 10 secret kinds: Korean for log lines, Mac language for the screen', async () => {
  const { Orchestrator } = await import('../electron/orchestrator.mjs');
  const { setLocale, getLocale, koT, t } = await import('../core/i18n/index.mjs');
  const was = getLocale();
  const body = '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----';
  const screen = (loc) => { setLocale(loc); try { return Orchestrator.prototype.screenOut.call({}, body); } finally { setLocale(was); } };
  const ko = screen('ko');
  const en = screen('en');
  assert.deepEqual(ko.kinds, [koT('main.secretText.privateKey')]);
  assert.deepEqual(ko.logKinds, ko.kinds);
  assert.deepEqual(en.logKinds, ko.kinds, '기록 줄에는 어느 언어든 한국어 이름');
  assert.doesNotMatch(en.kinds.join(), /[가-힣]/);
  assert.equal(getLocale(), was);
  assert.deepEqual(Orchestrator.prototype.screenOut.call({}, 'hello').logKinds, []);
  // 넘기기 카드 글: 이 Mac 언어로(en 은 한글 없음), ko 는 기존 글 그대로
  const { handoffText } = await import('../core/botHandoff.mjs');
  const { createI18n } = await import('../core/i18n/index.mjs');
  assert.doesNotMatch(handoffText(createI18n('en').t).secretFound(en.kinds[0]), /[가-힣]/);
  assert.equal(handoffText(koT).secretFound('x'), (await import('../core/botHandoff.mjs')).HANDOFF_TEXT.secretFound('x'));
  void t;
});

test('3.3d 10 sensitiveReason follows the Mac language (ko unchanged, en has no Hangul)', async () => {
  const { sensitiveReason } = await import('../electron/flow.mjs');
  const { setLocale, getLocale } = await import('../core/i18n/index.mjs');
  const was = getLocale();
  try {
    setLocale('ko');
    assert.match(sensitiveReason('접속 정보', 'password=hunter2hunter2'), /^비밀값처럼 보이는 부분이 있어요: .+ 비밀값이 아니면 그대로 올려 주세요\.$/);
    setLocale('en');
    const en = sensitiveReason('login', 'password=hunter2hunter2');
    assert.match(en, /^Part of it looks like a secret: /);
    assert.doesNotMatch(en, /[가-힣]/);
  } finally { setLocale(was); }
});

// 3.3d 10 (fix round 1): 한국어 상수 안내 오류는 한국어 글에 key·params 를 달아 화면이 자기 언어로 그려요
test('3.3d 10 keyed friendly errors: Korean message, key/params render without Hangul in en', async () => {
  const { keyedFriendly } = await import('../electron/keyedError.mjs');
  const { wsText } = await import('../core/workspaceText.mjs');
  const { switchText } = await import('../core/workspaceSwitch.mjs');
  const { handoffText } = await import('../core/botHandoff.mjs');
  const { flowStartText } = await import('../core/flowStart.mjs');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const { ipcErrorKey } = await import('../electron/ipcErrorKey.mjs');
  const en = createI18n('en').t;
  const cases = [
    keyedFriendly((tr) => wsText(tr).openFirst, { code: 'no_workspace' }),
    keyedFriendly((tr) => wsText(tr).otherMacPhone('Mini'), { code: 'ws_elsewhere' }),
    keyedFriendly((tr) => switchText(tr).busy, { code: 'ws_busy' }),
    keyedFriendly((tr) => switchText(tr).notReady({ code: 'left' }), { code: 'not_ready' }),
    keyedFriendly((tr) => handoffText(tr).carriedAlready, { code: 'carried' }),
    keyedFriendly((tr) => flowStartText(tr).busy, 'busy'),
  ];
  for (const e of cases) {
    assert.match(e.message, /[가-힣]/, 'message 는 한국어');
    assert.equal(e.friendly, true);
    const k = ipcErrorKey(e);
    assert.ok(k.key && en.has(k.key), k.key);
    assert.doesNotMatch(en(k.key, k.params), /[가-힣]/, k.key);
  }
  assert.equal(cases[5].code, 'busy');
  assert.equal(cases[0].message, wsText((await import('../core/i18n/index.mjs')).koT).openFirst);
  assert.match(cases[3].message, /바꿀 수 없어요\.$/);
  assert.match(en(ipcErrorKey(cases[3]).key, ipcErrorKey(cases[3]).params), /^.+ You can't change it right now\.$/);
});

// 3.3d 4 (fix round 1): 영어 화면은 까닭 문장 뒤에 이어 붙는 문장이 대문자로 시작하고 한글이 없어요(문장이 깨지지 않게)
test('3.3d 4 en reasons glue into whole sentences', async () => {
  const { createI18n } = await import('../core/i18n/index.mjs');
  const en = createI18n('en').t;
  const ko = createI18n('ko').t;
  for (const code of ['left', 'badPlatform', 'noFolder', 'folderGone', 'cantRun']) {
    const reason = en(`main.notReady.${code}`, { code, name: 'Claude', room: 'channel' });
    const outs = [
      en('workspace.panel.notReady', { reason }),
      en('flow.notReady.withReason', { reason, tail: en('flow.notReady.tail') }),
      en('chat.room.notReadyWs', { reason }),
      en('chat.room.notReadyBot', { reason }),
      en('core.switch.notReady', { code, name: 'Claude', room: 'channel' }),
    ];
    for (const o of outs) {
      assert.doesNotMatch(o, /[가-힣]/, o);
      assert.doesNotMatch(o, /[.?!] [a-z]/, `문장이 소문자로 이어짐: ${o}`);
    }
    assert.ok(outs[1].startsWith(reason), outs[1]);
  }
  // ko 는 그대로
  assert.equal(ko('workspace.panel.notReady', { reason: '내 봇이 쉬어서' }), '내 봇이 쉬어서 지금은 작업 공간에서 일할 수 없어요.');
});

// 3.3d 12 (fix round 1): 할 일 없음·제안 없음 기록과 비슷한 할 일 까닭도 영어 화면에서는 영어로 그려요
test('3.3d 12 passed / empty plan / duplicate lines render per language', async () => {
  const { createI18n, koT } = await import('../core/i18n/index.mjs');
  const en = createI18n('en').t;
  const label = (n) => (await_stage ? await_stage({ label: n }, en) : n);
  const { stageLabel: await_stage } = await import('../electron/stageRoles.mjs');
  assert.equal(koT('notes.local.flowRun.passed', { stage: '검증·확정', why: '' }), '‘검증·확정’ 단계에서는 내 역할이 할 일이 없다고 판단했어요.');
  assert.equal(koT('notes.local.flowRun.passed', { stage: '구현', why: '범위 밖' }), '‘구현’ 단계에서는 내 역할이 할 일이 없다고 판단했어요. 범위 밖');
  assert.equal(koT('notes.local.flowRun.planSummary', { stage: '구현', items: 0, questions: 0, held: 0 }), '지금 제안할 할 일이나 질문이 없어요.');
  assert.equal(koT('notes.local.flowRun.dupDone', { list: '「a」' }), '끝낸 할 일과 비슷해요: 「a」.');
  assert.equal(koT('notes.local.flowRun.dupOpen', { list: '「a」' }), '이미 올라온 할 일과 비슷해요: 「a」.');
  const lines = [
    en('notes.local.flowRun.passed', { stage: label('검증·확정'), why: 'Out of scope' }),
    en('notes.local.flowRun.planSummary', { stage: label('구현'), items: 0, questions: 0, held: 0 }),
    en('notes.local.flowRun.dupDone', { list: '「a」' }),
    en('notes.local.flowRun.dupOpen', { list: '「a」' }),
  ];
  for (const l of lines.slice(0, 2)) assert.doesNotMatch(l, /[가-힣]/, l);
  assert.doesNotMatch(lines[2].replace(/「a」/g, ''), /[가-힣]/);
  assert.doesNotMatch(lines[3].replace(/「a」/g, ''), /[가-힣]/);
});

// 3.3d 10 M-2: 비밀값 종류는 코드(재료)로 실어 각 쪽이 자기 언어로 그려요
test('3.3d 10 secret kind codes render per language; Korean record stays byte-identical', async () => {
  const { screenBotAnswer, kindNames } = await import('../electron/secretText.mjs');
  const { createI18n, koT, setLocale, getLocale } = await import('../core/i18n/index.mjs');
  const { handoffText } = await import('../core/botHandoff.mjs');
  const en = createI18n('en').t;
  const ko = createI18n('ko').t;
  const was = getLocale();
  const key = '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY-----';
  const wrapped = `config: ${Buffer.from('password=hunter2hunter2!').toString('base64')}`;
  try {
    for (const body of [key, 'token=ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD', wrapped]) {
      setLocale('en');
      const out = screenBotAnswer(body, {});
      assert.ok(out.kindDescs.length, body);
      assert.doesNotMatch(out.kinds.join(), /[가-힣]/, 'en 화면 이름에는 한글 없음');
      const codes = JSON.stringify(out.kindDescs.slice(0, 3));
      const msgEn = en('bots.handoff.secretFound', { codes });
      assert.doesNotMatch(msgEn, /[가-힣]/, msgEn);
      assert.ok(msgEn.includes(out.kinds.slice(0, 3).join(', ')), msgEn);
      // 한국어 쪽(폰이 한국어): 이 Mac 이 영어여도 한국어 이름
      const koNames = kindNames(out.kindDescs, koT);
      assert.ok(ko('bots.handoff.secretFound', { codes }).includes(`(${koNames.slice(0, 3).join(', ')})`));
      assert.equal(ko('bots.handoff.secretFound', { codes }), handoffText(koT).secretFound(koNames.slice(0, 3).join(', ')), '한국어 기록 글은 그대로');
    }
  } finally { setLocale(was); }
  assert.equal(ko('bots.handoff.secretFound', { kinds: '개인 키' }), '비밀값처럼 보이는 글이 있어 공유하지 않았어요(개인 키). 수정한 뒤 다시 공유해 주세요.');
});

// 데스크톱 알림: 서버의 한국어 DM 제목은 이 Mac 언어로(한국어는 예전과 같은 글)
test('3.3d desktop notification DM title is rendered with the Mac t', async () => {
  const { notifyRoomTitle } = await import('../electron/notifyTitle.mjs');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const en = createI18n('en').t;
  const ko = createI18n('ko').t;
  const dm = { roomId: 5, from: 'Sam', roomTitle: '다이렉트 메시지' };
  assert.equal(notifyRoomTitle(dm, { dm: true }, ko), '다이렉트 메시지', 'ko 는 예전 제목 그대로');
  assert.equal(notifyRoomTitle(dm, null, ko), '다이렉트 메시지');
  assert.equal(notifyRoomTitle({ ...dm, from: '' }, { dm: true }, ko), '다이렉트 메시지');
  assert.equal(notifyRoomTitle(dm, { dm: true }, en), 'Direct message');
  assert.equal(notifyRoomTitle({ roomTitle: '개발' }, { dm: false }, en), '개발');
});

// 담당 역할 검사 오류: 서버에는 한국어 글, 화면은 key 로 보는 사람 언어
test('3.3d stage role problems carry a dictionary key', async () => {
  const { cleanStageRoles } = await import('../electron/stageRoles.mjs');
  const { createI18n } = await import('../core/i18n/index.mjs');
  const en = createI18n('en').t;
  for (const input of ['x', [''], ['가'.repeat(30)], ['a', 'b', 'c', 'd', 'e', 'f']]) {
    const r = cleanStageRoles(input);
    assert.match(r.problem, /[가-힣]/);
    assert.ok(en.has(r.problemKey), r.problemKey);
    assert.doesNotMatch(en(r.problemKey, r.problemParams), /[가-힣]/);
  }
});

test('3.3d install command carries ?lang for registered non-ko languages only', async () => {
  const { installCommand } = await import('../electron/update.mjs');
  const url = 'https://room.example.com';
  assert.equal(installCommand(url, 'ko'), `curl -fsSL ${url}/install.sh | bash`);
  assert.equal(installCommand(url, 'en'), `curl -fsSL "${url}/install.sh?lang=en" | bash`);
  assert.equal(installCommand(url, 'xx; rm -rf'), `curl -fsSL ${url}/install.sh | bash`);
  assert.equal(installCommand(url, undefined), `curl -fsSL ${url}/install.sh | bash`);
});
