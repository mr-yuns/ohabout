import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addDraftFiles, retryDraftFile } from '../src/lib/draftUploads.js';
import { createDraftMemo } from '../src/lib/roomCache.js';
import { sendBlockReason } from '../src/lib/sendBlock.js';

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
