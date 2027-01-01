// 에이전트 대화의 그림을 크게 본 채 넘기는 차례(두 앱 공용: Mac AgentFiles.jsx·FilePane.jsx, 폰 ui/AiParts.jsx).
// 보낸 사진·도구 결과·답 속 그림(·바뀐 그림 파일)을 화면에 보이는 차례대로 한 줄로 세워요. 화면이 아니라 기록에서 골라, 접힌 줄이나 아직 그리지 않은 줄의 그림도 빠지지 않아요.
// 크게 보는 동안에만 셈하고, 한 줄에서 고른 것은 그 줄에 기억해 둬요(글이 흘러나와도 바뀐 줄만 다시 봐요).
import { changedFiles, entryParts, fileKind, picRef, picsOf } from './aiParts.js';
import { inlineMarks, linkTarget } from './mdInline.js';

/** 글에 든 그림(data 주소)의 번호 */
export const dataPicId = (src) => `data:${src.length}:${src.slice(-24)}`;

function inLine(text, out) {
  for (const m of inlineMarks(text)) {
    const t = m[0];
    if (t.startsWith('![')) {
      const [, alt, target] = /^!\[([^\]]*)\]\((.+)\)$/s.exec(t) || [];
      if (target) out.push({ alt, target: linkTarget(target) });
    } else if (/^(?:\*|_|~~)/.test(t)) {
      const mark = /^(?:\*\*|~~)/.test(t) ? 2 : 1;
      inLine(t.slice(mark, -mark), out);
    } else if (/^<[a-z]+>/i.test(t) && !/^<(?:code|kbd|br)\b/i.test(t)) inLine(t.slice(t.indexOf('>') + 1, t.lastIndexOf('<')), out);
  }
}
/** Markdown 글의 그림들 [{ alt, target }]. 코드 안의 것과 웹 주소(받지 않고 링크로만 보임)는 빼요 */
export function markdownPics(text) {
  const given = String(text || '');
  if (!given.includes('![')) return [];
  const out = [];
  let code = false;
  for (const line of given.split('\n')) {
    if (line.trim().startsWith('\x60\x60\x60')) code = !code;
    else if (!code && line.includes('![')) inLine(line, out);
  }
  return out.filter((x) => !/^https?:/i.test(x.target));
}

const textPics = (text) => markdownPics(text).map(({ alt, target }) => (/^data:/i.test(target) ? { kind: 'data', src: target, name: alt } : { kind: 'path', path: target, name: alt || target.split('/').pop() }));
const partPics = (p) => (p?.kind === 'text' || p?.kind === 'thinking' ? textPics(p.text)
  : Array.isArray(p?.images) ? p.images.map((x, i) => ({ kind: 'tool', ref: String(x?.ref || x), n: i + 1, made: p.group === 'imageGen' })) : []);

const kept = new WeakMap(); // 기록 줄 → 그 줄의 그림들
/**
 * 기록 한 줄의 그림들(보이는 차례) [{ kind, … }]:
 * sent { f, i, staged } 보낸 파일 · tool { ref, n, made } 도구 결과(n: 그 줄의 몇째) · data { src, name } · path { path, name, part? } 이 Mac 의 그림(part: 바뀐 파일)
 */
export function entryPics(e) {
  if (kept.has(e)) return kept.get(e);
  const out = [];
  if (e.type === 'me') {
    if (!e.inCard) {
      (e.files || []).forEach((f, i) => { if (f.image) out.push({ kind: 'sent', f, i }); });
      (e.staged || []).forEach((f, i) => { if (f.image) out.push({ kind: 'sent', f, i, staged: true }); });
    }
  } else if (['ai', 'aiSteps', 'error'].includes(e.type)) {
    for (const p of entryParts(e)) out.push(...partPics(p));
    out.push(...textPics(e.type === 'error' ? e.said : e.shownText ?? e.text));
    if (e.type !== 'aiSteps') for (const f of changedFiles(e.turnParts || e.parts, Array.isArray(e.changed) ? e.changed : []).files) if (f.path && fileKind(f.file) === 'image') out.push({ kind: 'path', path: f.path, name: String(f.file).split('/').pop(), part: f.part });
    // 폰이 받는 기록의 결과 그림 모음: 조각(나뉜 차례는 차례 전체)에 이미 있는 그림은 빼요(넘겨 볼 때 두 번 나오지 않게)
    const placed = new Set((e.turnParts || e.parts || []).flatMap(picsOf).map(picRef));
    (Array.isArray(e.images) ? e.images : []).forEach((ref, i) => { if (!placed.has(picRef(ref))) out.push({ kind: 'tool', ref, n: i + 1 }); });
  }
  kept.set(e, out);
  return out;
}

/**
 * 넘겨 볼 차례 [{ key, row, f: { id, name, … }, … }]. make(그림, 줄): 그 앱에서 여는 법 { f, … }(열 수 없으면 null).
 * 키는 '줄|그림 번호': 새 글이 와도 보던 그림을 키로 찾아요. 한 줄에 같은 그림이 거듭 있으면 처음 것만
 */
export function chatPics(rows, make) {
  const out = [];
  for (const e of rows) {
    const seen = new Set();
    for (const p of entryPics(e)) {
      const x = make(p, e);
      if (!x || seen.has(x.f.id)) continue;
      seen.add(x.f.id);
      out.push({ ...x, row: e.id, key: `${e.id}|${x.f.id}` });
    }
  }
  return out;
}
/** 누른 그림의 자리. 어느 줄인지 모르거나 줄 번호가 바뀌었으면 그 그림이 마지막으로 나온 자리 */
export const findPic = (list, row, id) => list.find((x) => x.key === `${row}|${id}`) || list.findLast((x) => x.f.id === id) || null;

/** 글 하나에 든 data 그림들(누른 것도 반드시 들어 있음) → { start, list } */
export function dataPics(text, src, name) {
  const list = chatPics([{ id: '', type: 'ai', text }], (p) => (p.kind === 'data' ? { f: { id: dataPicId(p.src), name: p.name || name, image: true, src: p.src } } : null));
  const f = { id: dataPicId(src), name, image: true, src };
  const start = findPic(list, '', f.id) || { key: `|${f.id}`, row: '', f };
  return { start, list: list.includes(start) ? list : [start] };
}

/** 그 그림의 작은 칸(data-pic). 같은 그림이 여럿이면 그 줄(data-eid)의 것 */
export function picCell(box, item) {
  const all = [...(box?.querySelectorAll('[data-pic]') || [])].filter((el) => el.getAttribute('data-pic') === String(item.f.id));
  return all.find((el) => el.closest('[data-eid]')?.getAttribute('data-eid') === String(item.row)) || all.at(-1) || null;
}
