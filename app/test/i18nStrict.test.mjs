// 한국어 검사 엄격 모드(8.1)에서 열쇠로 옮긴 남은 글: 한국어는 옛 글과 한 글자도 다르지 않고(message 그대로),
// 영어로 그리면 한글이 없어야 해요. 오류는 key·params 를 싣고 message 는 한국어 그대로예요(화면이 key 로 그림).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createI18n } from '../core/i18n/index.mjs';
import { checkApi } from '../core/apiPath.mjs';
import { Connection } from '../core/connection.mjs';
import { saveSealed, sealAtRest } from '../core/sealed.mjs';
import { chatAskBody } from '../core/serviceBotInbox.mjs';
import { BotMemoryStore } from '../core/botMemoryStore.mjs';
import { generateKeyPair } from '../core/e2ee.mjs';

const HANGUL = /[ᄀ-ᇿ㄰-㆏가-힯]/;
const en = createI18n('en');
const caught = async (fn) => { try { await fn(); } catch (e) { return e; } throw new Error('did not throw'); };
// 오류 하나: 한국어 message 가 옛 글과 같고, key 로 그린 영어에 한글이 없어요.
function keyed(e, ko) {
  assert.equal(e.message, ko);
  assert.ok(e.key, `key for ${ko}`);
  const text = en.t(e.key, e.params);
  assert.ok(text && text !== e.key, `en text for ${e.key}`);
  assert.doesNotMatch(text, HANGUL, `${e.key}: ${text}`);
  return text;
}

test('apiPath: 막은 요청 방식·주소는 core.api.* 열쇠를 실어요', async () => {
  keyed(await caught(() => checkApi('TRACE', '/api/x')), '사용할 수 없는 요청 방식이에요.');
  keyed(await caught(() => checkApi('GET', '/nope')), '요청 주소가 맞지 않아요.');
  keyed(await caught(() => checkApi('POST', '/api/x?y=1')), '요청 주소가 맞지 않아요.');
});

