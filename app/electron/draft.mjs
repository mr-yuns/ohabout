// AI 답 다듬기: 방에 공유할 부분과 나만 보는 메모를 나눕니다.
//
// AI 에게 이렇게 쓰라고 합니다.
//   [제목] 판정·답 주제 한 줄
//   [공유] 방에 올릴 짧은 답 (결론 + 핵심 근거)
//   [조사한 곳] 본 파일·문서
//   [메모] 나만 볼 상세 내용
// 네 구획을 모두 확실히 찾지 못했거나 비밀값처럼 보이는 것이 섞이면 자동으로 올리지 않고 사람이 확인하게 합니다.

import { looksSensitive, findSensitive, explainSensitive } from './secrets.mjs';
import { activityForPost, withoutActivity } from '../core/activityRequest.mjs';

const NAMES = ['제목', '공유', '조사한 곳', '메모']; // hangul-ok: AI output field labels parsed from the model answer
const SHARE_LIMIT = 900;

// 구획 표지 줄인지 봅니다. "[공유]", "## 공유", "**공유:**", "[상세 메모]", "공유: 내용" 을 모두 받습니다.
function sectionOf(line) {
  const bare = line.replace(/^[\s#>*\-]+/, '').replace(/\*\*/g, '');
  const m = bare.match(/^\[?\s*(?:상세\s*|비공개\s*|나만\s*보는\s*)?(제목|공유|조사한 곳|조사한곳|메모)\s*\]?\s*[:：]?\s*(.*)$/); // hangul-ok: AI output field labels parsed from the model answer
  if (!m) return null;
  const name = m[1] === '조사한곳' ? '조사한 곳' : m[1]; // hangul-ok: AI output field labels parsed from the model answer
  const rest = m[2].trim();
  // 표지 없이 문장 중간에 낱말이 나온 경우("공유 폴더는 …")를 구획으로 보지 않습니다.
  const marked = /^[\s#>*\-]*(\*\*)?\[/.test(line) || /^[\s]*#{1,6}\s/.test(line) || /[:：]/.test(bare.slice(0, m[0].length - rest.length)) || rest === '';
  return marked ? { name, rest } : null;
}

// 방에 올라가면 안 되는 값(비밀번호·토큰·키 등)의 감지는 secrets.mjs 에 있습니다.
export { looksSensitive, findSensitive };

// "조사한 곳"을 방에 올리기 좋게 다듬습니다. AI 가 지시와 달리 마크다운 링크나 이 Mac 의 절대 경로를 쓰는 경우가 있습니다.
//   [이름](경로:21) → 경로:21, 고른 폴더(root) 아래의 경로 → 그 폴더 기준 상대 경로,
//   그 밖의 홈 폴더 경로 → 파일 이름만(계정 이름과 폴더 구조가 방에 보이지 않게).
// ponytail: 공백이 든 경로는 앞부분만 줄어듭니다. 그런 경로가 자주 보이면 AI 에게 근거를 목록(JSON)으로 받도록 바꿉니다.
export function tidySources(text, root = '') {
  let s = String(text || '')
    // 짝이 맞지 않는 [ 는 한꺼번에 읽고 그대로 둬요(| 뒤): [ 마다 줄 끝까지 다시 읽지 않게
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)|\[[^\]\n]+\]\([^)\s]*|\[[^\]\n]*\]?/g, (m, label, target) => (!label ? m : /^https?:/i.test(target) ? `${label} ${target}` : target))
    .replace(/`/g, '');
  const base = String(root || '').replace(/\/+$/, '');
  if (base) s = s.split(`${base}/`).join('');
  return s.replace(/(?:~|\/(?:Users|home)\/[^/\s,]+)\/(?:[^/\s,]+\/)*([^/\s,]+)/g, '$1');
}

// AI 가 "조사한 곳"을 비워 두었을 때 대신 쓸 글: 실제로 읽은 파일과 웹 페이지(찾아본 말은 넣지 않습니다).
// 이 글은 방에 올라가므로 웹 주소의 ? 와 # 뒤(서명·토큰 값이 들어가는 자리)는 뺍니다.
export const sourcesFromRefs = (refs) => (refs || []).filter((r) => r.kind === 'file' || r.kind === 'url').map((r) => (r.kind === 'url' ? r.text.replace(/[?#].*$/, '') : r.text)).join(', ');

export function parseAnswer(text, { root = '', refs = [] } = {}) {
  const raw = String(text || '').replace(/\r/g, '').trim();
  const sections = {};
  let cur = null;
  for (const line of raw.split('\n')) {
    const sec = sectionOf(line);
    if (sec) {
      cur = sec.name;
      sections[cur] = sec.rest ? [sec.rest] : [];
      continue;
    }
    if (cur) sections[cur].push(line);
  }
  const get = (k) => (sections[k] || []).join('\n').trim();
  // 질문 조사 답은 투표·사다리를 올릴 수 없는 곳입니다(질문에 답으로 붙음). AI가 블록(```ohabout-activity)을 붙였으면 빼고,
  // 공유 부분에 있었으면 "대화 본문에서 만들 수 있어요" 안내를 남깁니다(core/activityRequest.mjs 의 activityForPost).
  let share = activityForPost(get('공유')).text; // hangul-ok: AI output field labels parsed from the model answer
  // 공유와 메모 구획이 둘 다 있어야 "어디까지가 공유인지" 확실합니다.
  const formatOk = !!share && sections['메모'] !== undefined; // hangul-ok: AI output field labels parsed from the model answer
  if (!share) share = activityForPost(raw.split('\n').slice(0, 8).join('\n').trim()).text; // 사람이 고칠 수 있게 앞부분만 제안
  if (share.length > SHARE_LIMIT) share = share.slice(0, SHARE_LIMIT).replace(/\n[^\n]*$/, '').trim() + '\n…';
  const title = get('제목').split('\n')[0].slice(0, 60); // hangul-ok: AI output field labels parsed from the model answer
  const sources = tidySources(get('조사한 곳').replace(/\n/g, ', ') || sourcesFromRefs(refs), root).slice(0, 400); // hangul-ok: AI output field labels parsed from the model answer
  // 제목·공유·조사한 곳은 따로도, 이어 붙여서도 봅니다(값을 구획에 나눠 적어 비켜 가지 못하게).
  // 걸리면 무엇으로 보였는지(sensitiveKind)와 어느 부분인지(sensitiveHint: 값은 앞뒤 몇 글자만)를 함께 돌려줍니다.
  const found = explainSensitive(title) || explainSensitive(share) || explainSensitive(sources) || explainSensitive(`${title}\n${share}\n${sources}`);
  const sensitiveKind = found?.kind || '';
  const sensitive = !!found;
  return {
    title,
    share,
    sources,
    memo: withoutActivity(get('메모') || raw), // hangul-ok: AI output field labels parsed from the model answer
    formatOk,
    sensitive,
    sensitiveKind,
    sensitiveHint: found?.hint || '',
    needsReview: !formatOk || sensitive,
  };
}

export function shortTitle(text) {
  const first = String(text || '').replace(/@\S+\s*/g, '').split('\n')[0].trim();
  const sentence = first.split(/(?<=[.?!。？])\s/)[0];
  return sentence.length > 48 ? sentence.slice(0, 46).replace(/\s+\S*$/, '') + '…' : sentence;
}
