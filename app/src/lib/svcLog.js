// 봇 설정 › 기록의 한 줄: 서버가 남긴 짧은 표(action·source·detail)를 사람이 읽는 말로 바꿔요. 표 이름·숫자·오류 코드는 화면에 보이지 않아요.
// 모르는 표는 제목만 말하고(또는 줄을 빼고) 날것을 붙이지 않아요.
import { t } from '../../core/i18n/index.mjs';
import { EVENT_LABEL, failText, stopText } from './svcText.js';
import { tTable } from './tTable.js';

const KINDS = tTable('bots.log.kind', ['schedule', 'lookaround', 'upkeep', 'webhook', 'mention', 'github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar']);
const SERVICES = tTable('bots.log.svc', ['github', 'gitlab', 'jira', 'slack', 'google', 'gmail', 'calendar']);
const SAY = tTable('bots.log.say', ['create', 'edit', 'delete', 'place', 'unplace', 'mention', 'chat', 'run_now', 'run_start', 'approve', 'deny', 'hook_call', 'hook_reject', 'rotate', 'retry',
  'trigger_add', 'trigger_edit', 'trigger_delete', 'schedule', 'expired', 'look_around', 'memory_upkeep', 'memory_revert', 'suggest_asked', 'suggest_dismissed', 'ext_ask', 'loop_stop']);
const WHY = tTable('bots.log.why', ['paused', 'missed', 'newer', 'no_new', 'busy', 'bad_schedule', 'error', 'caught_up', 'left', 'empty', 'room_deleted', 'replaced', 'too_large', 'signature', 'rate', 'duplicate', 'too_many', 'quiet', 'no_access', 'own_action', 'repo', 'project', 'dm_off', 'hidden', 'filtered']);
const FIELDS = tTable('bots.log.field', { name: 'name', handle: 'handle', host_device: 'mac', state: 'state', who_can_ask: 'who', ask_list: 'who', sealed: 'job', ext_ask_list: 'who', ext_unknown: 'who', action: 'job', schedule: 'when', missed: 'when', target_room: 'where', reply_source: 'where', events: 'what', filter: 'what' });

const list = (detail) => [...new Set(String(detail || '').split(',').map((f) => FIELDS[f]).filter(Boolean))].join(', ');
const head = (detail) => String(detail || '').split(':');

/** 기록 한 줄 → { text, note } (보여 줄 것이 없으면 null) */
export function logLine(a) {
  const d = head(a.detail);
  const name = SERVICES[a.source] || '';
  const kind = KINDS[a.source] || KINDS.schedule;
  const say = (id, note = '') => ({ text: SAY[id], note });
  const said = (key, note = '') => ({ text: t(`bots.log.${key}`, { name }), note });
  switch (a.action) {
    case 'edit': return a.detail === 'manifest_renamed' ? null : say('edit', list(a.detail));
    case 'trigger_edit': return say('trigger_edit', list(a.detail));
    case 'trigger_add': return say('trigger_add', KINDS[d[0]] || '');
    case 'trigger_delete': return say('trigger_delete', KINDS[d[0]] || '');
    case 'unplace': return say('unplace', WHY[a.detail] || '');
    case 'skip': return a.source === 'ohabout' ? { text: t('bots.log.skipCall'), note: WHY[a.detail] || '' } : { text: t('bots.log.skip', { kind }), note: WHY[a.detail] || '' };
    case 'schedule': case 'look_around': case 'memory_upkeep': return say(a.action, a.detail === 'caught_up' ? WHY.caught_up : '');
    case 'run_end': return d[0] === 'failed' ? { text: d[1] ? failText(d[1]).replace(/\.$/, '') : t('bots.log.endFailed'), note: '' } : { text: t(d[0] === 'cancelled' ? 'bots.log.endStopped' : 'bots.log.endDone'), note: d[0] === 'cancelled' ? stopText(d[1]) : '' };
    case 'hook_call': return say('hook_call', d[1] === 'paused' ? WHY.paused : d[1] === 'duplicate' ? WHY.duplicate : EVENT_LABEL[d[1]] || EVENT_LABEL[d[2]] || '');
    case 'hook_reject': return say('hook_reject', WHY[d[0]] || '');
    case 'connect': return a.source === 'slack' && d[0] === 'app_failed' ? said('appFailed') : a.source === 'slack' && a.detail === 'app_created' ? said('appMade') : a.detail === 'edit' ? said('connEdit') : said('connOn');
    case 'disconnect': return said('connOff');
    case 'token_fail': return said('connBad');
    case 'token_refresh': return null; // 저절로 이어진 것은 알릴 일이 아니에요
    case 'ext_ask': return say('ext_ask', name);
    case 'ext_allow': return a.detail === 'pinned' ? null : { text: t(a.detail === 'removed' ? 'bots.log.allowOff' : 'bots.log.allowOn'), note: name };
    case 'ext_ignore': return { text: t(a.detail === 'expired' ? 'bots.log.askExpired' : 'bots.log.ignored'), note: a.detail === 'quiet' ? WHY.quiet : name };
    case 'ext_reply': return { text: t(d[0] === 'sent' ? 'bots.log.replySent' : d[0] === 'draft' ? 'bots.log.replyDraft' : d[0] === 'note' || d[0] === 'guide' ? 'bots.log.replyNote' : 'bots.log.replyFailed'), note: name };
    case 'ext_reject': return say('hook_reject', name);
    case 'ext_event': {
      const why = d[0] === 'paused' ? WHY.paused : d[0] === 'missed' ? WHY.missed : ['ignored', 'filtered'].includes(d[0]) ? WHY[d[1]] || WHY.filtered : '';
      return why ? { text: t('bots.log.eventSkip', { name }), note: why } : { text: t('bots.log.event', { name }), note: EVENT_LABEL[d[1]] || '' };
    }
    case 'loop_stop': return say('loop_stop', name);
    default: return SAY[a.action] ? say(a.action) : null;
  }
}