test('connection: 앱이 쓰는 연결 오류는 core.conn.* 열쇠를 싣고, 서버가 준 글은 그대로 써요', async () => {
  const json = (status, body) => async () => ({ ok: status < 400, status, json: async () => body, headers: new Map() });
  const conn = (fetch) => { const c = new Connection({ fetch }); c.configure({ serverUrl: 'https://room.example', token: 't' }); return c; };
  const down = conn(async () => { throw new TypeError('fetch failed'); });
  const unreachable = await caught(() => down.api('POST', '/api/x', {}));
  assert.equal(unreachable.code, 'offline');
  assert.equal(keyed(unreachable, '지금 서버에 연결할 수 없어요. 네트워크를 확인하고 잠시 뒤 다시 시도해 주세요. 계속되면 관리자에게 문의해 주세요.'), "Can't connect to the server right now. Check your network and try again in a moment. If it keeps happening, contact your admin.");
  down.everConnected = true;
  keyed(await caught(() => down.api('POST', '/api/x', {})), '서버와 연결이 끊겨 있어요. 다시 연결되면 다시 시도해 주세요.');
  keyed(await caught(() => down.upload('/api/files', new Uint8Array(1))), '파일을 올리지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
  keyed(await caught(() => down.download('/api/files/1')), '파일을 받지 못했어요. 연결을 확인하고 다시 시도해 주세요.');
  keyed(await caught(() => down.probe('https://other.example')), '이 주소에 연결할 수 없어요. 주소와 네트워크를 확인해 주세요.');
  keyed(await caught(() => down.api('GET', 'https://evil.example/api/x')), '요청 주소가 맞지 않아요.');
  keyed(await caught(() => conn(json(502, null)).api('GET', '/api/x')), '서버가 잠시 응답하지 않아요. 조금 뒤에 다시 시도해 주세요.');
  keyed(await caught(() => conn(json(404, 'nope')).api('GET', '/api/x')), '지금 서버에 연결할 수 없어요. 잠시 뒤 다시 시도하거나 관리자에게 문의해 주세요.');
  keyed(await caught(() => conn(json(429, { error: { code: 'too_fast' } })).api('GET', '/api/x')), '요청이 너무 잦아요. 잠시 뒤에 다시 시도해 주세요.');
  keyed(await caught(() => conn(json(413, { error: { code: 'file_too_large', message: 'file_too_large' } })).upload('/api/files', new Uint8Array(1))), '파일이 너무 커요. 하나에 20MB까지 올릴 수 있어요.');
  keyed(await caught(() => conn(json(500, { error: { code: 'oops' } })).upload('/api/files', new Uint8Array(1))), '파일을 올리지 못했어요.');
  keyed(await caught(() => conn(json(500, { error: {} })).download('/api/files/1')), '파일을 받지 못했어요.');
  // 서버가 요청 언어로 쓴 안내는 열쇠 없이 그대로
  const told = await caught(() => conn(json(400, { error: { code: 'bad_name', message: 'Name is too long.' } })).api('POST', '/api/x', {}));
  assert.equal(told.message, 'Name is too long.');
  assert.equal(told.key, undefined);
});

test('sealed·서비스 봇 대화·방 기억: 화면까지 닿는 안내는 열쇠를 실어요', async () => {
  const pair = generateKeyPair();
  const me = { userId: 7, publicKey: pair.publicKey, privateKey: pair.privateKey };
  const tooBig = await caught(() => sealAtRest('x'.repeat(300 * 1024), me, { key: 'botmem:1', rev: 1 }));
  assert.equal(tooBig.code, 'too_large');
  keyed(tooBig, '저장할 값이 너무 커요.');
  const old = await caught(() => saveSealed({ api: async () => { throw Object.assign(new Error('stale'), { code: 'stale', detail: { rev: 1 } }); }, me, key: 'botmem:1', value: {}, baseRev: 3 }));
  assert.equal(old.code, 'rollback');
  keyed(old, '서버의 값이 이 기기가 본 것보다 오래됐어요.');
  keyed(await caught(() => saveSealed({ api: async () => ({}), me, key: 'botmem:1', value: {}, tries: 0 })), '저장하지 못했어요. 다시 시도해 주세요.');
  keyed(await caught(() => chatAskBody(me, 3, { text: '  ' })), '보낼 글을 적어 주세요.');
  const long = await caught(() => chatAskBody(me, 3, { text: 'x'.repeat(4001) }));
  assert.equal(long.code, 'bad_request');
  assert.equal(keyed(long, '한 번에 4,000자까지 보낼 수 있어요.'), 'You can send up to 4,000 characters at a time.');
  const store = new BotMemoryStore({ api: async () => ({}), me: () => me });
  keyed(await caught(() => store.load(0)), '채널·다이렉트 메시지 번호가 맞지 않아요.');
});

test('aiError: AI 실행부 오류 안내는 이 Mac 의 언어로 쓰고, 한도가 풀리는 때는 글이 아니라 시각으로 읽어요', async () => {
  const { friendlyAiError } = await import('../electron/aiError.mjs');
  const { getLocale, setLocale } = await import('../core/i18n/index.mjs');
  const cases = [
    [new Error('model_not_found'), 'Claude Code에서 이 모델을 사용할 수 없어요. 모델 메뉴에서 다시 선택해 주세요.'],
    [Object.assign(new Error('spawn claude ENOENT'), { code: 'missing' }), 'Claude Code를 실행하지 못했어요. 설치를 확인해 주세요.'],
    [new Error('usage limit reached · resets 3:05pm'), 'Claude Code 사용 한도에 걸렸어요. 오후 3:05 이후에 다시 할 수 있어요.'],
    [new Error('rate limit, try again at 14:05'), 'Claude Code 사용 한도에 걸렸어요. 14:05 이후에 다시 할 수 있어요.'],
    [new Error('429 Too Many Requests'), 'Claude Code 사용 한도에 걸렸어요. 한도가 풀린 뒤 다시 시도해 주세요.'],
    [new Error('401 Unauthorized'), 'Claude Code 로그인이 필요해요. Claude 앱이나 터미널에서 로그인한 뒤 다시 시도해 주세요.'],
    [new Error('ECONNRESET'), 'Claude Code에 연결하지 못했어요. 인터넷 연결을 확인하고 잠시 뒤에 다시 시도해 주세요.'],
    [new Error(''), 'Claude Code 작업을 끝내지 못했어요.'],
    [new Error('weird thing'), 'Claude Code가 알려 준 오류를 그대로 옮겨요: weird thing'],
  ];
  const before = getLocale();
  try {
    setLocale('ko');
    for (const [e, ko] of cases) assert.equal(friendlyAiError(e, 'claude'), ko);
    setLocale('en');
    for (const [e] of cases) assert.doesNotMatch(friendlyAiError(e, 'claude'), HANGUL);
    assert.equal(friendlyAiError(new Error('usage limit reached · resets 3:05pm'), 'claude'), 'Claude Code hit its usage limit. You can try again after 3:05 PM.');
    const limited = new Error('usage limit reached · resets 3:05pm');
    friendlyAiError(limited, 'claude');
    assert.equal(limited.code, 'ai_limit');
    const at = new Date(limited.resetAt);
    assert.deepEqual([at.getHours(), at.getMinutes()], [15, 5]);
    assert.ok(limited.resetAt > Date.now() - 1000);
  } finally { setLocale(before); }
});

test('진행 이름표: 방에는 한국어 원본을 알리고, 화면은 같은 열쇠로 보는 사람의 언어로 그려요', async () => {
  const { jobLabel, shownJobLabel } = await import('../core/jobLabel.mjs');
  const { progressText } = await import('../src/lib/format.js');
  const { getLocale, setLocale } = await import('../core/i18n/index.mjs');
  const before = getLocale();
  try {
    setLocale('en');
    assert.equal(jobLabel('processing'), '처리하는 중');
    assert.equal(jobLabel('review'), '작성한 답을 담당자가 확인하고 있어요');
    for (const id of ['handoff', 'mention', 'redraft', 'investigate', 'reinvestigate', 'approval', 'resume', 'download', 'editedQuestion', 'processing',
      'command', 'background', 'catchUp', 'polish', 'tool', 'review', 'flowPlan', 'flowWork', 'soloWait']) {
      assert.match(jobLabel(id), HANGUL, id);
      assert.doesNotMatch(shownJobLabel(jobLabel(id)), HANGUL, id);
    }
    assert.doesNotMatch(progressText('놓친 내용을 요약하고 있어요'), HANGUL);
    assert.equal(shownJobLabel('Reading files'), 'Reading files');
    setLocale('ko');
    assert.equal(shownJobLabel(jobLabel('catchUp')), '놓친 내용을 요약하고 있어요');
  } finally { setLocale(before); }
});

test('작업 흐름 검토 안내·세션 이름·질문한 사람: 한국어는 옛 글 그대로, 영어로 그리면 한글이 없어요', async () => {
  const { groundedPlanItems, resolveQuestions, parsePlan } = await import('../electron/flow.mjs');
  const { getLocale, setLocale, koT, t } = await import('../core/i18n/index.mjs');
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: '지영' }, { userId: 3, name: '민수' }, { userId: 4, name: '민수' }];
  const { heldLineText } = await import('../src/lib/flow.js');
  const QS = [{ name: '없는사람', text: '언제 해요?' }, { name: '민수', text: '어느 쪽?' }, { name: '나', text: '내 질문' }, { name: '지영', text: '비밀번호를 알려 주세요' }];
  // 이 Mac 화면에 보이는 모양: 메모는 tr: t, 보류 줄은 heldLineText
  const run = () => {
    const notes = [];
    groundedPlanItems([{ title: '로그인 화면', note: '그리기', evidenceId: 'G9' }], [{ id: 'G1', title: '다른 것', quote: '원문' }], notes);
    const r = resolveQuestions(QS, members, 1, ['누구에게 물을지 모르는 줄'], { tr: t });
    const held = parsePlan('[판단]\n있음\n[할 일]\n없음\n[보류]\n- 운영 DB 비밀번호 제공 | 담당자\n').held.map(heldLineText);
    return [...notes, ...r.notes, ...held];
  };
  const before = getLocale();
  try {
    setLocale('ko');
    assert.deepEqual(run(), [
      '「로그인 화면」의 문서 근거를 확인할 수 없어 제외했어요.',
      '‘없는사람’ 님을 이 채널에서 찾지 못해 질문을 올리지 않았어요. 질문: 언제 해요?',
      '‘민수’ 님이 이 채널에 여러 명이라 질문을 올리지 않았어요. 질문: 어느 쪽?',
      '나에게 하는 질문이라 올리지 않았어요. 질문: 내 질문',
      '인증 정보의 원문을 요청하는 질문을 제외했어요. 접근이 필요한 업무는 담당자가 권한을 확인한 뒤 진행해 주세요.',
      '누구에게 묻는지 알 수 없어 올리지 않았어요: 누구에게 물을지 모르는 줄',
      '접근 권한 확인 | 인증 정보를 관리하는 담당자의 확인이 필요해요.',
    ]);
    assert.equal(t('notes.local.flowRun.trimmed', { max: 3, titles: ['가', '나'] }), '지금 할 일이 많아 앞의 3개만 남겼어요: 「가」, 「나」.');
    assert.equal(t('notes.local.flowRun.blockedAsk', { title: '배포', names: ['지영', '민수'] }), '「배포」 할 일이 막혀 지영 님, 민수 님에게 물어보려고 해요.');
    assert.equal(t('agents.session.flow', { title: '결제' }), '결제 · 작업 흐름');
    assert.equal(t('agents.session.branch', { name: t('agents.session.untitled') }), '작업 분기');
    assert.equal(koT('notes.local.orch.asker', { name: '지영', bot: true, role: '기획' }), '지영님의 봇 (기획)');
    setLocale('en');
    // 구성원이 보는 칸(반환 사유)과 저장하는 보류 줄은 쓴 사람(이 Mac)의 언어(기본 tr 은 t)
    const shared = resolveQuestions(QS, members, 1, ['누구에게 물을지 모르는 줄']).notes;
    assert.equal(shared.length, 5);
    for (const line of shared.map((l) => l.replace(/없는사람|언제 해요\?|민수|어느 쪽\?|내 질문|누구에게 물을지 모르는 줄/g, ''))) assert.doesNotMatch(line, HANGUL, line);
    assert.equal(shared[4], "Couldn't tell who the question was for, so it wasn't posted: 누구에게 물을지 모르는 줄");
    const enHeld = parsePlan('[판단]\n있음\n[할 일]\n없음\n[보류]\n- 운영 DB 비밀번호 제공 | 담당자\n').held;
    assert.deepEqual(enHeld, ['Check access | The person who manages credentials needs to confirm.']);
    // 영어로 저장된 보류 줄도 알아봐요: 한국어 화면에서는 한국어로, 영어 화면에서는 그대로
    assert.equal(heldLineText(enHeld[0]), enHeld[0]);
    setLocale('ko');
    assert.equal(heldLineText(enHeld[0]), '접근 권한 확인 | 인증 정보를 관리하는 담당자의 확인이 필요해요.');
    assert.equal(heldLineText('로그인 | The owner needs to decide.'), '로그인 | 담당자의 결정이 필요해요.');
    assert.equal(heldLineText('로그인 | Needs the owner to connect a work environment or provide run results.'), '로그인 | 담당자의 작업 환경 연결 또는 실행 결과가 필요해요.');
    assert.equal(heldLineText('화면 명세 | The source needs checking.'), '화면 명세 | 원문 확인이 필요해요.');
    setLocale('en');
    assert.equal(heldLineText('로그인 | 담당자의 결정이 필요해요.'), `로그인 | ${t('notes.local.flowRun.heldDecision')}`);
    assert.equal(heldLineText('화면 명세 | 원문 확인이 필요해요.'), '화면 명세 | The source needs checking.');
    assert.doesNotMatch(heldLineText(`x | ${koT('notes.local.flowRun.heldEnv')}`), HANGUL);
    assert.equal(heldLineText('AI 가 쓴 줄 | 그대로'), 'AI 가 쓴 줄 | 그대로');
    const shown = run().map((line) => line.replace(/로그인 화면|없는사람|언제 해요\?|민수|어느 쪽\?|내 질문|누구에게 물을지 모르는 줄/g, ''));
    for (const line of shown) assert.doesNotMatch(line, HANGUL, line);
    for (const [key, p] of [
      ['notes.local.flowRun.recipientUnknown', { question: 'q' }], ['notes.local.flowRun.ownerUnknown', { title: 'x', owner: 'y' }],
      ['notes.local.flowRun.alreadyListed', { title: 'x' }], ['notes.local.flowRun.trimmed', { max: 2, titles: ['a'] }],
      ['notes.local.flowRun.heldDecision', {}], ['notes.local.flowRun.heldEnv', {}], ['notes.local.flowRun.heldUnread', {}], ['notes.local.flowRun.briefTask', { stage: 's' }],
      ['notes.local.flowRun.planTask', { stage: 's' }], ['notes.local.flowRun.rowExtra', { title: 'x' }], ['notes.local.flowRun.rowAnswered', { title: 'x' }],
      ['notes.local.flowRun.rowStart', { title: 'x' }], ['notes.local.flowRun.askSelf', { title: 'x' }], ['notes.local.flowRun.blockedNoAsker', { title: 'x' }],
      ['notes.local.flowRun.selfLater', { text: 'x' }], ['notes.local.flowRun.blockedAsk', { title: 'x', names: ['a', 'b'] }], ['notes.local.flowRun.done', { title: 'x' }],
      ['notes.local.flowRun.answerKept', { title: 'x' }], ['notes.local.flowRun.busyHere', {}], ['notes.local.flowRun.askPostFailedTo', { name: 'a', error: 'e' }],
      ['notes.local.flowRun.proofHead', {}], ['notes.local.flow.docSwap', { title: 'x' }], ['notes.local.flow.ownerConflict', { title: 'x' }],
      ['notes.local.orch.asker', { name: 'Kim', bot: true, role: 'QA' }], ['agents.session.flow', { title: 'x' }], ['agents.session.branch', { name: 'x' }],
      ['agents.session.untitled', {}], ['bots.svcAuto.checkedRepo', {}], ['flow.member', {}],
    ]) {
      const text = t(key, p);
      assert.ok(text && text !== key, key);
      assert.doesNotMatch(text, HANGUL, `${key}: ${text}`);
    }
    assert.equal(t('notes.local.orch.asker', { name: 'Kim', bot: true, role: 'QA' }), "Kim's bot (QA)");
  } finally { setLocale(before); }
});

