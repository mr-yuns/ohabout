import test from 'node:test';
import assert from 'node:assert/strict';
import { quoteOf, ASK_QUOTE_CHARS } from '../core/quotes.mjs';
import { contextRows, selectedContext, contextFiles, pickSince, sinceFiles, sinceWaiting } from '../src/lib/channelUpdates.js';

const msg = (id, fields = {}) => ({ id, roomId: 7, authorId: 2, authorName: 'River', kind: 'chat',
  body: 'revision ' + id, createdAt: '2026-01-01T00:00:00Z', ...fields });
const previous = [{ type: 'me', quotes: [quoteOf(msg(1)), quoteOf(msg(3))] }];

test('follow-ups and edits since the last selection are distinct from unchanged or older messages', () => {
  const rows = contextRows(7, [msg(2), msg(4), msg(1, {body:'revised'}), msg(3)], [...previous, {type:'me'}]);
  assert.deepEqual(rows.map(r => [r.id, r.change]), [[4, 'new'], [3, ''], [2, ''], [1, 'edited']]);
  assert.equal(contextRows(7, [msg(1)], [])[0].change, '');
  assert.equal(contextRows(7, [msg(1)], [...previous,{type:'me',quotes:[quoteOf(msg(1))]}])[0].change, '');
});

test('only readable channel messages can be offered, including file-only messages', () => {
  const hidden = ['deleted','locked','pending','concealed','blockedByViewer'].map((k,i)=>msg(i+1,{[k]:true}));
  const attachment = msg(10,{body:'',meta:{files:[{id:'ab',name:'notes.md'}]}});
  const rows = contextRows(7, [...hidden, msg(8,{roomId:9}),msg(9,{kind:'system'}),attachment], []);
  assert.deepEqual(rows.map(r=>r.id),[10]);
  assert.equal(rows[0].quote, null);
  assert.deepEqual(contextFiles(rows).map(f=>f.name),['notes.md']);
});

test('no silent draft changes, explicit choices merge in order, and an edited choice must be reviewed again', () => {
  const rows = contextRows(7,[msg(3),msg(5)],previous);
  const draft = [quoteOf(msg(4))];
  const picks = [quoteOf(msg(5)),quoteOf(msg(3))];
  assert.deepEqual(selectedContext(rows,draft,[]).quotes,draft);
  assert.deepEqual(selectedContext(rows,draft,picks).quotes.map(q=>q.id),[3,4,5]);
  assert.equal(selectedContext(rows,draft,[quoteOf(msg(3,{body:'outdated'}))]).stale,true);
  assert.equal(selectedContext([],draft,picks).stale,true);
  assert.equal(selectedContext(rows,[quoteOf(msg(4,{body:'X'.repeat(ASK_QUOTE_CHARS)}))],picks).issue.key,'core.quotes.tooLong');
  assert.equal(draft.length,1);
});

test('newest visible version of a same-name file is labeled without assuming a newer revision is equivalent', () => {
  const file = id=>msg(id,{meta:{files:[{id:String(id),name:'plan.md'}]}});
  const list = contextFiles(contextRows(7,[file(1),file(2)],[]));
  assert.deepEqual(list.map(f=>[f.messageId,f.older]),[[2,false],[1,true]]);
});

test('file-only channel posts do not offer their filename as the message body', () => {
  const file = {id:'v3',name:'summary.md'};
  const rows = contextRows(7,[msg(6,{body:file.name,meta:{files:[file]}})],previous);
  assert.equal(rows[0].quote,null);
  assert.equal(contextFiles(rows)[0].fileId,'v3');
  assert.equal(rows[0].change,'');
  assert.equal(contextRows(7,[msg(7,{meta:{files:[file]}})],previous)[0].quote.text,'revision 7');
});

