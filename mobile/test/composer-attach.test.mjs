// 폰 작업 입력창·채널의 내 AI 입력창의 여러 파일(2026-12-20): 새 작업 시트와 같은 부품·같은 한도·같은 흐름.
// 어느 Mac 에서 어떤 첨부가 보이는지(attachFor), 채널 내 AI 의 조각 올리기(room.file)와 보내기 인자, 대화 기록의 '보내는 중' 줄, 입력칸 연결.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Emitter, e2ee, openSigned as openFromSelf, sealSigned as sealToSelf } from '@core/index.mjs';
import { RemoteAi } from '../src/bridge/remote.js';
import { ScopeFeed } from '../src/ui/aiFeed.js';
import { afterSent, replacesLink, resendStatus, retryAction, attachArg, attachFor, attachInfoFor, attachLimits, attachReset, fileRoom, newBatch, uploadMemo } from '../src/ui/aiState.js';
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
  // 같은 부품: 파일 고르기(그림 칩이 있으면 한 자리 덜)·타일(채널 입력칸과 같은 자리, 카드 안 글 칸 위)·진행 줄
  assert.match(composer, /const attach = useAiFiles\(fileRoom\(limits, !!image\) \|\| NO_FILES, /);
  assert.match(composer, /<div className="composer-card">\n\s*\{limits \? <AiFileTiles files=\{attach\.files\} busy=\{sending\} onRemove=\{attach\.remove\} \/> : null\}\n\s*<div className="composer-text">/);
  assert.match(composer, /\{filing \? <p className="ai-queued" role="status">\{t\('mobile\.aiParts\.fileSending', filing\)\}<\/p> : null\}/);
  assert.match(composer, /toast\(e\?\.file \? t\('mobile\.aiParts\.fileSendFailed', \{ name: e\.file, reason: errorText\(e\) \}\) : errorText\(e\), 'bad'\)/, '실패한 파일 이름');
  // 다시 시도: 그 Mac 의 메모로 받은 번호를 다시 올리지 않고, 보낸 뒤 비움
  assert.match(composer, /const memo = c\.list\.length \? \(store\.memo = uploadMemo\(store\.memo, macSid\)\) : null;/);
  assert.match(composer, /await onSend\(c\.body, attachArg\(\{ list: c\.list, img: c\.img, memo, onProgress \}\), tag\);/);
  assert.match(composer, /if \(e\?\.code === 'bad_request' && !e\?\.file\) store\.memo = null;/);
  // 보관은 실패 줄과 같은 수명(ScopeFeed.attach)을 넘겨 받아요(입력칸만 다시 그려져도 남게, 재검토 N2)
  assert.match(composer, /const store = given \|\| \(own\.current \|\|= \{ links: new Map\(\), memo: null \}\);/);
  // 실패 줄과 칸 되채우기: 칸으로 보내면 이어 둔 줄을 지우고, 줄로 보내면 칸의 같은 내용을 비움
  assert.match(composer, /for \(const l of \[\.\.\.store\.links\.values\(\)\]\) if \(replacesLink\(l, c\)\) \{ store\.links\.delete\(l\.tag\); onDropTag\?\.\(l\.tag\); \}/);
  assert.match(composer, /store\.links\.set\(tag, \{ \.\.\.c, tag \}\);/);
  assert.match(composer, /const status = resendStatus\(c, sending\);\n\s*if \(status !== 'send'\) return status;\n\s*store\.links\.delete\(tag\);\n\s*onDropTag\?\.\(tag\);\n\s*run\(c\);/);
  // Mac 바뀜만 비우고 알림(끊김은 그대로)
  assert.match(composer, /if \(attachReset\(owner\.current, macSid, limits\)\) \{\n\s*if \(attach\.files\.length && owner\.current && owner\.current !== macSid\) toast\(t\('mobile\.aiParts\.filesClearedMac'\), 'bad'\);/);
  // 대화 화면: 이 Mac 의 info 로 범위(solo·room)의 첨부를 골라 입력칸에, 실패 줄 다시 보내기는 입력칸이 이어 둔 내용으로
  assert.match(parts, /const attach = useAttachLimits\(remote, mac, scope\.kind\);/);
  assert.match(parts, /limits=\{attach\.limits\} macSid=\{attach\.sid\} retryRef=\{composerRetry\} onDropTag=\{s\.dropTag\} store=\{s\.attachStore\} \/>\}/);
  assert.match(parts, /const action = retryAction\(e\.tag, e\.tag \? composerRetry\.current\?\.\(e\.tag\) : undefined\);\n\s*if \(action === 'done'\) return;\n\s*if \(action === 'busy'\) \{ toast\(t\('chat\.sendingBody'\)\); return; \}/);
  assert.match(parts, /if \(action === 'later'\) \{ toast\(t\('mobile\.aiParts\.resendLater'\), 'bad'\); return; \}/);
  assert.match(parts, /if \(action === 'missing'\) \{ toast\(t\('mobile\.aiParts\.resendFromComposer'\), 'bad'\); return; \}[^\n]*\n\s*s\.drop\(e\.id\);\n\s*send\(e\.text\)/);
  assert.match(parts, /const shown = attachInfoFor\(got, sid\);/);
  // 새 작업 시트도 같은 한도 읽기·같은 묶음 번호
  const home = read('../src/ui/HomeAi.jsx');
  assert.match(home, /import \{ [^}]*attachLimits[^}]*newBatch[^}]* \} from '\.\/aiState\.js';/);
});