test('막혔는데 물어볼 사람이 없음(@noAsker): 반환 사유에는 쓴 사람(이 Mac)의 언어 메모를 그대로 실어요', async () => {
  const { FlowRunner } = await import('../electron/flowRunner.mjs');
  const calls = [];
  const self = { o: { store: { room: () => ({ folder: '/work', extraFolders: [] }) } }, giveUp: (...a) => calls.push(a) };
  const task = { id: 5, title: '배포', stageId: 's1' };
  await FlowRunner.prototype.settle.call(self, 1, { room: {} }, task, { status: 'blocked', share: '범위를 정하지 못했어요.', handoff: '' }, [],
    ["Couldn't tell who the question was for, so it wasn't posted: x"], [], null, {});
  assert.equal(calls.length, 1);
  assert.equal(calls[0][2], '@noAsker');
  assert.equal(calls[0][3], "범위를 정하지 못했어요.\nCouldn't tell who the question was for, so it wasn't posted: x");
});

test('서비스 봇 PC 작업 확인의 "어디서": 이벤트 이름과 곳 이름표를 이 Mac 의 언어로 그려요(sourceWhere)', async () => {
  const { sourceWhere } = await import('../electron/serviceBots/policy.mjs');
  const { getLocale, setLocale } = await import('../core/i18n/index.mjs');
  const gh = { kind: 'ext', source: 'github', ext: { label: 'acme/api 태그 v1', l10n: { key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'acme/api', tail: 'v1' } } } };
  const mail = { kind: 'ext', source: 'gmail', ext: { label: '메일 스레드', l10n: { key: 'hooks.extLabel.mailThread', params: {} } } };
  const mailRef = { label: '이메일 ‘회의’', l10n: { key: 'hooks.extLabel.gmail', params: { subject: 'Weekly', none: false } } };
  const before = getLocale();
  try {
    setLocale('ko');
    assert.deepEqual(sourceWhere(gh, { kind: 'event', event: 'ci.failed' }), { where: 'GitHub 이벤트(CI 실패) · acme/api 태그 v1', who: 'GitHub 이벤트(CI 실패)로 시작한' });
    setLocale('en');
    const cases = [
      [gh, { kind: 'event', event: 'ci.failed' }], [gh, { kind: 'event', event: 'tag' }], [gh, { kind: 'call' }],
      [{ ...gh, source: 'gitlab', ext: { label: 'g/a 배포 prod', l10n: { key: 'hooks.extLabel.gitlab', params: { lk: 'deploy', repo: 'g/a', tail: 'prod' } } } }, { kind: 'event', event: 'pipeline.failed' }],
      [{ kind: 'ext', source: 'jira', ext: { label: 'KEY-1' } }, { kind: 'event', event: 'issue.transitioned' }],
      [{ kind: 'ext', source: 'slack', ext: { label: '#general' } }, { kind: 'event', event: 'thread' }],
      [mail, { kind: 'event', event: 'mail', ref: mailRef }],
      [{ kind: 'ext', source: 'calendar', ext: { label: '일정', l10n: { key: 'hooks.extLabel.calendarItem', params: {} } } }, { kind: 'event', event: 'invite' }],
    ];
    for (const [item, payload] of cases) {
      const r = sourceWhere(item, payload, {});
      assert.doesNotMatch(`${r.where} ${r.who}`, HANGUL, JSON.stringify(r));
    }
    assert.match(sourceWhere(gh, { kind: 'event', event: 'ci.failed' }).where, /CI failed/);
    assert.match(sourceWhere(mail, { kind: 'event', event: 'mail', ref: mailRef }).where, /Weekly/);
    // 모르는 이벤트 코드는 그대로
    assert.match(sourceWhere(gh, { kind: 'event', event: 'brand.new' }).where, /brand\.new/);
  } finally { setLocale(before); }
});

