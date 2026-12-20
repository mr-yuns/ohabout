// 폰 작업 입력창·채널의 내 AI 입력창의 여러 파일(2026-12-20): 새 작업 시트와 같은 부품·같은 한도·같은 흐름.
// 어느 Mac 에서 어떤 첨부가 보이는지(attachFor), 채널 내 AI 의 조각 올리기(room.file)와 보내기 인자, 대화 기록의 '보내는 중' 줄, 입력칸 연결.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Emitter, e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { attachFor, attachLimits, newBatch } from '../src/ui/aiState.js';
import { tick } from './support/fakes.mjs';

const pair = e2ee.generateKeyPair();
const ME = { userId: 4, publicKey: pair.publicKey, privateKey: pair.privateKey, ...e2ee.generateSignKeyPair() };
const MAC1 = '1'.repeat(24);
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

test('어느 Mac 에서 어떤 첨부(순수): 옛 Mac 은 둘 다 그림 한 장, 1.0.93 은 작업만 여러 파일, attach.room 이 있는 Mac 은 둘 다', () => {
  const base = { size: 20 * 1024 * 1024, count: 10, part: 131072, total: 200 * 1024 * 1024 };
  const limits = { size: base.size, count: base.count, total: base.total };
  // info.attach 가 없는 더 옛 Mac
  assert.equal(attachFor({ ais: [] }, 'solo'), null);
  assert.equal(attachFor({ ais: [] }, 'room'), null);
  assert.equal(attachFor(null, 'solo'), null, 'Mac 정보를 아직 받지 못함');
  // 1.0.93(작업에만 solo.file)
  assert.deepEqual(attachFor({ attach: base }, 'solo'), limits);
  assert.equal(attachFor({ attach: base }, 'room'), null, '채널 내 AI 는 예전 그림');
  // 새 Mac(room.file)
  assert.deepEqual(attachFor({ attach: { ...base, room: true } }, 'solo'), limits);
  assert.deepEqual(attachFor({ attach: { ...base, room: true } }, 'room'), limits);
  assert.equal(attachFor({ attach: { ...base, room: 'yes' } }, 'room'), null, '참(true)만 받음');
  assert.equal(attachFor({ attach: { size: 0, count: 1, room: true } }, 'room'), null, '한도 모양이 틀리면 그림 한 장');
  assert.deepEqual(attachLimits({ attach: base }), limits);
  assert.match(newBatch(), /^[A-Za-z0-9_-]{22}$/, 'Mac 의 묶음 번호 모양(16바이트)');
});