// 검토 반영(2026-12-20): 끊김·Mac 바뀜·그림 자리·다시 시도 메모·다시 보내기 인자·보낸 뒤 비우기
test('끊김과 Mac 바뀜(순수): 잠깐 끊기면 마지막 정보와 그 Mac 을 그대로 쓰고, 실제로 다른 Mac 을 골랐을 때만 비워요', () => {
  const got = { sid: 'A', info: { attach: { size: 10, count: 3, room: true } } };
  assert.deepEqual(attachInfoFor(got, 'A'), { info: got.info, sid: 'A' });
  assert.deepEqual(attachInfoFor(got, ''), { info: got.info, sid: 'A' }, '끊김: 마지막 값 그대로(파일 고르기 창·앱 전환)');
  assert.deepEqual(attachInfoFor(got, 'B'), { info: null, sid: 'B' }, '다른 Mac: 그 Mac 의 정보가 올 때까지 없음');
  assert.deepEqual(attachInfoFor(null, ''), { info: null, sid: '' });
  const limits = attachFor(attachInfoFor(got, '').info, 'room');
  assert.equal(limits.count, 3, '끊긴 동안 고른 파일이 한도 0 으로 막히지 않음');
  assert.equal(attachReset('A', 'A', limits), false);
  assert.equal(attachReset('A', '', null), false, '끊김은 비우지 않음');
  assert.equal(attachReset('A', 'B', null), true, 'Mac 바뀜');
  assert.equal(attachReset('A', 'B', limits), true);
  assert.equal(attachReset('', 'A', limits), false, '처음 알게 된 Mac');
  assert.equal(attachReset('A', 'A', null), true, '같은 Mac 이 파일을 받지 않으면(보낼 수 없어) 비움');
});

test('그림 자리·다시 시도 메모(순수): 그림 칩이 있으면 파일은 한 개 덜, 메모는 그 Mac 의 것만 다시 써요', () => {
  assert.deepEqual(fileRoom({ size: 10, count: 100, total: 5 }, true), { size: 10, count: 99, total: 5 }, 'Mac 의 files + 그림 ≤ 100 과 같게');
  assert.deepEqual(fileRoom({ size: 10, count: 3 }, false), { size: 10, count: 3 });
  assert.equal(fileRoom(null, true), null);
  const memo = uploadMemo(null, 'A');
  assert.equal(memo.sid, 'A');
  assert.equal(uploadMemo(memo, 'A'), memo, '같은 Mac: 받은 번호·묶음 그대로');
  const other = uploadMemo(memo, 'B');
  assert.notEqual(other, memo);
  assert.notEqual(other.batch, memo.batch, '다른 Mac: 새 묶음(옛 Mac 번호로 헛되이 보내지 않음)');
  assert.equal(other.ids.size, 0);
});

