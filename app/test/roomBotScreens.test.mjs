// 채널 봇 화면(phase B): 채널 봇 글 그리기(core/systemText.mjs), 미리보기 값(core/l10n.mjs), / 매크로 도우미(src/lib/roomMacros.js),
// Mac 입력칸·메시지·채널 설정이 같은 규칙을 쓰는지 봐요. 폰은 mobile/test/room-bot.test.mjs 에서 봐요.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fillRoomBotText, roomBotPost, systemLine, systemRef } from '../core/systemText.mjs';
import { previewFields } from '../core/l10n.mjs';
import { setLocale, t } from '../core/i18n/index.mjs';
import {
  keepMacroPick, liveMacros, macroNameProblem, macroSentence, myBotForMacro, roomBotApi, roomMacroCandidates, roomMacroInsert,
  roomMacroOf, roomMacroPick, roomMacroRole, startsWithMacro, staleError, withRoomMacro,
} from '../src/lib/roomMacros.js';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const post = (roomBot, extra = {}) => ({ id: 40, kind: 'system', body: '', createdAt: '2026-12-14T01:00:00Z', meta: { event: 'room_bot', roomBot }, ...extra });

test('채널 봇 글: {name}·{channel}(그리고 {이름}·{채널})을 채우고, 봇 이름이 없으면 기본 이름', () => {
  setLocale('ko');
  const join = post({ event: 'join', item: 1, people: [{ id: 2, name: '김하나' }, { id: 3, name: '이둘' }], text: '{name}님, {channel}에 오신 걸 환영해요! ({이름}/{채널})' });
  const out = roomBotPost(join, t, { channel: '배포 준비' });
  assert.equal(out.botName, '채널 도우미');
  assert.equal(out.text, '김하나, 이둘님, 배포 준비에 오신 걸 환영해요! (김하나, 이둘/배포 준비)');
  assert.equal(out.event, 'join');
  // 관리자가 정한 이름, 채널 이름을 모르면 "이 채널"
  const named = roomBotPost(post({ event: 'join', botName: '배포봇', people: [{ id: 2, name: '김하나' }], text: '{channel} 입장' }), t);
  assert.equal(named.botName, '배포봇');
  assert.equal(named.text, '이 채널 입장');
  assert.equal(fillRoomBotText('{name}/{channel}/{other}', { name: 'A', channel: 'B' }), 'A/B/{other}');
});

test('채널 봇 글: 열 수 없거나 빈 문구는 사건마다 기본 문구(ko·en), 매크로 답은 부른 사람·부른 글 번호', () => {
  setLocale('ko');
  assert.equal(roomBotPost(post({ event: 'join', locked: true, people: [{ id: 2, name: '김하나' }] }), t).text, '김하나 님, 환영해요!');
  assert.equal(roomBotPost(post({ event: 'leave', text: '  ', people: [{ id: 2, name: '김하나' }] }), t).text, '김하나 님이 나갔어요.');
  const macro = roomBotPost(post({ event: 'macro', name: '배포', replyTo: 39, locked: true, people: [{ id: 2, name: '김하나' }] }), t);
  assert.equal(macro.text, '매크로 내용을 열 수 없어요.');
  assert.equal(macro.caller, '김하나');
  assert.equal(macro.replyTo, 39);
  assert.equal(t('system.roomBot.macroBy', { name: macro.caller, macro: macro.macro }), '김하나님의 /배포');
  setLocale('en');
  assert.equal(roomBotPost(post({ event: 'join', locked: true, people: [{ id: 2, name: 'Mina' }, { id: 3, name: 'Dana' }] }), t).text, 'Welcome, Mina and Dana!');
  assert.equal(roomBotPost(post({ event: 'leave', locked: true, people: [{ id: 2, name: 'Mina' }] }), t).botName, 'Channel helper');
  assert.equal(roomBotPost(post({ event: 'macro', locked: true, people: [] }), t).text, "Couldn't open this macro's content.");
  setLocale('ko');
});

