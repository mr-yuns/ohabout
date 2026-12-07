import { readFileSync } from 'node:fs';
import { wordmark } from './brand.mjs';
import { icon } from './icons.mjs';
import { homeLabel } from './brand.mjs';

// 링크로 여는 단독 화면의 틀. 이 화면들은 자바스크립트와 외부 자원을 거의 쓰지 않아서 스타일을 쪽 안에 넣어요.
const read = name => readFileSync(new URL('./' + name, import.meta.url), 'utf8');
const style = `<style>${read('tokens.css')}\n:root { --ok-text: #166534; --bad-text: #b3292e; }
[data-theme="dark"] { --ok-text: #6ee0a6; --bad-text: #ff9a9c; }
@media (prefers-color-scheme: dark) { :root:not([data-theme]) { --ok-text: #6ee0a6; --bad-text: #ff9a9c; } }
${read('standalone.css')}</style>`;

const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => escapes[char]);

/** 단독 화면 전체. kind 는 배지 색(ok·bad·기본), glyph 는 배지 안 아이콘 이름, lang 은 문서 언어(기본 ko: 다른 단독 화면들은 한국어예요)예요. */
export function standalonePage({ title, kind = '', glyph = 'link', body, script = '', lang = 'ko' }) {
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark"><title>${escapeHtml(title)}</title>
${style}</head><body>
<a class="brand" href="/" aria-label="${escapeHtml(homeLabel(lang))}">${wordmark}</a>
<main id="content"><section class="sheet"><div class="badge${kind ? ' ' + kind : ''}">${icon(glyph).replace(' class="i"', '')}</div>
${body}</section></main>${script}</body></html>`;
}
