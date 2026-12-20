// 채널 안내 줄(kind 'system')을 보는 사람의 언어 문장 하나로: ko 는 오늘 글과 한 글자도 다르지 않고(test/fixtures/systemTextKo.json 은 바꾸기 전 코드의 출력),
// en 에는 한글이 없어요(사람 이름·단계 이름은 사용자 글이라 예외). Mac(Message.jsx)과 목록 미리보기도 함께 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import ko from '../core/i18n/ko/index.mjs';
import en from '../core/i18n/en/index.mjs';
import { serviceBotNote } from '../core/roomTerms.mjs';
import { LEGACY_SYSTEM_TEXT, stageMovedText, systemLine, systemRef, systemText } from '../core/systemText.mjs';
import { stageAcceptedText, stageDeclinedText } from '../electron/stageRoles.mjs';

const snap = JSON.parse(fs.readFileSync(new URL('./fixtures/systemTextKo.json', import.meta.url), 'utf8'));
const tKo = createI18n('ko').t;
const tEn = createI18n('en').t;
const HANGUL = /[가-힣]/;
const NAME = snap.name;

test('ko: 모든 이벤트·옛 본문이 바꾸기 전 글과 같아요(이름 있음·없음)', () => {
  assert.ok(snap.cases.length >= 100);
  assert.ok(snap.cases.filter((c) => c.m.meta?.event === 'service_bot').length >= 15);
  for (const c of snap.cases) {
    const base = { ...c.m };
    assert.equal(systemLine(base, tKo), c.plain, `plain: ${c.id}`);
    const withAuthor = { ...c.m, authorName: NAME };
    // 의도한 ko 수정(Task 4.4a): 서비스 봇이 나간 줄은 나간 주인 이름이 이미 문장에 있어 글쓴이 이름을 또 붙이지 않아요(옛 글은 이름이 두 번 나왔어요).
    const left = c.m.meta?.event === 'service_bot' && c.m.meta.action === 'left';
    assert.equal(systemLine(withAuthor, tKo, { name: NAME }), left ? c.plain : c.named, `named: ${c.id}`);
  }
});

test('ko: 사전의 글이 오늘 글과 같고, 이름이 있는 쪽은 "○○ 님이 " + 이름 없는 쪽이에요', () => {
  const walk = (o, p = 'system') => Object.entries(o).flatMap(([k, v]) => (typeof v === 'object' ? walk(v, `${p}.${k}`) : [`${p}.${k}`]));
  const keys = walk(ko.system);
  assert.deepEqual(keys.sort(), walk(en.system).sort());
  for (const k of keys.filter((x) => x.endsWith('.named') && !x.includes('stage') && !x.includes('unknown') && !x.includes('serviceBot.left'))) { // serviceBot.left 는 위 시험처럼 이름을 또 붙이지 않아요
    const plain = tKo(k.replace(/\.named$/, '.plain'));
    assert.equal(tKo(k, { name: NAME }), `${NAME} 님이 ${plain}`, k);
  }
});