test('미리보기·알림·찾기용 한 줄(systemRef·systemLine): 봇 이름: 문구, 이름을 앞에 붙이지 않아요', () => {
  setLocale('ko');
  const m = post({ event: 'join', botName: '배포봇', people: [{ id: 2, name: '김하나' }], text: '{name}님 어서 와요 · {channel}' });
  const ref = systemRef(m, { channel: '배포 준비' });
  assert.equal(ref.key, 'system.roomBot.said');
  assert.equal(ref.needsName, false);
  assert.equal(systemLine(m, t, { name: '김하나', channel: '배포 준비' }), '배포봇: 김하나님 어서 와요 · 배포 준비');
  assert.equal(systemLine(post({ event: 'leave', locked: true, people: [{ id: 2, name: '김하나' }] }), t, { channel: '배포 준비' }), '채널 도우미: 김하나 님이 나갔어요.');
  // 목록 미리보기에 가는 값(previewFields)이 채널 봇 글의 meta 를 남겨요(이름·문구 길이는 잘라요)
  const fields = previewFields({ ...m, meta: { ...m.meta, roomBot: { ...m.meta.roomBot, text: 'x'.repeat(5000) } } });
  assert.equal(fields.meta.event, 'room_bot');
  assert.equal(fields.meta.roomBot.botName, '배포봇');
  assert.ok(fields.meta.roomBot.text.length < 5000);
  assert.deepEqual(fields.meta.roomBot.people, [{ id: 2, name: '김하나' }]);
});

const state = (on = true) => ({
  bot: { on, name: '', rev: 3, canEdit: true },
  items: [
    { id: 1, kind: 'join', mode: 'text', on: true, rev: 1, text: 'hi {name}' },
    { id: 5, kind: 'macro', mode: 'text', on: true, rev: 2, name: '배포체크', desc: '배포 전 점검 목록', text: '1. 테스트' },
    { id: 6, kind: 'macro', mode: 'agent', on: true, rev: 4, name: 'Summary', desc: '최근 메시지 요약', text: '세 줄로 요약' },
    { id: 7, kind: 'macro', mode: 'text', on: false, rev: 1, name: '꺼짐', text: 'x' },
    { id: 8, kind: 'macro', mode: 'text', on: true, rev: 1, locked: 'failed' },
    { id: 9, kind: 'macro', mode: 'agent', on: true, rev: 1, name: '요약봇', text: 'y' },
  ],
});

test('/ 목록 후보: 켜진·열린 매크로만, 앞부분이 맞는 것 먼저, 대소문자 무시, 봇이 꺼져 있으면 없음', () => {
  setLocale('ko');
  assert.deepEqual(liveMacros(state()).map((x) => x.id), [5, 6, 9]);
  assert.deepEqual(roomMacroCandidates(state(false), ''), []);
  assert.deepEqual(roomMacroCandidates(state(), '').map((c) => c.name), ['배포체크', 'Summary', '요약봇']);
  assert.deepEqual(roomMacroCandidates(state(), 'sum').map((c) => c.name), ['Summary']);
  assert.deepEqual(roomMacroCandidates(state(), '요').map((c) => c.name), ['요약봇']); // 한글 낱자로 견줌
  assert.deepEqual(roomMacroCandidates(state(), '봇').map((c) => c.name), ['요약봇']); // 앞부분이 아니어도 들어 있으면
  // 에이전트 매크로는 내 봇이 맡을 수 없으면 흐리게 + 까닭
  const resting = myBotForMacro({ userId: 7, ai: 'codex', aiMentionStatus: 'offline' });
  const off = myBotForMacro({ userId: 7, ai: 'none' });
  assert.equal(off.ok, false);
  assert.equal(off.why, '내 봇이 꺼져 있어요');
  const list = roomMacroCandidates(state(), '', off);
  assert.equal(list.find((c) => c.name === '배포체크').canUse, true);
  assert.equal(list.find((c) => c.name === 'Summary').canUse, false);
  assert.equal(roomMacroRole(list.find((c) => c.name === 'Summary')), '에이전트 · 내 봇이 꺼져 있어요');
  assert.equal(roomMacroRole(list.find((c) => c.name === '배포체크')), '보낼 문구');
  assert.deepEqual(resting, { ok: false, why: '내 봇이 지금 쉬고 있어요' });
  assert.deepEqual(myBotForMacro({ userId: 7, ai: 'codex', aiMentionStatus: 'busy' }), { ok: true, why: '' });
});

