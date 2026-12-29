import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDraftFiles, resumeDraftFiles, retryDraftFile } from '../src/lib/draftUploads.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { bytesOf } from '../src/lib/attachNotice.js';
import { missing, unreadable } from '../electron/aiFiles.mjs';
import { readFileSync } from 'node:fs';
import { WAIT_THEN_SEND, heldSend, sendBlockReason } from '../src/lib/sendBlock.js';

const file = name => new File(['테스트'], name, { type: 'text/plain' });

test('여러 파일 중 실패한 것만 원래 입력칸에서 같은 번호로 재시도', async () => {
  const memo = createDraftMemo(), calls = [];
  const source = { upload: async ({ name, uploadId }) => {
    calls.push({ name, uploadId });
    if (name === '둘.txt' && calls.length === 2) throw new Error('연결 오류');
    return { id: name, name };
  } };
  await addDraftFiles(memo, '채널', source, [file('하나.txt'),file('둘.txt'),file('셋.txt')]);
  assert.deepEqual(memo.take('채널').files.map(f=>f.name), ['하나.txt','셋.txt']);
  assert.equal(memo.failed('스레드').length, 0);
  const [failed] = memo.failed('채널');
  assert.equal(failed.error, '연결 오류');
  assert.equal(memo.occupied('채널'), 3);
  assert.equal(sendBlockReason({ connected: true, failedUploads: 1 }), 'failedUploads');
  await Promise.all([retryDraftFile(memo,'채널',source,failed.uploadId),retryDraftFile(memo,'채널',source,failed.uploadId)]);
  assert.deepEqual(calls.map(f=>f.name), ['하나.txt', '둘.txt', '셋.txt', '둘.txt']);
  assert.equal(calls[1].uploadId,calls[3].uploadId);
  assert.deepEqual(memo.failed('채널'), []);
  assert.deepEqual(memo.take('채널').files.map(f=>f.name), ['하나.txt','둘.txt','셋.txt']);
});

test('찍은 위치가 남은 파일들은 모아서 한 번에 묻고, 붙이지 않겠다고 하면 그것만 빠지며 실패로 남거나 알리지 않음', async () => {
  const names = new Map(); // 남긴 번호 → 이름
  for (const yes of [false, true]) {
    const asked = []; const ok = new Set(); const memo = createDraftMemo();
    const source = {
      keep: async (f) => { if (/tif$/.test(f.name) && !ok.has(f.name)) throw Object.assign(new Error('취소'), { code: 'cancelled', place: true, ask: f.name }); names.set(f.uploadId, f.name); return true; },
      again: async (id) => ({ id, name: names.get(id) }),
      askPlaces: async (ids) => { asked.push(ids); assert.equal(memo.pending('채널'), 4, '묻는 동안 자리는 그대로'); if (yes) ids.forEach((x) => ok.add(x)); return yes ? ids : []; },
    };
    assert.equal(await addDraftFiles(memo, '채널', source, [file('하나.txt'), file('둘.tif'), file('셋.txt'), file('넷.tif')]), '');
    assert.deepEqual([asked, memo.take('채널').files.map((f) => f.name), memo.failed('채널'), memo.pending('채널')], [[['둘.tif', '넷.tif']], yes ? ['하나.txt', '둘.tif', '셋.txt', '넷.tif'] : ['하나.txt', '셋.txt'], [], 0]);
  }
  // 묻지 못했으면(창을 띄우지 못함) 조용히 버리지 않고 까닭과 함께 남겨 다시 할 수 있게
  const memo = createDraftMemo();
  await addDraftFiles(memo, '채널', { keep: async () => { throw Object.assign(new Error(''), { place: true, ask: 'x' }); }, askPlaces: async () => { throw new Error('묻지 못함'); } }, [file('둘.tif')]);
  assert.deepEqual(memo.failed('채널').map((f) => [f.name, f.error]), [['둘.tif', '묻지 못함']]);
});

