// 서비스 봇 실행이 한 일(도구 입력·출력, 고친 파일 diff, 도구가 낸 그림, 생각 글)을 실행 기록(runs/<실행>.bin)에 남길 모양으로 만들어요(agent-parity WP4b).
// 에이전트 대화 기록과 같은 조각 모양(ai/feed.mjs)·같은 줄이기(finalParts)를 써서 Mac 봇 대화와 폰이 에이전트 답과 같은 부품(TurnParts)으로 그려요.
//   · 차례(execute 한 번)마다 roundParts: 답 글은 빼고(결과 글로 따로 남음) 도는 것은 닫고, 번호에 차례 앞머리(r0. r1. …)를 붙여 겹치지 않게 해요.
//     비밀값처럼 보이는 것은 자르기 전에 가려요(secrets.mjs maskSecrets: 글·입력·출력·diff·알림·계획 글·주소·이름표·할 일·질문·답, 보관하는 출력 전체도).
//     keep(주인이 시킨 주인 방식 실행, 남의 글이 실리지 않음): 그림과 줄인 출력의 전체를 디스크 보관소로 옮겨요(aiStore persist). 앱을 다시 켜도 보여요.
//     아니면(안전 모드·남이 부른 실행) 에이전트 대화의 규칙처럼 디스크에 쓰지 않아요: 그림은 이번 앱 실행 동안만 보이고, 출력 전체의 참조는 버려요(앞뒤만 남음).
//   · 기록에 쓸 때 runLogParts: 마지막 RUN_PARTS_MAX 개를 finalParts 의 바이트 상한(RUN_PARTS_BUDGET) 안으로 한 번 더 줄여요.
// 시험: test/serviceBotRunParts.test.mjs
import { finalParts } from '../ai/feed.mjs';
import { imageBytes, keepImage, keepText, readText } from '../ai/aiStore.mjs';
import { maskSecrets } from '../secrets.mjs';

export const RUN_PARTS_MAX = 400; // 실행 하나에 남기는 조각 수(뒤쪽을 남겨요)
export const RUN_PARTS_BUDGET = 120000; // 실행 하나의 조각 JSON 글자 수(에이전트 기록 줄과 같은 finalParts 상한)
export const RUN_IMAGES_KEPT = 24; // 실행 하나에서 디스크로 옮기는 그림 수
export const RUN_FULLS_KEPT = 10; // 실행 하나에서 디스크로 옮기는 긴 출력 전체의 수

const MASKED = ['text', 'input', 'output', 'diff', 'note', 'planText', 'target', 'summary', 'label', 'url', 'title', 'file'];
const DEEP = ['items', 'questions', 'answers']; // 할 일 줄·질문·답: 안의 글을 모두
/** 안에 든 글을 모두 가려요(깊이·개수 상한, 글이 아닌 값은 그대로) */
function deepMask(v, depth = 0) {
  if (typeof v === 'string') return v ? maskSecrets(v) : v;
  if (depth > 4 || !v || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.slice(0, 500).map((x) => deepMask(x, depth + 1));
  return Object.fromEntries(Object.entries(v).slice(0, 200).map(([k, x]) => [k, deepMask(x, depth + 1)]));
}
function masked(p) {
  const out = { ...p };
  for (const k of MASKED) if (typeof out[k] === 'string' && out[k]) out[k] = maskSecrets(out[k]);
  for (const k of DEEP) if (out[k] && typeof out[k] === 'object') out[k] = deepMask(out[k]);
  return out;
}

/** 그림·출력 전체의 참조를 디스크 보관으로 옮겨요(못 옮기면 그 그림은 빼고, 출력 전체는 참조를 버려요). box: 실행 하나에서 옮긴 수 */
function kept(p, box) {
  const out = { ...p };
  if (Array.isArray(out.images) && out.images.length) {
    out.images = out.images.map((im) => {
      if (box.images >= RUN_IMAGES_KEPT) return null;
      try { const got = keepImage(imageBytes(im.ref).bytes, { persist: true }); if (got) { box.images++; return got; } } catch { /* 이미 없음 */ }
      return null;
    }).filter(Boolean);
    if (!out.images.length) delete out.images;
  }
  if (out.full) {
    let ref = null;
    if (box.fulls < RUN_FULLS_KEPT) { try { ref = keepText(maskSecrets(readText(out.full)), { persist: true }); } catch { ref = null; } } // 출력 전체도 가린 뒤 보관해요
    if (ref) { out.full = ref; box.fulls++; } else delete out.full;
  }
  return out;
}

/**
 * 차례 하나의 조각(실행부가 돌려준 r.parts)과 그 차례의 답(r.text) → 기록에 이어 붙일 조각.
 * round: 그 실행에서 몇 번째 차례인지(번호 앞머리) · keep: 그림·출력 전체를 디스크로 옮길지 · box: 실행 하나의 옮긴 수({ images, fulls })
 */
export function roundParts(parts, answer, { round = 0, keep = false, box = { images: 0, fulls: 0 } } = {}) {
  if (!Array.isArray(parts) || !parts.length) return [];
  const pre = `r${round}.`;
  // 자르기(finalParts: 출력은 앞뒤만) 전에 가려요: 잘린 자리에 걸친 비밀값이 반쪽만 남지 않게. 자른 뒤에도 한 번 더(잘라 낸 자리 표시와 붙은 것)
  return finalParts(parts.map((p) => (p && typeof p === 'object' ? masked(p) : p)), answer, { budget: RUN_PARTS_BUDGET }).map((p) => {
    const one = masked({ ...p, id: `${pre}${String(p.id ?? '')}`, ...(p.parent ? { parent: `${pre}${String(p.parent)}` } : {}) });
    if (keep) return kept(one, box);
    const { full, ...rest } = one;
    return rest;
  });
}

/** 기록에 쓸 조각: 마지막 RUN_PARTS_MAX 개를 바이트 상한 안으로(순수) */
export function runLogParts(parts) {
  const list = (Array.isArray(parts) ? parts : []).filter(Boolean).slice(-RUN_PARTS_MAX);
  return list.length ? finalParts(list, '', { budget: RUN_PARTS_BUDGET }) : [];
}
