// 폰에서 작업 공간 폴더 고르기(3b 검토 F9): 새 대화 시트와 같은 목록(Mac 이 알려 준 기본 작업 폴더 + 최근 폴더), 옛 Mac·고를 폴더가 없을 때 안내,
// 폴더가 없어 막히는 길(넘기기 카드·작업 공간 열기·[시작]·[지시 더하기])이 안내 대신 시트를 띄우고 고른 폴더와 함께 다시 보내는지.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { folderOptions } from '../src/ui/aiState.js';
import { WS_ROOM_TEXT, WS_TEXT } from '../../app/core/workspaceText.mjs';

const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), 'utf8');

test('고를 폴더 목록은 새 대화 시트와 같은 함수(기본 작업 폴더가 먼저, 같은 폴더는 한 번)', () => {
  assert.deepEqual(folderOptions({ defaultFolder: '/Users/me/shop', folders: ['/Users/me/shop', '/Users/me/login-app'] }), [{ value: '', label: 'shop (기본)', level: 'ok' }, { value: '/Users/me/login-app', label: 'login-app', level: 'ok' }]);
  assert.deepEqual(folderOptions({ folders: ['/a/b'] }), [{ value: '/a/b', label: 'b', level: 'ok' }]);
  assert.deepEqual(folderOptions({}), []);
  assert.match(src('ui/HomeAi.jsx'), /const opts = folderOptions\(info\);/, '새 대화 시트도 같은 목록');
});

test('시트: 옛 Mac(roomFolder 없음)·고를 폴더 없음은 Mac 에서 고르라는 안내, 글은 core 한 곳', () => {
  assert.match(src('ui/FolderSheet.jsx'), /export const pickNoneText = \(r, empty, t\) => \(r\?\.none === 'old' \? wsText\(t\)\.pickOldMac : empty \?\? wsText\(t\)\.pickNone\);/);
  const sheet = src('ui/FolderSheet.jsx');
  assert.match(sheet, /if \(!info\?\.roomFolder\) return \{ none: 'old' \};/);
  assert.match(src('ui/HandoffCard.jsx'), /pickNoneText\(p, handoffText\(t\)\.phoneFolder, t\)/, '넘기기 카드는 고를 폴더가 없을 때만 지금의 안내');
  // 안내 글은 폴더를 연결할 곳의 종류로(채널·다이렉트 메시지, 모르면 종류 없는 말): 시트는 core 의 함수로 그려요
  assert.match(sheet, /\{wsRoomText\(t\)\.pickSheetHelp\(place\)\}/);
  assert.match(WS_ROOM_TEXT.pickSheetHelp(false), /이 채널의 작업 폴더로 연결해요\. 폴더 내용이 답으로 채널에 나갈 수 있어요/);
  assert.match(WS_ROOM_TEXT.pickSheetHelp(true), /이 다이렉트 메시지의 작업 폴더로 연결해요\. 폴더 내용이 답으로 다이렉트 메시지에 나갈 수 있어요/);
  assert.match(WS_ROOM_TEXT.pickSheetHelp(null), /이곳의 작업 폴더로 연결해요/);
  assert.equal(WS_TEXT.pickSheetHelp, undefined, '방 종류로 갈리는 글은 WS_ROOM_TEXT 에만');
  assert.match(WS_ROOM_TEXT.pickSheetHelp(true), /Mac에서 이미 사용한 폴더만/);
  for (const t of [WS_TEXT.pickSheetTitle, WS_TEXT.pickSheetGo, WS_TEXT.pickNone, WS_TEXT.pickOldMac]) assert.ok(t && !/AI/.test(t), t);
});

