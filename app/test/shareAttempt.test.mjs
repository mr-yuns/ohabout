import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { shareAttempt, watchSent, SENT_GAP_MS, SENT_RETRY_MS, SENT_TRIES } from '../src/lib/shareAttempt.js';

test('공유 파일 부분 실패: 이미 올린 파일을 재사용하고 실패한 파일은 같은 업로드 번호로 재시도', async () => {
  const calls=[];
  let transient=true;
  const api={folderUpload:async (room,file,uid)=>{
    calls.push([room,file,uid]);
    if(file==='b'&&transient){transient=false;throw Error('응답 없음');}
    return {id:file+'-ready'};
  }};
  const attempt=shareAttempt(1,'',api,{});
  assert.equal(await attempt.upload('a'),'a-ready');
  await assert.rejects(attempt.upload('b'));
  assert.equal(await attempt.upload('a'),'a-ready');
  assert.equal(await attempt.upload('b'),'b-ready');
  assert.deepEqual(calls.map(x=>x[1]),['a','b','b']);
  assert.equal(calls[1][2],calls[2][2]);
  assert.notEqual(calls[0][2],calls[1][2]);
});

test('공유 상자를 다시 열면 전송 번호만 남고 조회가 전송을 일으키지 않는다', async () => {
  const map=new Map(), storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)};
  const calls=[];
  const api={api:async (method,path)=>{calls.push(method);return {messages:[{id:42,body:'실제 전송된 내용'}]}}};
  const first=shareAttempt(3,'초안',api,storage);
  first.remember(true);first.dispose();
  const restored=shareAttempt(3,'초안',api,storage);
  assert.equal(restored.id,first.id);
  assert.equal(restored.pending,true);
  assert.deepEqual([...map.values()],[first.id]);
  const message=await restored.lookup();
  restored.complete(message);
  assert.deepEqual(calls,['GET']);
  assert.equal(map.size,0);
  assert.notEqual(shareAttempt(3,'초안',api,storage).id,first.id);
});

// 답을 차례로 주는 가짜 서버와, 손으로 넘기는 시계로 돌려요
function watch(answers) {
  const waits = [], ends = [], lost = [];
  let next = null, asked = 0;
  const stop = watchSent(async () => {
    const a = answers[Math.min(asked++, answers.length - 1)];
    if (a instanceof Error) throw a;
    return a;
  }, { onEnd: (e) => ends.push(e), onWait: (e) => lost.push(e?.code || null), later: (fn, ms) => { waits.push(ms); next = fn; return fn; }, cancel: (fn) => { if (next === fn) next = null; } });
  const settle = () => new Promise((r) => setImmediate(r));
  return { waits, ends, lost, stop, asked: () => asked, settle, step: async () => { const fn = next; next = null; fn?.(); await settle(); } };
}
const failed = (code) => Object.assign(new Error(code), { code });

test('보냈는지 모를 때: 서버에 없다는 답은 몇 초 간격으로 세 번 들은 뒤에야 보내지 못했다고 하고, 그사이 올라오면 올라간 것(검토 9번)', async () => {
  const none = watch([null]);
  await none.settle();
  assert.deepEqual([none.ends, none.waits], [[], [SENT_GAP_MS]], '첫 답만 듣고 말하지 않음');
  await none.step();
  assert.deepEqual(none.ends, []);
  await none.step();
  assert.deepEqual([none.ends, none.asked()], [[{ missing: true }], SENT_TRIES]);
  await none.step();
  assert.equal(none.asked(), SENT_TRIES, '끝난 뒤에는 더 읽지 않음');
  const late = watch([null, { id: 5 }]);
  await late.settle();
  await late.step();
  assert.deepEqual(late.ends, [{ message: { id: 5 } }]);
});

test('보냈는지 모를 때: 닿지 못하면 5초마다 다시 읽고, 연결 문제가 아닌 오류는 바로 멈추고 까닭을 줌', async () => {
  const off = watch([failed('offline'), failed('offline'), { id: 5 }]);
  await off.settle();
  await off.step();
  assert.deepEqual([off.ends, off.waits, off.lost], [[], [SENT_RETRY_MS, SENT_RETRY_MS], ['offline', 'offline']]);
  await off.step();
  assert.deepEqual(off.ends, [{ message: { id: 5 } }]);
  const denied = failed('not_member'), no = watch([denied]);
  await no.settle();
  await no.step();
  assert.deepEqual([no.ends, no.asked(), no.waits], [[{ error: denied }], 1, []]);
  const stopped = watch([null]);
  await stopped.settle();
  stopped.stop();
  await stopped.step();
  assert.deepEqual([stopped.ends, stopped.asked()], [[], 1], '상자를 닫으면 더 읽지 않음');
});

test('공유 상자와 폰의 판정 시트는 스스로 읽어 보고, 확인하면서 다시 보내지 않음', () => {
  const box = readFileSync(new URL('../src/components/ShareBox.jsx', import.meta.url), 'utf8');
  const phone = readFileSync(new URL('../../mobile/src/ui/WorkspaceDecisionAction.jsx', import.meta.url), 'utf8');
  for (const [src, dep] of [[box, '}, [uncertain, asked]);'], [phone, '}, [uncertain, asked]);']]) {
    const look = src.slice(src.indexOf('if (!uncertain) return undefined;'), src.indexOf(dep));
    assert.match(look, /watchSent\(attempt\.lookup, \{/);
    assert.doesNotMatch(look, /onSubmit|submit\(|postWorkspaceDecision|send\(/);
  }
});