test('읽을 수 없는 파일은 다시 해도 같으니 실패로 남기지 않고, 까닭만 알리고 나머지는 보낼 수 있음', async () => {
  const memo = createDraftMemo(); let gone = true; let down = false;
  const lost = Object.assign(file('회의록.txt'), { arrayBuffer: async () => { if (gone) throw new Error('The requested file could not be read'); return new ArrayBuffer(1); } });
  const source = { upload: async ({ name }) => { if (down) throw new Error('연결 오류'); return { id: name, name }; } };
  const why = '회의록.txt 파일을 읽을 수 없어 첨부하지 못했어요.';
  assert.equal(await addDraftFiles(memo, '채널', source, [file('일정.txt'), lost]), why);
  assert.deepEqual([memo.take('채널').files.map((f) => f.name), memo.failed('채널'), memo.pending('채널')], [['일정.txt'], [], 0]);
  // 연결이 끊겨 남은 파일을 그사이 옮기거나 지운 뒤 다시 올릴 때도 같음
  gone = false; down = true;
  assert.equal(await addDraftFiles(memo, '스레드', source, [lost]), '');
  gone = true; down = false;
  assert.equal(await retryDraftFile(memo, '스레드', source, memo.failed('스레드')[0].uploadId), why);
  assert.deepEqual([memo.failed('스레드'), memo.occupied('스레드')], [[], 0]);
});

test('껐다 켠 뒤 남겨 둔 파일을 읽지 못하면: 하나뿐인 사본을 치우지 않고 그 칸에 실패로 남겨, 다시 누르면 올라감', async () => {
  const memo = createDraftMemo(); const dropped = []; let lost = Object.assign(missing([{ id: 'k2', name: '회의록.txt' }]), { code: 'keep_unread' });
  const source = { again: async (id) => { if (id === 'k2' && lost) throw lost; return { id: `up-${id}`, name: id, keep: id }; }, cancelDraft: (id) => dropped.push(id) };
  const rows = [['k1', '일정.txt'], ['k2', '회의록.txt'], ['k3', '셋.txt']].map(([keep, name]) => ({ keep, name, size: 1 }));
  assert.equal(await resumeDraftFiles(memo, '채널', source, rows), '');
  assert.deepEqual([memo.take('채널').files.map((f) => f.keep), memo.failed('채널').map((f) => [f.uploadId, f.error]), memo.pending('채널'), dropped], [['k1', 'k3'], [['k2', '회의록.txt 파일을 읽지 못했어요. 다시 첨부해 주세요.']], 0, []]);
  const why = lost; lost = null;
  assert.equal(await retryDraftFile(memo, '채널', source, 'k2'), '');
  assert.deepEqual([memo.take('채널').files.map((f) => f.keep), memo.failed('채널'), dropped], [['k1', 'k2', 'k3'], [], []]);
  lost = why;
  const pick = unreadable('회의록.txt');
  await assert.rejects(bytesOf(Object.assign(file('회의록.txt'), { arrayBuffer: async () => { throw new Error('gone'); } })), { message: pick.message, code: pick.code });
  // 붙이는 사이에 뺀 파일이면 말하지 않음
  const quick = createDraftMemo(); const slow = { ...source, again: async (id) => { quick.cancel('채널', id); throw lost; } };
  assert.equal(await resumeDraftFiles(quick, '채널', slow, [rows[1]]), '');
});

test('두 번째 드롭은 예약한 슬롯을 침범하지 않고 로그아웃 중 대기하던 파일은 전송하지 않음', async () => {
  const memo = createDraftMemo(), calls = [];
  let unlock;
  const stalled = new Promise(resolve => { unlock = resolve; });
  const source = { upload: async ({ name }) => { calls.push(name); await stalled; return { id:name }; }, discard() {} };
  const batch = addDraftFiles(memo,'초안',source,['a','b','c','d','e'].map(file));
  assert.equal(memo.pending('초안'), 5);
  const notice = await addDraftFiles(memo,'초안',source,[file('초과')]);
  assert.match(notice, /초과/);
  await new Promise(resolve=>setImmediate(resolve));
  memo.drop();
  unlock();
  await batch;
  assert.deepEqual(calls,['a']);
  assert.equal(memo.occupied('초안'), 0);
  assert.equal(memo.take('초안'), null);
});

