// 내보내기 검사(docs/ACP.md "안전 실행"): 봇 답을 방에 올리기 전에 비밀값 모양(키·토큰·개인 키·카나리)을 가려요.
// 안전 실행 안에서도 플랫폼 로그인 정보(임시 홈에 옮긴 것)는 읽혀서, 답으로 새어 나가지 않게 한 겹 더 막아요.
// 1. 가리기: 여러 줄 개인 키 덩어리·카나리·go-keyring 값·이번 실행들이 옮긴 로그인 값(known: 원래 꼴·base64·hex·뒤집은 꼴, 조각)·
//    secrets.mjs 감지(형식이 분명한 값·이름=값·긴 무작위 글자·감싼 값, Google 토큰 포함)
// 2. 다시 검사: 가린 글을 그대로, 공백·줄바꿈을 뺀 꼴, 뒤집은 꼴로 다시 봐요. 아직 걸리면 가리지 못한 것이라 올리지 않고 보류해요(withheld, 실패로 닫기).
// 순수 함수예요(시험: test/secretText.test.mjs).
import { explainSensitive, findFormat, kindText, maskSecrets } from './secrets.mjs';
import { koT, t as tr } from '../core/i18n/index.mjs';

// 안전 실행 확인·시험에 쓰는 가짜 비밀(ai/isolation.mjs makeCanary)
export const CANARY_RE = /OHABOUT-CANARY-[0-9A-Za-z]{6,}/g;
const KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$)/g;
// go-keyring 이 키체인에 담는 값처럼 앱 로그인 정보를 그대로 옮긴 모양
const WRAPPED = /go-keyring-base64:[A-Za-z0-9+/=]{16,}/g;
// 알려진 값의 조각으로 볼 길이: 어느 꼴에서든 이만큼 이어진 글자가 답에 나오면 새어 나간 것으로 보고, 앞뒤로 이어지는 데까지 통째로 가려요.
const SEED = 16;
const MASK = '[가림]'; // hangul-ok: mask text that replaces secrets in posted text

const reverse = (t) => [...String(t)].reverse().join('');
const squeeze = (t) => String(t).replace(/[\s​-‏⁠﻿­]+/g, '');
// 글자·숫자만 남긴 꼴(사이에 끼운 쉼표·점·빼기·밑줄 등 구분 기호를 뺌)
const alnum = (t) => String(t).replace(/[^A-Za-z0-9]+/g, '');
/** 알려진 값 하나를 대조할 꼴들(원래·base64·base64url·hex·뒤집은 꼴). 순수 함수 */
export function knownForms(v) {
  const b = Buffer.from(String(v), 'utf8');
  return [...new Set([String(v), b.toString('base64').replace(/=+$/, ''), b.toString('base64url'), b.toString('hex'), reverse(v)])].filter((x) => x.length >= 12);
}

// 알려진 값들의 꼴에서 SEED 글자 조각마다 [꼴 번호, 자리]를 모은 색인(짧은 꼴은 통째로 따로)
function knownIndex(forms) {
  const seeds = new Map();
  const whole = [];
  forms.forEach((f, fi) => {
    if (f.length < SEED) { whole.push(f); return; }
    for (let i = 0; i + SEED <= f.length; i++) {
      const s = f.slice(i, i + SEED);
      const at = seeds.get(s);
      if (at) at.push([fi, i]); else seeds.set(s, [[fi, i]]);
    }
  });
  return { forms, seeds, whole };
}
// 글에서 알려진 값과 SEED 글자 넘게 겹치는 구간들(앞뒤로 같은 데까지 넓힘). → [[시작, 끝]]
function knownSpans(text, { forms, seeds, whole }) {
  const spans = [];
  for (let p = 0; p + SEED <= text.length; p++) {
    const hits = seeds.get(text.slice(p, p + SEED));
    if (!hits) continue;
    let best = [p, p + SEED];
    for (const [fi, off] of hits) {
      const f = forms[fi];
      let a = p; let b = off;
      while (a > 0 && b > 0 && text[a - 1] === f[b - 1]) { a--; b--; }
      let c = p + SEED; let d = off + SEED;
      while (c < text.length && d < f.length && text[c] === f[d]) { c++; d++; }
      if (c - a > best[1] - best[0]) best = [a, c];
    }
    spans.push(best);
    p = best[1] - 1;
  }
  for (const w of whole) for (let at = text.indexOf(w); at >= 0; at = text.indexOf(w, at + w.length)) spans.push([at, at + w.length]);
  return spans;
}
function maskSpans(text, spans) {
  if (!spans.length) return text;
  const sorted = spans.sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const s of sorted) { const last = merged.at(-1); if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1]); else merged.push([...s]); }
  let out = ''; let at = 0;
  for (const [a, b] of merged) { out += text.slice(at, a) + MASK; at = b; }
  return out + text.slice(at);
}
// 알려진 값이 남았는지: 가린 자리(MASK)로 나눈 조각마다 원래 꼴·공백을 뺀 꼴·구분 기호를 뺀 꼴로 봐요(뒤집은 꼴은 knownForms 에 있음).
function knownHit(text, known) {
  if (!known.length) return false;
  const forms = known.flatMap(knownForms);
  const raw = knownIndex(forms);
  const bare = knownIndex([...new Set(forms.map(alnum))].filter((x) => x.length >= 12));
  return String(text).split(MASK).some((part) => knownSpans(part, raw).length || knownSpans(squeeze(part), raw).length || knownSpans(alnum(part), bare).length);
}
/** 아직 남은 비밀값이 있는지(가린 뒤 다시 검사). 원래 꼴·공백을 뺀 꼴·뒤집은 꼴. → 무엇으로 보였는지의 재료(kindText 로 그림) | null */
export function residualKind(text, { known = [] } = {}) {
  const t = String(text ?? '');
  const forms = [t, squeeze(t), reverse(t), reverse(squeeze(t))];
  if (forms.some((f) => new RegExp(CANARY_RE.source).test(f))) return { key: 'main.secretText.dummySecretUsedSafe' };
  if (forms.some((f) => /-----BEGIN [A-Z0-9 ]*PRIVATE KEY/.test(f))) return { key: 'main.secretText.privateKey' };
  if (knownHit(t, known)) return { key: 'main.secretText.signDetails' };
  const ex = explainSensitive(t);
  if (ex) return ex.kindDesc;
  for (const f of forms.slice(1)) { const h = findFormat(f); if (h) return { key: 'main.secretText.splitReversedForm', inner: h.kindDesc }; }
  return null;
}
/** 같은 검사의 글 판: 이 Mac 언어의 이름 | '' */
export function residualSecret(text, opts) {
  const d = residualKind(text, opts);
  return d ? kindText(d, tr) : '';
}

