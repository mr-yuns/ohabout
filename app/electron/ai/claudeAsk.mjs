// Claude 도구 요청(canUseTool 의 이름·입력) → 승인 화면에 보일 칸과 글(순수 함수). 칸의 모양은 core/askParts.mjs.
// 아는 칸만 사람 말로 옮기고, 그 밖의 칸은 sealAsk 가 "이름: 값" 줄로 모두 붙여요.
import { askText, at, editRows, endsChange, foldBlanks, rowsText, sealAsk, valueText } from '../../core/askParts.mjs';
import { actName, browserAct, browserTool, keysText, openHost } from '../../core/browserUse.mjs';
import { t } from '../../core/i18n/index.mjs';

const text = (v) => typeof v === 'string';
const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

function bash(input) {
  const said = ['command'];
  const trust = [];
  const run = {};
  if (input.run_in_background === true) { run.background = true; trust.push('run_in_background'); }
  if (typeof input.timeout === 'number' && input.timeout > 0 && Number.isFinite(input.timeout)) { run.timeout = input.timeout; trust.push('timeout'); }
  if (input.dangerouslyDisableSandbox === true) { run.unsandboxed = true; trust.push('dangerouslyDisableSandbox'); }
  // false 는 "켜지 않음"이라 평소와 같아요(보일 까닭이 없음)
  for (const k of ['run_in_background', 'dangerouslyDisableSandbox']) if (input[k] === false) trust.push(k);
  const parts = { command: input.command, ...(Object.keys(run).length ? { run } : {}) };
  if (text(input.description) && input.description.trim()) { said.push('description'); parts.why = input.description.trim(); }
  return { parts, said, trust };
}
const edit = (e) => ({ diff: rowsText(editRows(e.old_string, e.new_string)), ...(e.replace_all === true ? { all: true } : {}), ...(endsChange(e.old_string, e.new_string) ? { say: 'ends' } : {}) });
const EDIT_KEYS = ['old_string', 'new_string'];
const editTrust = (e, ...path) => [...EDIT_KEYS.filter((k) => text(e[k])).map((k) => at(...path, k)), ...(typeof e.replace_all === 'boolean' ? [at(...path, 'replace_all')] : [])];

function multi(input) {
  // 이어진 수정 가운데 "모두 바꾸기"가 같은 것끼리 한 파일 칸으로(섞여 있으면 칸을 나눠 머리에 알려요)
  const files = [];
  for (const e of input.edits.map(edit)) {
    const last = files.at(-1);
    if (last && !!last.all === !!e.all) { last.diff += `\n@@\n${e.diff}`; if (e.say) last.say = e.say; } else files.push({ path: input.file_path, change: 'edit', ...e });
  }
  return { parts: { files }, said: ['file_path'], trust: input.edits.flatMap((e, i) => editTrust(e, 'edits', i)) };
}

