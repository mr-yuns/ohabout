import test from 'node:test';
import assert from 'node:assert/strict';
import { claudeTurn } from '../electron/ai/claude.mjs';
import { claudeHistory, SessionSource } from '../electron/soloSessions.mjs';
import { claudePageImages } from '../electron/claudeUserFiles.mjs';
import { chatMarkdown } from '../electron/exportChat.mjs';
import { sessionHistoryFiles } from '../src/lib/fileSource.js';

const png = Buffer.from('89504e470d0a1a0a0011', 'hex').toString('base64');
const image = {type:'image', source:{type:'base64', media_type:'image/png', data:png}};
const doc = {type:'document', title:'회의.md', source:{type:'text', media_type:'text/plain', data:'문서에만 있는 내용'}};
const user = (uuid, content) => ({uuid, type:'user', message:{content}});

test('다시 연 Claude 세션에서 늦게 도착한 결과와 중지 기록을 원래 보조 AI에 붙입니다', () => {
  const at = (message, index) => ({ ...message, timestamp: new Date(1000 * index).toISOString() });
  const agent = (uuid, id) => ({ uuid, type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Agent', id, input: { description: id, run_in_background: true } }] } });
  const answer = (uuid, text) => ({ uuid, type: 'assistant', message: { content: [{ type: 'text', text }] } });
  const notice = (uuid, id, status, text = '') => user(uuid, [
    { type: 'text', text: `<task-notification>\n<task-id>task-${id}</task-id>\n<tool-use-id>${id}</tool-use-id>\n<output-file>/tmp/내부경로</output-file>\n<status>${status}</status>\n<summary>백그라운드 보조 AI</summary>\n${text ? `\n<result>${text}</result>\n` : ''}</task-notification>` },
  ]);
  const rows = [user('first', '처음 요청'), agent('a', 'alpha'), answer('a-text', '첫 상위 답변'),
    user('second', '다음 요청'), agent('b', 'beta'), answer('b-text', '둘째 상위 답변'),
    notice('done-a', 'alpha', 'completed', '보조 파일 결과'), notice('bad-notice', 'other', 'completed', '무관한 결과'),
    notice('stop-b', 'beta', 'killed')].map(at);
  const restored = claudeHistory(rows);
  const first = restored.find((e) => e.text === '첫 상위 답변');
  const second = restored.find((e) => e.text === '둘째 상위 답변');
  assert.equal(first.parts.find((p) => p.id === 'alpha').task.state, 'completed');
  assert.equal(first.parts.find((p) => p.parent === 'alpha').text, '보조 파일 결과');
  assert.equal(second.parts.find((p) => p.id === 'beta').task.state, 'stopped');
  assert.doesNotMatch(JSON.stringify(restored), /task-notification|내부경로|무관한 결과/);
  assert.ok(!claudeHistory(rows, { cutAt: 6000 }).flatMap((e) => e.parts || []).some((p) => p.task));
});

// 예전에는 생각을 진행 줄로만 알렸지만, 이제 Orca 처럼 접힌 생각 칸("생각함 · N초")으로도 남깁니다.
test('Claude SDK의 연속 생각 이벤트는 한 생각 칸으로 모이고, 서명·보조 AI 생각은 빼고, 중간 설명·최종 답은 보존합니다', () => {
  const progress = [];
  const turn = claudeTurn({onProgress:s=>progress.push(s)});
  const delta = (event, extra = {}) => turn.handle({type:'stream_event',event:{type:'content_block_delta',delta:event},...extra});
  turn.handle({type:'stream_event',event:{type:'content_block_start',content_block:{type:'thinking'}}});
  delta({type:'thinking_delta',thinking:'첫 내부 조각'});
  delta({type:'thinking_delta',thinking:' 둘째 내부 조각'});
  delta({type:'signature_delta',signature:'서명값'});
  delta({type:'thinking_delta',thinking:'보조 AI 생각'},{parent_tool_use_id:'toolu_x'});
  turn.handle({type:'stream_event',event:{type:'content_block_start',content_block:{type:'redacted_thinking',data:'가림'}}});
  turn.handle({type:'stream_event',event:{type:'content_block_start',content_block:{type:'text'}}});
  delta({type:'text_delta',text:'화면을 확인했습니다.'});
  turn.handle({type:'assistant',message:{content:[{type:'thinking',thinking:'첫 내부 조각 둘째 내부 조각'},{type:'text',text:'화면을 확인했습니다.'}]}});
  const result = turn.result();
  assert.ok(progress.includes('생각하고 있어요'));
  assert.equal(result.text,'화면을 확인했습니다.');
  const thoughts = result.parts.filter(p=>p.kind==='thinking');
  assert.deepEqual(thoughts.map(p=>[p.text,p.done]),[['첫 내부 조각 둘째 내부 조각',true]]);
  assert.doesNotMatch(JSON.stringify(result),/서명값|보조 AI 생각|가림/);
});

test('긴 Claude 세션은 해당 페이지의 이미지에만 데이터를 싣고 캐시·내보내기에는 파일명만 남깁니다', async () => {
  const first=user('first',[image, image, doc]);
  const last=user('last',[image]);
  const messages=[first,...Array.from({length:35},(_,i)=>user('u'+i,'일반 메시지')),last];
  const source=new SessionSource({api:{claudeMessages:async()=>messages}});
  const tail=await source.page('claude','test');
  assert.ok(tail.entries.at(-1).files[0].src);
  assert.ok(!tail.entries.some(e=>e.turnRef==='first'));
  const head=await source.page('claude','test',{cursor:tail.cursor});
  assert.equal(head.entries[0].files.filter(f=>f.src).length,2);
  assert.doesNotMatch(JSON.stringify(source.history.get('test')),/base64|문서에만 있는 내용/);
  const md=chatMarkdown(claudeHistory(messages),{title:'Claude'});
  assert.match(md,/회의\.md/);
  assert.doesNotMatch(md,/base64|문서에만 있는 내용/);
  const [limited]=claudePageImages(claudeHistory([first]),[first],('data:image/png;base64,'+png).length);
  assert.deepEqual(limited.files.map(f=>!!f.src),[true,false,false]);
});

test('세션의 문서 칩은 선택한 메시지와 첨부 위치를 미리보기에 전달합니다', async () => {
  const [entry]=claudeHistory([user('abc',[image,doc])]);
  const calls=[];
  const source=sessionHistoryFiles({claudeDocumentPreview:async f=>{calls.push(f.documentRef);return {kind:'text'};}});
  assert.ok(source.canOpen(entry.files[1]));
  assert.equal((await source.preview(entry.files[1])).kind,'text');
  assert.deepEqual(calls,[{messageId:'abc',blockIndex:1}]);
  assert.equal(sessionHistoryFiles(null).canOpen(entry.files[1]),false);
});