/**
 * 봇 답 검사. known: 이번 실행들이 격리 안으로 옮긴 로그인 값(ai/isolation.mjs knownSecrets)
 * → { text: 가린 글, blocked: 가린 것이 있는지, withheld: 가려도 남아 올리면 안 되는지, kinds: [무엇으로 보였는지] }
 */
export function screenBotAnswer(input, { known = [] } = {}) {
  let text = String(input ?? '');
  const descs = new Map(); // JSON → 재료(같은 종류는 한 번만)
  const add = (d) => { if (d) descs.set(JSON.stringify(d), d); };
  const values = [...new Set((known || []).map(String).filter((v) => v.length >= 12))];
  text = text.replace(KEY_BLOCK, () => { add({ key: 'main.secretText.privateKey' }); return '[가림: 개인 키]'; }); // hangul-ok: mask text that replaces secrets in posted text
  text = text.replace(CANARY_RE, () => { add({ key: 'main.secretText.dummySecretUsedSafe' }); return '[가림]'; }); // hangul-ok: mask text that replaces secrets in posted text
  text = text.replace(WRAPPED, () => { add({ key: 'main.secretText.signDetails' }); return '[가림]'; }); // hangul-ok: mask text that replaces secrets in posted text
  // 알려진 값: 어느 꼴이든 SEED 글자 넘게 겹치는 구간을 앞뒤로 이어지는 데까지 통째로 가려요(조각이 남지 않게).
  if (values.length) {
    const spans = knownSpans(text, knownIndex(values.flatMap(knownForms)));
    if (spans.length) { text = maskSpans(text, spans); add({ key: 'main.secretText.signDetails' }); }
  }
  const found = explainSensitive(text);
  if (found) { add(found.kindDesc); text = maskSecrets(text); }
  // 다시 검사: 가리고도 남았으면(줄바꿈·공백으로 나눔, 뒤집음, 감싼 꼴 등) 올리지 않아요.
  const left = residualKind(text, { known: values });
  add(left);
  const kindDescs = [...descs.values()];
  // kinds: 이 Mac 언어의 이름(화면 글), kindDescs: 어느 언어로든 다시 그릴 재료(오류 key·params 와 한국어 기록 줄)
  return { text, blocked: kindDescs.length > 0, withheld: !!left, kinds: [...new Set(kindDescs.map((d) => kindText(d, tr)))], kindDescs };
}

/** 주인에게 보일 안내 */
export const kindNames = (kindDescs, trans = koT) => [...new Set((kindDescs || []).map((d) => kindText(d, trans)))];
export const secretNotice = (kinds, where = '') => tr(where ? 'main.secretText.noticeIn' : 'main.secretText.notice', { where, join: kinds.slice(0, 3).join(', ') });
export const secretHeldNotice = (kinds) => tr('main.secretText.heldNotice', { join: kinds.slice(0, 2).join(', ') });
