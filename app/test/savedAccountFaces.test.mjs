// 이 Mac 의 계정 목록을 읽을 때: 목록에서 빠진 계정의 얼굴은 메모리에 두지 않아요(폰은 mobile/test/phone-rest5.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { faceOf, keepFace } from '../src/lib/accountFaces.js';
import { useSavedAccounts } from '../src/lib/savedAccounts.js';
import { openScreen } from './support/screen.mjs';

const at = 'https://a.example', src = 'data:image/png;base64,AAAA';
const face = (userId) => faceOf({ serverUrl: at, userId });

test('목록에 있는 계정의 얼굴은 두고, 뺀 계정의 것은 버려요. 읽지 못했으면 그대로', async (t) => {
  for (const userId of [1, 2, 9]) keepFace({ serverUrl: at, userId }, src);
  let list = [{ id: 'a', serverUrl: at, userId: 1, current: true }, { id: 'b', serverUrl: at, userId: 2 }], changed = null, rows = null;
  const s = await openScreen(t, { React, act });
  Object.assign(globalThis.window, { room: { accounts: async () => { if (!list) throw new Error('못 읽음'); return list; }, onAccountsChanged: (fn) => { changed = fn; return () => {}; } } });
  await s.draw(React.createElement(function Probe() { [rows] = useSavedAccounts(); return null; }));
  await s.settle();
  assert.equal(rows.length, 2);
  assert.deepEqual([face(1), face(2), face(9)], [src, src, '']);
  const was = list; list = null;
  await act(async () => { await changed(); });
  assert.deepEqual([face(1), face(2)], [src, src]);
  list = was.slice(0, 1);
  await act(async () => { await changed(); });
  assert.deepEqual([rows.length, face(1), face(2)], [1, src, '']);
});