test('채널 내 AI 여러 파일: 동의(작업 공간·이미지·파일) 뒤 room.file 로 그 방에 조각을 올리고, 받은 첨부 번호를 room.ask 에 실어요', async () => {
  const { createHash } = await import('node:crypto');
  const { REMOTE_FILE_PART } = await import('@core/remote.mjs');
  const seen = [];
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async (g) => { seen.push([g.scope, g.roomId]); return true; } });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-12-20T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const answer = (m, value) => { const s = sealToSelf({ t: 'result', re: m.id, ok: true, value }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const doc = new Uint8Array(REMOTE_FILE_PART + 5).fill(3);
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2]);
  const batch = 'batch-0123456789abcdef';
  const progress = [];
  const uploaded = [];
  const p = remote.room.ask(7, '봐 줘', { files: [{ name: '계획.pdf', blob: new Blob([doc]), image: false }, { name: 'b.png', blob: new Blob([png]), image: true }], batch, onProgress: (x) => progress.push(x.file), onUploaded: (i, id) => uploaded.push([i, id]) });
  const pieces = [];
  let n = 0;
  for (let i = 0; i < 40; i += 1) {
    await tick();
    const m = sent[sent.length - 1];
    if (!m || m.answered) continue;
    m.answered = true;
    const { op, args } = opened(m);
    if (op === 'consent.preflight') { assert.deepEqual(args, { op: 'room.ask', roomId: 7 }); answer(m, { provider: 'claude' }); continue; }
    if (op === 'room.file') {
      assert.equal(args.roomId, 7, '그 방에 올림');
      assert.equal(args.key, undefined, '작업 키는 싣지 않음');
      if (args.part === 0) assert.equal(args.batch, batch, '첫 조각에 묶음 번호');
      pieces.push(Buffer.from(args.data, 'base64url'));
      if (args.part < args.parts - 1) { answer(m, { received: args.part + 1 }); continue; }
      const all = Buffer.concat(pieces.splice(0));
      assert.equal(args.hash, createHash('sha256').update(all).digest('hex'));
      n += 1;
      answer(m, { id: `00000000-0000-4000-9000-00000000000${n}`, name: args.name, size: all.length, image: false });
      continue;
    }
    assert.equal(op, 'room.ask');
    assert.deepEqual(args, { roomId: 7, text: '봐 줘', files: ['00000000-0000-4000-9000-000000000001', '00000000-0000-4000-9000-000000000002'], consentProvider: 'claude' }, '파일 내용·진행 함수·묶음 번호는 보내기 요청에 싣지 않음');
    answer(m, { queued: true });
    break;
  }
  assert.deepEqual(await p, { queued: true });
  assert.deepEqual(seen, [['workspace', 7], ['images', null], ['files', null]], '그림은 이미지 동의, 그 밖은 파일 동의');
  assert.deepEqual(uploaded.map((x) => x[0]), [0, 1]);
  assert.ok(progress.includes(1));
  assert.equal(sent.filter((m) => opened(m).op === 'room.file').length, 3, '128KB 조각: 문서 2조각 + 그림 1조각');
});

test('채널 내 AI: 옛 Mac 이면 예전처럼 그림 한 장(image)만, 파일 동의를 거절하면 조각을 하나도 보내지 않아요', async () => {
  const sent = [];
  const remote = new RemoteAi({ send: (m) => sent.push(m), me: () => ME, filePaceMs: 0, authorizeAi: async (g) => g.scope !== 'files' });
  remote.onMessage({ type: 'mac_status', macs: [{ sid: MAC1, device: 'MacBook', online: true, lastSeen: '2026-12-20T01:00:00Z' }] });
  const opened = (m) => openFromSelf(m.body, ME, { id: m.id, dir: 'p2m' }).value;
  const answer = (m, value) => { const s = sealToSelf({ t: 'result', re: m.id, ok: true, value }, ME, { dir: 'm2p', from: 'mac-dev' }); remote.onMessage({ type: 'remote', id: s.id, fromSid: MAC1, body: s.body }); };
  const img = remote.room.ask(7, '그림', { image: { name: 'a.png', bytes: new Uint8Array([1, 2]) } });
  answer(sent[0], { provider: 'claude' });
  for (let i = 0; i < 10 && sent.length < 2; i += 1) await tick();
  const ask = opened(sent[1]);
  assert.equal(ask.op, 'room.ask');
  assert.deepEqual(ask.args, { roomId: 7, text: '그림', image: { name: 'a.png', data: 'AQI' }, consentProvider: 'claude' });
  answer(sent[1], { queued: true });
  await img;
  const denied = remote.room.ask(7, '비밀', { files: [{ name: 'a.zip', blob: new Blob([new Uint8Array([1])]), image: false }] });
  answer(sent[2], { provider: 'claude' });
  await assert.rejects(denied, { code: 'consent_required' });
  assert.equal(sent.length, 3, '동의 확인만 오가고 파일 조각은 없음');
});