test('외부 곳 이름표(ref.label): 저장은 쓴 사람 언어, 화면은 ref.l10n 으로 보는 사람 언어로(옛 자료는 label 그대로)', async () => {
  const { extLabelText, extAskTitle, extReplyText } = await import('../core/serviceBotText.mjs');
  const svcText = await import('../src/lib/svcText.js');
  const { ghClassify } = await import('../core/hookPresets/github.mjs');
  const { glClassify } = await import('../core/hookPresets/gitlab.mjs');
  const { gmailEventText, calendarEventText } = await import('../core/hookPresets/google.mjs');
  const { getLocale, setLocale, koT, t } = await import('../core/i18n/index.mjs');
  const repository = { full_name: 'acme/api', private: true };
  const evs = [
    ...[].concat(ghClassify('push', { ref: 'refs/tags/v1.2', after: 'abc', repository })),
    ...[].concat(ghClassify('release', { action: 'published', release: { tag_name: 'v2' }, repository })),
    ...glClassify({ object_kind: 'tag_push', ref: 'refs/tags/v3', after: 'abc', project: { path_with_namespace: 'grp/app', id: 5 } }),
  ].filter(Boolean);
  assert.equal(evs.length, 3);
  const before = getLocale();
  try {
    setLocale('en');
    // 서버 refOf 가 싣는 재료(lk·repo·tail)로 ko 를 그리면 저장한 label 과 같고, en 에는 한글이 없어요
    for (const [i, ev] of evs.entries()) {
      const ref = { label: ev.label, l10n: { key: `hooks.extLabel.${i < 2 ? 'github' : 'gitlab'}`, params: { lk: ev.lk, repo: ev.repo, tail: ev.tail } } };
      assert.equal(extLabelText(ref, koT), ev.label);
      assert.doesNotMatch(extLabelText(ref, t), HANGUL, ev.label);
    }
    // Gmail·Calendar: label 은 쓴 사람(이 Mac) 언어의 hooks.extLabel 글, 재료 labelL10n 으로 다시 그려요
    for (const r of [gmailEventText({ subject: 'Weekly' }), gmailEventText({}), calendarEventText({ summary: 'Sync', start: { dateTime: '2026-12-09T10:00:00+09:00' } }, { tz: 'Asia/Seoul' }), calendarEventText({ start: { date: '2026-12-10' } })]) {
      assert.doesNotMatch(r.label, HANGUL);
      assert.equal(extLabelText({ label: r.label, l10n: r.labelL10n }, t), r.label);
      assert.match(extLabelText({ label: r.label, l10n: r.labelL10n }, koT), HANGUL, r.label);
    }
    assert.equal(gmailEventText({ subject: 'Weekly' }).label, 'Email ‘Weekly’');
    setLocale('ko');
    assert.equal(gmailEventText({ subject: '회의' }).label, '이메일 ‘회의’');
    setLocale('en');
    // 옛 자료·모르는 열쇠·모양이 다른 재료는 저장한 label 그대로
    assert.equal(extLabelText({ label: 'acme/api 태그 v1' }, t), 'acme/api 태그 v1');
    assert.equal(extLabelText({ label: 'x', l10n: { key: 'hooks.event.github', params: {} } }, t), 'x');
    assert.equal(extLabelText({ label: 'x', l10n: { key: 'hooks.extLabel.nope', params: {} } }, t), 'x');
    assert.equal(extLabelText(null, t), '');
    // 화면의 내 확인 필요 줄·원본 답 칩
    const ask = { botName: 'Bot', provider: 'gmail', providerLabel: 'Gmail', reason: 'loop', ref: { label: '메일 스레드', l10n: { key: 'hooks.extLabel.mailThread', params: {} } } };
    assert.doesNotMatch(svcText.extAskTitle(ask), HANGUL);
    assert.doesNotMatch(svcText.extReplyText({ extReply: 'sent', ext: { label: '일정', l10n: { key: 'hooks.extLabel.calendarItem', params: {} } } }), HANGUL);
    // core 쪽도 이 기기의 지금 언어(저장하지 않는 글)
    assert.equal(extAskTitle(ask), svcText.extAskTitle(ask));
    assert.doesNotMatch(extReplyText({ extReply: 'sent', ext: { label: '일정', l10n: { key: 'hooks.extLabel.calendarItem', params: {} } } }), HANGUL);
  } finally { setLocale(before); }
});

