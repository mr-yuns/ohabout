// 승인 요청에서 화면에 보일 것(칸 parts 와 글 detail)을 만들어요(순수 함수). main.mjs askApproval 이 카드에 싣고, 폰에는 remoteAi.mjs 가 같은 것을 넘겨요.
// 칸은 실행부가 준 것(codex.mjs·acp.mjs)이거나 Claude 도구 입력을 나눈 것(ai/claudeAsk.mjs)이에요. 둘 다 없는 요청(계획·봇 확인·답변 공유)은 받은 글 전체를 그대로 보여요.
import { t } from '../core/i18n/index.mjs';
import { askSize, clipAsk, hasUnseen, showUnseen } from '../core/askParts.mjs';
import { askLine } from '../core/browserUse.mjs';
import { claudeAsk } from './ai/claudeAsk.mjs';

export const DETAIL_LIMIT = 20000; // 이보다 긴 요청은 승인할 수 없어요(보기만)

const EDITS = ['Write', 'Edit', 'MultiEdit'];
const lineCount = (rows, mark) => rows.split('\n').filter((l) => l.startsWith(mark)).length;

/** 무엇을 하려는지 한 문장(칸을 모르는 옛 폰·알림이 써요) */
function summaryOf(req, parts) {
  const input = req.input || {};
  const name = typeof input.file_path === 'string' ? input.file_path.split('/').pop() : '';
  const f = parts?.files?.[0];
  if (req.tool === 'Write' && name && input.content === '') return t('main.app.writeEmpty', { name });
  if (req.tool === 'Write' && name) return t('main.app.writeFile', { name, lines: String(input.content ?? '').split('\n').length });
  if (req.tool === 'MultiEdit' && name && Array.isArray(input.edits)) return t('main.app.editFileCount', { name, count: input.edits.length });
  if (req.tool === 'Edit' && name && f) {
    const [removed, added] = [lineCount(f.diff, '-'), lineCount(f.diff, '+')];
    return removed && added ? t('main.app.editReplaceLines', { name, removed, added }) : added ? t('main.app.editAddLines', { name, added }) : removed ? t('main.app.editRemoveLines', { name, removed }) : t('main.app.editNoLines', { name });
  }
  if (req.tool === 'Bash') {
    // 에이전트가 쓴 설명은 명령이 짧을 때만(12줄 넘는 명령은 설명으로 가려질 수 있어 고정 글), 에이전트가 쓴 글이라고 밝혀요.
    const said = typeof input.description === 'string' ? showUnseen(input.description).trim().replace(/\s+/g, ' ').slice(0, 80) : '';
    return said && String(input.command ?? '').split('\n').length <= 12 ? t('main.app.agentsDescription', { said }) : t('main.app.runsCommandBelowMac');
  }
  return parts?.ask === 'browse' ? askLine(parts) : '';
}
const mapText = (v, f) => (typeof v === 'string' ? f(v) : Array.isArray(v) ? v.map((x) => mapText(x, f)) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, mapText(x, f)])) : v);

/**
 * → { full, shown } full: 내용 전체 글, shown: 카드에 실을 칸 { detail, parts?, truncated, lines, headLines, summary, diff, blank?, unseen? }
 * 보이지 않는 글자(방향 바꾸기·폭 없는 글자)는 지우지 않고 ⟨U+…⟩ 로 바꿔 실어요(unseen: 그런 글자가 있었음).
 */
export function askShown(req, { limit = DETAIL_LIMIT } = {}) {
  const made = req.detail === undefined || req.detail === null ? claudeAsk(req.tool, req.input, { site: req.site }) : null;
  const given = made ? made.parts : req.parts && typeof req.parts === 'object' ? req.parts : null;
  const raw = made ? made.detail : String(req.detail);
  const full = showUnseen(raw);
  const parts = given && mapText(given, showUnseen);
  const truncated = full.length > limit || (!!parts && askSize(parts) > limit);
  const unseen = [raw, given, req.reason, req.tool].some(hasUnseen);
  return { full, shown: {
    detail: full.slice(0, limit), ...(parts ? { parts: truncated ? clipAsk(parts, limit) : parts } : {}), truncated, lines: full.split('\n').length,
    headLines: made && EDITS.includes(req.tool) && parts.files?.length ? 2 : 0, summary: summaryOf(req, given),
    diff: made ? ['Edit', 'MultiEdit'].includes(req.tool) && !!parts.files?.length : req.diff === true, ...(given?.blank ? { blank: true } : {}), ...(unseen ? { unseen: true } : {}),
  } };
}