test('다시 보내기 인자(순수): 실패 줄로 다시 보내도 칸과 같은 묶음·받은 번호를 쓰고, 옛 Mac 은 그림 한 장 모양 그대로', () => {
  const blob = new Blob([new Uint8Array([1])]);
  const list = [{ key: 'f1', name: 'a.pdf', blob, image: false }, { key: 'f2', name: 'b.png', blob, image: true }];
  const memo = uploadMemo(null, 'A');
  const first = attachArg({ list, memo });
  assert.equal(first.batch, memo.batch);
  assert.deepEqual(first.files.map((f) => f.id), [undefined, undefined]);
  first.onUploaded(0, 'id-1'); // 첫 파일만 받고 실패
  const again = attachArg({ list, memo, img: { name: 'c.png', bytes: new Uint8Array([2]) } });
  assert.equal(again.batch, memo.batch, '같은 묶음');
  assert.deepEqual(again.files.map((f) => f.id), ['id-1', undefined], '받은 파일은 다시 올리지 않음');
  assert.deepEqual(again.image, { name: 'c.png', bytes: new Uint8Array([2]) }, '그림 칩도 함께');
  assert.deepEqual(attachArg({ img: { name: 'c.png', bytes: new Uint8Array([2]), url: 'blob:x' } }), { name: 'c.png', bytes: new Uint8Array([2]) }, '옛 Mac: 그림 한 장');
  assert.equal(attachArg({}), null, '글만');
});

test('보낸 뒤 비우기(순수): 칸에 그대로 남은 같은 글·그림·파일만 비우고, 그사이 새로 쓴 것은 둬요(같은 말이 두 번 가지 않게)', () => {
  const bytes = new Uint8Array([1]);
  const sent = { typed: '봐 줘', img: { name: 'a.png', bytes }, list: [{ key: 'f1' }, { key: 'f2' }] };
  // 실패 뒤 칸에 되채운 그대로(그림은 미리보기 주소만 새로 만든 같은 바이트) → 실패 줄로 보내면 칸을 비움
  assert.deepEqual(afterSent({ text: '봐 줘', image: { name: 'a.png', bytes, url: 'blob:new' } }, sent), { text: '', image: null, remove: ['f1', 'f2'] });
  // 그사이 새로 쓴 글·다른 그림은 둠
  const other = { name: 'b.png', bytes: new Uint8Array([1]) };
  assert.deepEqual(afterSent({ text: '다른 말', image: other }, sent), { text: '다른 말', image: other, remove: ['f1', 'f2'] });
  assert.deepEqual(afterSent({ text: '', image: null }, { typed: 'x', img: null, list: [] }), { text: '', image: null, remove: [] });
});

test('실패 줄 지우기(dropTag): 입력칸이 붙인 표의 실패 줄만 지우고 성공한 줄·다른 줄은 둬요', async () => {
  const remote = new Emitter();
  remote.mac = { sid: MAC1, online: true };
  let fail = true;
  remote.room = { ask: async () => { if (fail) throw Object.assign(new Error('꺼짐'), { code: 'offline' }); return { queued: true }; } };
  const feed = new ScopeFeed({ remote, scope: { kind: 'room', roomId: 7 }, timers: { set: () => 1, clear: () => {} } });
  await assert.rejects(feed.send('하나', null, 't1'));
  fail = false;
  await feed.send('둘', null, 't2');
  assert.deepEqual(feed.state.entries.map((e) => [e.text, e.tag, !!e.failed]), [['하나', 't1', true], ['둘', 't2', false]]);
  feed.dropTag('t2');
  assert.equal(feed.state.entries.length, 2, '성공한 줄은 지우지 않음');
  feed.dropTag('t1');
  assert.deepEqual(feed.state.entries.map((e) => e.text), ['둘']);
});

test('칸으로 다시 보내기(순수): 되채운 같은 글·파일·그림을 보내면 실패 줄을 대신하고, 새로 쓴 다른 말이면 줄을 둬요', () => {
  const bytes = new Uint8Array([1]);
  const link = { tag: 't1', typed: '봐 줘', list: [{ key: 'f1' }], img: { name: 'a.png', bytes } };
  assert.equal(replacesLink(link, { typed: '봐 줘', list: [], img: null }), true, '같은 글');
  assert.equal(replacesLink(link, { typed: '봐 줘!', list: [{ key: 'f1' }], img: null }), true, '고친 글이라도 같은 파일을 보내면 대신');
  assert.equal(replacesLink(link, { typed: '다른 말', list: [], img: { name: 'a.png', bytes } }), true, '같은 그림');
  assert.equal(replacesLink(link, { typed: '다른 말', list: [{ key: 'f2' }], img: null }), false, '새로 쓴 다른 말');
});

