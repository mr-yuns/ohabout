// 소스를 읽어 문구를 확인하는 시험이 번역 키(t('영역.키'))를 한국어 원문으로 풀어서 보게 해요.
// 사전의 한국어 값이 원문과 같은지(=그 문구를 그대로 쓰는지)와, 소스가 키로 문구를 부르는지를 함께 지켜요.
// {자리표시자}는 그대로 두고, 함수 값은 자리에 {이름}을 채워 풀어요(값이 달라지는 문구는 렌더 시험으로 확인).
import { readFileSync } from 'node:fs';
import { createI18n } from '../core/i18n/index.mjs';
import koDict from '../core/i18n/ko/index.mjs';

const ko = createI18n('ko').t;
const START = /(=)?(\{)?\b(?:tNow|t)\('([A-Za-z][\w.]*)'/g;
const marks = new Proxy({}, { get: (_, name) => (typeof name === 'string' ? `{${name}}` : undefined) });

// 함수 값에 넘기는 도구. 수를 적는 number 만 자리표시자를 그대로 돌려줘요(진짜 number 는 수가 아닌 글을 NaN 으로 적어요).
const helpers = { ...createI18n('ko', { ko: { helpers: (_, h) => h } }).t('helpers'), number: String };

const valueOf = (key) => key.split('.').reduce((v, part) => v?.[part], koDict);

/** 그 키의 한국어 값이 roomJosa 로 조사를 붙이는 함수인지. */
function usesRoomJosa(key) {
  const v = valueOf(key);
  return typeof v === 'function' && /roomJosa\(/.test(String(v));
}

/** 키의 한국어 값을 풀어요(없으면 null). */
function resolve(key) {
  try {
    const v = valueOf(key);
    const out = typeof v === 'function' ? v(marks, helpers) : ko(key, marks);
    // roomJosa 로 붙이는 조사는 자리표시자({이름}) 뒤에서 판단이 안 서 '을(를)' 꼴로 풀려요: 그 호출 모양(함수 값의 roomJosa)일 때만 {josa} 자리로 바꿔요.
    return typeof out === 'string' && out !== key ? (usesRoomJosa(key) ? out.replace(/([}’])(이\(가\)|을\(를\)|은\(는\)|과\(와\)|와\(과\)|\(으\)로)/g, '$1{josa}') : out) : null;
  } catch { return null; }
}

/** 호출의 닫는 괄호까지(중첩 괄호·글자를 건너뛰며) 끝 위치를 찾아요. */
function callEnd(text, from) {
  let depth = 1;
  let quote = '';
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i += 1;
      else if (ch === quote) quote = '';
    } else if (ch === "'" || ch === '"' || ch === '`') quote = ch;
    else if (ch === '(') depth += 1;
    else if (ch === ')') { depth -= 1; if (depth === 0) return i + 1; }
  }
  return -1;
}

/** 소스 글 안의 t('키', …) 호출을 한국어 값으로 바꿔 돌려줘요. */
export function koSource(text) {
  const src = String(text);
  let out = '';
  let last = 0;
  START.lastIndex = 0;
  for (let m = START.exec(src); m; m = START.exec(src)) {
    const [head, eq, open, key] = m;
    const end = callEnd(src, m.index + head.length);
    const value = end > 0 ? resolve(key) : null;
    if (value === null) continue;
    const close = open && src[end] === '}' ? '}' : '';
    out += src.slice(last, m.index);
    if (eq && open && close) out += `="${value.replace(/"/g, '&quot;')}"`;
    else if (open && close) out += value;
    else out += `${eq || ''}${open || ''}'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n')}'`;
    last = end + close.length;
    START.lastIndex = last;
  }
  return out + src.slice(last);
}

/** readFileSync 처럼 쓰되 소스 글은 koSource 로 풀어서 돌려줘요(Buffer 를 받는 호출은 그대로). */
export function readKoSource(path, enc) {
  const raw = readFileSync(path, enc);
  return typeof raw === 'string' ? koSource(raw) : raw;
}
