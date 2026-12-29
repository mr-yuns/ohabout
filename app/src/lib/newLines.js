// 파일 칸의 "새로 바뀐 곳"(순수 함수, 폰과 공용): 고친 내용(diff)의 더한 줄이 지금 파일의 몇째 줄인지, 문서로 볼 때는 어떤 글인지.
import { diffRows } from './aiParts.js';

/** 더한 줄을 이어진 덩어리로: [{ lines: [글], at(새 파일의 줄 번호, 모르면 0) }] */
function addedRuns(diff) {
  const runs = [];
  let run = null;
  for (const r of diffRows(diff).rows) {
    if (r.kind !== 'add') { if (r.kind !== 'del') run = null; continue; }
    if (!run) { run = { lines: [], at: r.new || 0 }; runs.push(run); }
    run.lines.push(r.text);
  }
  return runs;
}

/**
 * 지금 글에서 새로 바뀐 줄 번호(1부터)의 모음. 덩어리째 같은 자리를 찾고, 여러 곳이면 diff 가 말한 줄에 가까운 곳이에요.
 * 그 뒤에 또 고쳐 덩어리가 남아 있지 않으면 표시하지 않아요(틀린 줄을 짚지 않게).
 */
export function newLineNumbers(text, diff) {
  const out = new Set();
  if (!diff) return out;
  const lines = String(text ?? '').split('\n');
  let after = 0;
  for (const { lines: want, at } of addedRuns(diff)) {
    if (!want.some((l) => l.trim())) continue;
    const hits = [];
    for (let i = 0; i + want.length <= lines.length; i++) if (lines[i] === want[0] && want.every((l, j) => lines[i + j] === l)) hits.push(i);
    if (!hits.length) continue;
    const near = at > 0 ? at - 1 : after;
    const best = hits.reduce((a, b) => (at > 0 ? (Math.abs(b - near) < Math.abs(a - near) ? b : a) : (a < near && b >= near ? b : a)));
    for (let j = 0; j < want.length; j++) out.add(best + j + 1);
    after = best + want.length;
  }
  return out;
}

const squash = (s) => String(s || '').replace(/\s+/g, ' ').trim();
/** Markdown 한 줄이 문서로 보일 때의 글: 머리·목록·할 일 표시와 굵게·코드·링크 기호를 뺀 것 */
export const plainLine = (line) => squash(String(line || '')
  .replace(/^\s*(?:>\s?)*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)?/, '')
  .replace(/!?\[([^\]]*)\]\([^)]*\)|\[[^\]]*(?:\]\([^)]*)?/g, (m, label) => label ?? m) // 짝이 맞지 않는 [ 는 한꺼번에 읽고 그대로 둬요
  .replace(/(\*\*|__|~~|`)/g, '')
  .replace(/(^|[^\p{L}\p{N}])[*_]([^*_\s](?:[^*_]*[^*_\s])?)[*_](?![\p{L}\p{N}])/gu, '$1$2'));

/** 문서로 볼 때 표시할 글들(표의 줄은 칸마다) */
export function newDocTexts(text, diff) {
  const lines = String(text ?? '').split('\n');
  const out = new Set();
  for (const n of newLineNumbers(text, diff)) {
    const line = lines[n - 1];
    if (/^\s*\|.*\|\s*$/.test(line)) { if (!/^[\s|:-]+$/.test(line)) for (const cell of line.trim().slice(1, -1).split('|')) if (plainLine(cell)) out.add(plainLine(cell)); continue; }
    if (plainLine(line)) out.add(plainLine(line));
  }
  return out;
}
/** 문서의 한 칸(문단·목록 줄·제목)의 글에 새로 바뀐 글이 들었는지: 통째로 같거나, 여러 줄이 이어진 문단이면 그 가운데 한 줄 */
export function isNewText(own, texts) {
  const s = squash(own);
  if (!s) return false;
  if (texts.has(s)) return true;
  for (const x of texts) if (x.length >= 8 && s.length > x.length && s.includes(x)) return true;
  return false;
}