test('AI 실행부 오류는 폰이 다시 그릴 열쇠(key·params)를 함께 내요(aiErrorL10n)', async () => {
  const { aiErrorL10n, friendlyAiError } = await import('../electron/aiError.mjs');
  const { ipcErrorKey } = await import('../electron/ipcErrorKey.mjs');
  const { getLocale, setLocale } = await import('../core/i18n/index.mjs');
  const before = getLocale();
  try {
    setLocale('ko');
    const r = aiErrorL10n(new Error('usage limit reached · resets 3:05pm'), 'claude');
    assert.equal(r.text, friendlyAiError(new Error('usage limit reached · resets 3:05pm'), 'claude'));
    assert.equal(r.key, 'agents.aiError.limitAt');
    assert.equal(en.t(r.key, ipcErrorKey(r).params), 'Claude Code hit its usage limit. You can try again after 3:05 PM.');
    assert.equal(aiErrorL10n(new Error('401 Unauthorized'), 'codex').key, 'agents.aiError.login');
    const own = aiErrorL10n(Object.assign(new Error('앱이 쓴 안내'), { own: true }), 'claude');
    assert.deepEqual(own, { text: '앱이 쓴 안내' });
  } finally { setLocale(before); }
});

test('둘러보기에서 본 곳(checked)의 저장소는 코드(@repo)로 저장하고 화면이 같은 열쇠로 그려요', async () => {
  const { readFileSync } = await import('node:fs');
  const { koT } = await import('../core/i18n/index.mjs');
  assert.equal(koT('bots.svcAuto.checkedRepo'), '코드 저장소');
  assert.equal(en.t('bots.svcAuto.checkedRepo'), 'Code repository');
  const src = readFileSync(new URL('../electron/serviceBots/lookAround.mjs', import.meta.url), 'utf8');
  assert.match(src, /checked\.push\('@repo'\)/);
  assert.match(readFileSync(new URL('../src/components/ServiceBotAuto.jsx', import.meta.url), 'utf8'), /look\.checked\.map\(\(x\) => lookCheckedText\(x, t\)\)/);
});