test('여러 파일 중 걸린 파일만 빼고 나머지는 붙이며, 실패 파일을 빼면 다시 보낼 수 있음', async () => {
  const memo = createDraftMemo(); const cleared=[];
  const source = { upload:async()=>{throw new Error('오프라인');}, cancelDraft:id=>cleared.push(id), check:f=>/\.sh$/.test(f.name)?`${f.name} 파일은 실행될 수 있는 종류라 첨부할 수 없어요.`:'' };
  assert.match(await addDraftFiles(memo,'a',source,[file('ok.txt'),file('실행.sh')]),/실행.sh/);
  assert.deepEqual(memo.failed('a').map(f=>f.name),['ok.txt']);
  const id = memo.failed('a')[0].uploadId;
  memo.forgetFailure('a',id);
  assert.deepEqual(cleared,[id]);
  assert.equal(memo.occupied('a'),0);
});

test('올리는 중인 첨부를 그만두면 자리를 비우고, 끝나도 붙이지 않고 올라간 것은 버림', async () => {
  const memo = createDraftMemo(); const discarded=[]; const got=[]; const lists=[];
  let unlock; const gate = new Promise(r=>{unlock=r;});
  let started; const begun = new Promise(r=>{started=r;});
  const source = { upload:async({name})=>{ started(); await gate; return { id:'f-'+name, name }; }, discard:f=>discarded.push(f.id), cancelDraft:()=>{} };
  memo.listen('a',{ file:f=>got.push(f.id), uploads:l=>lists.push(l.map(u=>u.name)) });
  const batch = addDraftFiles(memo,'a',source,[file('큰.zip'),file('작은.txt')]);
  await begun; // 첫 파일이 올라가는 중일 때 그만둡니다
  assert.deepEqual(memo.uploads('a').map(u=>u.name),['큰.zip','작은.txt']);
  const first = memo.uploads('a')[0];
  assert.equal(memo.cancel('a',first.uploadId)?.name,'큰.zip');
  assert.equal(memo.pending('a'),1);
  assert.deepEqual(lists.at(-1),['작은.txt']);
  unlock(); await batch;
  assert.deepEqual(got,['f-작은.txt']);
  assert.deepEqual(discarded,['f-큰.zip']);
  assert.equal(memo.pending('a'),0);
  assert.deepEqual(memo.uploads('a'),[]);
});

test('파일을 올리는 중에 누른 보내기는 다 오르면 한 번 이어서 가고, 글을 고치거나 올리지 못했으면 가지 않음', () => {
  assert.ok(WAIT_THEN_SEND.includes(sendBlockReason({ connected: true, uploading: 1 })));
  const held = { key: 'draft:1', text: '보고서예요' };
  const now = { key: 'draft:1', text: '보고서예요' };
  assert.equal(heldSend(held, now), 'wait');
  assert.equal(heldSend(held, { ...now, ready: true }), 'send');
  assert.equal(heldSend(held, { ...now, text: '보고서예요!', ready: true }), 'drop');
  assert.equal(heldSend(held, { ...now, key: 'draft:2', ready: true }), 'drop');
  assert.equal(heldSend(held, { ...now, stopped: true, ready: true }), 'drop');
  // 글 없이 파일만 올리는 중에도 누를 수 있고, 그 파일을 빼서 보낼 것이 없어지면 더 기다리지 않아요.
  const composer = readFileSync(new URL('../src/components/Composer.jsx', import.meta.url), 'utf8');
  assert.match(composer, /const hasContent = [^\n]*uploading > 0/);
  assert.match(composer, /useHeldSend\(\{[\s\S]{0,420}stopped: \(!!waitMark\.current && !composerMemo\.valid\(waitMark\.current\)\) \|\| \(!!blocked && blocked !== 'offline' && !WAIT_THEN_SEND\.includes\(blocked\)\) \|\| !hasContent/);
});