test('my own posts are never counted as new, but my edit of a quoted message still is', () => {
  const mine = id => msg(id, { authorId: 5 });
  const rows = contextRows(7, [mine(4), msg(5), mine(6), msg(3), msg(1, { body: 'revised' })], previous, 5);
  assert.deepEqual(rows.map(r => [r.id, r.change]), [[6, ''], [5, 'new'], [4, ''], [3, ''], [1, 'edited']]);
  const own = [{ type: 'me', quotes: [quoteOf(mine(1))] }];
  assert.equal(contextRows(7, [mine(1), msg(1, { authorId: 5, body: 'revised' })].slice(1), own, 5)[0].change, 'edited');
  // Without a viewer id the old behavior is kept.
  assert.equal(contextRows(7, [mine(4)], previous)[0].change, 'new');
});

test('everything since the last quote can be picked at once: others, edits and my own replies, within the limits', () => {
  const me = 9;
  const list = [msg(1, { body: 'revised' }), msg(3), msg(4), msg(5, { authorId: me }), msg(6, { authorId: me, authorIsAi: true, kind: 'ai_note' }),
    msg(7, { body: 'y'.repeat(ASK_QUOTE_CHARS - 20) }), msg(8)];
  const rows = contextRows(7, list, previous, me);
  assert.deepEqual(rows.map(r => [r.id, r.change, r.since]), [[8, 'new', true], [7, 'new', true], [6, '', false], [5, '', true], [4, 'new', true], [3, '', false], [1, 'edited', true]]);
  // Short ones first; the long one no longer fits next to the others and is left out, not the whole selection.
  const all = pickSince(rows, [], []);
  assert.deepEqual(all.picks.map(q => q.id).sort((a, b) => a - b), [1, 4, 5, 8]);
  assert.equal(all.skipped, 1);
  assert.equal(selectedContext(rows, [], all.picks).issue, null);
  // Already in the draft or already picked: not added twice.
  const again = pickSince(rows, [quoteOf(msg(8))], [quoteOf(msg(4))]);
  assert.deepEqual(again.picks.map(q => q.id), [4, 1, 5]);
  assert.equal(again.skipped, 1);
  assert.deepEqual(pickSince(contextRows(7, [msg(1), msg(3)], previous, me), [], []), { picks: [], skipped: 0 });
});

test('picking everything since the last quote also brings posts that are only files', () => {
  const me = 9;
  const file = (id, fields = {}) => msg(id, { body: 'notes.md', meta: { files: [{ id: 'f' + id, name: 'notes.md' }] }, ...fields });
  const list = [file(2), msg(3), file(4), file(5, { authorId: me }), file(6, { authorId: me, authorIsAi: true }), msg(7, { meta: { files: [{ id: 'f7', name: 'spec.md' }] } })];
  const rows = contextRows(7, list, previous, me);
  // Older file posts stay out; what my own workspace posted is never news; a file post is not marked "new" (nothing to quote).
  assert.deepEqual(rows.map(r => [r.id, !!r.quote, r.change, r.since]),
    [[7, true, 'new', true], [6, false, '', false], [5, false, '', true], [4, false, '', true], [3, true, '', false], [2, false, '', false]]);
  assert.deepEqual(sinceFiles(rows), [{ messageId: 5, fileId: 'f5' }, { messageId: 4, fileId: 'f4' }]);
  assert.deepEqual(pickSince(rows, [], []).picks.map(q => q.id), [7]);
  // Nothing was quoted before: there is no "since".
  assert.deepEqual(sinceFiles(contextRows(7, list, [], me)), []);
  // What the button still offers: messages not picked or drafted yet, and file posts whose file is not taken yet.
  assert.equal(sinceWaiting(rows, [], [], new Set()).count, 3);
  assert.equal(sinceWaiting(rows, [], [quoteOf(list.at(-1))], new Set(['f5'])).count, 1);
  assert.deepEqual(sinceWaiting(rows, [quoteOf(list.at(-1))], [], new Set(['f4', 'f5', undefined])), { files: [], count: 0 });
});
