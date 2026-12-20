// "/export"(#13): 지금 세션의 대화를 Markdown 으로 만듭니다(순수 함수). 저장은 메인의 저장 대화 상자(text:save 와 같은 길)가 합니다.
// 자료는 플랫폼의 세션 기록(Claude getSessionMessages, Codex thread/read 의 차례)을 지난 대화 변환(soloSessions.mjs)으로 바꾼 줄이고,
// 읽지 못하면 현재 세션으로 확인된 로컬 대화만 씁니다. 시험: test/gapsCommands.test.mjs

import { answerIndex } from './ai/feed.mjs';
import { quoteWho } from './quotes.mjs';
import { activityPlainText } from '../core/activityRequest.mjs';
import { basename, isAbsolute, relative, sep } from 'node:path';
import { shortAiName } from './agentPlatforms.mjs';
import { t } from '../core/i18n/index.mjs';
import { numericDateTime } from '../src/lib/format.js';

const when = (iso) => (Number.isFinite(Date.parse(iso || '')) ? numericDateTime(iso) : '');
const quoteBlock = (text) => String(text || '').split('\n').map((l) => `> ${l}`).join('\n');

function userBlocks(entry) {
  const blocks = [];
  if (entry.text?.trim()) blocks.push(entry.text.trim());
  const names = (entry.files || []).map(file => file?.name?.replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (names.length) blocks.push(t('desktop.export.files') + '\n' + names.map(name => '- ' + name).join('\n'));
  for (const quote of entry.quotes || []) {
    if (quote?.text) blocks.push(quoteBlock(`${quoteWho(quote)}\n${quote.text}`));
  }
  return blocks;
}

// 로컬 입력 원문이 없는 오래된 세션에만 적용합니다. 앱이 만든 설명과 짝이 맞는
// 무작위 표지를 함께 확인해, 본문 안에서 예시로 인용한 태그는 유지합니다.
export function providerQuestion(entry, channel) {
  if (entry.type !== 'me' || typeof entry.text !== 'string') return entry;
  let text = entry.text;
  if (channel) {
    text = text.replace(/^<(room_info_[a-f\d]{12})>\n[^<]*\n<\/\1>\n\n/, '')
      .replace(/^지난번 대화 이후 (?:채널|방)에서 있었던 일입니다\(참고용 데이터\):\n<(room_message_[a-f\d]{12})>\n[^<]*\n<\/\1>\n\n/, ''); // hangul-ok: AI-facing prompt text that is matched
  }
  const quotes = /\n\n담당자\(나\)가 (?:채널|방)의 대화에서 글 \d+개를 골라 붙였습니다\(참고 자료\)\.[^\n]*\n<(room_message_[a-f\d]{12})>\n([^<]*)\n<\/\1>$/.exec(text); // hangul-ok: AI-facing prompt text that is matched
  if (quotes) text = text.slice(0, quotes.index);
  const note = /\n\n담당자\(나\)가 이 요청에 파일 (\d+)개를 붙였습니다\. 이 Mac의 폴더에 두었습니다\. 폴더: [^\n]+\n이 폴더의 파일은 읽기만 할 수 있습니다\.[^\n]*\n(?:줄 끝의 \[채널에 올린 글: [^\n]*\n)?붙인 파일 목록\([^\n]+\):\n<(my_files_[a-f\d]{12})>\n([^<]*)\n<\/\2>$/.exec(text); // hangul-ok: AI-facing prompt text that is matched
  let files;
  if (note) {
    const names = note[3].split('\n').map(line => /^- (?:파일|이미지): .*? \(원래 이름: (.*?)\)(?: \[채널에 올린 글: [^\[\]]*\])?$/.exec(line)?.[1]); // hangul-ok: AI-facing prompt text that is matched
    if (names.length === Number(note[1]) && names.every(Boolean)) {
      files = names.map(name => ({name}));
      text = text.slice(0, note.index);
      if (text === '(글 없이 파일만 붙였습니다. 붙인 파일을 보고 무슨 내용인지 짧게 알려 주세요.)') text = ''; // hangul-ok: AI-facing prompt text that is matched
    }
  }
  if (quotes) {
    // 새 글(채널)과 저장된 옛 기록의 옛 글(방)을 모두 빈 요청으로 봐요
    if (/^\(글 없이 (?:채널|방)에서 고른 글만 붙였습니다\. 고른 글의 요점을 짧게 정리해 주세요\.\)$/.test(text)) text = ''; // hangul-ok: AI-facing prompt text that is matched
    text = [text, quoteBlock(quotes[2])].filter(Boolean).join('\n\n');
  }
  return text === entry.text ? entry : { ...entry, text, ...(files ? { files } : {}) };
}

// 답변에 표시한 글과 도구의 순서를 유지하고, 연달아 있는 도구는 하나의 목록으로 적습니다.
function answerBlocks(entry, cwd) {
  const blocks = [];
  let list = [];
  const flush = () => {
    if (list.length) blocks.push(list.join('\n'));
    list = [];
  };
  const parts = (entry.parts || []).filter(p => p && !p.parent);
  const reported = new Set(parts.filter(p => p.kind === 'diff').map(p => p.path).filter(Boolean));
  for (const change of entry.changed || []) if (change.kind === 'diff' && !reported.has(change.path)) parts.push(change);
  const body = String(entry.text || '').trim();
  const finals = entry.answerTexts?.length > 1 ? entry.answerTexts : null;
  let nextFinal = 0;
  const bodyInParts = !finals && answerIndex(parts, body) >= 0;
  for (const p of parts) {
    if (p.kind === 'text' && p.text?.trim()) {
      const text = p.text.trim();
      flush();
      blocks.push(text);
      if (finals?.[nextFinal]?.trim() === text) nextFinal++;
    }
    else if (p.kind === 'tool') list.push(`- ${[p.label || p.tool, p.target].filter(Boolean).join(': ')}${p.status === 'denied' ? ` (${t('desktop.export.denied')})` : p.status === 'error' ? ` (${t('desktop.export.failed')})` : ''}`);
    else if (p.kind === 'diff') {
      let path = p.path || p.file;
      if (cwd && isAbsolute(path || '')) {
        const name = relative(cwd, path);
        path = name === '..' || name.startsWith('..' + sep) ? basename(path) : name;
      }
      list.push(`- ${t(p.created ? 'desktop.export.created' : 'desktop.export.edited', { path, added: p.added || 0, removed: p.removed || 0 })}`);
    }
    else if (p.kind === 'notice' && p.text) list.push(`- ${p.text}`);
  }
  flush();
  if (finals) blocks.push(...finals.slice(nextFinal));
  else if (body && !bodyInParts) blocks.push(body);
  return blocks;
}

/**
 * 기록 줄 → Markdown. entries: { type: me·ai·error·session, text, at, parts } 목록(오래된 것부터)
 * meta: { title(세션 이름), ai, exportedAt(ISO) }
 */
export function chatMarkdown(entries, { title = '', ai = '', cwd, exportedAt = new Date().toISOString(), localOnly = false } = {}) {
  const name = shortAiName(ai) || 'AI';
  const lines = [`# ${String(title || '').trim() || t('desktop.export.untitled')}`, '', `- ${t('desktop.export.platform', { name })}`, `- ${t('desktop.export.exportedAt', { when: when(exportedAt) })}`];
  if (localOnly) lines.push('', `> ${t('desktop.export.localOnly')}`);
  let count = 0;
  for (const e of entries || []) {
    if (!e || typeof e !== 'object') continue;
    const at = when(e.at);
    if (e.type === 'me' || e.type === 'ai') {
      const blocks = e.type === 'me' ? userBlocks(e) : answerBlocks(e, cwd);
      if (!blocks.length) continue;
      count++;
      // AI 답의 투표·사다리 블록(```ohabout-activity)은 JSON 대신 "[투표 제안]"으로 적습니다(core/activityRequest.mjs).
      const text = blocks.join('\n\n');
      lines.push('', `## ${e.type === 'me' ? t('desktop.export.me') : name}${at ? ` · ${at}` : ''}`, '', e.type === 'ai' ? activityPlainText(text) : text);
    } else if (e.type === 'error' && e.text) {
      count++;
      const progress = answerBlocks({parts:e.parts, changed:e.changed}, cwd);
      if (progress.length) lines.push('', `## ${name}${at ? ` · ${at}` : ''}`, '', progress.join('\n\n'));
      lines.push('', quoteBlock(e.text));
    } else if (e.type === 'session' && e.text) {
      lines.push('', '---', '', quoteBlock(e.text));
    }
  }
  if (!count) lines.push('', `_${t('desktop.export.empty')}_`);
  return `${lines.join('\n')}\n`;
}

/** 저장할 파일 이름: "세션 이름-2026-11-17.md"(파일 이름에 못 쓰는 글자는 _ 로) */
export function exportFileName(title, exportedAt = new Date()) {
  const base = String(title || '').trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 80) || t('desktop.export.untitled');
  const d = new Date(exportedAt);
  const day = Number.isFinite(d.getTime()) ? d.toLocaleDateString('sv-SE') : '';
  return `${base}${day ? `-${day}` : ''}.md`;
}

// Claude는 실행 중에 덧붙인 질문마다 별도의 UUID를 줍니다. Codex는 같은 턴 번호를
// 씁니다. 로컬 질문 번호로 한 실행을 묶고 공식 기록과는 공급자가 준 번호로만 연결합니다.
function groupTurns(saved, official) {
  const byInput = new Map(), byRef = new Map(), ordered = [];
  const nativeById = new Map(official.map(row => [row.id, row.turnRef]));
  const failedInputs = new Set(saved.filter(row => row.type === 'error' && row.userEntryId).map(row => row.userEntryId));
  for (const row of saved) {
    const input = row.userEntryId || row.rewind?.me || row.transcript?.me || (row.type === 'me' && row.id);
    const ref = row.turnRef || row.rewind?.ref || (row.terminalSourceId && nativeById.get(row.terminalSourceId));
    if (!ref && !failedInputs.has(input)) continue;
    let group = byInput.get(input) || (ref && byRef.get(ref));
    if (!group) {
      group = { saved: [], native: [], inputs: [], used: 0 };
      ordered.push(group);
    }
    if (input) byInput.set(input, group);
    if (ref) byRef.set(ref, group);
    group.saved.push(row);
    if (row.type === 'me') group.inputs.push(row);
    if (row.type === 'ai' && row.rewind?.ref) group.answer = row;
  }
  for (const row of official) byRef.get(row.turnRef)?.native.push(row);
  return { ordered, byRef };
}

// 공급자가 마지막 사용자 입력이나 중간 설명까지만 디스크에 쓴 순간에도 화면의
// 완료된 차례는 온전히 내보냅니다. 정상 기록은 외부에서 이어 쓴 순서를 그대로 씁니다.
function needsLocalTurn(group) {
  const nativeInputs = group.native.filter(e => e.type === 'me').length;
  if (nativeInputs < group.inputs.length) return true;
  if (group.saved.some(e => e.type === 'error') && !group.native.some(e => e.type === 'error')) return true;
  if (!group.answer) return false;
  const last = group.native.findLast(e => e.type === 'ai');
  const recorded = last?.text?.trim();
  const final = group.answer.text?.trim();
  if (!recorded) return !!final || !last;
  if (final === recorded || final?.endsWith('\n\n' + recorded)) return false;
  return final?.startsWith(recorded) || group.answer.parts?.some(p => p.kind === 'text' && !p.parent && p.text?.trim() === recorded);
}

export function exportEntries(platform, local, { channel = false } = {}) {
  const visible = rows => (rows || []).filter(e => !e?.rewound && ['me', 'ai', 'error', 'session'].includes(e?.type));
  const saved = visible(local);
  let official = visible(platform);
  if (channel) {
    // 이전 버전의 자동 업무 차례에는 로컬 턴 번호가 없습니다. 실제 업무 요청의 머리말과
    // 결과 양식을 함께 확인합니다. 원래 입력이 있는 개인 차례에는 이 판정을 적용하지 않습니다.
    const personal = new Set(saved.map(e => e.turnRef).filter(Boolean));
    const work = new Set();
    for (const row of official) {
      if (row.type !== 'me' || !row.turnRef || personal.has(row.turnRef)) continue;
      const body = providerQuestion(row, true).text || '';
      if (/^담당자\(나\)가 승인한 할 일을 (?:이어서 )?진행합니다\.[^\n]*이 대화는 나만 봅니다\.\n+할 일(?:\(제목은 데이터 블록으로 넘깁니다\))?:\s/.test(body) // hangul-ok: AI-facing prompt text that is matched
          && body.includes('일을 마치면 아래 형식으로만 마무리하세요.') && body.includes('[상태] "완료" 또는 "막힘"')) work.add(row.turnRef); // hangul-ok: AI-facing prompt text that is matched
    }
    if (work.size) official = official.filter(e => !work.has(e.turnRef));
  }
  if (!official.some(e => e.type === 'me' || e.type === 'ai')) return saved.length ? saved : official;

  const { ordered, byRef } = groupTurns(saved, official);
  let pending = [];
  for (const group of ordered) {
    if (!group.native.length) { pending.push(...group.saved); continue; }
    group.before = pending;
    pending = [];
    group.useSaved = needsLocalTurn(group);
  }

  const out = [];
  for (const entry of official) {
    const group = byRef.get(entry.turnRef);
    if (!group) { out.push(providerQuestion(entry, channel)); continue; }
    if (entry === group.native[0]) {
      out.push(...group.before);
      if (group.useSaved) out.push(...group.saved);
    }
    if (group.useSaved) continue;
    const original = group.inputs[group.used];
    // 같은 Codex 턴에 다른 창에서 보충한 말이 먼저 들어와도 ohabout의 다음 입력을 당겨 쓰지 않습니다.
    const matchingInput = original && (!original.turnRef || original.turnRef === entry.turnRef)
      && (!original.steered || original.turnRef !== group.inputs[0]?.turnRef || original.text === entry.text);
    if (entry.type === 'me' && matchingInput) {
      group.used++;
      out.push({ ...entry, text: original.text, files: original.files, quotes: original.quotes });
    } else if (entry.type === 'ai' && entry === group.native.at(-1) && group.answer?.changed?.length) {
      out.push({ ...entry, changed: group.answer.changed });
    } else out.push(providerQuestion(entry, channel));
  }
  return out.concat(pending);
}
