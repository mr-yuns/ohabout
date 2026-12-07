// MCP 서버의 입력 요청 폼(#19, MCP elicitation): 요청한 스키마를 화면의 작은 폼 칸으로, 화면의 답을 스키마에 맞는 값으로 바꾸는 순수 함수.
// - Claude: Options.onElicitation(ElicitationRequest: serverName·message·mode·requestedSchema) → ElicitResult { action, content }
// - Codex: mcpServer/elicitation/request(McpServerElicitationRequestParams.requestedSchema: McpElicitationSchema) → { action, content }
// 스키마(MCP 2025-11-25 ElicitRequestFormParams)는 맨 위가 object 이고 각 칸은 글·숫자·불리언·선택(enum·oneOf, 여러 개 고르기 포함)입니다.
// 모르는 칸이 하나라도 있으면 폼을 만들지 않습니다(부른 쪽이 거절). 시험: test/elicit.test.mjs
import { t } from '../../core/i18n/index.mjs';

export const FORM_FIELDS_MAX = 20;
const clip = (v, max) => String(v ?? '').replace(/[‪-‮⁦-⁩]/g, '').slice(0, max);

function options(spec) {
  if (Array.isArray(spec?.oneOf)) return spec.oneOf.filter((o) => typeof o?.const === 'string').slice(0, 50).map((o) => ({ value: o.const, label: clip(o.title || o.const, 200) }));
  if (Array.isArray(spec?.anyOf)) return spec.anyOf.filter((o) => typeof o?.const === 'string').slice(0, 50).map((o) => ({ value: o.const, label: clip(o.title || o.const, 200) }));
  if (Array.isArray(spec?.enum)) return spec.enum.filter((v) => typeof v === 'string').slice(0, 50).map((v, i) => ({ value: v, label: clip(spec.enumNames?.[i] || v, 200) }));
  return null;
}

/**
 * 요청 스키마 → 폼 칸 목록. 만들 수 없으면 null.
 * 칸: { key, label, desc, type: 'string'|'number'|'integer'|'boolean'|'select'|'multi', required, options?, default?, min?, max?, format?, minLength?, maxLength? }
 */
export function elicitFields(schema) {
  if (!schema || typeof schema !== 'object' || schema.type !== 'object' || (schema.properties !== undefined && (!schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)))) return null;
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((k) => typeof k === 'string') : []);
  const entries = Object.entries(schema.properties || {});
  if (entries.length > FORM_FIELDS_MAX) return null; // 칸이 없으면 빈 목록(확인만 받는 폼)
  const out = [];
  for (const [key, spec] of entries) {
    if (!/^[\w.-]{1,80}$/.test(key) || !spec || typeof spec !== 'object') return null;
    const base = { key, label: clip(spec.title || key, 120), desc: clip(spec.description, 400), required: required.has(key) };
    if (spec.type === 'array') {
      const opts = options(spec.items);
      if (!opts?.length) return null;
      out.push({ ...base, type: 'multi', options: opts, default: Array.isArray(spec.default) ? spec.default.filter((v) => opts.some((o) => o.value === v)) : [], ...(Number.isInteger(spec.minItems) ? { min: spec.minItems } : {}), ...(Number.isInteger(spec.maxItems) ? { max: spec.maxItems } : {}) });
      continue;
    }
    const opts = spec.type === 'string' || spec.type === undefined ? options(spec) : null;
    if (opts) {
      if (!opts.length) return null;
      out.push({ ...base, type: 'select', options: opts, default: opts.some((o) => o.value === spec.default) ? spec.default : '' });
      continue;
    }
    if (spec.type === 'string') {
      out.push({ ...base, type: 'string', default: typeof spec.default === 'string' ? clip(spec.default, 2000) : '', ...(['email', 'uri', 'date', 'date-time'].includes(spec.format) ? { format: spec.format } : {}), ...(Number.isInteger(spec.minLength) ? { minLength: spec.minLength } : {}), ...(Number.isInteger(spec.maxLength) ? { maxLength: spec.maxLength } : {}) });
      continue;
    }
    if (spec.type === 'number' || spec.type === 'integer') {
      out.push({ ...base, type: spec.type, default: typeof spec.default === 'number' ? spec.default : '', ...(typeof spec.minimum === 'number' ? { min: spec.minimum } : {}), ...(typeof spec.maximum === 'number' ? { max: spec.maximum } : {}) });
      continue;
    }
    if (spec.type === 'boolean') {
      out.push({ ...base, type: 'boolean', default: spec.default === true });
      continue;
    }
    return null;
  }
  return out;
}

/**
 * 화면이 보낸 값 → 스키마에 맞는 content. 맞지 않으면 { error } (화면에 보일 까닭).
 * raw: { 칸 키: 값 } (글 칸은 글, 숫자 칸은 글이나 숫자, 불리언은 참·거짓, 선택은 고른 값, 여러 개 고르기는 배열)
 */
export function elicitContent(fields, raw) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const content = {};
  for (const f of fields || []) {
    const v = src[f.key];
    const missing = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
    if (missing) {
      if (f.type === 'boolean') { content[f.key] = false; continue; }
      if (f.required) return { error: t('agents.elicit.required', { label: f.label }) };
      continue;
    }
    if (f.type === 'string') {
      const s = String(v).slice(0, 10000);
      if (f.minLength && s.length < f.minLength) return { error: t('agents.elicit.tooShort', { label: f.label }) };
      if (f.maxLength && s.length > f.maxLength) return { error: t('agents.elicit.tooLong', { label: f.label }) };
      if (f.format === 'email' && !/^[^\s@]+@[^\s@]+$/.test(s)) return { error: t('agents.elicit.email', { label: f.label }) };
      if (f.format === 'uri' && !/^[a-z][a-z0-9+.-]*:\S+$/i.test(s)) return { error: t('agents.elicit.uri', { label: f.label }) };
      content[f.key] = s;
    } else if (f.type === 'number' || f.type === 'integer') {
      const n = typeof v === 'number' ? v : Number(String(v).trim());
      if (!Number.isFinite(n) || (f.type === 'integer' && !Number.isInteger(n))) return { error: t(f.type === 'integer' ? 'agents.elicit.integer' : 'agents.elicit.number', { label: f.label }) };
      if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) return { error: t('agents.elicit.range', { label: f.label }) };
      content[f.key] = n;
    } else if (f.type === 'boolean') {
      content[f.key] = v === true;
    } else if (f.type === 'select') {
      if (!f.options.some((o) => o.value === v)) return { error: t('agents.elicit.select', { label: f.label }) };
      content[f.key] = v;
    } else if (f.type === 'multi') {
      const picked = (Array.isArray(v) ? v : [v]).filter((x) => f.options.some((o) => o.value === x));
      if ((f.min !== undefined && picked.length < f.min) || (f.max !== undefined && picked.length > f.max)) return { error: t('agents.elicit.multiCount', { label: f.label }) };
      content[f.key] = [...new Set(picked)];
    }
  }
  return { content };
}
