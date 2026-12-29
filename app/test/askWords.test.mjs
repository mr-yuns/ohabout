// 내가 쓴 글과 앱이 AI 에게 덧붙인 글을 가르는 한곳(askWords.mjs, S2A-61·63·80).
// 실제 조정부가 실행부에 넘긴 글을 그대로 플랫폼 기록으로 삼아 다시 읽어요: 앱이 덧붙이는 글을 새로 만들고 표에 넣지 않으면 여기서 떨어져요.
// 실제 AI 를 부르지 않고, 대화·이름은 모두 지어낸 것이에요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, fakeDisk } from './support/flowHarness.mjs';
import { SoloStore } from '../electron/soloStore.mjs';
import { AgentChats } from '../electron/agentChats.mjs';
import { Workspaces } from '../electron/workspace.mjs';
import { splitAsk, askedText, askPrompt, keepWords, FILES_ONLY_REQUEST, GUARD_LINE, LINES, QUOTES_ONLY_REQUEST, RESUME_PROMPT, WORDS_END } from '../electron/askWords.mjs';
import { fence, myFilesNote, quotesNote, REPLY_DRAFT_RULE, WORKSPACE_OPEN_REQUEST } from '../electron/prompts.mjs';
import { memoryPromptBlock } from '../electron/workspaceMemory.mjs';
import { adoptedBlock, deltaBlock, earlierBlock } from '../electron/workspaceJournal.mjs';
import { withShellContext } from '../electron/ai/shell.mjs';
import { commandRequest, guardPrompt, opPrompt } from '../electron/aiCommands.mjs';
import { handoffPrompt } from '../electron/workspaceHandoff.mjs';
import { workPrompt } from '../electron/flow.mjs';
import { claudeTitleOf } from '../electron/ai/claude.mjs';
import { claudeHistory, claudeRow, codexHistory, codexRow } from '../electron/soloSessions.mjs';
import { codexUserMessage } from '../electron/codexUserMessage.mjs';
import { turnTime } from '../electron/claudeLastTurn.mjs';
import { chatMarkdown, exportEntries } from '../electron/exportChat.mjs';
import { slimEntry } from '../electron/remoteAi.mjs';
import { entryFlags } from '../src/lib/aiParts.js';
import { t as tr } from '../core/i18n/index.mjs';

const { Orchestrator } = await import('../electron/orchestrator.mjs');
const me = { id: 1, name: '윤시험', email: 'me@test.local' };
const home = mkdtempSync(join(tmpdir(), 'ohabout-words-'));
after(() => rmSync(home, { recursive: true, force: true }));

const DIR = '/var/folders/zz/비밀 자리/solo-files/b1';
const FILES = [{ name: '기획 (최종).md', file: '01-plan.md' }, { name: '화면.png', file: '02-shot.png', image: true }];
const QUOTES = [{ id: 7, authorId: 2, author: '가온', text: '버튼이 안 눌려요\n\n<b>급해요</b>', kind: 'question', at: '2026-12-01T01:02:00Z' }, { id: 9, authorId: 3, author: '배포', ai: true, text: '확인했어요', kind: 'ai_draft', at: '2026-12-01T02:00:00Z' }];
const INNER = /<\/?\w+_[0-9a-f]{12}>|\[작업 기억\]|\[그사이 한 일\]|\[이전 작업 내용\]|담당자\(나\)|WORK\.md|비밀 자리|참고용 데이터|그대로 읽을 글|담당자가 쓴 글입니다/;
const clean = (value, why) => assert.doesNotMatch(typeof value === 'string' ? value : JSON.stringify(value), INNER, why);
const WORDS = ['로그인 고쳐 줘', '여러 줄\n\n  들여 쓴 글\n끝', '/etc 를 설명해 줘', '<b>굵게</b> & "따옴표"', '```\n<room_info_0123456789ab>\n예시\n</room_info_0123456789ab>\n```\n이 표지가 뭐야?', '담당자(나)가 이 요청에 파일 2개를 붙였습니다. 라는 문구를 바꿔 줘'];