test('매크로 선택 → 글 맨 앞 "/이름 ", 보낼 때 meta.roomMacro(문구 { item }, 에이전트 { item, rev } + 나를 aiMentions 에)', () => {
  assert.deepEqual(roomMacroInsert('/배', '배포체크'), { text: '/배포체크 ', caret: 6 });
  assert.deepEqual(roomMacroInsert('/su 오늘 것만', 'Summary'), { text: '/Summary 오늘 것만', caret: 9 });
  const [text, agent] = roomMacroCandidates(state(), '');
  const pickText = roomMacroPick(text);
  const pickAgent = roomMacroPick(agent);
  assert.deepEqual(pickAgent, { item: 6, rev: 4, name: 'Summary', mode: 'agent' });
  assert.equal(startsWithMacro('/summary 오늘', pickAgent), true); // 대소문자 무시
  assert.equal(startsWithMacro('/Summ 오늘', pickAgent), false);
  assert.equal(keepMacroPick('/Summary2', pickAgent), null);
  assert.deepEqual(roomMacroOf('/배포체크', pickText, state()), { item: 5 });
  assert.deepEqual(roomMacroOf('/Summary 오늘 것만', pickAgent, state()), { item: 6, rev: 4 });
  assert.equal(roomMacroOf('그냥 글', pickText, state()), null);
  assert.equal(roomMacroOf('/배포체크', pickText, state(false)), null); // 봇이 꺼짐
  assert.equal(roomMacroOf('/배포체크', { ...pickText, mode: 'agent' }, state()), null); // 동작이 바뀜
  assert.deepEqual(withRoomMacro({ replyTo: 3 }, { item: 5 }, 7), { replyTo: 3, roomMacro: { item: 5 } });
  assert.deepEqual(withRoomMacro({ aiMentions: [9] }, { item: 6, rev: 4 }, 7), { aiMentions: [9, 7], roomMacro: { item: 6, rev: 4 } });
  assert.deepEqual(withRoomMacro({ a: 1 }, null, 7), { a: 1 });
});

test('목록에서 고르지 않고 이름을 다 쳐서 보내도 고른 것과 같아요. 이름이 없는 "/글"은 보통 글(S2B-15)', () => {
  const [text, agent] = roomMacroCandidates(state(), '').map(roomMacroPick);
  for (const [body, pick] of [['/배포체크', text], ['/배포체크 오늘 것', text], ['/배포체크\n둘째 줄', text], ['/Summary 오늘 것만', agent], ['/summary', agent], ['/배포체크'.normalize('NFD'), text]]) {
    assert.ok(roomMacroOf(body, null, state()), body);
    assert.deepEqual(roomMacroOf(body, null, state()), roomMacroOf(body, pick, state()), body);
  }
  for (const body of ['/배포', '/배포체크해줘', '/배포체크/a', ' /배포체크', '배포체크', '/없는것 해 줘', '/', '/ 배포체크', '/꺼짐', '/usr/bin/env']) assert.equal(roomMacroOf(body, null, state()), null, body);
  assert.equal(roomMacroOf('/배포체크', null, state(false)), null, '채널 도우미가 꺼짐');
  assert.equal(roomMacroOf('/배포체크', null, null), null, '아직 읽지 못함');
  assert.equal(roomMacroOf('/배포체크', null, state(), { typed: false }), null, 'Esc 로 목록을 닫은 글');
  assert.deepEqual(roomMacroOf('/배포체크', text, state(), { typed: false }), { item: 5 }, '고른 것은 그대로');
  assert.deepEqual(roomMacroOf('/배포체크', agent, state()), { item: 5 }, '다른 것을 골랐다가 고쳐 침');
});

