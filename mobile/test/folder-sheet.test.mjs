// 폰에서 작업 공간 폴더 고르기(3b 검토 F9): 새 대화 시트와 같은 목록(Mac 이 알려 준 기본 작업 폴더 + 최근 폴더), 옛 Mac·고를 폴더가 없을 때 안내,
// 폴더가 없어 막히는 길(넘기기 카드·작업 공간 열기·[시작]·[지시 더하기])이 안내 대신 시트를 띄우고 고른 폴더와 함께 다시 보내는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { folderOptions, folderPick } from '../src/ui/aiState.js';
import { WS_ROOM_TEXT, WS_TEXT, folderServersText, serverNames } from '../../app/core/workspaceText.mjs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('고를 폴더 목록은 새 대화 시트와 같은 함수(기본 작업 폴더가 먼저, 같은 폴더는 한 번)', () => {
  assert.deepEqual(folderOptions({ defaultFolder: '/Users/me/shop', folders: ['/Users/me/shop', '/Users/me/login-app'] }), [{ value: '', label: 'shop (기본)', level: 'ok' }, { value: '/Users/me/login-app', label: 'login-app', level: 'ok' }]);
  assert.deepEqual(folderOptions({ folders: ['/a/b'] }), [{ value: '/a/b', label: 'b', level: 'ok' }]);
  assert.deepEqual(folderOptions({}), []);
  assert.match(src('ui/HomeAi.jsx'), /const opts = folderOptions\(info\);/, '새 대화 시트도 같은 목록');
});

test('시트: 옛 Mac(roomFolder 없음)은 업데이트, Mac 이 답하지 않으면 그렇다고, 고를 폴더 없음은 Mac 에서 고르라는 안내, 글은 core 한 곳', () => {
  assert.match(src('ui/FolderSheet.jsx'), /export const pickNoneText = \(r, empty, t\) => \(r\?\.none === 'silent' \? t\('mobile\.wsScreen\.macNoAnswer'\) : r\?\.none === 'old' \? t\('mobile\.mac\.needsUpdate'\) : empty \?\? wsText\(t\)\.pickNone\);/);
  const sheet = src('ui/FolderSheet.jsx');
  assert.match(sheet, /if \(!info\?\.roomFolder\) return \{ none: 'old' \};/);
  assert.match(sheet, /catch \{ return \{ none: 'silent' \}; \}/, '답을 못 받은 것은 옛 Mac 이 아니에요(업데이트하라고 하지 않음, PA4-17)');
  assert.match(src('ui/HandoffCard.jsx'), /pickNoneText\(p, handoffText\(t\)\.phoneFolder, t\)/, '넘기기 카드는 고를 폴더가 없을 때만 지금의 안내');
  // 안내 글은 폴더를 연결할 곳의 종류로(채널·다이렉트 메시지, 모르면 종류 없는 말): 시트는 core 의 함수로 그려요
  assert.match(sheet, /\{wsRoomText\(t\)\.pickSheetHelp\(place\)\}/);
  assert.match(WS_ROOM_TEXT.pickSheetHelp(false), /이 채널의 작업 폴더로 연결해요\. 폴더 내용이 답으로 채널에 나갈 수 있어요/);
  assert.match(WS_ROOM_TEXT.pickSheetHelp(true), /이 다이렉트 메시지의 작업 폴더로 연결해요\. 폴더 내용이 답으로 다이렉트 메시지에 나갈 수 있어요/);
  assert.match(WS_ROOM_TEXT.pickSheetHelp(null), /이곳의 작업 폴더로 연결해요/);
  assert.equal(WS_TEXT.pickSheetHelp, undefined, '방 종류로 갈리는 글은 WS_ROOM_TEXT 에만');
  assert.match(sheet, /role="radiogroup"/, '폴더는 줄로 보여요(예전 select 는 눌러 봐야 알았음, DP-78)');
  for (const t of [WS_TEXT.pickSheetTitle, WS_TEXT.pickSheetGo, WS_TEXT.pickNone]) assert.ok(t && !/AI/.test(t), t);
});

