// 방 설정의 잠긴 값 칸(AI 지침·링크): 창을 연 동안 열쇠가 늦게 도착하거나 다른 사람이 바꿔도, 내가 고치지 않은 칸은 보내지 않음
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fieldChanged, openField, syncField } from '../src/lib/lockedField.js';
import { cleanLink } from '../src/lib/roomLink.js';

const LINK = 'https://jira.example.com/browse/ABC-1234';
const linkClean = (v) => cleanLink(v).value;

test('열쇠가 늦게 도착: 창을 열 때는 기다리는 중(칸 막음·기준 없음), 풀리면 칸을 방 값으로 채우고 그 값이 기준 → 이름만 고쳐 저장하면 지침·링크를 보내지 않음', () => {
  // 창을 연 때: 둘 다 열쇠를 기다리는 중(방 값은 빈 칸으로 옴)
  let guide = openField({ text: '', locked: 'waiting' });
  let link = openField({ text: '', locked: 'waiting' });
  assert.deepEqual([guide, link], [{ value: '', base: null }, { value: '', base: null }]);
  assert.equal(fieldChanged(guide), false);
  assert.equal(fieldChanged(link, linkClean), false);
  // 아직 기다리는 중인 방 값이 또 와도 그대로
  assert.deepEqual(syncField(guide, { text: '', locked: 'waiting' }), guide);
  // 열쇠 도착: 방 값이 풀림 → 칸과 기준이 그 값
  guide = syncField(guide, { text: '4.0 기준으로 답해 주세요.', locked: undefined });
  link = syncField(link, { text: LINK, locked: undefined });
  assert.deepEqual([guide, link], [{ value: '4.0 기준으로 답해 주세요.', base: '4.0 기준으로 답해 주세요.' }, { value: LINK, base: LINK }]);
  // 방 이름만 고쳐 저장: 지침·링크는 바뀌지 않았으므로 보내지 않음(예전에는 '' !== room.link 로 링크를 지웠음)
  assert.equal(fieldChanged(guide), false);
  assert.equal(fieldChanged(link, linkClean), false);
  // 실제로 고치면 보냄. 앞뒤 빈칸만 다르면 바뀐 것이 아님
  assert.equal(fieldChanged({ ...link, value: ` ${LINK} ` }, linkClean), false);
  assert.equal(fieldChanged({ ...link, value: '' }, linkClean), true); // 지우기
  assert.equal(fieldChanged({ ...guide, value: '5.0 기준' }), true);
});

test('다른 사람이 창을 연 동안 바꿈: 기준은 칸을 채운 때의 값이라, 고치지 않은 칸으로 그 사람의 값을 되돌리지 않음', () => {
  let link = openField({ text: LINK, locked: undefined });
  link = syncField(link, { text: 'https://wiki.example.com/x', locked: undefined }); // 다른 사람이 바꾼 값이 도착
  assert.deepEqual(link, { value: LINK, base: LINK });
  assert.equal(fieldChanged(link, linkClean), false);
});

test("열쇠 없음·손상('failed'): 빈 칸에서 새로 넣거나 그대로 둘 수 있음. 넣지 않으면 보내지 않음", () => {
  let link = openField({ text: '', locked: 'failed' });
  assert.deepEqual(link, { value: '', base: '' });
  assert.equal(fieldChanged(link, linkClean), false);
  link = { ...link, value: LINK };
  assert.equal(fieldChanged(link, linkClean), true);
  // 기다리다가 'failed' 로 끝나면 빈 칸이 기준
  assert.deepEqual(syncField(openField({ text: '', locked: 'waiting' }), { text: '', locked: 'failed' }), { value: '', base: '' });
});

test('지침을 다시 올릴 때(올리지 못한 지침): 칸은 쓴 글로 채우고 기준은 방 값이라 보냄. 열쇠를 기다리다 풀려도 쓴 글은 그대로', () => {
  const draft = '처음에 올리지 못한 기획';
  assert.equal(fieldChanged(openField({ text: '', locked: undefined, draft })), true);
  const waiting = openField({ text: '', locked: 'waiting', draft });
  assert.deepEqual(syncField(waiting, { text: '', locked: undefined }), { value: draft, base: '' });
});

test('채널 설정·봇 지침 고치기가 이 규칙을 씀: 지금 방 값과 견주지 않고, 기다리는 중이면 칸을 막음, failed 링크는 칸을 엶', () => {
  const dialogs = readFileSync(new URL('../src/components/RoomSettingsPane.jsx', import.meta.url), 'utf8');
  assert.match(dialogs, /const changed = fieldChanged\(field\);/);
  assert.match(dialogs, /if \(changed\) await window\.room\.api\('PATCH', `\/api\/rooms\/\$\{room\.id\}`, \{ aiGuide: field\.value\.trim\(\) \}\);/);
  assert.match(dialogs, /const linkChanged = linkEditable && fieldChanged\(linkField, \(v\) => cleanLinks\(v\)\.value\);\n\s*if \(linkChanged\) patch\.link = linkCheck\.value;/);
  assert.doesNotMatch(dialogs, /!== \(room\.aiGuide \|\| ''\)|!== \(room\.link \|\| ''\)/);
  assert.match(dialogs, /const linkKnown = room\.kind === 'feature' && room\.link !== undefined;\n\s*const linkEditable = linkKnown && canGuide && linkField\.base !== null;/);
  assert.match(dialogs, /disabled=\{field\.base === null\}/);
  // 방 정보의 링크 줄: failed 면 새로 넣기 단추, waiting 이면 줄이 없다가 받으면 저절로 나타남
  const line = readFileSync(new URL('../src/components/RoomLink.jsx', import.meta.url), 'utf8');
  assert.match(line, /if \(room\.linkLocked === 'waiting'\) return null;[\s\S]*\{canEdit && !room\.archived && <button [^>]*aria-label=\{t\('chat\.roomLink\.addNew'\)\}/);
  assert.match(line, /setText\(room\.linkLocked \? '' : room\.link \|\| ''\)/);
});