test('폴더가 없어 막히는 길은 모두 시트를 띄우고 고른 폴더와 함께 같은 요청을 다시 보내요(취소하면 아무것도 바뀌지 않음)', () => {
  const card = src('ui/HandoffCard.jsx');
  assert.match(card, /if \(e\?\.code !== 'no_folder' \|\| folder !== undefined\) throw e;\s*\/\/[^\n]*\n\s*const p = await pick\.ask\(\);/);
  assert.match(card, /return accept\(carry, p\.folder\);/);
  assert.doesNotMatch(card, /code === 'no_folder'\) \{ toast\?\.\(HANDOFF_TEXT\.phoneFolder/, '폴더가 없다고 바로 안내만 하지 않음');
  const ws = src('ui/WorkspaceScreen.jsx');
  assert.match(ws, /remote\.ws\.open\(roomId, \{ carry: carry === true, folder \}\)/);
  assert.match(ws, /remote\.ws\.flowStart\(roomId, row\.taskId, \{ carry, folder \}\)/);
  assert.match(ws, /remote\.ws\.flowNote\(roomId, row\.taskId, text, \{ carry, folder \}\)/);
  assert.match(ws, /if \(e\?\.code !== 'no_folder' \|\| picked\.current !== undefined\) throw e;/);
  // 옛 대화 고르기(ws_choose)로 멈춘 뒤에도 고른 폴더로 이어 보내요(Mac 은 폴더 없음 자리에서만 연결, G5)
  assert.match(card, /const accept = async \(carry = null, folder = picked\.current\) =>/);
  assert.match(ws, /try \{ return await fn\(picked\.current\); \}/);
  assert.doesNotMatch(ws, /WS_TEXT\.pickOnMac|FLOW_START_TEXT\.macOnly/, '폰에서 고를 수 있으니 "Mac 에서 고르세요"만 보이지 않음');
  const bridge = src('bridge/remote.js');
  for (const op of ['ws.open', 'ws.flowStart', 'ws.flowNote', 'ws.handoff']) assert.match(bridge, new RegExp(`'${op.replace('.', '\\.')}', \\{[^}]*\\.\\.\\.\\(folder !== undefined \\? \\{ folder \\} : \\{\\}\\)`), op);
});

test('위험 수준(G1): Mac 이 알려 준 warn 폴더는 "Mac에서 연결해 주세요"로 고를 수 없게, 모두 warn 이면 기존 안내, 까닭 글은 core 한곳', () => {
  const info = { defaultFolder: '/Users/me/Documents', folders: ['/Users/me/Documents', '/Users/me/shop'], folderLevels: { '/Users/me/Documents': 'warn' } };
  assert.deepEqual(folderOptions(info), [{ value: '', label: 'Documents (기본)', level: 'warn' }, { value: '/Users/me/shop', label: 'shop', level: 'ok' }]);
  assert.deepEqual(folderOptions({ folders: ['/a/b'] })[0].level, 'ok', '옛 Mac 은 위험 수준이 없음(그래도 roomFolder 가 없어 시트를 열지 않음)');
  const sheet = src('ui/FolderSheet.jsx');
  assert.match(sheet, /const first = opts\.find\(\(o\) => o\.level === 'ok'\);\s*if \(!first\) return \{ none: 'empty' \};/, '고를 수 있는 폴더가 없으면 기존 안내');
  assert.match(sheet, /<option key=\{o\.value\} value=\{o\.value\} disabled=\{o\.level !== 'ok'\}>\{o\.level === 'ok' \? o\.label : `\$\{o\.label\} · \$\{wsText\(t\)\.pickMacOnly\}`\}<\/option>/);
  assert.match(sheet, /state\.opts\.some\(\(o\) => o\.level !== 'ok'\) \? <p className="sheet-note">\{wsText\(t\)\.pickMacOnlyWhy\}<\/p>/);
  assert.match(sheet, /disabled=\{state\.opts\.find\(\(o\) => o\.value === state\.value\)\?\.level !== 'ok'\}/, '고를 수 없는 폴더로는 [연결하고 계속]이 눌리지 않음');
  assert.match(WS_TEXT.pickMacOnly, /Mac에서 연결해 주세요/);
});
