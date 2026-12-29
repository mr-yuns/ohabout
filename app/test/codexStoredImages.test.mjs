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

test('갈라 내거나 되감은 대화: 앞 차례의 그림을 기록이 가리키는 원래 파일에서 그 자리까지만 찾음(Codex 는 앞 기록을 복사하지 않음)', async (t) => {
  const home = await mkdtemp(join(tmpdir(), 'ohabout-codex-image-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const id = (n) => `019a2b69-f14b-7340-bf6b-00000000000${n}`, day = ['sessions', ...new Date(parseInt('019a2b69f14b', 16)).toISOString().slice(0, 10).split('-')];
  const [first, branch, piece, second] = [1, 2, 3, 4].map(id);
  const save = async (dir, name, thread, base, turns) => {
    await mkdir(join(home, ...dir), { recursive: true });
    const lines = [{ type: 'session_meta', payload: { id: thread, ...(base ? { history_base: base } : {}) } }, ...turns.flatMap(([turn, url]) => [{ type: 'turn_context', payload: { turn_id: turn } }, snapshot(turn, '/gone/a.png', url)])].map((x) => `${JSON.stringify(x)}\n`);
    const path = join(home, ...dir, `rollout-2026-12-27T17-28-54-${name}.jsonl`);
    await writeFile(path, lines.join(''));
    return { path, upTo: (n) => Buffer.byteLength(lines.slice(0, 1 + n * 2).join('')) };
  };
  const look = async (path, threadId, turns) => Object.fromEntries(await codexStoredImages({ codexHome: home, rolloutPath: path, threadId, requests: turns.map((x) => ({ key: x, turnId: x, text: x, imageIndex: 0, path: '/gone/a.png' })) }));
  const a = await save(day, first, first, null, [['하나', img('01')], ['둘', img('02')], ['나중', img('09')]]);
  // 갈래: 원래의 둘째 차례까지
  const b = await save(day, branch, branch, { thread_id: first, end_byte_offset: a.upTo(2) }, [['셋', img('03')], ['넷', img('04')]]);
  assert.deepEqual(await look(b.path, branch, ['하나', '둘', '셋', '넷', '나중']), { 하나: img('01'), 둘: img('02'), 셋: img('03'), 넷: img('04') }, '갈라 낸 뒤에 원래에서 보낸 것은 없음');
  // 갈래를 되감으면 새 조각 파일에 이어 쓰고, 그 갈래의 갈래는 조각을 가리킴
  const c = await save(day, `${branch}_${piece}`, branch, { thread_id: branch, end_byte_offset: b.upTo(1) }, [['다섯', img('05')]]);
  assert.deepEqual(await look(c.path, branch, ['하나', '셋', '넷', '다섯']), { 하나: img('01'), 셋: img('03'), 다섯: img('05') });
  const d = await save(day, second, second, { thread_id: piece, end_byte_offset: c.upTo(1) }, []);
  assert.deepEqual(await look(d.path, second, ['하나', '셋', '다섯']), { 하나: img('01'), 셋: img('03'), 다섯: img('05') });
  // 원래를 보관해도, 지워지면 이름만
  await rm(a.path);
  await save(['archived_sessions'], first, first, null, [['하나', img('01')], ['둘', img('02')]]);
  assert.deepEqual(await look(b.path, branch, ['하나', '셋']), { 하나: img('01'), 셋: img('03') });
  await rm(join(home, 'archived_sessions'), { recursive: true });
  assert.deepEqual(await look(b.path, branch, ['하나', '셋']), { 셋: img('03') });
  // 스스로를 가리키는 망가진 기록에서도 끝남
  const e = await save(day, id(5), id(5), { thread_id: id(5), end_byte_offset: 9e6 }, [['하나', img('01')]]);
  assert.deepEqual(await look(e.path, id(5), ['하나', '없음']), { 하나: img('01') });
  // 앞 기록의 자리가 망가졌어도 이 기록의 그림은 보임
  for (const base of [{ thread_id: first, end_byte_offset: 1.5 }, { thread_id: first, end_byte_offset: 1e300 }, { thread_id: first, end_byte_offset: '99' }, { thread_id: [first], end_byte_offset: 9 }, { thread_id: 7 }, 'x', [1]]) {
    const f = await save(day, id(6), id(6), base, [['하나', img('01')]]);
    assert.deepEqual(await look(f.path, id(6), ['하나', '없음']), { 하나: img('01') }, JSON.stringify(base));
  }
});

test('외부 URL, SVG, MIME과 파일 헤더가 다른 이미지는 표시하지 않습니다', () => {
  for (const value of [null, {}, 'https://example.invalid/foo.png', 'file:///tmp/foo.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,SGVsbG8=', img('01')+'#', img('01').replace('image/png','image/gif')]) assert.equal(sessionImageData(value),null);
});