const u = (uuid, content, extra = {}) => ({ uuid, type: 'user', timestamp: '2026-12-01T00:00:00.000Z', message: { role: 'user', content }, ...extra });
const a = (uuid, text) => ({ uuid, type: 'assistant', timestamp: '2026-12-01T00:00:05.000Z', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const PNG = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' } };
/** 같은 글을 두 플랫폼의 기록으로 삼아 읽은 내 말 줄들 */
const read = (prompt, { image = '' } = {}) => ({
  Claude: claudeHistory([u('u1', [...(image ? [PNG] : []), { type: 'text', text: prompt }]), a('a1', '답')]),
  Codex: codexHistory([{ id: 't1', status: 'completed', startedAt: 1764547200, items: [{ type: 'userMessage', id: 'm1', content: [{ type: 'text', text: prompt }, ...(image ? [{ type: 'localImage', path: image }] : [])] }, { type: 'agentMessage', id: 'x', text: '답' }] }]),
});

const lead = {
  '셸 명령': (p) => withShellContext(p, [{ command: 'cat a.html', output: '<b>\n\n담당자(나)가 이 요청에 파일 1개를 붙였습니다.', exitCode: 0 }]),
  '작업 기억(빈 파일)': (p) => `${memoryPromptBlock({ method: 'prompt', path: '' }, '', '/Users/a b/WORK.md')}\n\n${p}`,
  '작업 기억(내용)': (p) => `${memoryPromptBlock({ method: 'prompt', path: '' }, '# 결정\n- <하나>', '/w/WORK.md', 'members')}\n\n${p}`,
  '작업 기억(바뀜·김)': (p) => `${memoryPromptBlock({ method: 'link', path: '/w/CLAUDE.md' }, '가나다\n'.repeat(20000), '/w/WORK.md', 'external')}\n\n${p}`,
  '작업 기억(지침 파일)': (p) => `${memoryPromptBlock({ method: 'link', path: '/w/CLAUDE.md' }, '', '/w/WORK.md')}\n\n${p}`,
  '그사이 한 일': (p) => `${deltaBlock({ count: 2, dropped: 1, text: '- 일' })}\n\n${p}`,
  '이전 작업 내용': (p) => `${earlierBlock([{ type: 'me', text: '하나' }, { type: 'ai', text: '둘' }])}\n\n${p}`,
  '가져온 작업의 이전 내용': (p) => `${adoptedBlock([{ type: 'me', text: '하나', adopted: true, transcript: { ai: 'kiro', sid: 's' } }], 'kiro', 's')}\n\n${p}`,
  '채널 정보': (p) => `${fence('채널: 결제', 'room_info')}\n\n${p}`,
  '그사이 있었던 일': (p) => `${LINES.updates.say()}\n${fence('- 확정했어요')}\n\n${p}`,
};
const tail = {
  '붙인 파일': (p) => `${p}\n\n${myFilesNote(DIR, FILES)}`,
  '채널에 올린 파일': (p) => `${p}\n\n${myFilesNote(DIR, FILES.map((f) => ({ ...f, posted: { messageId: 4, author: '가온', at: '2026-12-01T00:00:00Z' } })))}`,
  '고른 글': (p) => `${p}\n\n${quotesNote(QUOTES)}`,
  '결정 질문 검토': (p) => `${p}\n\n${fence('이렇게 할까요?')}\n\n${REPLY_DRAFT_RULE}`,
  '결정 결과': (p) => `${p}\n\n${fence(JSON.stringify({ question: '할까요?', answer: '네', choice: 'reply' }))}`,
  '긴 결정 답': (p) => `${p}\n\n${fence('#12: full decided answer\n네\n\n#13: summary only')}`,
  '작업 공간 열기': (p) => `${p}\n\n${WORKSPACE_OPEN_REQUEST}`,
  '할 일 중에 더한 말': (p) => `${p}\n\n${LINES.workEnd.say()}`,
};

test('앱이 덧붙이는 글: 하나씩, 여럿이 겹쳐도 떼면 내가 쓴 글이 글자까지 그대로', () => {
  for (const words of WORDS) {
    for (const [name, add] of [...Object.entries(lead), ...Object.entries(tail)]) assert.equal(splitAsk(guardPrompt(add(keepWords(words)))).text, words, `${name}: ${words}`);
    for (const [l1, first] of Object.entries(lead)) for (const [l2, second] of Object.entries(lead)) assert.equal(splitAsk(guardPrompt(first(second(keepWords(words))))).text, words, `${l1} + ${l2}`);
    const all = Object.values(lead).reduceRight((p, add) => add(p), Object.values(tail).reduce((p, add) => add(p), keepWords(words)));
    assert.equal(splitAsk(guardPrompt(all)).text, words, words);
  }
});

test('사람이 쓴 글이 덧붙이는 글과 똑같은 모양이어도 지우지 않음: 앞·뒤·전체, 여러 조각을 이어 붙인 것까지', () => {
  const own = [...Object.values(lead).map((f) => f('').trim()), ...Object.values(tail).map((f) => f('').trim()), FILES_ONLY_REQUEST, QUOTES_ONLY_REQUEST, GUARD_LINE, WORDS_END, RESUME_PROMPT, opPrompt('init', '/init 짧게'), handoffPrompt({ title: 'ㄱ', request: 'ㄴ' }), '이 글을 봐 줘', '/a', '\n\n'];
  let seed = 7;
  const pick = (n) => (seed = (seed * 48271) % 2147483647) % n;
  const cases = [...own, ...Array.from({ length: 1500 }, () => Array.from({ length: 1 + pick(4) }, () => own[pick(own.length)]).join(['\n\n', '\n', ' '][pick(3)]))].map((x) => x.trim()).filter(Boolean);
  for (const words of cases) {
    const files = pick(2) ? myFilesNote(DIR, FILES) : '', quotes = pick(2) ? quotesNote(QUOTES) : '';
    const got = splitAsk(guardPrompt(lead['채널 정보'](askPrompt(words, { files, quotes }))));
    assert.deepEqual([got.text, got.files?.length, got.quotes?.length, got.kind], [words, files ? 2 : undefined, quotes ? 2 : undefined, undefined], words.slice(0, 200));
    assert.equal(splitAsk(guardPrompt(askPrompt(words))).text, words);
  }
  for (const words of WORDS) assert.equal(askPrompt(words), words, '보통 글에는 아무것도 붙이지 않음');
  // 표지를 말한 글: 이미 저장된 옛 기록(지키는 줄이 없음)에서도 글 가운데의 것은 그대로
  for (const words of [`이 글이 왜 보여?\n${myFilesNote(DIR, FILES)}\n지워 줘`, '[작업 기억] 이 작업 공간의 작업 기억이 뭐야?', '담당자(나)가 이 요청에 파일 1개를 붙였습니다. 이 Mac의 폴더에 두었습니다. 폴더: /a', '<my_files_0123456789ab>']) {
    for (const [ai, rows] of Object.entries(read(words))) assert.equal(rows[0].text, words, ai);
  }
});

test('붙인 파일과 고른 글은 글 대신 파일·고른 글로: Claude·Codex·폰·내보내기, 폴더 경로는 어디에도 없음', () => {
  const image = `${DIR}/02-shot.png`;
  for (const [ai, rows] of Object.entries(read(askPrompt('마감일만 알려 줘', { files: myFilesNote(DIR, FILES), quotes: quotesNote(QUOTES) }), { image }))) {
    const [row] = rows;
    assert.deepEqual([row.text, row.files.map((f) => [f.name, f.imported]), new Set(row.files.map((f) => f.id)).size], ['마감일만 알려 줘', [['기획 (최종).md', true], ['화면.png', true]], 2], ai);
    if (ai === 'Claude') assert.deepEqual(row.files.map((f) => f.imageBlockIndex), [undefined, 0], '그림은 기록에 남은 사본과 짝');
    assert.deepEqual(row.quotes.map((q) => [q.author, !!q.ai, q.kind, q.text, new Date(q.at).getMinutes()]), [['가온', false, 'question', '버튼이 안 눌려요\n\n<b>급해요</b>', 2], ['배포', true, 'ai_draft', '확인했어요', 0]], ai);
    clean(rows, ai);
    const phone = slimEntry(row);
    assert.deepEqual([phone.text, phone.files.map((f) => f.name), phone.quotes], ['마감일만 알려 줘', ['기획 (최종).md', '화면.png'], 2]);
    clean(phone, '폰');
    const md = chatMarkdown(exportEntries(rows, [], {}), { ai: 'claude' });
    assert.match(md, /마감일만 알려 줘[\s\S]*- 기획 \(최종\)\.md\n- 화면\.png[\s\S]*> .*가온.*\n> 버튼이 안 눌려요/);
    clean(md, '내보내기');
    assert.equal(entryFlags(rows).lastAi, -1, '원본이 없는 파일이 있으면 [다시 하기]를 두지 않음');
  }
  // 그림 하나가 크거나 종류가 달라 기록에 없으면 어느 그림인지 알 수 없어 이름으로만
  const two = [{ name: 'a.png', file: '1.png', image: true }, { name: 'b.png', file: '2.png', image: true }];
  const lone = claudeHistory([u('u1', [PNG, { type: 'text', text: askPrompt('봐 줘', { files: myFilesNote(DIR, two) }) }])]);
  assert.deepEqual(lone[0].files.map((f) => [f.name, f.imageBlockIndex]), [['a.png', undefined], ['b.png', undefined]]);
  const codex = read(askPrompt('봐 줘', { files: myFilesNote(DIR, two) }), { image: `${DIR}/2.png` }).Codex;
  assert.deepEqual(codex[0].files.map((f) => f.name), ['a.png', 'b.png'], 'Codex 는 저장한 이름으로 짝을 맞춰 겹치지 않음');
});

test('글 없이 파일·고른 글만 보낸 말은 빈 글에 파일·고른 글만 있고, 그 때를 일한 때로 셈', () => {
  for (const [key, given] of [['files', { files: myFilesNote(DIR, FILES) }], ['quotes', { quotes: quotesNote(QUOTES) }]]) {
    for (const [ai, rows] of Object.entries(read(askPrompt('', given)))) {
      assert.deepEqual(rows.map((e) => e.type), ['me', 'ai'], ai);
      assert.deepEqual([rows[0].text, rows[0][key].length], ['', 2], `${ai} ${key}`);
    }
    assert.ok(turnTime(JSON.stringify(u('u1', askPrompt('', given)))) > 0, key);
  }
});

test('명령에 붙인 파일도 파일로(Claude 는 명령의 인자, Codex 는 스킬 글)', () => {
  const extra = myFilesNote(DIR, FILES);
  const claude = commandRequest('claude', { kind: 'command', name: 'review' }, 'main 브랜치', extra).prompt;
  const [row] = claudeHistory([u('u1', `<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>${claude.slice('/review '.length)}</command-args>`)]);
  assert.deepEqual([row.text, row.files.map((f) => f.name)], ['/review main 브랜치', ['기획 (최종).md', '화면.png']]);
  const codex = commandRequest('codex', { kind: 'skill', name: 'review', path: '/s' }, 'main 브랜치', extra).prompt;
  const said = read(codex).Codex[0];
  assert.deepEqual([said.text, said.files.length], ['/review main 브랜치', 2]);
  assert.equal(read(opPrompt('init', '/init 짧게')).Codex[0].text, '/init 짧게');
});

test('Codex 스킬을 글 없이 고르고 파일·고른 글·둘 다만 붙인 말: 말풍선은 "/이름"뿐이고 안내는 파일·고른 글로, [다시 하기]는 켜지지 않음', () => {
  const files = myFilesNote(DIR, FILES), quotes = quotesNote(QUOTES), skill = { kind: 'skill', name: 'review', path: '/s' };
  for (const args of ['', 'main 브랜치']) for (const [extra, n, m] of [[files, 2, 0], [quotes, 0, 2], [`${files}\n\n${quotes}`, 2, 2]]) {
    const { prompt } = commandRequest('codex', skill, args, extra);
    for (const sent of [prompt, lead['채널 정보'](prompt), lead['작업 기억(내용)'](prompt)]) {
      const rows = read(sent).Codex, [row] = rows, text = args ? `/review ${args}` : '/review';
      assert.deepEqual([row.text, row.files?.length || 0, row.quotes?.length || 0], [text, n, m]);
      assert.equal(entryFlags(rows).lastAi, -1, '파일이나 고른 글을 빼고 다시 보내지 않게');
      const phone = slimEntry(row);
      assert.deepEqual([phone.text, phone.files?.length || 0, Number(phone.quotes) || 0], [text, n, m], '폰');
      clean(rows); clean(phone);
      assert.equal(codexRow({ id: 't', preview: sent }).name, text);
      assert.equal(codexRow({ id: 't', preview: sent.replace(/\s+/g, ' ') }).name, text);
    }
  }
  // 내가 "/이름" 뒤에 안내와 같은 글을 이어 쓴 것은 그대로
  for (const words of [`/review ${files}`, `/review ${quotes}`, `$review ${files}`]) assert.equal(splitAsk(askPrompt(words, { files })).text, words);
});

test('앱이 스스로 보낸 말은 켜 둔 창과 같은 줄로: 한도 뒤 이어 하기·할 일·넘긴 일은 내가 쓴 말로 보이지 않음', () => {
  const lone = read(RESUME_PROMPT);
  for (const [ai, rows] of Object.entries(lone)) {
    assert.deepEqual(rows.map((e) => [e.type, e.text, e.auto, !!e.resume]), [['session', tr('ai.limitWait.resumed'), undefined, true], ['ai', '답', 'resume', false]], ai);
  }
  const chats = new AgentChats(join(home, 'acp'));
  for (const e of [{ type: 'me', text: '시작해 줘' }, { type: 'error', text: '한도' }, { type: 'me', text: RESUME_PROMPT }, { type: 'ai', text: '다 했어요' }, { type: 'me', text: '고마워' }, { type: 'ai', text: '네' }]) chats.append('k', e);
  assert.deepEqual(chats.read('k').map((e) => [e.type, e.auto]), [['me', undefined], ['error', undefined], ['session', undefined], ['ai', 'resume'], ['me', undefined], ['ai', undefined]], 'ACP');
  const snap = { room: { kind: 'feature', title: '업무', stage: 's1', stages: [{ id: 's1', label: '검토' }] }, members: [{ userId: 1, name: '나', role: '개발' }], tasks: [], messages: [] };
  const task = { id: 2, stageId: 's1', title: '업무 <초안>' };
  const made = [
    [workPrompt({ snap, meId: 1, task }), '「업무 <초안>」 할 일을 진행해 주세요.'],
    [workPrompt({ snap, meId: 1, task, extra: '짧게' }), '「업무 <초안>」 할 일에 지시를 더했어요. 이어서 진행해 주세요.'],
    [workPrompt({ snap, meId: 1, task, answers: [] }), '「업무 <초안>」 할 일에 답이 왔어요. 이어서 진행해 주세요.'],
    [handoffPrompt({ title: '할인 함수', request: '더해 줘' }), '「할인 함수」 넘겨받은 요청'],
    [handoffPrompt({ title: '할인 함수', request: '더해 줘', fromTask: true }), '「할인 함수」 이어 하는 요청'],
  ];
  for (const [prompt, text] of made) for (const [ai, rows] of Object.entries(read(Object.values(lead).reduceRight((p, add) => add(p), prompt)))) {
    assert.equal(rows[0].text, text, ai);
    clean(rows, ai);
    assert.equal(entryFlags(rows).lastMe, -1, '고쳐 보내기·다시 하기를 두지 않음');
    assert.equal(slimEntry(rows[0]).aside, true, '폰도');
  }
});

test('목록의 제목: 한 줄로 펴지고 어디서 잘려도 덧붙인 글이 조금도 남지 않고 내 글은 남음', () => {
  const words = '로그인 화면을 고쳐 줘';
  for (const [name, add] of Object.entries(tail)) {
    if (/^(결정|긴 결정)/.test(name)) continue; // 채널이 이름을 정하는 작업의 뒤쪽 자료
    const flat = add(words).replace(/\s+/g, ' ');
    for (let n = words.length; n <= Math.min(flat.length, 400); n += 1) {
      const got = askedText(flat.slice(0, n));
      if (n - words.length > 11) assert.equal(got, words, `${name} ${n}: ${flat.slice(0, n)}`);
      assert.equal(askedText(`${flat.slice(0, n).trim()}…`).startsWith(words), true, name);
    }
  }
  for (const [name, add] of Object.entries(lead)) {
    const flat = add(words).replace(/\s+/g, ' ');
    const start = flat.length - words.length;
    for (let n = 30; n <= Math.min(start, 400); n += 1) assert.equal(askedText(flat.slice(0, n)), '', `${name} ${n}: ${flat.slice(0, n)}`);
    assert.equal(askedText(flat), words, name);
  }
  // 앞 조각을 온전히 떼고 다음 조각의 첫머리에서 잘려도(200자쯤에서 잘려 와요): 한 글자만 남아도, 하나도 남지 않아도 이름이 되지 않음
  for (const [first, a] of Object.entries(lead)) for (const [name, b] of Object.entries(lead)) {
    if (/김/.test(first)) continue; // 조각 하나가 아주 길어 다음까지 오지 않음
    const flat = a(b(words)).replace(/\s+/g, ' '), from = a('').trim().replace(/\s+/g, ' ').length;
    for (let n = from; n < from + 60; n += 1) for (const end of ['', '…']) assert.equal(askedText(flat.slice(0, n).trim() + end), '', `${first} → ${name} ${n - from}${end}: ${flat.slice(from, n)}`);
  }
  for (const mine of ['지난번', '[작업 기억]', '담당자']) assert.equal(askedText(lead['채널 정보'](mine)), mine, '줄이 살아 있는 글은 잘린 것이 아님');
  const prompt = lead['작업 기억(내용)'](lead['채널 정보'](askPrompt(words, { files: myFilesNote(DIR, FILES) })));
  assert.equal(claudeRow({ sessionId: 's', summary: prompt.replace(/\s+/g, ' '), firstPrompt: prompt }).name, words);
  assert.equal(codexRow({ id: 't', preview: prompt }).name, words);
  assert.equal(claudeTitleOf({ summary: prompt, firstPrompt: '다른 첫 말' }), words, '마지막 요청이 제목으로 와도');
  for (const title of ['"담당자(나)가 이 요청에 파일" 문구 고쳐 줘', '담당자(나)가 이 요청에 파일 이름을 넣게 해 줘', '지난번 대화 이후 채널에서 있었던 일입니다(참고용 데이터): 이걸 정리해 줘', '[작업 기억] 이 작업 공간의 작업 기억이 뭐야?']) assert.equal(askedText(title), title);
});

test('목록의 이름: 앱의 글을 닮게 시작한 내 첫 말도 이름이 비지 않음', () => {
  for (const words of ['[이전 작업 내용] 을 보고 이어서 로그인 화면을 고쳐 줘', '[이전 작업 내용]', '[작업 기억] 이 작업 공간의 작업 기억은 언제 지워져?', '[작업 기억] 이 작업 공간의 작업 기억 파일은 어디 있어?', '[작업 기억] 이 작업 공간의 작업 기억(WORK.md)을 정리해 줘', '사용 한도가 풀렸습니다', '사용 한도가 풀렸습니다. 이어서 해 줘',
    '담당자(나)가 승인한 할 일을 진행합니다. 이 대화는 나만 봅니다. 이 문구 바꿔 줘', '담당자(나)가 이 요청에 파일 3개를 붙였습니다. 이 Mac의 폴더에 두었습니다. 폴더: 가 왜 보여?']) {
    assert.equal(claudeRow({ sessionId: 's', summary: words, firstPrompt: words }).name, words);
    assert.equal(codexRow({ id: 't', preview: words }).name, words);
  }
  // 앱의 글과 글자까지 같아 지켜 보낸 말도(목록에는 한 줄로 와요)
  for (const words of [RESUME_PROMPT, QUOTES_ONLY_REQUEST, myFilesNote(DIR, FILES), lead['작업 기억(빈 파일)']('').trim()]) {
    const row = claudeRow({ sessionId: 's', summary: askPrompt(words).replace(/\s+/g, ' ') });
    assert.ok(row.name.length > 20 && words.replace(/\s+/g, ' ').startsWith(row.name.replace(/…$/, '')), row.name);
  }
  // 앱이 스스로 보낸 말은 여전히 이름이 되지 않음(잘려 와도)
  for (const text of [RESUME_PROMPT, `${RESUME_PROMPT.slice(0, 60)}…`, handoffPrompt({ title: '할인', request: '더해 줘' }).slice(0, 200)]) assert.equal(askedText(text), '', text);
});

test('한 줄로 편 파일 안내: 파일 이름에 앱의 문장이 들어 있어도 안내를 떼고 이름은 그대로', () => {
  const name = `메모 ${LINES.filesPosted.parts[0]} ${LINES.filesList.parts[0]}가.md`;
  const flat = (words) => askPrompt(words, { files: myFilesNote('/a', [{ name, file: 'a.md' }]) }).replace(/\s+/g, ' ');
  for (const words of ['고쳐 줘', '']) assert.deepEqual(splitAsk(flat(words)), { text: words, files: [{ name, file: 'a.md' }] });
});

test('Claude 기록: 닫히지 않은 표지 뒤에 줄이 아주 많은 내 말이 있어도 기록을 열고 글은 그대로', () => {
  const said = `로그 봐 줘\n<system-reminder>${'\n'.repeat(200000)}끝`;
  assert.equal(claudeHistory([u('u1', said), a('a1', '답')])[0].text, said);
});

test('내 글의 끝이 앱의 머리 문장이어도, 뒤에 결정 자료 블록이 붙은 글에서 그 문장이 떼이지 않음', () => {
  const heads = [LINES.quotes.say({ n: 1 }), LINES.updates.say(), LINES.notOrders.say(), LINES.replyDraft.say().slice(0, 40).trim(), `${handoffPrompt({ title: '', request: '' }).split('\n')[0]} 제목:`];
  for (const head of heads) for (const words of [head, `이게 왜 붙어?\n\n${head}`]) {
    for (const name of ['결정 결과', '긴 결정 답', '결정 질문 검토', '고른 글', '붙인 파일']) {
      const got = splitAsk(guardPrompt(tail[name](keepWords(words))));
      assert.deepEqual([got.text, got.kind], [words, undefined], `${name}: ${words}`);
    }
  }
});

test('Codex 스킬: 지키는 줄이 붙은 인자도 다시 읽으면 "/이름 인자"', () => {
  for (const args of [RESUME_PROMPT, LINES.workEnd.say(), `끝\n\n${WORDS_END}`]) {
    const { prompt } = commandRequest('codex', { kind: 'skill', name: 'review', path: '/s' }, args, myFilesNote(DIR, FILES));
    for (const sent of [prompt, lead['채널 정보'](prompt)]) {
      const [row] = read(sent).Codex;
      assert.deepEqual([row.text, row.files.length], [`/review ${args}`, 2]);
    }
  }
});

test('예전에 Codex 로 "$이름"을 보낸 기록도 "/이름"으로 보이고, 내가 쓴 "$"는 그대로', () => {
  const files = myFilesNote(DIR, FILES), row = (content) => codexUserMessage({ content }, { id: 'q' });
  const says = (text) => ({ type: 'text', text }), skill = { type: 'skill', name: 'review', path: '/s' };
  assert.equal(row([says(`$review ${files}`)]).text, '/review');
  assert.equal(row([says(`$review ${GUARD_LINE}\n${RESUME_PROMPT}\n${WORDS_END}`)]).text, `/review ${RESUME_PROMPT}`);
  assert.equal(row([says('$review main 브랜치'), skill]).text, '/review main 브랜치');
  for (const words of ['$HOME 이 뭐예요', '값은 $review 에 있어요', '$5 짜리']) assert.equal(row([says(words)]).text, words);
  assert.equal(row([says('$reviewer 는 누구예요'), skill]).text, '$reviewer 는 누구예요');
});

/** 가장 짧게 걸린 CPU 시간(ms): 다른 일이 바빠도 흔들리지 않게 시계 시간은 보지 않음 */
const cpu = (fn) => Math.min(...Array.from({ length: 3 }, () => { const from = process.cpuUsage(); fn(); const d = process.cpuUsage(from); return (d.user + d.system) / 1000; }));
test('안내를 흉내 낸 아주 긴 글: 걸리는 시간이 길이에 비례함(남이 쓴 고른 글·내 글·목록의 이름·기록)', () => {
  const H = '0123456789ab', file = LINES.files.say({ n: 1, dir: '/a' }), rule = ` ${LINES.filesRead.say()}`.slice(0, 27);
  const fill = (x, n) => x.repeat(Math.ceil(n / x.length)).slice(0, n);
  const bad = (n) => ({
    '파일 안내 + 긴 빈칸': `${file}${fill(rule, n * 0.35)}${' '.repeat(n * 0.65)}x`,
    '고른 글 안 파일 안내 + 긴 빈칸': askPrompt('봐 줘', { quotes: quotesNote([{ ...QUOTES[0], text: `${file}${fill(rule, n * 0.35)}${' '.repeat(n * 0.65)}x` }]) }),
    '제목 되풀이': handoffPrompt({ title: '', request: '' }).split('\n')[0] + fill('\n제목:\n', n),
    '작업 기억 되풀이': `[작업 기억] 이 작업 공간의 작업 기억(${fill(')이에요. 길어서 앞부분만 넣었어요(전체는 ', n)}`,
    '작업 기억 + 긴 빈칸': `[작업 기억] 이 작업 공간의 작업 기억(${' '.repeat(n)}x`,
    '일 끝 줄 되풀이': fill(`${LINES.workEnd.say()}\n\n`, n),
    '파일 목록 말 되풀이': `${file}\n${LINES.filesRead.say()}${fill(' 붙인 파일 목록(', n)}\n<my_files_${H}>\na\n</my_files_${H}>`,
    '파일 이름 되풀이': myFilesNote(DIR, [{ name: fill(' (원래 이름: ) [채널에 올린 글: ', n), file: 'a' }]),
    '결정 블록 되풀이': fill(`<room_message_${H}>\n#1: summary only\n</room_message_${H}>\n\n`, n),
    '고른 글 머리 되풀이': `${fill(LINES.quotes.say({ n: 1 }), n)}\n\n${quotesNote(QUOTES)}`,
    '작업 공간 열기 되풀이': fill(`${WORKSPACE_OPEN_REQUEST}\n\n`, n),
  });
  const ways = { splitAsk, keepWords, askedText, claudeHistory: (x) => claudeHistory([u('u1', x)]), codexHistory: (x) => read(x).Codex };
  // 8천 자(채널 글 하나의 상한 안)를 먼저: 예전에는 여기서 이미 몇 초였음
  for (const [n, max] of [[8000, 100], [1e6, 600]]) for (const [name, text] of Object.entries(bad(n))) for (const [way, fn] of Object.entries(ways)) {
    const ms = cpu(() => fn(text));
    assert.ok(ms < max, `${way} · ${name} · ${n}자: ${Math.round(ms)}ms`);
  }
});

// ── 실제 조정부가 보낸 글로 끝까지 ──
let seq = 0;
function world(t, ai, api = {}) {
  const dir = join(home, `w${++seq}`), folder = join(dir, 'ref');
  mkdirSync(folder, { recursive: true });
  const sent = [];
  const run = async (o) => {
    const sid = o.sessionId || o.threadId || 'S1';
    const late = o.fallbackPrompt ?? o.sessionFallbackPrompt;
    sent.push(o.prompt, ...(late ? [typeof late === 'function' ? await late() : late] : []));
    o.onSession?.(sid);
    if (o.holdFor) await o.holdFor;
    return { text: '답', sessionId: sid, threadId: sid, parts: [], refs: [] };
  };
  const store = new SoloStore(join(dir, 'solo-meta'));
  store.setScope('http://test.local', me.id);
  const server = new FakeServer({ stages: [{ id: 's', label: '개발' }], members: [{ userId: me.id, name: me.name, ai }], flow: false, title: '결제' });
  const disk = fakeDisk({ folder });
  const workspaces = new Workspaces({ root: () => join(dir, 'app'), server: () => 'http://test.local', userId: () => me.id });
  const orch = new Orchestrator({
    connection: server.connect(me), deviceId: 'd1', liveDelay: 5, undoDir: join(dir, 'undo'), askApproval: async () => 'deny',
    deps: {
      store: disk.store, logs: disk.logs, workspaces, codexOwn: async () => '', claudeUserMode: () => '', ownAccess: { codex: async () => ({}) },
      runners: { claude: run, codex: run, acp: run, shell: async ({ onOutput }) => { onOutput?.('<출력>'); return { output: '<출력>', exitCode: 0 }; } },
      sessionApi: { claudeTitle: async () => '', claudeRename: async () => {}, codexName: async () => {} },
      solo: { store, chats: new AgentChats(join(dir, 'chats')), api: { listClaude: async () => [], listCodex: async () => [], claudeElsewhere: async () => [], ...api }, home: dir, confirm: async () => ({ ok: true }) },
    },
  });
  orch.on('error', () => {});
  orch.checkConsent = async () => {};
  orch.setUser(me);
  orch.setAiAvailability({ claude: { available: true }, codex: { available: true }, kiro: { available: true, connected: true, login: 'local' } });
  orch.localAgentAllowed = () => true;
  orch.roomAi.set(1, ai);
  server.attach(me.id, orch);
  t.after(() => orch.stop());
  const saved = FILES.map((f) => ({ ...f, path: join(DIR, f.file), size: 3, mime: f.image ? 'image/png' : 'text/markdown' }));
  return { orch, sent, server, disk, workspaces, folder, store, attach: { batch: 'b1', dir: DIR, saved } };
}

test('채널 작업 공간: 새 세션·이어 가기·플랫폼 바꿈·작업 기억·셸·그사이 일이 모두 붙어도, 실제로 보낸 글을 다시 읽으면 내가 쓴 말뿐', async (t) => {
  const w = world(t, 'claude');
  await w.orch.openWorkspace(1);
  const said = [];
  const chat = async (text, ...rest) => { said.push(text); w.sent.length = 0; await w.orch.chat(1, text, ...rest); assert.ok(w.sent.length, text); for (const p of w.sent) check(p, text, rest); return w.sent[0]; };
  const check = (prompt, text, [attach, , quotes]) => {
    for (const [ai, rows] of Object.entries(read(prompt))) {
      assert.deepEqual([rows[0].text, rows[0].files?.length, rows[0].quotes?.length], [text, attach?.saved.length, quotes?.length], `${ai}: ${prompt}`);
      clean(rows[0], ai);
    }
  };
  assert.match(await chat('로그인 고쳐 줘'), /\[작업 기억\][\s\S]*<room_info_/);
  writeFileSync(w.orch.workspaceMemory.workPath(w.workspaces.get(1)), '# 결정\n- <하나> 로 하기로 함\n');
  assert.match(await chat('/etc 를 설명해 줘', w.attach, null, QUOTES), /<ohabout_work_memory_[\s\S]*<my_files_[\s\S]*골라 붙였습니다/);
  await w.orch.shell(1, 'ls', async () => ({ ai: 'claude', cwd: w.folder }));
  assert.match(await chat('이 출력 봐 줘'), /셸 명령 1개/);
  w.disk.logs.appendLog(1, { type: 'notice', pendingContext: true, text: '「할인율」 확정: 10%' });
  assert.match(await chat('반영해 줘'), /있었던 일입니다|할인율/);
  await w.orch.wsSetPlatform(1, 'codex');
  assert.match(await chat('이어서 해 줘', w.attach), /\[그사이 한 일\]/);
  await w.orch.wsSetPlatform(1, 'kiro');
  await chat('마무리해 줘');
  assert.deepEqual(w.disk.logs.readLog(1).filter((e) => e.type === 'me').map((e) => e.text), said, '켜 둔 창의 말과 같음');
});

for (const ai of ['claude', 'codex']) {
  test(`에이전트 작업(${ai}): 파일을 붙여 보내고 앱을 껐다 켜면 Mac·폰·찾기·가져오기가 모두 보낸 바로 뒤와 같은 글과 파일 이름`, async (t) => {
    const messages = [];
    const api = ai === 'claude' ? { claudeMessages: async () => messages } : { codexTurns: async () => ({ turns: messages, cursor: null }), codexAllTurns: async () => messages };
    const first = world(t, ai, api);
    const key = await first.orch.solo.create(ai, first.folder);
    await first.orch.solo.chat(await first.orch.solo.prepare(key), '마감일이 언제인지만 알려 줘.', first.attach);
    const live = first.orch.solo.log(key).find((e) => e.type === 'me');
    const old = '2020-01-01T00:00:00.000Z';
    if (ai === 'claude') messages.push({ ...u('u1', [PNG, { type: 'text', text: first.sent[0] }]), timestamp: old }, { ...a('a1', '12월 31일이에요.'), timestamp: old });
    else messages.push({ id: 't1', status: 'completed', startedAt: 1577836800, items: [{ type: 'userMessage', id: 'm1', content: [{ type: 'text', text: first.sent[0] }, { type: 'localImage', path: join(DIR, '02-shot.png') }] }, { type: 'agentMessage', id: 'x', text: '12월 31일이에요.' }] });
    const again = world(t, ai, api);
    again.store.put(key, { ai, cwd: again.folder, sessionId: 'S1', submitted: true });
    const { entries } = await again.orch.solo.history(key);
    assert.deepEqual([entries[0].text, entries[0].files.map((f) => f.name)], [live.text, live.files.map((f) => f.name)]);
    if (ai === 'claude') assert.match(entries[0].files[1].src, /^data:image\/png/, '그림은 기록의 사본으로');
    clean(entries, 'Mac');
    const [phoneNow, phoneThen] = [live, entries[0]].map((e) => { const s = slimEntry(e); return [s.text, s.files.map((f) => f.name)]; });
    assert.deepEqual(phoneThen, phoneNow, '폰');
    const moved = await again.orch.solo.adoptHistory(key);
    assert.deepEqual([moved[0].text, moved[0].files.map((f) => [f.name, f.imported, f.src])], [live.text, live.files.map((f) => [f.name, true, undefined])], '채널로 가져온 작업');
    clean(moved, '채널로 가져온 작업');
    const found = await again.orch.solo.content.read(ai, 'S1', again.folder);
    assert.equal(found[0].text, live.text, '찾기');
    clean(found.map((e) => e.text), '찾기');
  });
}

test('일하는 중에 더한 말: 사람이 쓴 글이 안내와 같은 모양이면 지켜서 보냄(채널·에이전트 작업)', async (t) => {
  const words = `이게 왜 붙어?\n\n${LINES.workEnd.say()}`;
  for (const scope of ['room', 'solo']) {
    const w = world(t, 'codex');
    const got = [];
    const key = scope === 'room' ? 1 : await w.orch.solo.create('codex', w.folder);
    w.orch.running.set(key, {});
    w.orch.steers.set(key, { ai: 'codex', key: {}, work: scope === 'room', send: async (p) => { got.push(p); return true; } });
    if (scope === 'room') w.orch.notReadyWhy = () => '';
    const r = scope === 'room' ? await w.orch.steer(1, words) : await w.orch.solo.steer(key, words);
    assert.deepEqual([r.ok, splitAsk(got[0]).text], [true, words], scope);
  }
});

test('보내는 글에 무엇을 붙이는 자리는 여기 적힌 것뿐: 새로 붙이면 askWords.mjs 의 표(LINES)와 LEAD·tailOf에 넣고 위의 시험에 더해요', () => {
  const found = ['orchestrator.mjs', 'soloRunner.mjs'].flatMap((file) => {
    const src = readFileSync(new URL(`../electron/${file}`, import.meta.url), 'utf8');
    return [...src.matchAll(/\[([^[\]\n]*(?:\[[^\]\n]*\][^[\]\n]*)*)\](?:\.filter\(Boolean\))?\.join\('\\n\\n'\)/g)].map((m) => m[1]).filter((x) => /\b(?:fullPrompt|basePrompt|prompt|sessionFallbackPrompt|requestText)\b/.test(x)).map((x) => `${file}: ${x.trim().replace(/.*\? memoryPromptBlock\(.*\) : block/, 'block')}`);
  });
  assert.deepEqual(found.sort(), [
    'orchestrator.mjs: basePrompt, await fallbackDetails()',
    'orchestrator.mjs: block, freshBlock, sessionFallbackPrompt',
    'orchestrator.mjs: block, resumeBlock, fullPrompt',
    'orchestrator.mjs: earlier, fullPrompt',
    'orchestrator.mjs: prompt, details',
    'soloRunner.mjs: earlier, fullPrompt',
  ]);
});
