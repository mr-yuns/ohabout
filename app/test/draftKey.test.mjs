import test from 'node:test';
import assert from 'node:assert/strict';
import { roomDraftKey } from '../src/lib/draftKey.js';
test('주 창의 기존 초안 키를 보존하며 별도 창의 전송이 주 창 초안을 지우지 않음',()=>{
 const main=roomDraftKey('https://rooms.example',1,2,false), popout=roomDraftKey('https://rooms.example',1,2,true);
 assert.equal(main,'draft:https://rooms.example:1:2');
 const drafts=new Map([[main,'아직 작성 중인 글'],[popout,'보낸 글']]);drafts.delete(popout);
 assert.equal(drafts.get(main),'아직 작성 중인 글');assert.notEqual(main,popout);
 assert.notEqual(`${main}:t7`,`${popout}:t7`);
});
