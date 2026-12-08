// 결정 내보내기: 방의 판정 기록(질문, AI 답 요약, 판정 결과·메모, 판정한 사람·시각)을 Markdown 으로 만듭니다.
import { outcomeLabel, DECISION_KIND } from './format.js';
import { readQuoteOriginals } from '../../electron/quoteOriginals.mjs';
import { QUOTE_MAX } from '../../electron/quotes.mjs';
import { activityPlainText } from '../../core/activityRequest.mjs';
import { roomKind } from '../../core/roomTerms.mjs';
import { t as tNow } from '../../core/i18n/index.mjs';
import { shownName } from '../../core/displayNames.mjs';
const pad = (n) => String(n).padStart(2, '0');
export function stamp(iso) {
  const d = new Date(iso);
  if (!iso || Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
// 제목 줄에 들어가는 글: 줄바꿈과 제목 기호를 없앱니다.
const heading = (text) => String(text || '').replace(/\s+/g, ' ').replace(/^#+\s*/, '').trim();
// 본문을 인용문으로 넣습니다(안의 제목 기호·구분선이 문서 구조를 바꾸지 않게).
// 질문·답 본문의 투표·사다리 블록은 JSON 대신 "[투표 제안]"으로 적습니다(core/activityRequest.mjs).
const quote = (text) => activityPlainText(String(text || '')).trim().split('\n').map((l) => `> ${l}`.trimEnd()).join('\n');

export function needsDecisionBasis({ question, answer }, basis) {
  if (basis?.outdated) return true;
  if (!question || question.deleted || question.locked) return false;
  const revision = Number.isSafeInteger(basis?.rev) ? basis.rev : answer?.questionRev;
  if (Number.isSafeInteger(question.bodyRev) && Number.isSafeInteger(revision)) return question.bodyRev !== revision;
  return !!question.editedAt || question.bodyRev > 0 || (!!basis?.preview && basis.preview !== question.body);
}

// 수정된 질문만 기존 메시지 읽기 권한으로 조회합니다. 원문이 삭제됐거나 보이지 않으면
// 판정 기록만 볼 수 있는 사람에게 당시 미리보기를 추가로 제공하지 않습니다.
export async function readDecisionBases(request, roomId, decisions) {
  const changed = decisions.filter(d => needsDecisionBasis(d) && Number.isSafeInteger(d.requestId));
  const result = new Map();
  for (let i = 0; i < changed.length; i += QUOTE_MAX) {
    const batch = changed.slice(i, i + QUOTE_MAX);
    const messages = await readQuoteOriginals(request, roomId, batch.map(d => d.requestId));
    for (const d of batch) {
      const m = messages.get(d.requestId);
      if (m?.kind !== 'decision_request' || m.locked || m.deleted || m.targetUserId !== d.decidedBy || m.meta?.questionId !== d.question.id) continue;
      result.set(d.requestId, { rev: m.meta.questionRev, preview: m.meta.questionBasis });
    }
  }
  return result;
}

/**
 * @param {{ room: {title: string, description?: string}, exportedAt?: string, decisions: Array }} data 서버의 /decisions/export 응답
 * @returns {string} Markdown
 */
export function decisionsMarkdown(data, bases = new Map(), room = null) {
  const list = data?.decisions || [];
  const out = [tNow('misc.export.heading', { title: heading(data?.room?.title) || tNow('chat.desk.unnamed', { kind: roomKind(room) }) }), '']; // room: 이름이 없을 때 "이름 없는 채널" 같은 대체 이름의 방 종류(core/roomTerms.mjs)
  if (data?.room?.description) out.push(heading(data.room.description), '');
  out.push(tNow('misc.export.exportedAt', { at: stamp(data?.exportedAt || new Date().toISOString()) }), tNow('misc.export.count', { n: list.length }), '');
  if (!list.length) out.push(tNow('misc.export.none'), '');
  list.forEach((d, i) => {
    const label = outcomeLabel(d.decisionKind, d.outcome, d.choice);
    out.push(`## ${i + 1}. ${heading(d.title) || tNow('misc.export.noTitle')}`, '');
    out.push(tNow('misc.export.outcome', { label, kind: DECISION_KIND[d.decisionKind] || DECISION_KIND.tech }));
    out.push(tNow('misc.export.by', { name: shownName(d.decidedByName || '', tNow), at: stamp(d.createdAt) }));
    if (d.dueAt) out.push(tNow('misc.export.due', { at: stamp(d.dueAt) }));
    out.push(tNow('misc.export.note', { note: d.note ? heading(d.note) : tNow('misc.export.noNote') }), '');
    const basis = bases.get(d.requestId);
    const changed = needsDecisionBasis(d, basis);
    if (changed) {
      if (basis?.preview) out.push(tNow('misc.export.basisPreview'), '', quote(basis.preview), '');
      else out.push(tNow('misc.export.basisQuestion'), '', tNow('misc.export.basisMissing'), '');
      out.push(tNow('misc.export.nowQuestion'), '');
    } else out.push(tNow('misc.export.question'), '');
    if (d.question && !d.question.locked) {
      const at = changed && d.question.editedAt ? tNow('misc.export.edited', { at: stamp(d.question.editedAt) }) : stamp(d.question.createdAt);
      out.push(`${d.question.authorIsAi ? tNow('misc.bot.of', { name: d.question.authorName }) : d.question.authorName} · ${at}`, '', quote(d.question.body), '');
    } else out.push(tNow('misc.export.questionMissing'), '');
    if (d.answerChanged && d.answer) {
      out.push(tNow('misc.export.answerAt'), '', d.approvedAnswerText ? quote(d.approvedAnswerText) : tNow('misc.export.answerMissing'), '');
      out.push(tNow('misc.export.answerNow'), '');
    } else out.push(tNow('misc.export.answer'), '');
    if (d.answer && !d.answer.locked) {
      const at = d.answerChanged ? d.answer.editedAt : d.answer.createdAt;
      out.push(`${d.answer.authorIsAi ? tNow('misc.bot.of', { name: d.answer.authorName }) : d.answer.authorName} · ${stamp(at)}`, '', quote(d.answer.body), '');
      if (d.answer.sources) out.push(tNow('misc.export.sources', { sources: heading(d.answer.sources) }), '');
    } else out.push(d.answer ? tNow('misc.export.answerGone') : tNow('misc.export.answerDeleted'), '');
  });
  return `${out.join('\n').replace(/\n{3,}/g, '\n\n').trimEnd()}\n`;
}

// 저장할 파일 이름: "방이름-판정기록-2026-11-11.md" (파일 이름에 못 쓰는 글자는 뺌). 이름이 없으면 방 종류의 대체 이름(room, core/roomTerms.mjs)
export function exportFileName(roomTitle, at = new Date(), room = null) {
  const name = String(roomTitle || tNow('chat.desk.unnamed', { kind: roomKind(room) })).replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || tNow('chat.desk.unnamed', { kind: roomKind(room) });
  return `${name}-${tNow('misc.export.file')}-${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}.md`;
}