test('폴더가 없어 막히는 길은 모두 시트를 띄우고 고른 폴더와 함께 같은 요청을 다시 보내요(취소하면 아무것도 바뀌지 않음)', () => {
  const card = src('ui/HandoffCard.jsx');
  assert.match(card, /if \(e\?\.code !== 'no_folder' \|\| folder !== undefined\) throw e;\s*\/\/[^\n]*\n\s*const p = await pick\.ask\(\);/);
  assert.match(card, /return accept\(carry, p\.folder\);/);
  assert.doesNotMatch(card, /code === 'no_folder'\) \{ toast\?\.\(HANDOFF_TEXT\.phoneFolder/, '폴더가 없다고 바로 안내만 하지 않음');
  const ws = src('ui/WorkspaceScreen.jsx');
  assert.match(ws, /remote\.ws\.open\(roomId, \{ carry: carry === true, folder, skipFirst: !!decisionId \}\)/);
  // Flow actions must use an explicitly opened work area. Only [Open] picks a folder.
  assert.match(ws, /remote\.ws\.flowStart\(roomId, row\.taskId\)/);
  assert.match(ws, /remote\.ws\.flowNote\(roomId, row\.taskId, text\)/);
  assert.match(card, /const accept = async \(carry = null, folder = picked\.current\) =>/);
  assert.doesNotMatch(ws, /pickOnMac|FLOW_START_TEXT\.macOnly/, '폰에서 고를 수 있으니 "Mac 에서 고르세요"만 보이지 않음');
  const bridge = src('bridge/remote.js');
  for (const op of ['ws.open', 'ws.flowStart', 'ws.flowNote', 'ws.handoff']) assert.match(bridge, new RegExp(`'${op.replace('.', '\\.')}', \\{[^}]*\\.\\.\\.\\(folder !== undefined \\? \\{ folder \\} : \\{\\}\\)`), op);
});

test('위험 수준(G1): Mac 이 알려 준 warn 폴더는 "Mac에서 연결해 주세요"로 고를 수 없게, 모두 warn 이면 기존 안내, 까닭 글은 core 한곳', () => {
  const info = { defaultFolder: '/Users/me/Documents', folders: ['/Users/me/Documents', '/Users/me/shop'], folderLevels: { '/Users/me/Documents': 'warn' } };
  assert.deepEqual(folderOptions(info), [{ value: '', label: 'Documents (기본)', level: 'warn' }, { value: '/Users/me/shop', label: 'shop', level: 'ok' }]);
  assert.deepEqual(folderOptions({ folders: ['/a/b'] })[0].level, 'ok', '옛 Mac 은 위험 수준이 없음(그래도 roomFolder 가 없어 시트를 열지 않음)');
  const sheet = src('ui/FolderSheet.jsx');
  assert.match(sheet, /const first = opts\.find\(\(o\) => o\.level === 'ok'\);\s*if \(!first\) return \{ none: 'empty' \};/, '고를 수 있는 폴더가 없으면 기존 안내');
  assert.match(sheet, /className="folder-row" disabled=\{o\.level !== 'ok'\}/);
  assert.match(sheet, /\{o\.level === 'ok' \? shortPath\(o\.value \|\| state\.home\) : wsText\(t\)\.pickMacOnly\}/);
  assert.match(sheet, /state\.opts\.some\(\(o\) => o\.level !== 'ok'\) \? <p className="sheet-note folder-help">\{wsText\(t\)\.pickMacOnlyWhy\}<\/p>/);
  assert.match(sheet, /disabled=\{state\.opts\.find\(\(o\) => o\.value === state\.value\)\?\.level !== 'ok'\}/, '고를 수 없는 폴더로는 [이 폴더로 시작]이 눌리지 않음');
  assert.match(WS_TEXT.pickMacOnly, /Mac에서 연결해 주세요/);
});

test('서버 이름은 글자·숫자와 . _ - @ / : 빈칸만 그대로 보이고, 나머지는 ? 로 가려 앞에 보임', () => {
  const shown = (...names) => serverNames(names).names;
  assert.equal(shown('MaaS Slack', '@a/b:c_d-1.0', '사내 위키'), 'MaaS Slack, @a/b:c_d-1.0, 사내 위키');
  for (const [name, want] of [['github)는 사용하지 않아요. (안전', 'github?는 사용하지 않아요. ?안전'], ['\u200b\u200b', '??'], ['\u2060evil\u00ad', '?evil?'], ['a\nb', 'a?b'], ['c\u202ed', 'c?d'], ['a, b', 'a? b'], ['\u3164', '?'], ['\u0007\u001b[31m', '???31m'], ['  ', '?'], ['x'.repeat(31), `${'x'.repeat(29)}…`]]) {
    assert.equal(shown(name), want, JSON.stringify(name));
  }
  // 붙는 부호와 이모지(묶음·국기)는 그대로, 자모로 나뉜 이름은 모아 보임. 부호를 너무 많이 쌓거나 보이지 않는 글자를 끼우면 가림
  for (const name of ['हिन्दी', 'ฐานข้อมูล', '🚀 배포', '👩‍💻', '👍🏽', '🇰🇷 seoul']) assert.equal(shown(name), name);
  assert.deepEqual([shown('위키'.normalize('NFD')), shown('データ'.normalize('NFD'))], ['위키', 'データ']);
  assert.deepEqual(serverNames(['a', '위키'.normalize('NFD')]).names, 'a, 위키', '모아 보인 것은 바뀐 이름이 아님');
  assert.deepEqual([shown(`x${'\u0336'.repeat(6)}`), shown('a\u034fb'), shown('a\u200db'), shown('\u0301a')], [`x${'\u0336'.repeat(4)}??`, 'a?b', 'a?b', '?a']);
  assert.equal(shown('👩‍💻'.repeat(31)), `${'👩‍💻'.repeat(29)}…`);
  assert.deepEqual(serverNames(['a', 'b', 'c', 'evil\u200b']), { names: 'evil?, a, b', n: 4, more: 1 });
});

test('폴더의 MCP 서버: Mac 이 이름을 알려 준 폴더면 Mac 확인 창과 같은 문장을 보이고 보인 이름을 함께 보냄. 옛 Mac 이면 경로만', () => {
  const info = { defaultFolder: '/Users/me/shop', folders: ['/Users/me/login'], folderServers: { '/Users/me/shop': ['repo'] } };
  assert.deepEqual(folderPick(info, ''), { servers: ['repo'], folder: { path: '', servers: ['repo'] } });
  assert.deepEqual(folderPick(info, '/Users/me/login'), { servers: [], folder: '/Users/me/login' });
  for (const folderServers of [undefined, null, { '/Users/me/shop': 'repo' }, { '/Users/me/shop': [1] }]) assert.deepEqual(folderPick({ ...info, folderServers }, ''), { servers: [], folder: '' });
  assert.equal(folderServersText(['a', 'b', 'c', 'd']), '폴더의 MCP 서버(a, b, c 외 1개)도 사용해요.');
  assert.equal(folderServersText([]), '');
  const sheet = src('ui/FolderSheet.jsx');
  assert.match(sheet, /pickSheetHelp\(place\)\}\{picked\.servers\.length \? ` \$\{folderServersText\(picked\.servers, t\)\}` : ''\}<\/p>/);
  assert.match(sheet, /finish\(\{ folder: picked\.folder \}\)/);
});