// 재검토(2026-12-20) N1·N2: 실패 줄의 [다시 보내기]가 표 있는 줄을 글만 보내는 옛 길로 넘기지 않아요
test('다시 보내기 갈래(순수): 보내는 중이면 줄을 두고 기다리게, 입력칸이 없거나 이어 둔 내용이 없으면 안내만, 표 없는 옛 줄만 글로 다시', () => {
  assert.equal(resendStatus(null, false), 'none');
  assert.equal(resendStatus({ tag: 't1' }, true), 'busy', '보내는 중: 지우지도 보내지도 않음');
  assert.equal(resendStatus({ tag: 't1' }, false), 'send');
  assert.equal(retryAction('', undefined), 'plain', '표 없는 옛 줄은 글만 다시');
  assert.equal(retryAction('t1', 'send'), 'done');
  assert.equal(retryAction('t1', 'busy'), 'busy');
  assert.equal(retryAction('t1', undefined), 'later', '입력칸이 안 보임(작업 공간 열기 등): 글만 보내지 않음');
  assert.equal(retryAction('t1', 'none'), 'missing', '이어 둔 내용 없음: 글만 보내지 않음');
});

test('보관 수명(ScopeFeed.attach, N2·N3): 이어 둔 내용은 실패 줄과 함께 살고 지우면 같이 지워지며, 이 범위로 보낸 것이 성공하면(글만이라도) 받은 번호를 잊어요', async () => {
  const remote = new Emitter();
  remote.mac = { sid: MAC1, online: true };
  let fail = true;
  remote.room = { ask: async () => { if (fail) throw Object.assign(new Error('꺼짐'), { code: 'offline' }); return { queued: true }; } };
  const feed = new ScopeFeed({ remote, scope: { kind: 'room', roomId: 7 }, timers: { set: () => 1, clear: () => {} } });
  const memo = uploadMemo(null, MAC1);
  memo.ids.set('f1', 'id-1');
  feed.attach.memo = memo;
  feed.attach.links.set('t1', { tag: 't1', typed: '하나', list: [{ key: 'f1' }], img: null });
  feed.attach.links.set('t2', { tag: 't2', typed: '둘', list: [], img: null });
  await assert.rejects(feed.send('하나', null, 't1'));
  assert.equal(feed.attach.memo, memo, '실패: 받은 번호 그대로(다시 보낼 때 다시 올리지 않게)');
  await assert.rejects(feed.send('둘', null, 't2'));
  // 줄 지우기·표로 지우기는 이어 둔 내용도 같이
  feed.drop(feed.state.entries.find((e) => e.tag === 't2').id);
  assert.deepEqual([...feed.attach.links.keys()], ['t1']);
  fail = false;
  await feed.send('셋'); // 첨부 없는 글만 보내기 성공 → Mac 이 이 폰의 받아 둔 파일을 지우므로 폰도 번호를 잊음
  assert.equal(feed.attach.memo, null);
  assert.equal(uploadMemo(feed.attach.memo, MAC1).ids.size, 0, '다음 다시 보내기는 파일을 다시 올려요');
  assert.ok(feed.attach.links.has('t1'), '이어 둔 내용(파일)은 남아 다시 보낼 수 있어요');
  feed.dropTag('t1');
  assert.equal(feed.attach.links.size, 0);
});

test('다른 Mac 을 고르면 파일이 있던 실패 줄의 이어 둔 내용만 지워요(글만 다시 보내지 않게)', async () => {
  const { forgetMacFiles } = await import('../src/ui/aiState.js');
  const links = new Map([
    ['a', { tag: 'a', body: '파일', typed: '파일', list: [{ key: 'f1' }], img: null }],
    ['b', { tag: 'b', body: '글만', typed: '글만', list: [], img: null }],
    ['c', { tag: 'c', body: '그림', typed: '그림', list: [], img: { name: 'x.png' } }],
  ]);
  forgetMacFiles(links);
  assert.deepEqual([...links.keys()], ['b', 'c']);
  assert.equal(links.has('a'), false);
});
