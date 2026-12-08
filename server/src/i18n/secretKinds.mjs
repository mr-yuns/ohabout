// 비밀값 종류의 재료(electron/secrets.mjs kindDesc: { key, inner?, how? })를 그 언어의 이름으로 그려요.
// 사전 함수는 번역기를 받지 못해서, 그 언어의 main 사전(main.secrets·main.secretText)을 직접 찾아 채워요.
const lookup = (main, key) => String(key).replace(/^main\./, '').split('.').reduce((o, k) => (o && typeof o === 'object' && Object.hasOwn(o, k) ? o[k] : undefined), main);
const fill = (v, p) => {
  try {
    if (typeof v === 'function') return String(v(p, {}));
    if (typeof v === 'string') return v.replace(/\{(\w+)\}/g, (m, n) => (p[n] != null ? String(p[n]) : m));
  } catch { /* 알 수 없는 재료는 빈 글 */ }
  return '';
};
export function kindName(desc, main) {
  if (!desc || typeof desc.key !== 'string' || !/^main\.(secrets|secretText)\./.test(desc.key)) return '';
  return fill(lookup(main, desc.key), {
    ...(desc.inner ? { kind: kindName(desc.inner, main) } : {}),
    ...(typeof desc.how === 'string' ? { how: fill(lookup(main, `main.secrets.how.${desc.how}`), {}) } : {}),
  });
}
/** codes: kindDesc 목록의 JSON 글(세 개까지) → "이름, 이름" */
export function kindNamesOf(codes, main) {
  let list = [];
  try { list = JSON.parse(String(codes || '[]')); } catch { list = []; }
  if (!Array.isArray(list)) return '';
  return [...new Set(list.slice(0, 3).map((d) => kindName(d, main)).filter(Boolean))].join(', ');
}