test('결과 카드의 원본 답 줄: ko 는 저장한 이름표 그대로, en 은 재료(rWk·rW*)로 곳 이름을 다시 그려요', async () => {
  const { cardNote, noteText } = await import('../electron/serviceBots/post.mjs');
  const { koT } = await import('../core/i18n/index.mjs');
  const gh = { label: 'acme/api 태그 v1', l10n: { key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'acme/api', tail: 'v1' } } };
  const mail = { label: '이메일 ‘주간 회의’', l10n: { key: 'hooks.extLabel.gmail', params: { subject: '주간 회의', none: false } } };
  const cases = [
    [{ reply: 'sent', rWhere: gh.label, rWl10n: gh.l10n }, { reply: 'sent', rWhere: gh.label }, /Replied on acme\/api tag v1\./],
    [{ reply: 'stopped', rWhere: gh.label, rWl10n: gh.l10n }, { reply: 'stopped', rWhere: gh.label }, /acme\/api tag v1/],
    [{ reply: 'mailDraft', rWhere: mail.label, rWl10n: mail.l10n, rSrc: 'mail' }, { reply: 'mailDraft', rWhere: mail.label, rSrc: 'mail' }, /Email ‘주간 회의’ thread/],
  ];
  for (const [reply, old, en1] of cases) {
    const card = cardNote({ state: 'done', result: '끝', reply });
    // ko: 재료가 있어도 글은 옛 카드(재료 없음)와 한 글자도 같아요
    assert.equal(card.text, cardNote({ state: 'done', result: '끝', reply: old }).text);
    assert.equal(koT(card.l10n.key, card.l10n.params), card.text);
    const text = en.t(card.l10n.key, card.l10n.params);
    assert.match(text, en1);
    assert.doesNotMatch(text.replace('주간 회의', '').replace('끝', ''), HANGUL, text);
    // 실행 기록의 덧붙임 글도 같은 재료
    assert.equal(noteText({ reply }), noteText({ reply: old }));
  }
  // 옛 카드(재료 없음)·재료가 빠진 카드는 저장한 이름표 그대로
  assert.match(en.t('notes.svc.note', { reply: 'sent', rWhere: gh.label }), /Replied on acme\/api 태그 v1\./);
  assert.match(en.t('notes.svc.note', { reply: 'sent', rWhere: mail.label, rWk: 'gmail' }), /Replied on 이메일 ‘주간 회의’\./);
  assert.match(en.t('notes.svc.note', { reply: 'sent', rWhere: gh.label, rWk: 'github', rWlk: 'tag' }), /Replied on acme\/api 태그 v1\./);
  assert.match(en.t('notes.svc.note', { reply: 'sent', rWhere: gh.label, rWk: 'nope' }), /Replied on acme\/api 태그 v1\./);
});

