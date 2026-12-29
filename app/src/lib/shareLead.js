// 채널에 공유할 때 "앞부분만" 올릴 글: 에이전트 답의 첫머리(결론·요약이 오는 자리)를 문단 단위로 잘라요.
// 글을 새로 짓지 않고 답에 있는 글만 그대로 씁니다(올리기 전에 공유 상자에서 고칠 수 있음).

const MIN_FULL = 800; // 이보다 짧은 답은 나눌 것이 없어요
const LEAD_MAX = 1200; // 앞부분의 길이 한도(문단 경계에서 끊음)
const heading = (block) => /^#{1,6}\s/.test(block);

/**
 * 빈 줄로 나뉜 문단 목록. 제목 줄은 바로 아래 본문과 붙어 있어도 따로 한 문단으로 떼어요(`## 요약\n본문` 이 통째로 제목이 되지 않게).
 * 코드 블록(``` ~~~) 안의 빈 줄·# 줄에서는 나누지 않아요. end: 그 문단이 끝나는 글 속 위치(앞부분을 원문 그대로 잘라 내는 데 씀).
 */
function blocks(text) {
  const out = [];
  let start = -1;
  let end = 0;
  let pos = 0;
  let fence = false;
  const close = () => { if (start >= 0) out.push({ text: text.slice(start, end), end }); start = -1; };
  for (const line of text.split('\n')) {
    const lineEnd = pos + line.length;
    if (/^\s*(```|~~~)/.test(line)) fence = !fence;
    if (!fence && !line.trim()) close();
    else if (!fence && heading(line)) { close(); out.push({ text: line, end: lineEnd }); }
    else { if (start < 0) start = pos; end = lineEnd; }
    pos = lineEnd + 1;
  }
  close();
  return out;
}

/**
 * 답의 앞부분: 첫 제목 아래의 한 구역(제목 없이 시작하면 첫 제목 앞까지), 길면 LEAD_MAX 를 넘기 전 문단까지.
 * 답이 짧거나 앞부분이 전체와 별 차이가 없으면 ''(고를 것이 없음).
 * @param {string} text
 * @returns {string}
 */
export function shareLead(text) {
  const full = String(text || '').trim();
  if (full.length < MIN_FULL) return '';
  let end = 0; // 앞부분이 끝나는 위치(문단 사이의 빈 줄·줄바꿈은 답에 있던 그대로 둠)
  let body = false; // 제목이 아닌 문단을 하나라도 넣었는지
  for (const block of blocks(full)) {
    if (heading(block.text) && body) break;
    if (body && block.end > LEAD_MAX) break;
    end = block.end;
    if (!heading(block.text)) body = true;
  }
  let lead = full.slice(0, end);
  // 첫 문단 하나가 한도를 넘으면 줄 경계에서 끊어요(코드 블록은 끊지 않고 통째로 둠).
  if (lead.length > LEAD_MAX && !/^[^\S\n\r\u2028\u2029]*(```|~~~)/m.test(lead)) {
    const cut = lead.lastIndexOf('\n', LEAD_MAX);
    lead = `${lead.slice(0, cut > LEAD_MAX / 2 ? cut : LEAD_MAX).trimEnd()}…`;
  }
  return lead && lead.length <= full.length * 0.7 ? lead : '';
}
