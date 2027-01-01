import test from 'node:test';
import assert from 'node:assert/strict';
import { hasDraftsOf, popoutDraftMoves, roomDraftKey } from '../src/lib/draftKey.js';
test('주 창의 기존 초안 키를 보존하며 별도 창의 전송이 주 창 초안을 지우지 않음',()=>{
 const main=roomDraftKey('https://rooms.example',1,2,false), popout=roomDraftKey('https://rooms.example',1,2,true);
 assert.equal(main,'draft:https://rooms.example:1:2');
 const drafts=new Map([[main,'아직 작성 중인 글'],[popout,'보낸 글']]);drafts.delete(popout);
 assert.equal(drafts.get(main),'아직 작성 중인 글');assert.notEqual(main,popout);
 assert.notEqual(`${main}:t7`,`${popout}:t7`);
});

test('쓰던 글의 @이름 기록은 글과 함께 옮겨지고, 그것만 남아 있으면 쓰던 글로 세지 않아요', () => {
  const s = 'https://one.example', from = roomDraftKey(s, 1, 5, true), to = roomDraftKey(s, 1, 5);
  const kept = { [from]: '@가온 봐요', [`${from}:unsent:names`]: '{"2":"가온"}', [`${to}:unsent:names`]: '깨진 값' };
  const moves = popoutDraftMoves(Object.keys(kept), (k) => kept[k] ?? null, s, 1);
  assert.deepEqual(Object.fromEntries(moves.set), { [to]: '@가온 봐요', [`${to}:unsent:names`]: '{"2":"가온"}' });
  assert.ok(moves.remove.includes(`${from}:unsent:names`));
  const storage = { getItem(k) { return this[k] ?? null; }, [`${to}:unsent:names`]: '{"2":"가온"}' };
  assert.equal(hasDraftsOf(storage, { serverUrl: s, userId: 1 }), false);
});
