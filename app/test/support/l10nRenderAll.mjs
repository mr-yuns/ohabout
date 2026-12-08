// l10nWriterLang.test.mjs 의 결정성 시험이 다른 TZ·LANG 환경의 자식 프로세스로 부르는 스크립트.
// 저장 글 영역(L10N_KEY_PREFIXES)의 모든 키를 등록된 언어 팩마다 여러 params 로 그려 JSON 으로 내보내요.
import { PACKS } from '../../core/i18n/packs.mjs';
import { i18nFor } from '../../core/i18n/index.mjs';
import { L10N_KEY_PREFIXES } from '../../core/l10n.mjs';

const keys = new Set();
const walk = (node, path) => {
  if (typeof node === 'string' || typeof node === 'function') { keys.add(path); return; }
  if (!node || typeof node !== 'object') return;
  for (const k of Object.keys(node)) walk(node[k], path ? `${path}.${k}` : k);
};
for (const { dict } of Object.values(PACKS)) for (const p of L10N_KEY_PREFIXES) walk(dict[p.slice(0, -1)], p.slice(0, -1));

const AT = Date.parse('2026-12-07T23:35:00Z'); // 시간대에 따라 날짜·오전/오후가 바뀌는 순간
const TIME = /^(ms|at|start|end|due|ts|time|when|until|since|createdAt|updatedAt)$/;
// 이름에 따라 값을 주는 params(없는 이름도 값이 있어 모든 갈래를 최대한 지나가게)
const proxy = (base, tz) => new Proxy({}, {
  get: (_, name) => (typeof name !== 'string' ? undefined : name === 'tz' ? tz : TIME.test(name) ? AT : base),
  has: (_, name) => typeof name === 'string',
  getOwnPropertyDescriptor: (_, name) => (typeof name === 'string' ? { value: name === 'tz' ? tz : TIME.test(name) ? AT : base, enumerable: true, configurable: true, writable: true } : undefined),
  ownKeys: () => [],
});
const VARIANTS = {
  n1: proxy(1, 'America/New_York'),
  n: proxy(1234567.891, 'Asia/Kolkata'),
  s: proxy('Ab', 'Asia/Seoul'),
  noTz: proxy(2, undefined),
  badTz: proxy(true, 'Not/AZone'),
};
const out = {};
for (const lang of Object.keys(PACKS)) {
  const tr = i18nFor(lang);
  for (const key of [...keys].sort()) {
    for (const [v, params] of Object.entries(VARIANTS)) {
      let s;
      try { s = tr.t(key, params); } catch (e) { s = `ERR:${e?.constructor?.name}`; }
      out[`${lang}|${key}|${v}`] = typeof s === 'string' ? s : `TYPE:${typeof s}`;
    }
  }
}
const probe = { zone: new Intl.DateTimeFormat().resolvedOptions().timeZone, local: new Date(AT).toString() };
process.stdout.write(JSON.stringify({ packs: Object.keys(PACKS), probe, out }));