// 브라우저 도구(Claude in Chrome): 하는 일은 카드의 물음이 말하고(core/browserUse.mjs), 앞면에는 사람이 볼 것(주소·넣을 글자·찾을 말·스크립트·올릴 파일)만 줄로.
// 좌표·탭 번호처럼 기계가 쓰는 값은 모양까지 맞을 때만 앞면에서 [자세히]로 옮겨요(parts.about, 받은 이름 그대로). 모르는 칸과 뜻을 모르는 도구·동작의 값은 모두 앞면의 줄로 남아요.
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const flag = (v) => typeof v === 'boolean';
const spot = (v) => Array.isArray(v) && v.length <= 4 && v.every(num);
const ref = (v) => num(v) || (text(v) && /^[\w.:#-]{1,100}$/.test(v));
const word = (v) => text(v) && /^[a-z_]{1,20}$/.test(v);
const LOOKS = new Set(['showClickIndicators', 'showDragPaths', 'showActionLabels', 'showProgressBar', 'showWatermark', 'quality']); // 화면 녹화의 꾸밈(누른 자리 표시·화질 등)
const looks = (v) => isObj(v) && Object.entries(v).every(([k, x]) => LOOKS.has(k) && (flag(x) || num(x)));
const PLUMBING = { coordinate: spot, start_coordinate: spot, region: spot, tabId: ref, ref, ref_id: ref, imageId: ref, deviceId: ref, duration: num, scale: num, depth: num, max_chars: num, limit: num, width: num, height: num, scroll_amount: num,
  scroll_direction: word, filter: word, createIfEmpty: flag, clear: flag, onlyErrors: flag, newTab: flag, download: (v) => v === false, save_to_disk: flag, options: looks };
// 이 동작이 무엇을 하는지 에이전트가 적은 말. Claude Code 가 클릭·입력·누를 키·칸 채우기(여러 동작의 안쪽도)에 적게 해요. 명령의 설명(description)과 같은 자리(parts.why)에 보여요
const SAID = 'action_summary';
const lines = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => text(x) && x);
/** 도구 하나 → { act, why: 에이전트가 적은 설명, fields: [[받은 이름, 값, 이름표?]], trust: 줄로 붙이지 않을 칸, about: [자세히]에 둘 칸 } */
function browseRows(name, input) {
  const act = browserAct(name, input);
  const fields = [];
  const trust = act === 'use' ? [] : Object.keys(input).filter((k) => Object.hasOwn(PLUMBING, k) && PLUMBING[k](input[k]) && !(name === 'gif_creator' && k === 'coordinate')); // 녹화 도구에는 없는 칸이라 뜻을 몰라요
  if (act === 'use' && name !== 'computer') fields.push(['tool_name', name, 'tool']); // 모르는 새 도구: 뜻을 지어내지 않고 받은 이름을 보여요
  const reworded = new Set(['actions']); // 앞면에 줄이거나 사람 말로 바꿔 보인 칸은 받은 그대로도 [자세히]에
  const row = (k, tag, say = (x) => x) => { if (text(input[k])) { const shown = say(input[k]); fields.push([k, shown, tag]); trust.push(k); if (shown !== input[k]) reworded.add(k); } };
  if (name === 'computer') {
    if (act !== 'use') trust.push('action'); else row('action', 'action');
    if (act === 'type') row('text', 'stdin'); else row('text', 'keys', keysText);
    // 같은 키를 여러 번: "Tab × 50". 키가 아닌 동작이나 뜻밖의 모양이면 받은 이름 그대로 앞면의 줄로
    if (act === 'keys' && fields.length && Number.isSafeInteger(input.repeat) && input.repeat > 0) { if (input.repeat > 1) fields[0][1] += ` × ${input.repeat}`; trust.push('repeat'); }
    row('modifiers', 'keys', keysText);
  }
  if (act === 'back' || act === 'forward') trust.push('url');
  if (name === 'navigate' && flag(input.force)) { if (input.force) { if (act === 'open') row('url'); fields.push(['force', t('ai.permit.say.leaving'), 'leaving']); } trust.push('force'); } // 저장하지 않은 내용을 버리고 떠나요. false 는 평소와 같음
  if (name === 'form_input') { if (flag(input.value)) reworded.add('value'); if (flag(input.value) || typeof input.value === 'number') { fields.push(['value', flag(input.value) ? t(`ai.permit.say.${input.value ? 'on' : 'off'}`) : String(input.value), 'value']); trust.push('value'); } else row('value', 'value'); }
  if (name === 'javascript_tool') { if (input.action === 'javascript_exec') trust.push('action'); row('text', 'script'); }
  if (name === 'gif_creator') { if (act !== 'record' || input.action === 'start_recording') trust.push('action'); else row('action', 'action'); if (act === 'recordSave') trust.push('download'); else if (input.download === true) { fields.push(['download', t('ai.permit.say.download'), 'download']); trust.push('download'); } }
  if (name === 'read_console_messages') row('pattern', 'query');
  if (name === 'read_network_requests') row('urlPattern', 'query');
  if (name === 'shortcuts_execute') { row('command', 'shortcut'); row('shortcutId', 'shortcut'); }
  if (name === 'file_upload' && lines(input.paths)) { fields.push(['paths', input.paths.join('\n'), 'files']); trust.push('paths'); }
  if (['upload_image', 'gif_creator'].includes(name)) row('filename', 'files');
  if (name === 'browser_batch' && Array.isArray(input.actions) && input.actions.length && input.actions.every((x) => isObj(x) && text(x.name) && isObj(x.input) && Object.keys(x).length === 2)) {
    fields.push(['actions', input.actions.map((x, i) => `${i + 1}. ${stepLine(browserTool(x.name) || x.name, x.input)}`).join('\n'), 'steps']);
    trust.push('actions');
  }
  const why = text(input[SAID]) ? input[SAID].trim() : '';
  if (text(input[SAID])) trust.push(SAID);
  const front = new Set([SAID, ...fields.map(([k]) => k)]);
  const about = trust.filter((k) => reworded.has(k) || !front.has(k)).map((k) => [k, valueText(input[k])]);
  return { act, why, fields, trust, about };
}
/**
 * 여러 동작 가운데 하나: "글자 입력: hello", 에이전트가 적은 설명은 다음 줄에 "   에이전트 설명: 검색어를 넣음". 그 도구를 혼자 물을 때 앞면에 보일 값이 모두 들어가요.
 * 값과 설명 안의 줄바꿈은 그보다 더 들여 써요: 한 칸(세 자리) 들여 쓴 줄은 앱만 만들어서, 값이 다음 동작이나 설명의 줄을 흉내 내지 못해요. 긴 빈칸으로 줄을 밀어내지도 못하게 줄여 적어요
 */
function stepLine(name, input) {
  const { act, why, fields, trust } = browseRows(name, input);
  const { parts } = sealAsk({ fields }, input, { trust });
  const label = actName(act, { host: act === 'open' ? openHost(input.url) : '' }) || `${t('agents.look.browser')} (${name})`;
  const said = (parts.fields || []).filter(([k, v]) => !(act === 'open' && k === 'url' && label.endsWith(v))).map(([k, v, tag]) => (tag || k === 'url' || k === 'query' ? v : `${k}: ${v}`));
  return [[label, said.join(' · ')].filter(Boolean).join(': '), ...(why ? [`${t('ai.permit.field.said')}: ${why}`] : [])].map((x) => foldBlanks(x).replace(/\r?\n/g, '\n      ')).join('\n   ');
}

/** site: 어느 사이트의 일인지(claude.mjs 가 Claude Code 에게 받은 것, 모르면 '') → { parts, detail } */
export function claudeAsk(tool, given, { site = '' } = {}) {
  const input = isObj(given) ? given : { input: given };
  const path = text(input.file_path) && input.file_path ? input.file_path : '';
  const known = tool === 'Bash' && text(input.command) ? bash(input)
    : tool === 'Write' && path && text(input.content) ? { parts: { files: [{ path, change: 'write', text: input.content }] }, said: ['file_path', 'content'] }
      : tool === 'Edit' && path && EDIT_KEYS.every((k) => text(input[k])) ? { parts: { files: [{ path, change: 'edit', ...edit(input) }] }, said: ['file_path'], trust: editTrust(input) }
        : tool === 'MultiEdit' && path && Array.isArray(input.edits) && input.edits.length && input.edits.every((e) => isObj(e) && EDIT_KEYS.every((k) => text(e[k]))) ? multi(input)
          // 셀에 넣을 글은 아래 줄에 보여요. 비우는 것도 뜻이 있어 "(비어 있음)"으로, 글도 지우기도 아니면 "바뀔 내용은 알려 주지 않았어요"
          : tool === 'NotebookEdit' && text(input.notebook_path) && input.notebook_path ? { parts: { files: [{ path: input.notebook_path, change: 'edit', ...(input.new_source !== undefined || input.edit_mode === 'delete' ? { told: true } : {}) }] }, said: ['notebook_path'], empties: (path) => path === 'new_source' } : null;
  if (!known) {
    const name = browserTool(tool);
    const browse = name && browseRows(name, input);
    const to = browse && browse.act === 'open' ? openHost(input.url) : site;
    const where = to === site.replace(/:80$/, '') ? site : to; // 물음과 [항상 승인]의 범위가 같은 이름이 되게, 같은 사이트면 Claude Code 가 준 글로
    const { parts } = browse ? sealAsk({ ask: 'browse', act: browse.act, ...(where ? { site: where } : {}), ...(browse.why ? { why: browse.why } : {}), fields: browse.fields, ...(browse.about.length ? { about: browse.about } : {}) }, input, { trust: browse.trust, empties: () => true }) : sealAsk({}, input, { empties: () => true });
    // 첫 줄은 도구 이름(옛 폰의 카드는 첫 줄만 보여요). 글에는 받은 입력을 그대로
    return { parts, detail: Object.keys(input).length ? [String(tool || ''), JSON.stringify(input, null, 2)].filter(Boolean).join('\n\n') : '' };
  }
  const { parts, rest } = sealAsk(known.parts, input, { said: known.said, trust: known.trust || [], ...(known.empties ? { empties: known.empties } : {}) });
  // 글에는 실행 조건도 받은 이름 그대로 적어요
  const run = tool === 'Bash' ? Object.fromEntries(['timeout', 'run_in_background', 'dangerouslyDisableSandbox'].filter((k) => input[k] !== undefined).map((k) => [k, input[k]])) : {};
  return { parts, detail: askText(parts, { ...run, ...rest }) };
}