test('대화 기록: 여러 파일을 보내면 내 말 줄에 파일 이름을 먼저 그리고, 보내기 인자(진행·묶음)는 그대로 넘겨요. 옛 그림 한 장도 그대로', async () => {
  const calls = [];
  const remote = new Emitter();
  remote.mac = { sid: MAC1, online: true };
  remote.room = { ask: async (roomId, text, o) => { calls.push([roomId, text, o]); return { queued: true }; }, watch: async () => ({ live: null }), log: async () => ({ entries: [] }), unwatch: async () => {} };
  remote.solo = { send: async (key, text, o) => { calls.push([key, text, o]); return { queued: true }; } };
  const timers = { set: () => 1, clear: () => {} };
  const feed = new ScopeFeed({ remote, scope: { kind: 'room', roomId: 7 }, timers });
  const blob = new Blob([new Uint8Array([1])]);
  const onProgress = () => {};
  await feed.send('봐 줘', { files: [{ name: 'a.pdf', blob, image: false }, { name: 'b.png', blob, image: true }], onProgress, batch: 'b'.repeat(22) });
  assert.deepEqual(feed.state.entries.at(-1).files, [{ name: 'a.pdf', image: false }, { name: 'b.png', image: true }]);
  assert.equal(calls[0][0], 7);
  assert.equal(calls[0][2].onProgress, onProgress);
  assert.equal(calls[0][2].files.length, 2);
  await feed.send('그림', { name: 'c.png', bytes: new Uint8Array([1]) });
  assert.deepEqual(calls[1][2], { image: { name: 'c.png', bytes: new Uint8Array([1]) } }, '옛 그림 한 장 모양');
  assert.deepEqual(feed.state.entries.at(-1).files, [{ name: 'c.png', image: true }]);
  await feed.send('글만');
  assert.deepEqual(calls[2][2], {});
  const solo = new ScopeFeed({ remote, scope: { kind: 'solo', key: 'claude:k1' }, timers });
  await solo.send('작업', { files: [{ name: 'a.pdf', blob, image: false }] });
  assert.equal(calls[3][0], 'claude:k1');
});

test('입력칸 연결: 작업·채널 내 AI 입력칸이 Mac 정보로 범위의 첨부를 고르고, 새 작업 시트와 같은 부품·진행 줄·실패 파일 이름·다시 시도 번호를 써요', () => {
  const parts = read('../src/ui/AiParts.jsx');
  const composer = parts.slice(parts.indexOf('export function AiComposer('), parts.indexOf('// ---------- 대화 화면'));
  // 같은 부품: 파일 고르기·타일(채널 입력칸과 같은 자리, 카드 안 글 칸 위)·진행 줄
  assert.match(composer, /const attach = useAiFiles\(limits \|\| NO_FILES, /);
  assert.match(composer, /<div className="composer-card">\n\s*\{limits \? <AiFileTiles files=\{attach\.files\} busy=\{sending\} onRemove=\{attach\.remove\} \/> : null\}\n\s*<div className="composer-text">/);
  assert.match(composer, /\{filing \? <p className="ai-queued" role="status">\{t\('mobile\.aiParts\.fileSending', filing\)\}<\/p> : null\}/);
  assert.match(composer, /toast\(e\?\.file \? t\('mobile\.aiParts\.fileSendFailed', \{ name: e\.file, reason: errorText\(e\) \}\) : errorText\(e\), 'bad'\)/, '실패한 파일 이름');
  // 다시 시도: 받은 번호는 다시 올리지 않고, 보내면 비우고 새 묶음
  assert.match(composer, /\.\.\.\(memo\.ids\.has\(x\.key\) \? \{ id: memo\.ids\.get\(x\.key\) \} : \{\}\)/);
  assert.match(composer, /if \(list\.length\) \{ uploaded\.current = null; attach\.clear\(\); \}/);
  assert.match(composer, /if \(e\?\.code === 'bad_request' && !e\?\.file\) uploaded\.current = null;/);
  // 대화 화면: 이 Mac 의 info 로 범위(solo·room)의 첨부를 골라 입력칸에
  assert.match(parts, /const attachLimits = useAttachLimits\(remote, mac, scope\.kind\);/);
  assert.match(parts, /chip=\{composerChip\} limits=\{attachLimits\} \/>/);
  assert.match(parts, /return useMemo\(\(\) => attachFor\(info, kind\), \[info, kind\]\);/);
  // 새 작업 시트도 같은 한도 읽기·같은 묶음 번호
  const home = read('../src/ui/HomeAi.jsx');
  assert.match(home, /import \{ [^}]*attachLimits[^}]*newBatch[^}]* \} from '\.\/aiState\.js';/);
});