test('채널 설정 › 매크로: 이름 규칙·겹침(대소문자 무시)·미리보기 문장, 요청 경로와 엇갈림', async () => {
  setLocale('ko');
  const items = state().items;
  assert.equal(macroNameProblem('', items), '매크로 이름을 입력해 주세요.');
  assert.match(macroNameProblem('띄어 쓰기', items), /32/);
  assert.equal(macroNameProblem('/summary', items), '같은 이름의 매크로가 이미 있어요.');
  assert.equal(macroNameProblem('SUMMARY', items, 6), ''); // 자기 자신과는 견주지 않음
  assert.equal(macroNameProblem('새이름', items), '');
  assert.equal(macroSentence({ name: 'deploy', mode: 'text' }), '채널에서 /deploy 매크로를 보내면 → 채널 도우미가 이 문구를 바로 보내요.');
  assert.match(macroSentence({ name: '', mode: 'agent' }), /^채널에서 \/이름 매크로를 보내면 → 보낸 사람의 봇이/);
  const calls = [];
  const api = roomBotApi(async (...a) => { calls.push(a); return { bot: {}, items: [] }; }, 3);
  await api.load();
  await api.setBot({ on: true });
  await api.addItem({ kind: 'macro', name: 'a', text: 'b' });
  await api.editItem({ id: 5, rev: 2 }, { text: 'c' });
  await api.removeItem({ id: 5 });
  assert.deepEqual(calls, [
    ['GET', '/api/rooms/3/bot'], ['PATCH', '/api/rooms/3/bot', { on: true }], ['POST', '/api/rooms/3/bot/items', { kind: 'macro', name: 'a', text: 'b' }],
    ['PATCH', '/api/rooms/3/bot/items/5', { baseRev: 2, text: 'c' }], ['DELETE', '/api/rooms/3/bot/items/5'],
  ]);
  assert.equal(staleError({ code: 'room_bot_stale' }), true);
  assert.equal(staleError(new Error('x')), false);
});

test('Mac 화면이 같은 규칙을 써요: 메시지(채널 봇 글)·입력칸(/ 목록·보낼 meta)·채널 설정(채널 봇 묶음, 다이렉트 메시지 제외)', () => {
  const message = read('../src/components/Message.jsx');
  assert.match(message, /m\.kind === 'system' && m\.meta\?\.event === 'room_bot'\) return <RoomBotPost/);
  assert.match(message, /roomBotPost\(m, t, \{ channel: ctx\.roomTitle \}\)/);
  assert.match(message, /ctx\.onJump\(post\.replyTo\)/);
  const composer = read('../src/components/Composer.jsx');
  assert.match(composer, /const macros = slash && !threadMode && !dm && !asking \? roomMacroCandidates\(roomBot, slash\.query, myBot\) : \[\];/);
  assert.match(composer, /\[\.\.\.matchSlash\(slash\.query, CHANNEL_COMMANDS\), \.\.\.macros\]/); // 기존 명령 뒤에
  assert.match(composer, /const macro = !threadMode && !dm && !asking \? roomMacroOf\(text, pickedMacro\.current, roomBot, \{ typed: !slashOff\.current \}\) : null;/);
  assert.match(composer, /meta: withRoomMacro\(\{/);
  assert.match(composer, /pickedMacro\.current = keepMacroPick\(next, pickedMacro\.current\);/);
  assert.match(composer, /if \(!c\.canUse\) \{ setMentionError\(t\('composer\.macro\.needsBot'\)\); return; \}/);
  const room = read('../src/components/Room.jsx');
  assert.match(room, /useRoomBot\(room\.id, !!me && !room\.dm, roomBotWays\)/);
  assert.match(room, /roomBot=\{roomBot\.state\}/);
  assert.match(room, /roomTitle: room\.title/);
  const dialog = read('../src/components/RoomSettingsPane.jsx');
  // 다이렉트 메시지에는 봇 줄이 없어 그 화면으로 갈 길도 없음
  assert.match(dialog, /!room\.dm && \{ id: 'bot',/);
  assert.match(dialog, /page === 'bot' \? <RoomBotPage roomId=\{room\.id\} \{\.\.\.writing\} \/>/);
  assert.match(dialog, /useRoomBot\(room\.id, !room\.dm,/);
  const settings = read('../src/components/RoomBotSettings.jsx');
  // 저장이 엇갈렸을 때 다시 읽고 기준만 새로 잡는 일은 Mac·폰이 함께 쓰는 roomBotForm.js 한 곳에서 해요(roomBotEdit.test.mjs)
  assert.match(settings, /useRoomBotForm\(/);
  assert.match(settings, /disabled=\{!canEdit\}/);
  // 꺼져 있으면 봇 이름·입장 인사·나감 문구·매크로 칸을 숨겨요(r3, P7)
  assert.match(settings, /\{form\.botOn && <>\n\s*<Field label=\{t\('room\.bot\.name'\)\}[\s\S]*<Macros [^\n]*\/>\n\s*<\/>\}/);
  assert.match(settings, /macroNameProblem\(name, items, item\?\.id \?\? null\)/);
});
