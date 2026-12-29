// Scenario shape check and coverage summary for the flow simulator.
// A scenario describes made-up office workers (any job type, any country), each on one of the app's chat AI platforms, working in one app channel.
import { CHAT_PLATFORM_IDS } from '../../electron/agentPlatforms.mjs';

export const KNOWN_PLATFORMS = [...CHAT_PLATFORM_IDS];
const TWIST_KINDS = ['change', 'newLink', 'infeasible', 'locked', 'conflict', 'away'];
const MIN_STAGES = 2;
const MAX_STAGES = 12;

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim() !== '';

export function validateScenario(s) {
  const errors = [];
  const err = (m) => errors.push(m);
  if (!isObj(s)) return { ok: false, errors: ['scenario must be an object'] };
  if (!isStr(s.id)) err('id must be a non-empty string');
  if (!Number.isFinite(s.seed)) err('seed must be a number');
  if (!isStr(s.title)) err('title must be a non-empty string');

  if (!isObj(s.company)) err('company must be an object');
  else for (const k of ['policy', 'language', 'approvals']) if (!isStr(s.company[k])) err(`company.${k} must be a non-empty string`);

  if (!Array.isArray(s.people) || s.people.length < 1) err('people must have at least 1 person');
  else s.people.forEach((p, i) => {
    const at = `people[${i}]`;
    if (!isObj(p)) return err(`${at} must be an object`);
    for (const k of ['name', 'role', 'country', 'lang', 'temperament', 'goal']) if (!isStr(p[k])) err(`${at}.${k} must be a non-empty string`);
    if (!['ko', 'en'].includes(p.appLang)) err(`${at}.appLang must be 'ko' or 'en'`);
    if (!KNOWN_PLATFORMS.includes(p.platform)) err(`${at}.platform '${p.platform}' is not a known chat platform`);
    if (!Array.isArray(p.goodOutcome) || p.goodOutcome.length < 1 || !p.goodOutcome.every(isStr)) err(`${at}.goodOutcome must be a non-empty array of strings`);
  });

  if (!isObj(s.channel)) err('channel must be an object');
  else {
    const c = s.channel;
    for (const k of ['title', 'purpose', 'guide']) if (!isStr(c[k])) err(`channel.${k} must be a non-empty string`);
    if (!Array.isArray(c.links)) err('channel.links must be an array');
    if (!Array.isArray(c.stages) || c.stages.length < MIN_STAGES || c.stages.length > MAX_STAGES) err(`channel.stages must have ${MIN_STAGES}-${MAX_STAGES} stages`);
    else c.stages.forEach((st, i) => {
      if (!isObj(st) || !isStr(st.label) || !Array.isArray(st.roles)) err(`channel.stages[${i}] needs label and roles[]`);
    });
  }

  if (!isObj(s.materials) || !Array.isArray(s.materials.pages) || !Array.isArray(s.materials.files)) err('materials must have pages[] and files[]');

  if (!Array.isArray(s.twists)) err('twists must be an array');
  else s.twists.forEach((t, i) => {
    const at = `twists[${i}]`;
    if (!isObj(t)) return err(`${at} must be an object`);
    if (typeof t.at !== 'string' || !/^(after-stage:\d+|after-minutes:\d+)$/.test(t.at)) err(`${at}.at must be 'after-stage:N' or 'after-minutes:M'`);
    const names = Array.isArray(s.people) ? s.people.map((p) => p && p.name) : [];
    if (!isStr(t.who)) err(`${at}.who must be a non-empty string`);
    else if (!names.includes(t.who)) err(`${at}.who '${t.who}' must name a person in people`);
    const m = typeof t.at === 'string' && t.at.match(/^after-stage:(\d+)$/);
    if (m && Array.isArray(s.channel?.stages) && (Number(m[1]) < 1 || Number(m[1]) > s.channel.stages.length)) err(`${at}.at stage ${m[1]} is outside 1-${s.channel.stages.length}`);
    if (!TWIST_KINDS.includes(t.kind)) err(`${at}.kind must be one of ${TWIST_KINDS.join('|')}`);
    if (!isStr(t.content)) err(`${at}.content must be a non-empty string`);
  });

  if (!['simple', 'complex'].includes(s.size)) err(`size must be 'simple' or 'complex'`);
  if (!['solo', 'together'].includes(s.mode)) err(`mode must be 'solo' or 'together'`);
  else if (Array.isArray(s.people)) {
    if (s.mode === 'solo' && s.people.length !== 1) err(`mode 'solo' needs exactly 1 person`);
    if (s.mode === 'together' && s.people.length < 2) err(`mode 'together' needs at least 2 people`);
  }
  if (s.size === 'complex' && Array.isArray(s.twists) && s.twists.length < 1) err('twists must have at least 1 entry when size is complex');
  if (!isObj(s.limits) || !(s.limits.minutes > 0)) err('limits.minutes must be a positive number');

  return { ok: errors.length === 0, errors };
}

// What a set of scenarios touches. `missing` lists installed platforms no scenario uses.
export function coverage(scenarios, installedPlatforms = []) {
  const count = (m, k) => { m[k] = (m[k] || 0) + 1; };
  const out = { platforms: {}, roles: {}, sizes: {}, modes: {}, langs: {}, missing: [] };
  for (const s of scenarios) {
    count(out.sizes, s.size);
    count(out.modes, s.mode);
    for (const p of s.people || []) {
      count(out.platforms, p.platform);
      count(out.roles, p.role);
      count(out.langs, p.appLang);
    }
  }
  out.missing = installedPlatforms.filter((p) => !out.platforms[p]);
  return out;
}