test("extLabelText: 재료가 빠지면 'undefined' 를 그리지 않고 저장한 이름표로 돌아가요", async () => {
  const { extLabelText } = await import('../core/serviceBotText.mjs');
  const { koT, t } = await import('../core/i18n/index.mjs');
  for (const tr of [t, koT, en.t]) {
    for (const key of ['hooks.extLabel.gmail', 'hooks.extLabel.calendar', 'hooks.extLabel.github', 'hooks.extLabel.gitlab']) {
      assert.equal(extLabelText({ label: 'X', l10n: { key, params: {} } }, tr), 'X', key);
      assert.doesNotMatch(String(tr(key, {})), /undefined/, key);
    }
    assert.equal(extLabelText({ label: 'X', l10n: { key: 'hooks.extLabel.github', params: { lk: 'tag', repo: 'a/b' } } }, tr), 'X');
    assert.equal(extLabelText({ label: 'X', l10n: { key: 'hooks.extLabel.github', params: { lk: 'toString', repo: 'a/b', tail: '1' } } }, tr), 'X');
  }
  assert.equal(extLabelText({ label: 'X', l10n: { key: 'hooks.extLabel.gmail', params: { none: true } } }, en.t), 'Email ‘No subject’');
  assert.equal(extLabelText({ label: 'X', l10n: { key: 'hooks.extLabel.github', params: { lk: 'security', repo: 'a/b', tail: 7 } } }, koT), 'a/b 보안 알림 #7');
});
