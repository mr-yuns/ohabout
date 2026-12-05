import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, link, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { codexStoredImages } from '../electron/codexStoredImages.mjs';
import { sessionImageData } from '../electron/sessionImages.mjs';

const threadId = '00000000-0000-4000-8000-000000000001';
const turnId = 'test-turn';
const filename = 'rollout-example-' + threadId + '.jsonl';
const img = value => 'data:image/png;base64,' + Buffer.from('89504e470d0a1a0a' + value, 'hex').toString('base64');
const snapshot = (text, path, url) => ({
  type: 'response_item', payload: { type: 'message', role: 'user', content: [
    { type: 'input_text', text }, { type: 'input_text', text: `<image name=[Image #1] path="${path}">` },
    { type: 'input_image', image_url: url }, { type: 'input_text', text: '</image>' },
  ] },
});
const request = (key, text, path) => ({ key, turnId, text, imageIndex: 0, path });

test('같은 차례에서 이어 보낸 요청과 같은 파일명의 이미지를 각각 보낸 시점의 사본으로 복원합니다', async t => {
  const home = await mkdtemp(join(tmpdir(), 'ohabout-codex-image-'));
  t.after(() => rm(home, {recursive:true,force:true}));
  const dir = join(home, 'sessions');
  await mkdir(dir);
  const path = join(dir, filename);
  const a = '/gone/a/test.png', b = '/gone/b/test.png';
  const records = [{type:'session_meta',payload:{id:threadId}}, {type:'turn_context',payload:{turn_id:turnId}},
    snapshot('같은 요청', b, img('01')), snapshot('다른 요청', a, img('02')), snapshot('같은 요청', a, img('03'))];
  await writeFile(path, records.map(x=>JSON.stringify(x)).join('\n'));
  const requests = [request('a','같은 요청',a),request('b','같은 요청',b),request('other','다른 요청',a)];
  const read = (rolloutPath, extra={}) => codexStoredImages({codexHome:home, rolloutPath, threadId, requests, ...extra});
  const seen = await read(path);
  assert.deepEqual([...seen.entries()].sort(), [['a',img('03')],['b',img('01')],['other',img('02')]]);
  assert.equal((await read(path,{requests:[{...requests[0],turnId:'unrelated'},request('missing','없는 요청',a)]})).size,0);
  const archived = join(home, 'archived_sessions');
  await mkdir(archived);
  const archivePath = join(archived, filename);
  await symlink(path,archivePath);
  assert.equal((await read(archivePath)).size,0);
  await rm(archivePath); await link(path,archivePath);
  assert.equal((await read(archivePath)).size,0);
  await rm(archivePath);
  await writeFile(archivePath, JSON.stringify({type:'session_meta',payload:{id:'different'}})+'\n'+records.slice(1).map(x=>JSON.stringify(x)).join('\n'));
  assert.equal((await read(archivePath)).size,0);
  const outside = join(home,filename); await writeFile(outside,records.map(x=>JSON.stringify(x)).join('\n'));
  assert.equal((await read(outside)).size,0);
});

test('외부 URL, SVG, MIME과 파일 헤더가 다른 이미지는 표시하지 않습니다', () => {
  for (const value of [null, {}, 'https://example.invalid/foo.png', 'file:///tmp/foo.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,SGVsbG8=', img('01')+'#', img('01').replace('image/png','image/gif')]) assert.equal(sessionImageData(value),null);
});
