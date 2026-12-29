// 채널 본문·입력칸·메시지 결함: 질문 취소 때 설정 비우기, 다듬기 결과를 버린 까닭, @·/ 목록의 콤보 상자,
// 공지 펼침의 내 멘션, 승인 전 채널의 보내기 막기, 삭제·고르기 뒤 포커스, 메뉴 단추 속성, 동작 단추 이름, 판정 종류 방향키,
// 보내지 못한 글 목록(하나씩 빼기·시간 순서), 자정 무렵의 기한.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { duePassedNote, SEND_BLOCK_NOTE, WAIT_THEN_SEND, duePassed, sendBlockReason } from '../src/lib/sendBlock.js';
import { rewriteDropReason } from '../src/lib/rewrite.js';
import { dropRecovered, swapRecovered, withSeq, withoutSeq } from '../src/lib/unsent.js';

import { readKoSource } from './koSource.mjs';
const read = (p) => readKoSource(new URL(`../${p}`, import.meta.url), 'utf8'); // 번역 키를 한국어 원문으로 풀어 읽음
const composer = read('src/components/Composer.jsx');
const room = read('src/components/Room.jsx');
const message = read('src/components/Message.jsx');
const fnBody = (src, head) => {
  const at = src.indexOf(head);
  assert.ok(at >= 0, head);
  return src.slice(at, src.indexOf('\n  }\n', at) + 4);
};

