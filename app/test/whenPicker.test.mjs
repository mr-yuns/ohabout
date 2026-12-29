// 시각 칸(components/WhenPicker.jsx TimeField): 읽을 수 있는 말은 바로 그 시각으로, 모르는 말이면 적은 글을 남기고 고르게 해요.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { mountMini } from './support/miniDom.mjs';

const dir = fs.mkdtempSync(path.join(path.dirname(new URL(import.meta.url).pathname), '.tmp-when-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const React = (await import('react')).default;
const { act } = await import('react');
const out = path.join(dir, 'when.mjs');
await build({ entryPoints: [new URL('../src/components/WhenPicker.jsx', import.meta.url).pathname], outfile: out, bundle: true, format: 'esm', platform: 'node', external: ['react', 'react-dom'], jsx: 'transform', logLevel: 'silent', loader: { '.css': 'empty' } });
const { default: WhenPicker } = await import(pathToFileURL(out).href);
globalThis.requestAnimationFrame ||= () => 0;
globalThis.cancelAnimationFrame ||= () => {};
const propsOf = (el) => el[Object.keys(el).find((k) => k.startsWith('__reactProps'))];

test('읽을 수 있는 말은 그 시각과 다음 실행으로, 모르는 말은 값을 비우고 까닭 한 줄. 다시 고치면 풀림', async (t) => {
  const page = await mountMini(t, act);
  let value = { every: 'day', time: '09:00' };
  const show = () => page.render(React.createElement(WhenPicker, { value, now: new Date(2026, 11, 23, 12).getTime(), onChange: (next) => { value = next; } }));
  const input = () => page.container.querySelectorAll('input')[0];
  const type = async (text) => {
    await act(async () => propsOf(input()).onChange({ target: { value: text } }));
    await act(async () => propsOf(input()).onBlur({}));
    await show();
    return [value.time, propsOf(input()).value, page.container.textContent.match(/다음 실행은 .*?이에요\.|시각을 읽지 못했어요/)?.[0], propsOf(input())['aria-invalid']];
  };
  await show();
  assert.deepEqual(await type('저녁 7시'), ['19:00', '오후 7:00', '다음 실행은 오늘 오후 7:00이에요.', undefined]);
  assert.deepEqual(await type('저녁 먹고'), ['', '저녁 먹고', '시각을 읽지 못했어요', true], '짐작해서 넣지 않고 적은 글도 그대로');
  assert.deepEqual(await type('9시 반'), ['09:30', '오전 9:30', '다음 실행은 내일 오전 9:30이에요.', undefined]);
  assert.deepEqual(await type('  '), ['09:30', '오전 9:30', '다음 실행은 내일 오전 9:30이에요.', undefined], '비우면 전 시각으로');
});

test('빈 시각: 부르는 쪽이 정하지 않으면 전처럼 알리고, 막 켠 때(empty="")는 써넣은 것이 틀렸을 때만, 만들려고 눌렀으면(pick) 고르라고만', async (t) => {
  const page = await mountMini(t, act);
  let value = { every: 'day', time: '' };
  const show = (empty) => page.render(React.createElement(WhenPicker, { value, empty, now: new Date(2026, 11, 23, 12).getTime(), onChange: (next) => { value = next; } }));
  const state = () => [page.container.textContent.match(/시각을 [^.]*\./)?.[0], propsOf(page.container.querySelectorAll('input')[0])['aria-invalid']];
  await show(undefined);
  assert.deepEqual(state(), ['시각을 읽지 못했어요.', true]);
  await show('');
  assert.deepEqual(state(), [undefined, undefined]);
  assert.equal(page.container.querySelectorAll('p').length, 1, '줄 자리는 비워 둬요: 시각을 정할 때 [만들기]가 밀리지 않게');
  await show('pick');
  assert.deepEqual(state(), ['시각을 선택해 주세요.', true]);
  await show('');
  const input = () => propsOf(page.container.querySelectorAll('input')[0]);
  await act(async () => input().onChange({ target: { value: '저녁 먹고' } }));
  await act(async () => input().onBlur({}));
  await show('');
  assert.deepEqual(state(), ['시각을 읽지 못했어요.', true]);
});
