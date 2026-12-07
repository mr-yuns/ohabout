// 에이전트 대화에서 그 작업의 도구가 실제로 다룬 이 Mac 파일(읽은 파일·고친 파일·본 이미지·만든 이미지·ACP 의 자리)의 전체 경로를 모읍니다(순수 함수).
// 작업 폴더 밖의 파일은 이 목록에 있을 때만 눌러서 엽니다(메인 프로세스 electron/touchedFiles.mjs 가 다시 판정하고, 화면은 링크를 보일지만 정함).
// 다른 사람의 글(채널 메시지)에 적힌 경로는 여기 들어가지 않습니다(조각은 내 에이전트가 만든 것만).

const ok = (p) => typeof p === 'string' && p.startsWith('/') && p.length <= 2000 && !/[\u0000-\u001f]/.test(p);

/** 조각 목록 → 다룬 파일 경로(중복 없음) */
export function touchedPaths(parts) {
  const out = new Set();
  for (const p of parts || []) {
    if (!p || (p.kind !== 'tool' && p.kind !== 'diff')) continue;
    if (ok(p.path)) out.add(p.path);
  }
  return [...out];
}

/** 기록 줄 목록(내 에이전트 기록: parts·changed) → 다룬 파일 경로 */
export function entriesTouched(entries) {
  const out = new Set();
  for (const e of entries || []) {
    if (!e || typeof e !== 'object') continue;
    for (const p of touchedPaths([...(Array.isArray(e.parts) ? e.parts : []), ...(Array.isArray(e.changed) ? e.changed : [])])) out.add(p);
  }
  return [...out];
}
