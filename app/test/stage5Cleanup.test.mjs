// 5단계(옛 경로 정리): 지운 것이 정말 불리지 않는지(IPC·preload·폰 요청의 짝),
// 옛 기록(옛 맡긴 일 줄·판정 초안, 4단계 전 작업 공간 레코드, 3a 전 방 상태)이 든 자료를 읽어도 Mac 기록 읽기·화면 부품·폰 room.log 가 깨지지 않는지.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { REMOTE_OPS, RemoteAi, publicWorkspace, slimEntry } from '../electron/remoteAi.mjs';
import { cleanRecord } from '../electron/workspace.mjs';
import { seenSeq, journalId } from '../electron/workspaceJournal.mjs';
import { decisionDrafts, taskFiles } from '../src/lib/aiTask.js';
import { sealSigned as sealToSelf, openSigned as openFromSelf } from '../core/remote.mjs';
import * as e2ee from '../core/e2ee.mjs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dir = fs.mkdtempSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '.tmp-stage5-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('짝 맞춤: main 의 IPC 처리와 preload 의 부르기가 하나씩 짝이고, 화면이 쓰지 않는 preload 항목은 까닭을 적은 허용 목록 밖에 없음', () => {
  const main = read('electron/main.mjs');
  const pre = read('electron/preload.cjs');
  const handles = new Set([...main.matchAll(/handle\('([^']+)'/g)].map((m) => m[1]));
  const calls = new Set([...pre.matchAll(/call\('([^']+)'/g)].map((m) => m[1]));
  assert.deepEqual([...handles].filter((h) => !calls.has(h)), [], '처리는 있는데 preload 가 없는 것');
  assert.deepEqual([...calls].filter((c) => !handles.has(c)), [], 'preload 는 있는데 처리가 없는 것');
  // 5단계에서 지운 것
  assert.doesNotMatch(main, /aiFile:fromRoom/);
  assert.doesNotMatch(pre, /aiFileFromRoom/);
  assert.doesNotMatch(read('src/lib/aiTask.js'), /clearTaskDrafts/);
  assert.doesNotMatch(read('electron/taskWorktree.mjs'), /async ensure\(|commonDir\(/);
  // 화면(Mac·폰)에서 쓰는지: 봇 개편에서 생긴 작업 공간·넘기기·옛 맡긴 일 항목은 모두 쓰여요
  const src = ['src', '../mobile/src'].flatMap((d) => fs.readdirSync(new URL(`../${d}`, import.meta.url), { recursive: true }).filter((f) => /\.(jsx?|mjs)$/.test(f)).map((f) => read(`${d}/${f}`))).join('\n');
  const keys = [...pre.matchAll(/^\s{2}([A-Za-z0-9_]+):\s*(?:\(|[A-Za-z_]\w*\s*=>)/gm)].map((m) => m[1]);
  assert.ok(keys.length > 150, 'preload 항목을 모두 읽음');
  // 화면이 부르지 않지만 남기기로 한 것(시험 도구 전용).
  const KEPT = {
    devPresence: '개발 실행에서 접속 표시를 확인할 때 시험 도구가 부르는 것(잠자기·잠금·입력 없음 흉내, 설치본에는 처리기가 없음)',
    flowReview: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowReviewAccept: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowReviewDismiss: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowReviewFromAnswer: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowConsultSend: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowConsultDiscard: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowConsultAnswer: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
    flowConsultReask: '다시 검토·협의 요청(조각 2·3)의 메인 처리는 들어왔고 화면 연결은 다음 작업(Task 7)에서 함',
  };
  const unused = keys.filter((k) => !new RegExp(`\\b${k}\\b`).test(src));
  assert.deepEqual(unused.filter((k) => !Object.hasOwn(KEPT, k)), [], '화면이 쓰지 않는 preload 항목(남기려면 KEPT 에 까닭과 함께)');
  assert.deepEqual(Object.keys(KEPT).filter((k) => !keys.includes(k)), [], 'KEPT 에 적은 항목이 아직 있음(지웠으면 KEPT 에서도 뺌)');
  assert.doesNotMatch(pre + main, /aiResume|'ai:resume'/, '채팅방 세션 다른 곳에서 이어 열기(ai:resume)는 지움');
});

test('짝 맞춤: 폰이 보내는 원격 요청은 모두 REMOTE_OPS 에 있고, REMOTE_OPS 는 모두 Mac 이 처리하며, 옛 폰의 room.* 별칭은 그대로', () => {
  const phone = read('../mobile/src/bridge/remote.js');
  const sent = new Set([...phone.matchAll(/this\.request(?:To\([^,()]+,\s*)?(?:\()?'([a-zA-Z.]+)'/g)].map((m) => m[1]));
  assert.ok(sent.has('svcBots.runLog'), '정한 Mac 으로 보내는 요청(requestTo)도 셈');
  assert.deepEqual([...sent].filter((op) => !REMOTE_OPS.includes(op)), []);
  const mac = read('electron/remoteAi.mjs');
  assert.deepEqual(REMOTE_OPS.filter((op) => !mac.includes(`case '${op}'`)), []);
  for (const op of ['room.ask', 'room.log', 'room.stop', 'room.watch']) assert.ok(REMOTE_OPS.includes(op), `옛 폰 별칭 ${op}`);
  // gameReferee 의 allow 는 옛 앱 호환으로 남음(6절)
  assert.match(read('core/settings.mjs'), /export const refereeFromBot = \(bot, referee\) => \(\{[^\n]*allow: cleanBot\(bot\)\.others !== 'off' \}\);/);
});

test('옛 기록 읽기(Mac 화면): 옛 맡긴 일 카드는 상태마다 깨지지 않고 읽기 전용(+[작업 공간에서 이어 하기]), 판정 초안은 판정 카드가 찾음', async () => {
  const out = path.join(dir, 'card.mjs');
  await build({ entryPoints: [fileURLToPath(new URL('../src/components/AiTaskCard.jsx', import.meta.url))], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.md': 'text', '.css': 'empty', '.svg': 'text', '.png': 'dataurl' } });
  const { default: AiTaskCard } = await import(pathToFileURL(out).href);
  globalThis.window = { room: {} };
  const base = { id: 't1', type: 'aitask', at: '2026-10-01T01:00:00.000Z', origin: { id: 5, name: '박동료', text: '로그인 버그 고쳐 줘' }, rounds: [{ note: '테스트도', batch: 'b1', files: [{ file: 'a.png', name: 'a.png', size: 3 }] }] };
  const cases = [
    { status: 'queued' }, { status: 'running' }, { status: 'pending', result: { text: '고쳤어요.' } }, { status: 'sent', sent: { messageId: 9 } },
    { status: 'discarded' }, { status: 'stopped', reason: '앱을 꺼서 멈췄어요.' }, { status: 'done', result: { text: '끝' } },
    { status: 'pending', dest: 'decision', result: { outcome: 'approve', decisionNote: '좋아요' } }, { status: 'pending', carried: true, result: { text: 'x' } },
    { status: 'weird' }, { }, { status: 'pending', result: null, origin: null, rounds: null },
  ];
  for (const c of cases) {
    const html = renderToStaticMarkup(React.createElement(AiTaskCard, { e: { ...base, ...c }, roomId: 1, working: false, onJump: () => {}, onToast: () => {} }));
    assert.match(html, /class="ai-task/, JSON.stringify(c));
    assert.doesNotMatch(html, /다시 쓰기|>보내기</, '읽기 전용(보내기·다시 쓰기 없음)');
  }
  // 판정 카드가 찾는 옛 판정 초안(살아 있는 것만)과 붙였던 내 파일
  const drafts = decisionDrafts([{ ...base, dest: 'decision', status: 'pending', origin: { id: 42 } }, { ...base, id: 't2', dest: 'decision', status: 'sent', origin: { id: 43 } }, { type: 'me', id: 'x' }, null]);
  assert.deepEqual([...drafts.keys()], [42]);
  assert.deepEqual(taskFiles(base).map((f) => f.ref), ['b1/a.png']);
  delete globalThis.window;
});

test('옛 기록 읽기(폰 room.log): 옛 맡긴 일 줄·옛 구분 줄·모르는 줄·빈 줄이 섞여도 쪽을 돌려주고, 폰이 그리지 않는 줄(맡긴 일·모르는 줄)은 Mac 이 빼고 보냄', async () => {
  const pair = e2ee.generateKeyPair();
  const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
  const sent = [];
  const log = [
    { id: 'a', type: 'aitask', status: 'pending', at: 'x', origin: { id: 5, text: '옛 일' }, result: { text: '옛 결과' }, taskSession: { ai: 'claude', id: 'SECRET-S' } },
    { id: 'b', type: 'session', text: 'Claude Code로 바꿨어요 · 그사이 한 일 3개를 넘겨요', wsSwitch: { from: 'kiro', to: 'claude', count: 3 } },
    { id: 'c', type: 'me', text: '이어서 해 줘', handoff: { title: '로그인', requester: '박동료', state: 'done' } },
    { id: 'd', type: 'mystery', text: '?' }, null, { id: 'e', type: 'ai', text: '했어요', parts: [{ kind: 'diff', path: 'a.js' }] },
  ];
  const r = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, prefs: () => ({ remoteAi: true, remoteApprovals: true }), timers: { set: () => ({}), clear: () => {} }, log: { info() {}, warn() {}, error() {} }, deps: { roomLog: async () => log } });
  const { id, body } = sealToSelf({ op: 'room.log', args: { roomId: 1 } }, ME, { dir: 'p2m' });
  await r.onMessage({ type: 'remote', id, fromSid: 'P'.repeat(24), body });
  const res = sent.map((m) => openFromSelf(m.body, ME, { id: m.id, dir: 'm2p' }).value).find((x) => x.t === 'result' && x.re === id);
  assert.equal(res.ok, true);
  assert.deepEqual(res.value.entries.map((e) => e.type), ['session', 'me', 'ai']);
  assert.ok(!JSON.stringify(res.value).includes('SECRET-S'), '옛 맡긴 일의 세션 번호는 폰에 가지 않음');
  assert.equal(res.value.entries[0].text, 'Claude Code로 바꿨어요 · 그사이 한 일 3개를 넘겨요', '옛 구분 줄은 그대로');
  assert.equal(slimEntry(null), null);
  assert.deepEqual(res.value.entries[1].handoff, { title: '로그인', requester: '박동료', state: 'done' });
  // 폰도 보이는 줄만 그려요(옛 Mac 이 맡긴 일 줄을 보내도 건너뜀)
  assert.match(read('../mobile/src/ui/aiState.js'), /const SHOWN = new Set\(\['me', 'ai', 'error', 'session', 'shell'\]\);/);
});

test('옛 레코드 읽기: 4단계 전 작업 공간 레코드(플랫폼 없음·세션에 넘긴 지점 없음·번호표 없는 일지)와 3a-1 레코드도 받아 들이고 폰 정보로 줄여짐', () => {
  const old = cleanRecord({ roomId: 3, id: '0123456789abcdef', mode: 'direct', folder: '/u/shop', cwd: '/u/shop', sessions: { kiro: { id: 'K1' }, claude: { id: 'C1', memoryAt: 'abc' } } }, 3);
  assert.ok(old, '플랫폼·memory 가 없어도 레코드');
  assert.equal(old.platform, undefined);
  assert.deepEqual(old.memory, {});
  assert.deepEqual(Object.keys(old.sessions), ['kiro', 'claude']);
  const journal = [{ seq: 1, kind: 'turn', platform: 'kiro', request: 'a' }, { seq: 2, kind: 'turn', platform: 'claude', request: 'b' }];
  assert.equal(journalId(journal), '', '번호표 없는 옛 일지');
  assert.equal(seenSeq(journal, 'kiro', old.sessions.kiro), 1, '넘긴 지점 없는 옛 세션은 그 플랫폼의 마지막 차례');
  assert.equal(cleanRecord({ roomId: 3, mode: 'worktree', folder: '/u', cwd: '/u' }, 3), null, '모양이 깨진 worktree 레코드는 버림');
  const info = publicWorkspace({ has: true, mode: 'direct', folder: '/u/shop', platform: '', state: 'idle' });
  assert.deepEqual([info.platform, 'platforms' in info, info.folderLabel], ['', false, 'shop'], '옛 Mac 이 보낸 정보(플랫폼 목록 없음)');
});