test('en: 모든 이벤트가 영어 문장으로(이름 있음·없음), 이름이 들어가요', () => {
  const NAME_EN = 'Dana';
  const ev = (event, meta = {}, body = '') => ({ kind: 'system', body, meta: { event, ...meta } });
  const lines = [
    ev('member_join'), ev('member_leave'), ev('ai_guide', { first: true }), ev('ai_guide'), ev('ai_guide', { cleared: true }),
    ev('link', {}, '이 채널의 링크를 넣었어요.'), ev('link'), ev('link', { cleared: true }),
    ev('flow', { on: true }), ev('flow', { on: false }), ev('bot_chain', { on: true }), ev('bot_chain', { on: false }),
    ev('history_visible', { on: true }), ev('history_visible', { on: false }),
    ev('visibility', { public: true }), ev('visibility', { public: false }),
    ev('question_context', { on: true }), ev('question_context', { on: false }), ev('question_context', { by: 'admin' }),
    ev('stage', { to: { label: 'Design' } }), ev('bot_chain_stop'), ev('bot_chain_stop', { reason: 'repeat' }),
    ev('service_bot', { action: 'place', bot: { name: 'Reviewer' } }), ev('service_bot', { action: 'replace', bot: { name: 'Sync' }, prev: { name: 'Old' } }),
    ev('service_bot', { action: 'remove', bot: { name: 'Reviewer' } }), ev('service_bot', { action: 'remove', bot: { name: 'Reviewer' }, owner: { name: 'Eli' } }),
  ];
  const seen = new Set();
  for (const m of lines) {
    const named = systemLine({ ...m, authorName: NAME_EN }, tEn, { name: NAME_EN });
    const plain = systemLine(m, tEn);
    assert.doesNotMatch(named, HANGUL, m.meta.event);
    if (m.meta.event !== 'bot_chain_stop') assert.doesNotMatch(plain, HANGUL, `plain ${m.meta.event}`);
    assert.doesNotMatch(systemLine({ ...m, authorName: NAME_EN }, tEn, { name: NAME_EN }), /\{|\}/);
    if (m.meta.event !== 'question_context' || m.meta.by !== 'admin') assert.ok(named.includes(NAME_EN), `${m.meta.event}: ${named}`);
    if (m.meta.event !== 'bot_chain_stop') assert.doesNotMatch(plain, /Dana|\{/);
    seen.add(named);
  }
  assert.equal(seen.size, lines.length, '이벤트마다 다른 문장');
  assert.equal(systemLine(ev('member_join', {}), tEn, { name: NAME_EN }), 'Dana joined the channel.');
  assert.equal(systemLine(ev('member_join', {}), tEn), 'Joined the channel.');
  assert.equal(systemLine(ev('stage', { to: { label: 'Design' } }), tEn, { name: NAME_EN }), 'Dana advanced the stage to "Design".');
  assert.equal(systemLine(ev('stage', { to: { label: 'Design' } }), tEn), 'Advanced the stage to "Design".');
  assert.equal(systemLine({ ...ev('bot_chain_stop', { reason: 'repeat' }), authorName: 'Dana' }, tEn), "Dana's bot stopped the bot-to-bot conversation because the same thing kept repeating.");
  assert.equal(systemLine(ev('question_context', { by: 'admin' }), tEn, { name: NAME_EN }), 'An app admin turned off using recent messages for question research.');
});

test('단계 이동: ko 사전의 글이 stageMovedText(서버가 저장하는 글)와 같아요(한글·ㄹ 받침·영문·빈 이름)', () => {
  for (const label of ['구현', '디자인', '개발', '설계', '배포 준비', 'QA', 'Design', '']) {
    const m = { kind: 'system', body: '진행 단계를 ‘기획’으로 넘겼어요.', meta: { event: 'stage', to: { label: label || '빈' } } };
    const want = stageMovedText(label || '빈');
    assert.equal(systemLine(m, tKo), want, label);
    assert.equal(systemLine({ ...m, authorName: NAME }, tKo, { name: NAME }), `${NAME} 님이 ${want}`, label);
    assert.equal(systemText(m).text, want, label);
  }
  assert.equal(stageMovedText('QA'), '진행 단계를 ‘QA’(으)로 넘겼어요.');
  assert.equal(systemLine({ kind: 'system', body: '', meta: { event: 'stage', to: { label: '개발' } } }, tKo), '진행 단계를 ‘개발’로 넘겼어요.');
  // 단계 이름을 보여 줄 글로 바꾸는 자리
  const m = { kind: 'system', body: '', meta: { event: 'stage', to: { label: 'Design' } } };
  assert.equal(systemLine(m, tEn, { stageLabel: (l) => l.toUpperCase() }), 'Advanced the stage to "DESIGN".');
  // 단계 이름을 모르면 저장된 본문
  assert.equal(systemLine({ kind: 'system', body: '진행 단계를 ‘기획’으로 넘겼어요.', meta: { event: 'stage' } }, tEn), '진행 단계를 ‘기획’으로 넘겼어요.');
});

test('봇끼리 멈춤: 글쓴이 이름과 meta.reason 으로 그리고, 이름을 모르면 저장된 본문', () => {
  const stop = { kind: 'system', body: `${NAME} 님이 봇끼리 대화를 멈췄어요.`, authorName: NAME, meta: { event: 'bot_chain_stop', chain: 1 } };
  const rep = { kind: 'system', body: `같은 내용이 되풀이되어 ${NAME}님의 봇이 봇끼리 대화를 멈췄어요.`, authorName: NAME, meta: { event: 'bot_chain_stop', chain: 1, reason: 'repeat' } };
  assert.equal(systemLine(stop, tKo), stop.body);
  assert.equal(systemLine(rep, tKo), rep.body);
  assert.equal(systemLine(stop, tEn), `${NAME} stopped the bot-to-bot conversation.`);
  assert.equal(systemLine({ ...stop, authorName: '' }, tKo), stop.body);
  assert.equal(systemLine({ ...rep, authorName: undefined }, tEn), rep.body);
  assert.deepEqual(systemRef(stop, { hasName: true }), { key: 'system.botChainStop.stop', params: { name: NAME }, needsName: false, who: false });
});

test('이벤트 없는 옛 본문도 키로 그려요(en 은 영어, ko 는 오늘 글)', () => {
  const old = { kind: 'system', body: '방에 들어왔어요.' };
  assert.equal(systemLine(old, tEn), 'Joined the channel.');
  assert.equal(systemLine({ ...old, authorName: 'Dana' }, tEn, { name: 'Dana' }), 'Dana joined the channel.');
  assert.equal(systemLine(old, tKo), '채널에 들어왔어요.');
  assert.equal(systemLine({ ...old, authorName: NAME }, tKo, { name: NAME }), `${NAME} 님이 채널에 들어왔어요.`);
  for (const [body] of LEGACY_SYSTEM_TEXT) {
    const m = { kind: 'system', body };
    assert.doesNotMatch(systemLine(m, tEn), HANGUL, body);
    assert.doesNotMatch(systemLine({ ...m, authorName: 'Dana' }, tEn, { name: 'Dana' }), HANGUL, body);
  }
  // 서버 관리자 줄은 이름이 없어요
  assert.equal(systemLine({ kind: 'system', body: '서버 관리자가 막아 최근 채팅 참고가 꺼졌어요.', authorName: 'Dana' }, tEn, { name: 'Dana' }), 'An app admin turned off using recent messages for question research.');
});

test('모르는 본문은 저장된 그대로(이름이 있으면 이름 뒤에)', () => {
  const unk = { kind: 'system', body: '알 수 없는 새 안내예요.' };
  assert.equal(systemLine(unk, tEn), unk.body);
  assert.equal(systemLine(unk, tKo), unk.body);
  assert.equal(systemLine(unk, tKo, { name: NAME }), `${NAME} 님이 ${unk.body}`);
  assert.equal(systemLine(unk, tEn, { name: 'Dana' }), unk.body); // en 은 저장된 본문만(이름을 붙이지 않음)
  assert.equal(systemLine({ kind: 'system' }, tEn), '');
  assert.equal(systemLine({ kind: 'system', body: '진행 단계를 ‘기획’으로 넘겼어요.', meta: { event: 'unknown_new' } }, tEn), '진행 단계를 ‘기획’으로 넘겼어요.');
});

test('서비스 봇 줄: ko 는 서버가 저장하는 글(serviceBotNote)과 같고, en 은 영어 문장', () => {
  const metas = snap.cases.filter((c) => c.m.meta?.event === 'service_bot').map((c) => c.m.meta);
  for (const meta of metas) {
    const m = { kind: 'system', body: 'ignored', meta, authorName: NAME };
    assert.equal(systemLine(m, tKo), serviceBotNote(meta).text, JSON.stringify(meta));
    // left 줄은 나간 사람 이름이 이미 문장에 있어 글쓴이 이름을 또 붙이지 않아요(아래 'left 줄' 시험이 문장을 고정)
    assert.equal(systemLine(m, tKo, { name: NAME }), meta.action === 'left' ? serviceBotNote(meta).text : `${NAME} 님이 ${serviceBotNote(meta).text}`, JSON.stringify(meta));
    assert.doesNotMatch(systemLine({ ...m, meta: { ...meta, bot: { name: 'Bot' }, prev: meta.prev && { name: 'Old' }, owner: meta.owner?.name ? { name: 'Eli' } : meta.owner } }, tEn, { name: 'Dana' }), HANGUL, JSON.stringify(meta));
  }
  const sb = (meta) => ({ kind: 'system', body: '', meta: { event: 'service_bot', ...meta } });
  assert.equal(systemLine(sb({ action: 'place', bot: { name: 'Reviewer' } }), tEn, { name: 'Dana' }), 'Dana added the service bot "Reviewer".');
  assert.equal(systemLine(sb({ action: 'replace', bot: { name: 'Sync' }, prev: { name: 'Old' } }), tEn), 'Replaced the service bot "Old" with "Sync".');
  assert.equal(systemLine(sb({ action: 'remove', bot: { name: 'Sync' }, owner: { name: 'Eli' } }), tEn, { name: 'Dana' }), `Dana removed Eli's service bot "Sync".`);
  assert.equal(systemLine(sb({ action: 'remove', bot: { name: 'Sync' }, owner: { name: 'Eli' }, byOwner: true }), tEn, { name: 'Dana' }), 'Dana removed the service bot "Sync".');
  assert.equal(systemLine(sb({ action: 'left', bot: { name: 'Sync' }, owner: { name: 'Eli' } }), tEn, { name: 'Dana' }), 'Eli left, so the service bot "Sync" was removed too.');
  assert.equal(systemLine(sb({ action: 'place', bot: { name: '' } }), tEn), 'Added the service bot "Service bot".');
  assert.equal(systemRef(sb({ action: 'left', bot: { name: 'Sync' } }), { hasName: true }).who, true);
});

test('ko: 서비스 봇이 나간 줄에는 이름이 한 번만 나와요(나간 주인)', () => {
  const sb = (meta) => ({ kind: 'system', body: '', meta: { event: 'service_bot', action: 'left', ...meta } });
  assert.equal(systemLine(sb({ bot: { name: 'Sync' }, owner: { name: '모아' } }), tKo, { name: '다나' }), "모아 님이 나가서 서비스 봇 ‘Sync’도 빠졌어요");
  assert.equal(systemLine(sb({ bot: { name: 'Sync' }, owner: { name: '모아' } }), tKo), "모아 님이 나가서 서비스 봇 ‘Sync’도 빠졌어요");
  assert.equal(systemLine(sb({ bot: { name: 'Sync' } }), tKo, { name: '다나' }), "서비스 봇 ‘Sync’도 빠졌어요");
});

test('systemText(옛 API)는 systemRef 와 한국어 사전에서 나와요(who 포함)', () => {
  for (const c of snap.cases) assert.deepEqual(systemText(c.m), { text: c.text, who: c.who }, c.id);
});

test('room.systemLine 은 없어요(사전과 화면 어디에도)', () => {
  assert.equal(ko.room.systemLine, undefined);
  assert.equal(en.room.systemLine, undefined);
  for (const f of ['src/components/Message.jsx', 'src/lib/roomItems.js', 'src/lib/homeBoard.js', '../mobile/src/ui/Message.jsx', '../mobile/src/ui/Rooms.jsx']) {
    const text = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(text, /room\.systemLine/, f);
    assert.match(text, /system(Line|Ref)\(/, f);
  }
});

test('direction 줄: 보는 사람의 언어로(ko 한글 문장, en 에는 한글 없음)', () => {
  const m = (state) => ({ body: '', meta: { event: 'direction', state } });
  assert.equal(systemLine(m('proposed'), tKo, { name: '김기획' }), '김기획 님이 이 채널의 방향을 제안했어요.');
  assert.equal(systemLine(m('changed'), tKo), '이 채널의 방향을 수정했어요.');
  assert.equal(systemLine(m('agreed'), tKo, { name: '김기획' }), '이 채널의 방향이 합의됐어요.');
  assert.equal(systemLine(m('proposed'), tEn, { name: 'Kim' }), 'Kim proposed a direction for this channel.');
  assert.equal(systemLine(m('proposed'), tEn), 'Proposed a direction for this channel.');
  assert.equal(systemLine(m('changed'), tEn, { name: 'Kim' }), "Kim changed this channel's direction.");
  assert.equal(systemLine(m('agreed'), tEn, { name: 'Kim' }), "This channel's direction is agreed.");
  for (const s of ['proposed', 'changed', 'agreed']) assert.doesNotMatch(systemLine(m(s), tEn), HANGUL);
  assert.equal(tEn('errors.direction_stale'), 'Someone changed the direction first. Check the new one, then post again.');
  assert.match(tKo('flow.direction.keyWaiting'), /채널 정보를 받는 중이에요/);
  assert.equal(tEn('flow.direction.version', { rev: 3 }), 'v3');
});

test('담당자 지정 거절: ko 사전의 글이 서버가 저장하는 글과 같고, en 에는 한글이 없으며, 모르는 action 은 저장된 본문', () => {
  const body = stageDeclinedText('개발');
  assert.equal(body, '‘개발’ 단계의 담당자 지정을 거절했어요.');
  const m = { kind: 'system', body, meta: { event: 'stage_assign', action: 'declined', stage: { id: 's3', label: '개발' }, by: 4, from: 2 } };
  assert.equal(systemLine(m, tKo), body);
  assert.equal(systemLine(m, tKo, { name: NAME }), `${NAME} 님이 ${body}`);
  assert.equal(systemText(m).text, body);
  assert.deepEqual(systemRef(m, { hasName: true }), { key: 'system.stageAssign.declined.named', params: { label: '개발' }, needsName: true, who: true });
  const design = { ...m, meta: { ...m.meta, stage: { id: 's2', label: 'Design' } } };
  assert.equal(systemLine(design, tEn, { name: 'Dana' }), 'Dana declined the "Design" stage assignment.');
  assert.equal(systemLine(design, tEn), 'Declined the "Design" stage assignment.');
  assert.ok(!HANGUL.test(systemLine(design, tEn, { name: 'Dana' })));
  assert.equal(systemLine(design, tEn, { stageLabel: (l) => l.toUpperCase() }), 'Declined the "DESIGN" stage assignment.');
  // 서버 새 버전의 다른 action 이나 단계 이름이 없는 줄은 저장된 본문을 그대로 보여 줘요.
  assert.equal(systemLine({ ...m, meta: { event: 'stage_assign', action: 'later' } }, tEn), body);
  assert.equal(systemLine({ ...m, meta: { event: 'stage_assign', action: 'declined' } }, tKo), body);
});

test('담당자를 맡은 줄: 시작 방식과 앞 담당자를 적고, 둘 다 없으면 서버가 저장하는 글과 같아요', () => {
  const body = stageAcceptedText('개발');
  assert.equal(body, '‘개발’ 단계의 담당자를 맡았어요.');
  const m = { kind: 'system', body, meta: { event: 'stage_assign', action: 'accepted', stage: { id: 's3', label: '개발' }, by: 4 } };
  assert.equal(systemLine(m, tKo), body);
  assert.equal(systemText(m).text, body);
  assert.equal(systemLine(m, tKo, { name: NAME }), `${NAME} 님이 ${body}`);
  const handoff = { ...m, meta: { ...m.meta, mode: 'handoff', from: 2, previous: { id: 7, name: '한결' } } };
  assert.equal(systemLine(handoff, tKo, { name: NAME }), `${NAME} 님이 ‘개발’ 단계의 담당자를 맡았어요(이어서 진행). 앞 담당자는 한결 님이었어요.`);
  assert.equal(systemLine({ ...m, meta: { ...m.meta, mode: 'fresh' } }, tKo), '‘개발’ 단계의 담당자를 맡았어요(처음부터 시작).');
  assert.deepEqual(systemRef(handoff, { hasName: true }), { key: 'system.stageAssign.accepted.named', params: { label: '개발', mode: 'handoff', previous: '한결' }, needsName: true, who: true });
  const design = { ...m, meta: { ...m.meta, stage: { id: 's2', label: 'Design' }, mode: 'handoff', previous: { id: 7, name: 'Robin' } } };
  assert.equal(systemLine(design, tEn, { name: 'Dana' }), 'Dana took the "Design" stage (continuing). The previous assignee was Robin.');
  assert.equal(systemLine({ ...design, meta: { ...design.meta, mode: 'fresh', previous: undefined } }, tEn), 'Took the "Design" stage (starting from scratch).');
  assert.ok(!HANGUL.test(systemLine(design, tEn, { name: 'Dana' })));
  // 모르는 시작 방식은 빼고, 단계 이름이 없으면 저장된 본문 그대로.
  assert.equal(systemLine({ ...m, meta: { ...m.meta, mode: 'later' } }, tKo), body);
  assert.equal(systemLine({ ...m, meta: { event: 'stage_assign', action: 'accepted' } }, tEn), body);
});

test('단계 이동 줄: 떠난 단계의 담당자가 넘긴 사람과 다를 때만 그 이름을 적어요', () => {
  const m = { kind: 'system', body: '진행 단계를 ‘개발’로 넘겼어요.', meta: { event: 'stage', from: { id: 's2', label: '디자인', owner: { id: 7, name: '한결' } }, to: { id: 's3', label: '개발' }, by: 4 } };
  assert.equal(systemLine(m, tKo, { name: NAME }), `${NAME} 님이 진행 단계를 ‘개발’로 넘겼어요. ‘디자인’ 단계의 담당자는 한결 님이었어요.`);
  assert.equal(systemLine(m, tKo), '진행 단계를 ‘개발’로 넘겼어요. ‘디자인’ 단계의 담당자는 한결 님이었어요.');
  // 담당자가 직접 넘겼거나 담당자가 없었으면 오늘 글 그대로.
  assert.equal(systemLine({ ...m, meta: { ...m.meta, by: 7 } }, tKo), m.body);
  assert.equal(systemLine({ ...m, meta: { ...m.meta, from: { id: 's2', label: '디자인' } } }, tKo), m.body);
  assert.equal(systemLine({ ...m, meta: { ...m.meta, from: null } }, tKo), m.body);
  const en = { ...m, meta: { ...m.meta, from: { id: 's2', label: 'Design', owner: { id: 7, name: 'Robin' } }, to: { id: 's3', label: 'Build' } } };
  assert.equal(systemLine(en, tEn, { name: 'Dana' }), 'Dana advanced the stage to "Build". Robin was the assignee of the "Design" stage.');
  assert.equal(systemLine(en, tEn, { stageLabel: (l) => l.toUpperCase() }), 'Advanced the stage to "BUILD". Robin was the assignee of the "DESIGN" stage.');
});