test('1. 질문을 끄면(×·Esc·질문 단추·답장 시작) 담당자·판정 필요·기한·종류를 비우고, /질문은 판정 없이 시작', () => {
  const stop = fnBody(composer, 'function stopAsking() {');
  for (const line of ['setAsking(false);', 'setTargets([]);', 'setNeedsDecision(false);', "setDue('');", "setDecisionKind('tech');"]) assert.ok(stop.includes(line), line);
  assert.match(stop, /if \(quotes\.length\) setDroppedQuotes\(quotes\);/); // 인용은 바로 버리지 않고 다시 켤 때 붙이게 남김
  assert.match(fnBody(composer, 'function toggleAsking() {'), /if \(asking\) \{\n\s+stopAsking\(\);/);
  assert.match(composer, /if \(e\.key === 'Escape' && asking\) \{\n\s+e\.stopPropagation\(\);\n\s+stopAsking\(\);/);
  assert.match(composer, /aria-label="질문 취소"[^>]*onClick=\{cancelAsking\}/);
  assert.match(composer, /setReply\(replyTo\);\n\s+if \(asking\) stopAsking\(\);/);
  // 질문 모드에서 setAsking(false) 만 하는 곳은 보낸 뒤(설정을 함께 비움) 한 곳뿐
  assert.equal(composer.split('setAsking(false)').length - 1, 2);
  assert.match(fnBody(composer, 'function runSlash('), /setNeedsDecision\(command\.id === 'decide'\);/);
});

test('1. 질문을 끄며 뺀 인용: 알리지 않고, 보내기 전에 질문을 다시 켜면 그대로 붙임. 보내거나 새로 고르면 사라짐', () => {
  assert.match(fnBody(composer, 'function startAsking(body, { fresh = false } = {}) {'), /if \(!fresh\) bringQuotes\(\);\n\s+setAsking\(true\);/); // 실제로 돌려 보는 시험은 composerResume.test.mjs
  assert.match(composer, /lastReq\.current = quoteReq\.nonce;\n\s+setDroppedQuotes\(\[\]\);/);
});

test('2. 다듬기 결과를 쓰지 않는 까닭: 글이 바뀜·빈 결과·너무 긺(쓸 수 있으면 빈 글자)', () => {
  assert.equal(rewriteDropReason('짧게 쓴 글', '원래 글', '원래 글', 100), '');
  assert.equal(rewriteDropReason('짧게 쓴 글', ' 원래 글 ', '원래 글', 100), ''); // 앞뒤 공백만 다르면 같은 글
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(rewriteDropReason('짧게', '원래 글 더', '원래 글', 100), '다듬는 사이 글이 바뀌어 결과를 사용하지 않았어요.');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(rewriteDropReason('  ', '원래 글', '원래 글', 100), '다듬은 결과가 비어 있어 사용하지 않았어요.');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(rewriteDropReason(null, '원래 글', '원래 글', 100), '다듬은 결과가 비어 있어 사용하지 않았어요.');
  // 말씨 기준(docs/glossary.md): '쓰다' → '사용'
  assert.equal(rewriteDropReason('가'.repeat(1001), '원래 글', '원래 글', 1000), '다듬은 결과가 1,000자를 넘어 사용하지 않았어요.');
});

test('2. 다듬기: 결과를 버리면 까닭을 보이고, 글을 고치거나 보내면 오류 줄을 지움', () => {
  const req = fnBody(composer, 'async function requestRewrite(style) {');
  assert.match(req, /const drop = rewriteDropReason\(result, textRef\.current, body, MSG_LIMIT\);\n\s+if \(drop\) \{ setRewriteError\(drop\); return; \}/);
  assert.match(fnBody(composer, 'function applyRewrite() {'), /setRewriteError\(rewriteDropReason\(/);
  assert.match(fnBody(composer, 'function updateDraftText('), /setRewriteError\(''\);/);
  assert.match(composer, /setMentionError\(''\);\n\s+setDueError\(''\);\n\s+setRewriteError\(''\);/); // 보낼 때
});

test('3. @멘션·/명령 목록: 입력칸은 콤보 상자, 후보마다 id, 사람 목록 이름', () => {
  assert.match(composer, /<AutoTextarea ref=\{input\} className="composer-input" aria-label="메시지" role="combobox" aria-autocomplete="list" aria-expanded=\{listOpen\} aria-controls=\{listOpen \? listId : undefined\} aria-activedescendant=\{activeOption\}/);
  assert.match(composer, /const listId = useId\(\);/);
  assert.match(composer, /<Leave kind="menu" className="mention-list slash-list" id=\{listId\} role="listbox" aria-label="명령">/);
  assert.match(composer, /<Leave kind="menu" className="mention-list" id=\{listId\} role="listbox" aria-label="멘션할 사람">/);
  // 명령 줄 · 채널 봇 매크로 줄(같은 / 목록) · 멘션 줄
  assert.equal((composer.match(/id=\{optionId\(i\)\} tabIndex=\{-1\} role="option"/g) || []).length, 3);
  assert.match(composer, /const activeOption = slashOpen \? optionId\(Math\.min\(pick, commands\.length - 1\)\) : mentionOpen \? optionId\(Math\.min\(pick, candidates\.length - 1\)\) : undefined;/);
});

test('4. 공지 펼침의 @내이름 강조: 메시지 본문처럼 내 이름(문자열)을 넘김', () => {
  assert.match(room, /<NoticeBar list=\{notices\} members=\{members\} dm=\{!!room\.dm\} canPost=\{canPost\} names=\{names\} me=\{user\.name\} /);
  assert.match(message, /<Body [^\n]*me=\{user\.name\}/);
});

test('5. 아직 열리지 않은(열쇠를 기다리는) 대화: 쓰기는 두고 보내기만 막고 까닭을 알림', () => {
  const ok = { connected: true, over: false, uploading: false, asking: false, targetCount: 0, anyTargetDisabled: false, queueOffline: true };
  assert.equal(sendBlockReason({ ...ok, keyWaiting: true }), 'keyWaiting');
  assert.equal(sendBlockReason({ ...ok, keyWaiting: true, connected: false }), 'keyWaiting'); // 끊긴 채 줄 세우기도 막음
  assert.equal(sendBlockReason({ ...ok, keyWaiting: true, connected: false, asking: true }), 'offline');
  assert.equal(sendBlockReason(ok), '');
  assert.ok(WAIT_THEN_SEND.includes('keyWaiting') && !SEND_BLOCK_NOTE.keyWaiting, '알리지 않고, 누른 보내기는 열리는 대로 이어서');
  assert.match(room, /keyWaiting=\{snap\.keyState === 'waiting'\} queueOffline onSend=\{send\}/);
  assert.match(composer, /queueOffline = false, keyWaiting = false, onSend,/);
  assert.match(composer, /anyTargetDisabled: targetMembers\.some\(\(m\) => m\.disabled\), queueOffline, keyWaiting \}\);/);
  assert.doesNotMatch(composer, /disabled=\{[^}]*keyWaiting/); // 입력칸은 막지 않음
});

test('6. ⋯ 메뉴로 삭제: 확인 창이 닫힌 뒤 이웃 메시지(키보드)나 입력칸으로 포커스를 옮김', () => {
  assert.match(message, /if \(id === 'delete'\) \{\n\s+const home = root\.current\?\.closest\('\.main, \.thread-panel'\);\n\s+deleteFrom\.current = home \? \{ home, at: Date\.now\(\) \} : null;/);
  assert.match(message, /if \(!m\.deleted \|\| !from\) return undefined;/);
  assert.match(message, /a\.closest\('\[role="dialog"\], \[role="alertdialog"\]'\) && tries\+\+ < 120/);
  const focus = message.slice(message.indexOf('function focusAfterDelete'), message.indexOf('const snippet'));
  assert.match(focus, /\.event-line\[data-mid="\$\{id\}"\]/);
  assert.match(focus, /next\?\.querySelector\('\.msg-actions button'\) \|\| home\.querySelector\('\.composer-input'\)/);
  // 훅은 지운 글(안내 줄)로 바뀌는 분기보다 앞에 있어야 함
  assert.ok(message.indexOf('const deleteFrom = useRef(null);') < message.indexOf('if (isGone(m)) return null;'));
});

test('7. 고르기 모드: 시작하면 고른 메시지로, 끝나면(취소·Esc·복사·내 AI에게 묻기) 그 메시지나 입력칸으로 포커스', () => {
  assert.match(room, /onPickStart: \(m\) => \{ const next = startPick\(m\); if \(next\) \{ setPick\(next\); focusPicked\(m\.id\); \} \},/);
  assert.match(room, /\[data-mid="\$\{id\}"\]\[role="checkbox"\]/);
  // Esc: 고르기를 끝냄(옛 맡기기 창의 "직접 고르기"는 3b에 없앰)
  assert.match(room, /useEscape\(\(\) => endPick\(\), !!pick\);/);
  // 내 AI 가 없으면 고르기를 그대로 둔 채 선택 창부터 열고, 고른 뒤 묻고 고르기를 끝냄
  assert.match(room, /onAskAi=\{\(\) => \{ const files = room\.dm \|\| room\.archived \? null : pickedFiles\(pick\.ids, byId\); const ask = \(\) => \{ onAskAi\?\.\(quotes, null, null, files\); endPick\('composer'\); \}; if \(aiBlock && onNeedAi\) onNeedAi\('task', ask\); else ask\(\); \}\}/);
  assert.match(room, /onCopy=\{copyPicked\} onCancel=\{\(\) => endPick\(\)\}/);
  const end = fnBody(room, 'function endPick(');
  assert.match(end, /if \(a && a !== document\.body && a\.isConnected && \(a\.tabIndex >= 0 \|\| a\.closest\('\[role="dialog"\]'\)\)\) return;/); // 다른 곳이 가져간 포커스는 두기
  assert.match(end, /\.msg-actions \[data-act="more"\]/); // 선택은 ⋯ 목록 안이라(호버 줄에 없음) 고른 메시지의 ⋯ 로 돌아가요
  assert.match(end, /\.dock \.composer-input/);
});

test('8. 메뉴를 여는 단추: aria-haspopup="menu"·aria-expanded, 반응 이모지는 menuitem', () => {
  assert.match(room, /<IconButton label="더 보기" aria-haspopup="menu" aria-expanded=\{!!menu\}/);
  assert.match(room, /className=\{`stage-chip[^\n]*aria-haspopup="menu" aria-expanded=\{!!stageMenu\}/);
  assert.match(composer, /className="picker"[^>]*aria-label="질문 받는 사람 \{choice\}"[^>]*aria-haspopup="menu" aria-expanded=\{!!anchor\}/);
  assert.match(composer, /aria-haspopup="menu" aria-expanded=\{rewriteOpen\}\s*onClick=\{\(e\) => openPolish\(e\.currentTarget\)\}/);
  assert.match(composer, /const openPolish = \(el\) => \{ rewriteAnchor\.current = el; if \(rewriteEnabled\) setRewriteOpen\(!rewriteOpen\);/);
  assert.match(message, /className="reaction add"[^\n]*aria-haspopup="menu" aria-expanded=\{open\}/);
  assert.match(message, /a\.id === 'react' \? \{ 'aria-haspopup': 'menu', 'aria-expanded': !!picker \}/);
  assert.match(message, /<EmojiPicker menu selected=/);
  assert.match(read('src/components/EmojiPicker.jsx'), /role=\{menu \? 'menuitem' : undefined\}/);
});

test('10. 답 방식: 메뉴 하나에서 고르고(지금 값에 표시·포커스), 판정이 필요한 답 방식이면 기한 단추가 함께', () => {
  // 전에는 [판정 필요] 스위치 + 판정 종류 둘 + 기한 셋이 줄에 늘어서 있었어요. "답 방식" 메뉴 하나로(2026-12-23 확정 시안 10)
  assert.match(composer, /<button type="button" className="picker" aria-label=\{`\$?답 방식: \$\{wayLabel\}`\} aria-haspopup="menu" aria-expanded=\{!!wayMenu\}/);
  assert.match(composer, /label="답 방식" focusChecked onClose=\{\(\) => setWayMenu\(null\)\}/);
  assert.match(composer, /\{\['free', 'tech', 'review', 'options'\]\.map\(\(k\) => \(\n\s*<MenuItem key=\{k\} radio checked=\{way === k\} onClick=\{\(\) => \{ pickWay\(k\); setWayMenu\(null\); \}\}>/);
  assert.match(composer, /\{needsDecision && <DuePick value=\{due\} onChange=\{setDue\} \/>\}/);
  assert.match(read('src/components/DuePick.jsx'), /className="picker" aria-label=\{`\$?판정 기한: \$\{text\}`\} aria-haspopup="menu" aria-expanded=\{!!anchor\}/);
  assert.match(composer, /className="composer-bar ask" onKeyDown=\{onAskBarKey\}/);
  const barKey = fnBody(composer, 'function onAskBarKey(e) {');
  assert.match(barKey, /e\.key !== 'Escape'/);
  assert.match(barKey, /escTaken\(e\.nativeEvent\)/);
  assert.match(barKey, /cancelAsking\(\)/);
  assert.match(fnBody(composer, 'function cancelAsking() {'), /stopAsking\(\);\s*input\.current\?\.focus\(\)/);
});

test('11. 보내지 못한 글: 열면 쓰던 글은 시간 순서 자리로(새 글은 맨 끝, 꺼낸 글은 원래 자리), 하나씩 뺄 수 있음', () => {
  const list = withSeq([{ text: 'A', replyTo: null, maybe: false }, { text: 'B', replyTo: 7, maybe: false }, { text: 'C', replyTo: null, maybe: true }]);
  // 새로 쓰던 글 "지금"이 있는 채 B 를 엶 → 목록은 A, C, 지금(맨 끝)
  const one = swapRecovered(list, 1, { text: '지금', replyTo: null, maybe: false }, null);
  assert.equal(one.draft.text, 'B');
  assert.deepEqual(one.rest.map((r) => r.text), ['A', 'C', '지금']);
  assert.equal(one.seq, 1);
  // 꺼낸 B 를 쓰던 채 A 를 엶 → B 는 원래 자리(A 와 C 사이였던 곳)로
  const two = swapRecovered(one.rest, 0, { text: 'B 고침', replyTo: 7, maybe: false }, one.seq);
  assert.equal(two.draft.text, 'A');
  assert.deepEqual(two.rest.map((r) => r.text), ['B 고침', 'C', '지금']);
  assert.equal(two.rest[0].replyTo, 7);
  // 쓰던 글이 없으면 그대로 빠지기만
  assert.deepEqual(swapRecovered(list, 0, { text: '  ' }, null).rest.map((r) => r.text), ['B', 'C']);
  assert.deepEqual(withoutSeq(one.rest)[0], { text: 'A', replyTo: null, maybe: false });
  assert.deepEqual(dropRecovered(list, 1).map((r) => r.text), ['A', 'C']);
  assert.equal(swapRecovered(list, 9, { text: 'x' }).draft, null);
  // 화면: 항목마다 빼기 단추(확인 창), 열 때는 swapRecovered
  assert.match(composer, /aria-label="목록에서 빼기: \{text\}" title="목록에서 빼기" onClick=\{\(\) => setDropAsk\(i\)\}/);
  assert.match(readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8'), /t\('composer\.dropFromListAria', \{ text: draft\.text\.slice\(0, 30\) \}\)/);
  assert.match(composer, /<Confirm title="이 보내지 못한 글을 목록에서 뺄까요\?\n되돌릴 수 없어요\." onClose=\{\(\) => setDropAsk\(null\)\} onConfirm=\{\(\) => removeRecovered\(dropAsk\)\} \/>/);
  assert.doesNotMatch(composer, /rest\.unshift\(/);
});

test('12. 기한: 보내는 순간의 날짜로 다시 계산해 이미 지난 기한이면 막고, 날짜 칸의 가장 이른 날도 다시 계산', () => {
  const at = (h, m, s = 0) => new Date(2026, 10, 22, h, m, s);
  assert.equal(duePassed('today', at(23, 59, 30)), true); // 23:59 넘어 '오늘'
  assert.equal(duePassed('today', at(23, 58)), false);
  assert.equal(duePassed('tomorrow', at(23, 59, 30)), false);
  assert.equal(duePassed('2026-11-21', at(0, 1)), true); // 자정 전에 고른 '오늘 날짜'를 자정 뒤에 보냄
  assert.equal(duePassed('2026-11-22', at(0, 1)), false);
  assert.equal(duePassed('', at(23, 59, 30)), false);
  assert.ok(duePassedNote().endsWith('.'));
  assert.match(composer, /if \(asking && needsDecision && duePassed\(due\)\) \{ setDueError\(duePassedNote\(\)\); return; \}/);
  const pick = read('src/components/DuePick.jsx');
  assert.match(pick, /min=\{minDay\} onFocus=\{refreshMin\}/);
  assert.match(pick, /onClick=\{\(e\) => \{ refreshMin\(\); setAnchor\(/, '기한 메뉴를 열 때도 다시 계산');
  assert.match(composer, /useEffect\(\(\) => \{ setDueError\(''\); \}, \[due, needsDecision\]\);/);
});

// 9: 메시지를 서버 쪽에서 그려, 동작 단추의 읽히는 이름에 글쓴이·시각이 붙고 보이는 말풍선은 짧은 이름 그대로인지 봅니다.
const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-r13c-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('9. 메시지 동작 단추 이름: "이도윤 오후 3:10 메시지 더 보기"처럼 메시지마다 구분됨', async () => {
  const out = path.join(dir, 'message.mjs');
  await build({ entryPoints: [new URL('../src/components/Message.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'automatic', logLevel: 'silent', loader: { '.md': 'text', '.png': 'dataurl' } });
  const Message = (await import(pathToFileURL(out).href)).default;
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const createdAt = new Date(2026, 10, 22, 15, 10).toISOString();
  const user = { id: 1, name: '나' };
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: '이도윤' }];
  const ctx = { user, members, names: ['나', '이도윤'], canPost: true, roomId: 3, dm: false, onPickStart() {}, onBookmark() {}, bookmarkRefs: [] };
  const m = { id: 10, roomId: 3, kind: 'chat', authorId: 2, authorName: '이도윤', body: '안녕', createdAt, reactions: [{ emoji: '👍', users: [{ id: 2, name: '이도윤' }] }] };
  const html = renderToStaticMarkup(React.createElement(Message, { m, ctx }));
  for (const label of ['반응 추가', '인용 답장', '스레드에 답글', '더 보기']) {
    assert.ok(html.includes(`aria-label="이도윤 오후 3:10 메시지 ${label}"`), label);
  }
  // 호버 줄은 목록의 지름길만(반응·스레드·인용 답장·봇): 선택·복사는 ⋯·우클릭 목록에(ACTION-MAP §1, U-004)
  for (const label of ['선택', '복사']) assert.ok(!html.includes(`aria-label="이도윤 오후 3:10 메시지 ${label}"`), label);
  assert.match(html, /data-act="more"[^>]*aria-haspopup="menu"/);
  assert.match(html, /hidden="">더 보기<\/span>/); // 말풍선은 짧게
  assert.match(html, /class="reaction add" aria-label="이도윤 오후 3:10 메시지 반응 추가" aria-haspopup="menu" aria-expanded="false"/);
  // 기존 코드가 단추를 찾는 data-act 는 그대로(⋯ = more)
  assert.match(html, /data-act="more"/);
  assert.match(message, /const moreBtn = \(\) => root\.current\?\.querySelector\('\.msg-actions \[data-act="more"\]'\)/);
});

test('작성 도구는 질문의 상대를 고르고, 3b 부터 [작업 맡기기]는 없음(옛 값을 넘겨도 단추가 생기지 않음)', async () => {
  const out = path.join(dir, 'composer.mjs');
  await build({ entryPoints: [new URL('../src/components/Composer.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'automatic', logLevel: 'silent', loader: { '.md': 'text', '.png': 'dataurl' } });
  const Composer = (await import(pathToFileURL(out).href)).default;
  const { createElement } = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const user = { id: 1, name: '나' };
  const members = [{ userId: 1, name: '나' }, { userId: 2, name: '담당자' }];
  const render = (options) => renderToStaticMarkup(createElement(Composer, {
    roomId: 3, draftKey: 'test:composer-controls', user, members, connected: true, ...options,
  }));
  const ready = render({ onAiTask() {}, aiTaskBlock: '내 AI가 준비되지 않았어요.' });
  // 사람에게 질문·문장 다듬기는 글 단추가 아니라 아이콘 + 말풍선(r3): 이름은 aria-label, 쓰임은 말풍선(설명)
  assert.match(ready, /<button type="button" class="tool-btn icon" aria-label="사람에게 질문" aria-describedby="[^"]+" aria-pressed="false">/);
  assert.match(ready, /<span id="[^"]+" hidden="">[^<]*\/질문[^<]*<\/span>/);
  assert.doesNotMatch(ready, /tool-label/);
  assert.doesNotMatch(ready, /작업 맡기기/);
  assert.doesNotMatch(ready, /작업 공간 설정<\/span><\/button>/);
  assert.doesNotMatch(render({ threadMode: true }), /aria-label="사람에게 질문"/);
});

test('channel, direct message, thread and agent composers start the hint at the caret, like the service bot composer', () => {
  const css = readFileSync(new URL('../src/chatFidelity.css', import.meta.url), 'utf8');
  const bots = readFileSync(new URL('../src/components/serviceBots.css', import.meta.url), 'utf8');
  // The hint is not indented: the blinking caret sits right before its first letter.
  assert.doesNotMatch(css, /composer-input::placeholder\s*\{[^}]*text-indent/);
  // Text starts 16px from the box edge in every chat composer, the same spot as the service bot input (.svc-in).
  const box = css.match(/:is\(\.dock, \.thread-dock, \.ai-composer-wrap\) \.composer \{([^}]+)\}/);
  assert.ok(box, 'channel, thread and agent composers share one rule');
  assert.match(box[1], /padding:\s*12px 12px 8px 16px/);
  assert.match(bots, /\.svc-in \{[^}]*padding:\s*12px 16px 4px/);
});
