import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Confirm, ErrorLine, Icon, LoadFail, LoadingText, RetryButton, RoomTile, SUBMIT_KEY, Seg, Select, SlideGroup, Toggle, radioKeys, radioTabs } from '../ui.jsx';
import { CheckLine, EventChecks, TriggerIcon, useBotLinks, useBusy } from './ServiceBotParts.jsx';
import WhenPicker from './WhenPicker.jsx';
import { AutoRows } from './ServiceBotAuto.jsx';
import { cronOf, dayOf } from '../lib/when.js';
import { EVENTS } from '../../core/hookPresets/events.mjs';
import { EVENT_LABEL, failText, stopText } from '../lib/svcText.js';
import { keptValue, useKept } from '../lib/keptDraft.js';
import HookReceipt from './ServiceBotHook.jsx';
import RunDetail from './ServiceBotRuns.jsx';
import { cleanSchedule, nextRun } from '../../core/serviceBotSchedule.mjs';
import { GithubRuleFields, ghRuleOf, ghRuleOut } from './ServiceBotGithub.jsx';
import { JiraRuleFields, jiraRuleOf, jiraRuleOut } from './ServiceBotJira.jsx';
import { SlackRuleFields, slackRuleOf, slackRuleOut } from './ServiceBotSlack.jsx';
import { jiraGroupLabel, repoGroupLabels } from '../lib/svcText.js';
import { useProviderBot } from './ServiceBotGitlab.jsx';
import { useSvcRead } from '../lib/svcRead.js';
import { CalendarRuleFields, GmailRuleFields, calendarRuleOf, calendarRuleOut, gmailRuleOf, gmailRuleOut, useGoogleAsk } from './ServiceBotGoogle.jsx';
import { draftNeed } from '../lib/svcConn.js';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import { approveAuto } from '../lib/botConsent.js';
import {
  ORIGIN_TAG, PAUSED_WHY, roomsFirst, hookWaitText, hookWaits, canRetryRun, firstLine, lastRunOf, runWhy, scheduleForm, scheduleFromForm, scheduleText, svcRunBlock, tookShown, triggerFilter, triggerTitle,
  myOtherBotIn,
} from '../lib/serviceBots.js';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { num, whenText, agoText } from '../lib/format.js';

// 봇 자세히의 트리거 탭(서비스 봇 설계안 7.3.3): 목록(거르기 칩·찾기·정렬) + 줄을 열면 개요(폼)·실행 기록.
// 만드는 길은 대화가 먼저이고(결정 32), [트리거 더하기] 메뉴의 [폼으로 만들기]가 보조예요. 폼으로 만든 트리거는 켜진 채 생겨요(내가 직접 만든 것).
// 지금 서버에 있는 종류: 예약·웹훅(범용·GitHub·GitLab·Jira 프리셋)·멘션·GitHub 앱 연결 규칙(이벤트 묶음 13개, PR 9)·GitLab 규칙(같은 묶음)·Jira 규칙(묶음 6개, PR 10).
// Gmail(새 이메일)·Google Calendar(곧 시작할 일정·새 초대) 규칙(PR 12): 이 Mac 이 1분마다 확인해요. 원본에도 답 = 이메일 스레드에 답장 초안 / 일정 설명에 메모.
// 연결 규칙은 봇에서 그 연결을 켰을 때만 고를 수 있어요.

const FILTERS = ['all', 'on', 'paused', 'failed', 'never'].map((k) => [k]);
// 트리거가 이만큼 넘어야 거르기·검색·정렬을 보여요(그보다 적으면 한눈에 보여요)
const MANY_TRIGGERS = 11;
/** 폼 값(새 트리거·고치기 함께). draft 는 대화 카드의 [고치기]에서 온 제안. */
function initialForm(t, draft) {
  if (t) {
    return {
      kind: t.kind, action: t.action, room: t.targetRoom ?? null, instructions: t.instructions || '', missed: t.missed || 'once',
      sched: scheduleForm(t.schedule), preset: t.hook?.preset || 'generic', events: t.hook?.filter?.events || [], branches: (t.hook?.filter?.branches || []).join(', '),
      gh: ghRuleOf(['github', 'gitlab'].includes(t.kind) ? t.events : null), jira: jiraRuleOf(t.kind === 'jira' ? t.events : null), slack: slackRuleOf(t.kind === 'slack' ? t.events : null), replySource: !!t.replySource,
      gmail: gmailRuleOf(t.kind === 'gmail' ? t.events : null), calendar: calendarRuleOf(t.kind === 'calendar' ? t.events : null), replyConfirm: t.replyConfirm !== false,
    };
  }
  const d = draft || {};
  return {
    kind: d.type === 'webhook' ? 'webhook' : d.type === 'mention' ? 'mention' : d.type === 'rule' ? (d.provider || 'github') : 'schedule', action: d.action || 'ai', room: d.room ?? null, instructions: d.instructions || '', missed: 'once',
    sched: scheduleForm(d.schedule), preset: d.preset || 'generic', events: [], branches: '',
    slack: slackRuleOf(d.type === 'rule' && d.provider === 'slack' ? { channels: d.repos || [], words: d.words || [] } : null),
    gmail: gmailRuleOf(d.type === 'rule' && d.provider === 'gmail' ? d.gmail : null), calendar: calendarRuleOf(d.type === 'rule' && d.provider === 'calendar' ? d.calendar : null),
    gh: ghRuleOf(d.type === 'rule' && !['jira', 'slack', 'gmail', 'calendar'].includes(d.provider) ? { groups: d.groups || [], repos: d.repos || [], ...(d.branches ? { branches: d.branches } : {}) } : null),
    jira: jiraRuleOf(d.type === 'rule' && d.provider === 'jira' ? { groups: d.groups || [], projects: d.repos || [], statuses: d.statuses || [] } : null), replySource: !!d.replySource, replyConfirm: true,
  };
}

const EXT = ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar'];
/** 연결 규칙의 events(서버 cleanEvents 모양) */
const extEvents = (f) => (f.kind === 'jira' ? jiraRuleOut(f.jira) : f.kind === 'slack' ? slackRuleOut(f.slack) : f.kind === 'gmail' ? gmailRuleOut(f.gmail) : f.kind === 'calendar' ? calendarRuleOut(f.calendar) : ghRuleOut(f.gh));
/** 이대로는 한 번도 시작하지 않는 규칙이면 무엇을 골라야 하는지(저장하기 전에 알려요. 말없이 다른 값으로 바꿔 저장하지 않아요, MA6b-24·MA6a-30) */
export function rulePick(f) {
  if (['github', 'gitlab', 'jira'].includes(f.kind)) return (f.kind === 'jira' ? f.jira : f.gh).groups.length ? '' : 'event';
  if (f.kind === 'slack') return f.slack.channels.length ? '' : 'channel';
  if (f.kind === 'gmail') return f.gmail.labels.length ? '' : 'mailbox';
  if (f.kind === 'calendar') return !f.calendar.calendars.length ? 'calendar' : f.calendar.soon || f.calendar.invites ? '' : 'when';
  return '';
}
const EXT_LABEL = { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira', slack: 'Slack', gmail: 'Gmail', calendar: 'Google Calendar' };
/** 원본에도 답 달기 옆 설명 */
const REPLY_NOTE = tTable('bots.tf.reply', ['github', 'gitlab', 'slack', 'jira', 'gmail', 'calendar']);
const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
const record = (v) => v != null && Object.getPrototypeOf(v) === Object.prototype;
export function reapplyTriggerEdits(original, values, latest) {
  if (!differs(values, original)) return latest;
  if (![original, values, latest].every(record)) return values;
  const changed = Object.entries(values).filter(([key, value]) => differs(value, original[key]));
  return { ...latest, ...Object.fromEntries(changed.map(([key, value]) => [key, reapplyTriggerEdits(original[key], value, latest[key])])) };
}

/** 두 쪽이 같은 칸을 서로 다르게 고쳤는지. 때나 규칙처럼 한 묶음인 칸은 통째로 봐요(반씩 섞이면 아무도 정하지 않은 값이 돼요) */
export const editsClash = (original, values, latest) => Object.keys(values).some((k) => differs(values[k], original[k]) && differs(latest[k], original[k]) && differs(values[k], latest[k]));

const WAYS = [['time', Icon.Clock], ['event', Icon.Bolt], ['call', Icon.At]];
const SERVICES = ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar', 'other'];
const SERVICE_ICON = { github: 'Branch', gitlab: 'Branch', jira: 'Ticket', slack: 'Hash', gmail: 'Mail', calendar: 'Calendar', other: 'Hook' };
// 자주 쓰는 일은 앞에(나머지는 "n개 더 보기")
const FIRST_EVENTS = { github: ['issues.opened', 'pull_request.opened', 'pull_request.review_requested', 'workflow_run.failed'], gitlab: ['issue.open', 'merge_request.open', 'merge_request.reviewers', 'pipeline.failed'], jira: ['issue_created', 'issue_assignee', 'comment_created'] };
const useServiceName = () => { const { t } = useT(); return (id) => (id === 'other' ? t('bots.autos.other') : id === 'gmail' ? t('bots.autos.mail') : id === 'calendar' ? t('bots.autos.cal') : EXT_LABEL[id]); };

/** 적던 폼을 남겨 두는 자리(봇·자동 실행마다, 새로 만들기는 대화 카드에서 옮겨 온 제안마다 따로, MA6a-14) */
export const formKey = (scope, botId, trg, draft) => `auto:${scope}:${botId}:${trg ? trg.id : draft ? `new:${JSON.stringify(draft)}` : 'new'}`;

/** 폼의 때가 맞는지와 다음 실행(그 예약의 시간대로). → { next: Date|null, error } */
export function checkWhen(sched, now = Date.now()) {
  const raw = scheduleFromForm(sched);
  if (sched.every === 'cron' ? !raw.cron : sched.every !== 'hour' && !sched.time) return { next: null, error: '', empty: true }; // 시각을 읽지 못하면 그 칸 아래 줄이 말해요(WhenPicker)
  try {
    const at = nextRun(cleanSchedule(raw, now), now);
    return { next: at ? new Date(at) : null, error: '' };
  } catch (e) { return { next: null, error: e.message }; }
}

function TriggerForm({ bot, trg, draft, svc, rooms = [], roomTitle, onTab, onDone, onDirty, onToast, isNew = false, ext = {}, extFailed = false, extLoaded = true, onExtRetry = null, onMessageAdmin = null }) {
  const { t } = useT();
  // 고친 값과 만드는 중이던 요청은 다른 줄·탭·봇·화면에 갔다 와도 남아요(MA6a-14). created: 첫 요청은 끝났고 초기 지시문 저장만 남음
  const [kept, setKept] = useKept(formKey(svc.scope, bot.id, trg, draft), null);
  const { edit = null, created = null, creationId = null, awaitingCreate = false, hook = null } = kept || {}; // hook: 막 만든 주소·비밀값(한 번만 보이니 [다 했어요]까지 메모리에 둬요)
  const keep = (patch) => setKept((k) => ({ ...k, ...patch }));
  const setEdit = (v) => setKept((k) => ({ ...k, edit: typeof v === 'function' ? v(k?.edit ?? null) : v }));
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [busy, run] = useBusy();
  const google = useGoogleAsk({ onAskAdmin: onMessageAdmin, onToast });
  const latest = trg ?? (created && ((svc.triggers[bot.id] || []).find((row) => row.id === created.id) ?? created));
  const source = edit ? edit.source : latest;
  const original = initialForm(source, draft);
  const f = edit?.values ?? original;
  const creating = isNew && !created;
  const conflict = !!source && ((source.configVersion ?? source.updatedAt) !== (latest?.configVersion ?? latest?.updatedAt) || source.rev !== latest?.rev);
  const update = (fn) => { if (!busy && !awaitingCreate) setEdit((cur) => ({ source, values: fn(cur?.values ?? original) })); };
  const set = (patch) => update((x) => ({ ...x, ...patch }));
  const setSched = (patch) => update((x) => ({ ...x, sched: { ...x.sched, ...patch } }));
  // 다른 기기에서도 바꿨을 때: 다른 칸이면 그쪽 값 위에 내가 고친 칸만 다시 얹고, 같은 칸이면 사람이 골라요
  const rebase = (src, values, now) => ({ source: now, values: reapplyTriggerEdits(initialForm(src, draft), values, initialForm(now, draft)) });
  const clash = conflict && !!edit && editsClash(original, f, initialForm(latest, draft));
  useEffect(() => { if (conflict && edit && !clash && !busy) setEdit((cur) => (cur ? rebase(cur.source, cur.values, latest) : cur)); }); // eslint-disable-line react-hooks/exhaustive-deps
  const [need, setNeed] = useState(''); // 아직 연결하지 않아 고를 수 없는 서비스
  const [more, setMore] = useState(f.sched.every === 'cron' || f.missed === 'skip');
  const nameOf = useServiceName();
  const dirty = !!edit && differs(edit.values, original);
  const draftOf = (v, src) => (v.kind === 'gmail' && v.replySource && !(src && src.replySource) ? ext.gmail?.draft || '' : ''); // 원본에도 답을 새로 켜면 답장 초안을 더 허락받아야 하는지
  useEffect(() => { onDirty?.(); }, [dirty]); // eslint-disable-line react-hooks/exhaustive-deps
  const leave = () => { setKept(undefined); onDone(null); };
  const way = f.kind === 'schedule' ? 'time' : f.kind === 'mention' ? 'call' : 'event';
  const service = f.kind === 'webhook' ? (f.preset === 'generic' ? 'other' : f.preset) : f.kind;
  const pickService = (id) => {
    setNeed('');
    if (id === 'other') set({ kind: 'webhook', preset: 'generic', events: [] });
    else if (ext[id]) update((x) => ({ ...x, kind: id, replySource: id === 'gmail' && ['draft', 'send'].some((v) => ext.gmail.scopes?.includes(v)), ...(['github', 'gitlab'].includes(id) && !x.gh.groups.length ? { gh: { ...x.gh, groups: ['new', 'review_requested', 'ci_failed'] } } : {}) }));
    else if (EVENTS[id]) set({ kind: 'webhook', preset: id, events: FIRST_EVENTS[id].slice(0, id === 'jira' ? 1 : 4) });
    else setNeed(id);
  };
  const setWay = (w) => { setNeed(''); if (w === 'time') set({ kind: 'schedule' }); else if (w === 'call') set({ kind: 'mention' }); else pickService(EXT.find((p) => ext[p]) || 'github'); };
  const places = (bot.places || []).map((p) => p.roomId);
  const choices = [...new Set([...places, ...roomsFirst(rooms.filter((r) => !r.archived)).map((r) => r.id), ...(f.room ? [f.room] : [])])];
  const swap = f.room && !places.includes(f.room) ? myOtherBotIn(svc.bots, bot.id, f.room) : null;
  const raw = way === 'event' && f.action === 'raw';
  const schedule = scheduleFromForm(f.sched);
  const when = f.kind === 'schedule' ? checkWhen(f.sched) : null;
  const next = when?.next || null;
  const pick = way === 'event' && !need ? rulePick(f) : '';
  const same = f.kind === 'schedule' && when && !when.error && !when.empty ? (svc.triggers[bot.id] || []).find((x) => x.kind === 'schedule' && x.id !== latest?.id && x.schedule && scheduleText(x.schedule) === scheduleText(schedule.cron ? schedule : { cron: cronOf(f.sched), tz: schedule.tz }) && (x.instructions || '').trim() === f.instructions.trim()) : null;
  // 단추 바로 위 한 문장: 언제 · 무엇을 · 어디에
  const named = f.kind === 'webhook' ? f.events.map((e) => EVENT_LABEL[e] || e) : ['github', 'gitlab'].includes(f.kind) ? repoGroupLabels(f.gh, f.kind === 'gitlab') : f.kind === 'jira' ? f.jira.groups.map(jiraGroupLabel) : [];
  const sentence = [
    way === 'time' ? t('bots.autos.sTime', { when: scheduleText(schedule.cron ? schedule : { cron: cronOf(f.sched), tz: schedule.tz }) }) : way === 'call' ? t('bots.autos.sCall', { name: bot.name })
      : named.length ? t('bots.autos.sEvent', { where: nameOf(service), what: named.slice(0, 2).join(', '), more: named.length - 2 }) : t('bots.autos.sAny', { where: nameOf(service) }),
    way === 'call' ? '' : raw ? t('bots.autos.sRaw') : t(f.instructions.trim() ? 'bots.autos.sDo' : 'bots.autos.sJob'),
    way === 'call' ? t('bots.autos.sReply') : f.room ? t('bots.autos.sRoom', { room: roomTitle(f.room) }) : t('bots.autos.sHere'),
    next ? t('bots.autos.sNext', { day: dayOf(next) }) : '',
  ].filter(Boolean).join(' ');
  /** 고친 칸만 추려 저장해요. src: 고치기 시작한 판(새로 만들면 undefined) */
  const send = (src, v) => {
    const was = initialForm(src, draft);
    const filter = v.kind === 'webhook' && v.preset !== 'generic' ? { events: v.events, branches: v.preset === 'jira' ? [] : v.branches.split(',').map((x) => x.trim()).filter(Boolean) } : undefined;
    let body = {};
    if (creating) {
      const id = creationId || crypto.randomUUID();
      if (!creationId) keep({ creationId: id });
      body = { kind: v.kind, creationId: id, ...(v.kind === 'mention' ? {} : { action: v.kind === 'schedule' ? 'ai' : v.action, targetRoom: v.room }), ...(v.kind === 'schedule' ? { schedule: scheduleFromForm(v.sched), missed: v.missed } : {}), ...(v.kind === 'webhook' ? { preset: v.preset, ...(filter ? { filter } : {}) } : {}),
        ...(EXT.includes(v.kind) ? { events: extEvents(v), replySource: v.replySource } : {}) };
    } else {
      if (src.kind !== 'mention') { if (was.room !== v.room) body.targetRoom = v.room; if (['webhook', ...EXT].includes(src.kind) && was.action !== v.action) body.action = v.action; }
      if (EXT.includes(src.kind)) {
        const events = extEvents(v);
        if (differs(events, extEvents(was))) body.events = events;
        if (was.replySource !== v.replySource) body.replySource = v.replySource;
      }
      if (src.kind === 'schedule') { if (differs(was.sched, v.sched) || src.broken) body.schedule = scheduleFromForm(v.sched); if (was.missed !== v.missed) body.missed = v.missed; }
      if (filter && (differs(was.events, v.events) || was.branches !== v.branches)) body.filter = filter;
    }
    const text = v.kind === 'mention' || (['webhook', ...EXT].includes(v.kind) && v.action === 'raw') ? '' : v.instructions.trim();
    // 원본 답 전 내 확인(M3)은 지시문과 함께 잠가 둬요(서버가 읽지 못함). 기본 켬이라 끈 것만 저장돼요.
    const confirmChanged = EXT.includes(v.kind) && v.replyConfirm !== (src ? src.replyConfirm !== false : true);
    const saveText = text !== (src?.instructions || '') || confirmChanged;
    if (saveText && src?.instructionsError) throw new Error(t('bots.tf.needOtherMac'));
    const options = saveText ? { text, replyConfirm: v.replyConfirm, baseRev: src?.rev } : null;
    if (!creating && (saveText || Object.keys(body).length) && src.configVersion) body.configVersion = src.configVersion;
    return creating || saveText || Object.keys(body).length ? window.room.svcBotSaveTrigger(bot.id, src?.id ?? null, body, options) : { trigger: src };
  };
  // start: 겹친 칸을 내 것으로 정한 뒤의 값(없으면 지금 폼)
  const save = (start = null) => run('save', async () => {
    if ((conflict && !start) || need || pick || when?.error || when?.empty) return;
    setError('');
    let { source: src, values: v } = start || { source, values: f };
    try {
      if (draftOf(v, src) === 'ask' && !await google.ask({ draft: true })) return; // 그만두면 저장하지 않고 고친 것은 그대로 둬요
      if ((creating || src.state === 'on') && !await approveAuto(svc, bot, { kind: v.kind, action: v.kind === 'schedule' ? 'ai' : v.action, targetRoom: v.room })) return;
      // 봇이 없는 채널을 골랐으면 먼저 그 채널에 넣어요
      if (v.room && v.kind !== 'mention' && !places.includes(v.room)) await window.room.api('PUT', `/api/rooms/${v.room}/svc-bots/mine`, { botId: bot.id });
      let r;
      try { r = await send(src, v); } catch (e) {
        if (e.code !== 'stale') throw e;
        // 다른 기기에서 먼저 바꿨어요: 새 것을 읽어 겹치지 않으면 한 번 더 저장하고, 겹치면 그대로 두고 물어요(아래 clash)
        const now = (await window.room.svcBotTriggers(bot.id)).find((x) => x.id === src.id);
        if (!now || editsClash(initialForm(src, draft), v, initialForm(now, draft))) { setEdit({ source: src, values: v }); throw e; }
        ({ source: src, values: v } = rebase(src, v, now));
        r = await send(src, v);
      }
      // 만든 답을 잃어 다시 받은 웹훅에는 비밀값이 없어요(서버도 다시 보여 주지 않아요): 주소와 [비밀값 새로 만들기]를 보여 줘요
      const made = r.hook ? { ...r.hook, preset: v.preset } : r.replayed && v.kind === 'webhook' && r.trigger.hook ? { url: r.trigger.hook.url, triggerId: r.trigger.id, preset: v.preset } : hook;
      if (r.setupError) {
        keep({ awaitingCreate: false, hook: made, created: r.trigger, edit: { source: r.trigger, values: v } });
        setError(t('bots.tf.partial'));
        await svc.loadBot(bot.id);
        return;
      }
      await svc.loadBot(bot.id);
      setKept(made ? { hook: made } : undefined);
      if (!made) onDone(null);
    } catch (e) {
      if (e.code === 'svc_trigger_create_uncertain') { keep({ awaitingCreate: true }); setError(t('bots.tf.unconfirmed')); } else {
        if (awaitingCreate) keep({ awaitingCreate: false });
        setError(e.message);
        if (e.code !== 'stale') return;
      }
      await svc.loadBot(bot.id);
    }
  });
  const newSecret = () => run('secret', async () => {
    try { const r = await window.room.api('POST', `/api/svc-bots/${bot.id}/triggers/${hook.triggerId}/rotate`, {}); setKept({ hook: { ...hook, secret: r.hook.secret } }); } catch (e) { onToast(e.message, null, 'error'); }
  });
  // 연결은 이미 있는데 템플릿이 만든 주소를 기다리는 자동 실행(예전에 만든 봇): 연결을 다시 켜면 서버가 그대로 연결 규칙으로 바꿔요
  const adopt = () => run('adopt', async () => {
    setError('');
    try { await window.room.api('PUT', `/api/svc-bots/${bot.id}/connectors/${f.preset}`, { state: 'on' });
      const now = (await window.room.api('GET', `/api/svc-bots/${bot.id}/triggers`)).triggers.find((x) => x.id === latest.id);
      if (now?.kind === 'webhook') { setError(t('bots.autos.hookOld')); return; } // 아직 이 일을 모르는 옛 서버
      setKept(undefined); await svc.loadBot(bot.id); } catch (e) { setError(e.message); }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/triggers/${trg.id}`); setKept(undefined); await svc.loadBot(bot.id); onDone(null); } catch (e) { setDeleting(false); setError(e.message); }
  });
  const onKey = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } };
  if (hook && !created) return <div className="svc-form"><HookReceipt hook={hook} preset={hook.preset} onDone={leave} onSecret={hook.triggerId && !hook.secret ? newSecret : null} busy={!!busy} /></div>;
  return (
    <div className="svc-form" onKeyDown={onKey}>
      {hook && <HookReceipt hook={hook} preset={hook.preset} />}
      <fieldset className="svc-form" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} disabled={!!busy || awaitingCreate}>
      <section className="svc-q">
        <h3>{t('bots.autos.qWhen')}</h3>
        {creating && (
          <SlideGroup variant="ring" className="svc-services way" role="radiogroup" aria-label={t('bots.autos.qWhen')} onKeyDown={radioKeys}>
            {WAYS.map(([id, G]) => <button key={id} type="button" role="radio" aria-checked={way === id} tabIndex={way === id ? 0 : -1} className={`svc-idea${way === id ? ' on' : ''}`} disabled={id === 'call' && (svc.triggers[bot.id] || []).some((x) => x.kind === 'mention')} onClick={() => setWay(id)}><G size={16} /><span><b>{t(`bots.autos.${id}`)}</b></span></button>)}
          </SlideGroup>
        )}
        {source?.broken && !dirty && <p className="svc-q-note warn">{t('bots.autos.brokenNote')}</p>}
        {way === 'time' && f.sched.every !== 'cron' && <WhenPicker value={f.sched} onChange={(sched) => set({ sched })} next={next} hourly />}
        {way === 'time' && f.sched.every === 'cron' && (
          <div className="when-line"><input className="input mono svc-cron" value={f.sched.cron} placeholder={t('bots.tf.cronPh')} onChange={(e) => setSched({ cron: e.target.value })} aria-label="cron" />
            <button type="button" className="btn sm text" onClick={() => setSched({ every: 'weekdays' })}>{t('bots.autos.cronOn')}</button></div>
        )}
        {way === 'time' && f.sched.every === 'cron' && (when.error ? <p className="svc-setup-error" role="alert">{when.error}</p> : next && <p className="when-next">{t('time.when.next', { when: whenText(next) })}</p>)}
        {same && <p className="svc-q-note warn">{t('bots.autos.sameTime')}</p>}
        {way === 'time' && (
          <>
            <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.autos.more')}</button>
            {more && (
              <div className="svc-q-more">
                <span>{t('bots.autos.missed')}</span>
                <Seg value={f.missed} onChange={(missed) => set({ missed })} options={[{ value: 'once', label: t('bots.autos.missOnce') }, { value: 'skip', label: t('bots.autos.missSkip') }]} aria-label={t('bots.autos.missed')} />
                {f.sched.every !== 'cron' && <button type="button" className="btn sm" onClick={() => setSched({ every: 'cron', cron: cronOf({ ...f.sched, time: f.sched.time || '09:00' }) })}>{t('bots.autos.cron')}</button>}
              </div>
            )}
          </>
        )}
        {way === 'call' && <p className="svc-q-note">{t('bots.autos.callNote', { name: bot.name })}</p>}
        {way === 'event' && (
          <>
            {extFailed && <ErrorLine text={t('bots.autos.connUnread')} onRetry={onExtRetry} />}
            {creating && (
              <SlideGroup variant="ring" className="svc-services" role="radiogroup" aria-label={t('bots.autos.where')}>
                {SERVICES.map((id) => {
                  const G = Icon[SERVICE_ICON[id]] || Icon.Hook;
                  const on = need ? need === id : service === id;
                  return (
                    <button key={id} type="button" role="radio" aria-checked={on} className={`svc-idea${on ? ' on' : ''}`} onClick={() => pickService(id)}>
                      <G size={16} /><span><b>{nameOf(id)}</b>{!ext[id] && id !== 'other' && !extFailed && <small>{t('bots.autos.needConn')}</small>}</span>
                    </button>
                  );
                })}
              </SlideGroup>
            )}
            {need && <div className="svc-q-conn"><span>{t('bots.autos.connFirst', { name: nameOf(need) })}</span><button type="button" className="btn sm" onClick={() => onTab('connections', { connect: need, jump: Date.now() })}>{t('bots.autos.connBtn')}</button></div>}
            {!need && f.kind === 'webhook' && (
              <>
                {f.preset !== 'generic' && (
                  <div className="svc-q-f"><b>{t('bots.autos.whichEvents')}</b>
                    <EventChecks key={f.preset} value={f.events} onChange={(events) => set({ events })} first={FIRST_EVENTS[f.preset].length}
                      options={[...FIRST_EVENTS[f.preset], ...EVENTS[f.preset].filter((x) => !FIRST_EVENTS[f.preset].includes(x))].map((id) => ({ id, label: EVENT_LABEL[id] || id }))} />
                    {f.preset !== 'jira' && <label className="svc-q-in"><span>{t('bots.autos.branches')}</span><input className="input" value={f.branches} placeholder={t('bots.tf.branchPh')} onChange={(e) => set({ branches: e.target.value })} /><small>{t('bots.autos.branchNote', { mr: f.preset === 'gitlab' })}</small></label>}
                  </div>
                )}
                {creating && <p className="svc-q-note">{t(f.preset === 'generic' ? 'bots.autos.manualOther' : 'bots.autos.manual', { name: nameOf(service) })}{f.preset !== 'generic' && <> <button type="button" className="link-btn" onClick={() => onTab('connections', { connect: f.preset, jump: Date.now() })}>{t('bots.autos.connBtn')}</button></>}</p>}
                {/* 이미 있는 것: 아직 이어지지 않았으면 무엇을 하면 시작하는지, 이어졌으면 주소를 보는 곳 */}
                {!creating && (hookWaits(latest) !== 'conn' ? <div className="svc-q-conn"><span>{t('bots.autos.hookHave')}</span><button type="button" className="btn sm" onClick={() => onTab('connections', { hooks: true, jump: Date.now() })}>{t('bots.autos.hookSee')}</button></div>
                  : ext[f.preset] ? <div className="svc-q-conn"><span>{t('bots.autos.hookAdopt', { name: nameOf(service) })}</span><button type="button" className="btn sm" disabled={!!busy} onClick={adopt}>{t('bots.autos.hookAdoptAct')}</button></div>
                    : <div className="svc-q-conn"><span>{t('bots.autos.hookWait', { name: nameOf(service) })}</span><button type="button" className="btn sm" onClick={() => onTab('connections', { connect: f.preset, jump: Date.now() })}>{t('bots.autos.connBtn')}</button></div>)}
              </>
            )}
            {!creating && EXT.includes(f.kind) && !ext[f.kind] && !extFailed && extLoaded && <div className="svc-q-conn"><span>{t('bots.autos.connOff', { name: nameOf(f.kind) })}</span><button type="button" className="btn sm" onClick={() => onTab('connections')}>{t('bots.autos.connSee')}</button></div>}
            {!need && (f.kind === 'gmail' ? <GmailRuleFields rule={f.gmail} setRule={(gmail) => set({ gmail })} labels={ext.gmail?.labels || []} />
              : f.kind === 'calendar' ? <CalendarRuleFields rule={f.calendar} setRule={(calendar) => set({ calendar })} calendars={ext.calendar?.calendars || []} />
              : f.kind === 'slack' ? <SlackRuleFields rule={f.slack} setRule={(slack) => set({ slack })} channels={ext.slack ? ext.slack.channels : []} error={ext.slack?.error} onRetry={ext.slack?.reload} handle={ext.slack?.handle || bot.handle} />
              : f.kind === 'jira' ? <JiraRuleFields rule={f.jira} setRule={(jira) => set({ jira })} scopes={ext.jira?.scopes || []} />
              : ['github', 'gitlab'].includes(f.kind) ? <GithubRuleFields rule={f.gh} setRule={(gh) => set({ gh })} scopes={ext[f.kind]?.scopes || []} provider={f.kind} /> : null)}
          </>
        )}
      </section>
      {way !== 'call' && (
        <section className="svc-q">
          <h3>{t('bots.autos.qWhat')}</h3>
          {!raw && <AutoTextarea className="input svc-textarea" min={76} max={220} value={f.instructions} placeholder={t('bots.tf.instructionPh')} onChange={(e) => set({ instructions: e.target.value })} aria-label={t('bots.autos.qWhat')} />}
          {way === 'event' && <CheckLine checked={raw} onChange={(v) => set({ action: v ? 'raw' : 'ai' })}>{t('bots.autos.asIs')}</CheckLine>}
        </section>
      )}
      {way !== 'call' && (
        <section className="svc-q">
          <h3>{t('bots.autos.qWhere')}</h3>
          <Select value={f.room ? String(f.room) : ''} onChange={(v) => set({ room: v ? Number(v) : null })} aria-label={t('bots.autos.qWhere')}
            options={[{ value: '', label: t('bots.autos.here'), icon: <Icon.ServiceBot size={16} /> }, ...choices.map((id) => ({ value: String(id), label: roomTitle(id), icon: <RoomTile id={id} title={roomTitle(id)} size={16} /> }))]} />
          {f.room && !places.includes(f.room) && <p className={`svc-q-note${swap ? ' warn' : ''}`}>{swap ? t('bots.autos.willSwap', { room: roomTitle(f.room), name: swap.name }) : t('bots.autos.willPlace', { room: roomTitle(f.room) })}</p>}
          {EXT.includes(f.kind) && <CheckLine checked={f.replySource} onChange={(replySource) => set({ replySource })}>{t('bots.autos.replyToo')} <small>{REPLY_NOTE[f.kind]}</small></CheckLine>}
          {draftOf(f, source) && !google.wait && <p className="svc-q-note">{t(`bots.autos.draft.${draftOf(f, source)}`)}</p>}
          {f.kind === 'calendar' && f.replySource && ext.calendar && !ext.calendar.scopes.includes('write') && <div className="svc-q-conn"><span>{t('bots.autos.calLocked')}</span><button type="button" className="btn sm" onClick={() => onTab('connections')}>{t('bots.autos.connSee')}</button></div>}
          {EXT.includes(f.kind) && f.replySource && !['gmail', 'calendar'].includes(f.kind) && <CheckLine checked={f.replyConfirm} onChange={(replyConfirm) => set({ replyConfirm })}>{t('bots.autos.showMe')}</CheckLine>}
        </section>
      )}
      </fieldset>
      {pick ? <p className="svc-auto-sum need">{t(`bots.autos.pick.${pick}`)}</p> : !need && way !== 'call' && !when?.error && !when?.empty && <p className="svc-auto-sum">{sentence}</p>}
      {google.wait}{google.win}
      {error && !clash && <p className="svc-setup-error" role="alert">{error}</p>}
      {clash && <div className="svc-q-conn" role="alert"><span>{t('bots.st.stale')}</span>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => { setEdit(null); setError(''); }}>{t('bots.tf.latestOnly')}</button>
        <button type="button" className="btn sm" disabled={!!busy} onClick={() => save(rebase(source, f, latest))}>{t('bots.tf.reapply')}</button>
      </div>}
      <div className="svc-form-f">
        {!isNew && <button type="button" className="btn text danger-text" disabled={!!busy} onClick={() => setDeleting(true)}>{t('bots.action.delete')}</button>}
        <span className="grow" />
        <button type="button" className="btn text" disabled={!!busy} onClick={() => (dirty ? setLeaving(true) : leave())}>{t('common.cancel')}</button>
        <button type="button" className="btn primary" disabled={!!busy || clash || !!need || !!pick || !!when?.error || !!when?.empty} {...SUBMIT_KEY} onClick={() => save()}>{awaitingCreate ? t('bots.tf.checkAgain') : creating ? t('bots.setup.action.create') : t('common.save')}</button>
      </div>
      {deleting && <Confirm title={trg.kind === 'webhook' ? t('bots.hk.deleteAsk') : t('bots.tf.deleteAsk')} danger confirmLabel={t('bots.action.delete')} onConfirm={drop} onClose={() => setDeleting(false)} />}
      {leaving && <Confirm title={t('ui.discardAsk')} cancelLabel={t('ui.keepWriting')} danger confirmLabel={t('common.close')} onConfirm={async () => { setLeaving(false); leave(); }} onClose={() => setLeaving(false)} />}
    </div>
  );
}

/** 자동 실행의 지난 기록: 줄은 결과와 답의 첫 문장, 누르면 봇 홈과 같은 자세히(DM-196) */
function RunHistory({ runs, now, bot, svc, onOpenRoom, onTab, onToast, onRetryRun }) {
  const { t } = useT();
  const [open, setOpen] = useState(null);
  const blocked = svcRunBlock(bot);
  return (
    <div className="svc-hist">
      {runs.map((r) => {
        const ended = ['done', 'failed', 'cancelled'].includes(r.state);
        const line = r.state === 'failed' ? runWhy(r) || failText(r.error) : r.state === 'cancelled' ? stopText(r.error) || t('bots.homeTab.result.cancelled') : r.state === 'done' ? firstLine(r.summary?.text, 80) || t('bots.homeTab.noSummary') : t(r.state === 'waiting_mac' ? 'bots.tf.waiting' : 'bots.tf.running');
        return (
          <React.Fragment key={r.id}>
            <div className={`svc-res${r.state === 'failed' ? ' failed' : ''}`}>
              <button type="button" className="svc-res-main" aria-expanded={ended ? open === r.id : undefined} disabled={!ended} onClick={() => setOpen(open === r.id ? null : r.id)}>
                <small>{r.state === 'failed' && <><em>{t('bots.homeTab.result.failed')}</em> · </>}{line}</small>
              </button>
              <span className="svc-res-at">{[agoText(r.createdAt, now), r.usage?.ms ? tookShown(r.usage.ms) : ''].filter(Boolean).join(' · ')}</span>
              {onRetryRun && canRetryRun(r) && (r.state === 'failed' || open === r.id) && <RetryButton aria-disabled={blocked ? true : undefined} title={blocked || undefined} onClick={() => onRetryRun(r)}>{t('ai.chat.retry')}</RetryButton>}
            </div>
            {open === r.id && <RunDetail bot={bot} svc={svc} r={r} onOpenRoom={onOpenRoom} onTab={onTab} onToast={onToast} />}
          </React.Fragment>
        );
      })}
    </div>
  );
}

/** 이 봇에서 켠 연결(규칙에서 고를 저장소·프로젝트·채널·라벨·캘린더). 켜지 않은 서비스는 빠져요 → { github?, gitlab?, jira?, slack?, gmail?, calendar? } */
function useExtConnectors(bot, user) {
  const links = useBotLinks(bot, user?.features?.svcBotConnectors === true);
  const list = links.list.filter((c) => c.state === 'on');
  const has = (id) => list.some((c) => c.provider === id);
  const slack = useProviderBot('slack', bot, has('slack')); // 봇이 들어간 채널
  // Gmail 라벨·캘린더 목록은 이 Mac 의 Google 로그인으로 읽어요(실행 Mac 이 아니거나 로그인 전이면 기본값만)
  const labels = useSvcRead('google:labels', async () => (await window.room.svcGoogleLabels?.()) || [], { on: has('gmail') });
  const cals = useSvcRead('google:calendars', async () => (await window.room.svcGoogleCalendars?.()) || [], { on: has('calendar') });
  const out = {};
  for (const k of list) if (EXT.includes(k.provider)) out[k.provider] = { scopes: k.scopes || [], ...(k.provider === 'gmail' ? { draft: draftNeed(k, bot) } : {}) };
  if (out.slack) Object.assign(out.slack, { channels: slack.data?.channels || null, handle: slack.data?.app?.handle || '', error: slack.error, reload: slack.load });
  if (out.gmail) out.gmail.labels = labels.data || [];
  if (out.calendar) out.calendar.calendars = cals.data || [];
  return { ext: out, failed: links.failed, loaded: links.loaded, reload: links.load };
}

export default function ServiceBotTriggers({ bot, svc, rooms = [], roomTitle, onTab, onToast, onDirty, onOpenRoom, onRetryRun = null, view, now, user, top = 0, onMessageAdmin = null }) {
  const { t } = useT();
  const { ext, failed: extFailed, loaded: extLoaded, reload: extReload } = useExtConnectors(bot, user);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  // 목록 ↔ 하나: 펼치지 않고 이 칸 안에서 옮겨 가요(아래 것이 밀리지 않게). page: null | { id } | { draft? }
  // 보던 자리는 다른 화면에 갔다 와도 그대로예요. 카드·알림에서 온 것(view)은 처음 한 번만 열어요(jump).
  const [at, setAt] = useKept(`auto:${svc.scope}:${bot.id}:page`, null);
  const setPage = (next) => setAt((cur) => ({ ...cur, page: next }));
  const sent = view?.draft ? { draft: view.draft } : view?.trigger ? { id: view.trigger } : null;
  const mark = sent ? `${view.jump || ''}:${JSON.stringify(sent)}` : '';
  const page = mark && at?.mark !== mark ? sent : at?.page ?? null;
  const [busy, run] = useBusy();
  const all = plainTriggers(svc.triggers[bot.id]); // 둘러보기·기억 정리는 아래 줄(AutoRows)에서
  const runs = svc.runs[bot.id] || [];
  useEffect(() => { if (mark) setAt((cur) => ({ page: sent, mark, card: sent.draft || cur?.card || null })); }, [mark]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (top) setPage(null); }, [top]); // eslint-disable-line react-hooks/exhaustive-deps
  // 고치던 것: 목록 줄의 "수정하던 것이 있어요"와 설정 목록의 점
  const drafted = (trg, d) => !!keptValue(formKey(svc.scope, bot.id, trg, d))?.edit;
  const resume = drafted(null) ? {} : at?.card && drafted(null, at.card) ? { draft: at.card } : null; // 만들다 만 것
  const [, redraw] = useState(0);
  useEffect(() => { onDirty?.(!!resume || all.some((x) => drafted(x))); }); // eslint-disable-line react-hooks/exhaustive-deps
  const unread = svc.triggers[bot.id] === undefined; // 아직 못 읽음(없음으로 보이지 않게, MA6a-17)
  const failed = !!svc.failed?.[bot.id]?.triggers;
  const many = all.length >= MANY_TRIGGERS;
  const titleOf = (trg) => triggerTitle(trg, bot.name, (c) => (ext.slack?.channels || []).find((x) => x.id === c)?.name || c);
  const whatOf = (trg) => firstLine(trg.instructions, 70) || (trg.kind === 'mention' ? titleOf(trg) : trg.action === 'raw' ? t('bots.homeTab.jobAsIs') : t('bots.homeTab.jobDefault'));
  const shown = useMemo(() => {
    const key = many ? query.trim().toLowerCase() : '';
    const list = all.filter((trg) => triggerFilter(trg, runs, many ? filter : 'all') && (!key || `${titleOf(trg)} ${trg.instructions || ''}`.toLowerCase().includes(key)));
    const at = (trg) => Date.parse(lastRunOf(trg.id, runs)?.createdAt || trg.lastAt || '') || 0;
    return list.sort((a, b) => (many && sort === 'name' ? whatOf(a).localeCompare(whatOf(b), 'ko') : at(b) - at(a)));
  }, [all, runs, many, filter, query, sort, bot.name, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggle = (trg, on) => run(`t:${trg.id}`, async () => {
    try { if (on && !await approveAuto(svc, bot, trg)) return; await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${trg.id}`, { state: on ? 'on' : 'paused' }); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const tabFilter = radioTabs(FILTERS.map(([k]) => filter === k));
  const cur = page?.id ? all.find((x) => x.id === page.id) : null;
  if (page && (cur || !page.id)) {
    const hist = cur ? runs.filter((r) => r.triggerId === cur.id) : [];
    return (
      <div className="svc-scroll svc-auto-page">
        <button type="button" className="svc-back" onClick={() => setPage(null)}><Icon.Left size={14} />{t('bots.autos.back')}</button>
        <h2>{cur ? whatOf(cur) : t('bots.tf.newTrigger')}</h2>
        <TriggerForm key={formKey('', bot.id, cur, page.draft)} bot={bot} svc={svc} trg={cur || undefined} draft={page.draft} rooms={rooms} roomTitle={roomTitle} onTab={onTab} onDirty={() => redraw((n) => n + 1)} onToast={onToast} isNew={!cur} ext={ext} extFailed={extFailed} extLoaded={extLoaded} onExtRetry={extReload} onMessageAdmin={onMessageAdmin} onDone={() => setPage(null)} />
        {hist.length > 0 && <section className="svc-q"><h3>{t('bots.autos.history')}</h3><RunHistory runs={hist} now={now} bot={bot} svc={svc} onOpenRoom={onOpenRoom} onTab={onTab} onToast={onToast} onRetryRun={onRetryRun} /></section>}
      </div>
    );
  }
  return (
    <div className="svc-scroll">
      <div className="svc-pane-h">
        <h2>{t('bots.autos.back')}</h2>
        <button type="button" className="btn sm text" onClick={() => onTab('chat')}>{t('bots.autos.byTalk')}</button>
        <button type="button" className="btn sm primary" onClick={() => setPage({})}><Icon.Plus size={13} />{t('bots.autos.addNew')}</button>
      </div>
      {many && (
        <div className="svc-trig-top">
          <SlideGroup className="svc-filters" role="radiogroup" aria-label={t('bots.tf.filterAria')} onKeyDown={radioKeys}>
            {FILTERS.map(([k], i) => {
              const label = t(`bots.tf.filter.${k}`);
              const n = all.filter((trg) => triggerFilter(trg, runs, k)).length;
              return <button key={k} type="button" role="radio" aria-checked={filter === k} tabIndex={tabFilter(i)} className={`svc-filter${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{label} <span>{num(n)}</span></button>;
            })}
          </SlideGroup>
          <label className="side-find side-find-input svc-trig-find"><Icon.Search size={13} /><input value={query} placeholder={t('bots.tf.find')} aria-label={t('bots.tf.find')} onChange={(e) => setQuery(e.target.value)} /></label>
          <Select size="sm" value={sort} onChange={setSort} aria-label={t('bots.tf.sortAria')} scratch options={[{ value: 'recent', label: t('bots.tf.sortRecent') }, { value: 'name', label: t('bots.dlg.name') }]} />
        </div>
      )}
      {resume && <button type="button" className="svc-auto-resume" onClick={() => setPage(resume)}><Icon.Edit size={14} /><span>{t('bots.autos.resume')}</span><Icon.Right size={13} /></button>}
      {unread && (failed ? <LoadFail onRetry={() => svc.loadBot(bot.id)} /> : <div className="svc-loading" role="status"><LoadingText text={t('common.loading')} /></div>)}
      {!unread && !all.length && <div className="svc-auto-none"><b>{t('bots.autos.empty')}</b></div>}
      {all.length > 0 && !shown.length && <p className="svc-mut svc-pad">{t('bots.tf.noMatch')}</p>}
      {shown.length > 0 && (
        <div className="svc-autos">
          {shown.map((trg) => {
            const last = lastRunOf(trg.id, runs);
            const on = trg.state === 'on';
            const when = trg.kind === 'mention' && !trg.instructions ? '' : titleOf(trg);
            return (
              <div key={trg.id} className={`svc-line trig${on ? '' : ' off'}`}>
                <TriggerIcon kind={trg.kind} />
                <button type="button" className="svc-line-text as-btn" onClick={() => setPage({ id: trg.id })}>
                  <b>{whatOf(trg)}</b>
                  <small>{last?.state === 'failed' && <><em>{t('bots.homeTab.result.failed')}</em> · </>}{[drafted(trg) ? t('bots.autos.editing') : '', trg.broken ? t('bots.homeTab.brokenTime') : '', hookWaitText(trg, !!ext[trg.hook?.preset]), !on && PAUSED_WHY[trg.pausedBy] ? t(PAUSED_WHY[trg.pausedBy]) : '', trg.targetRoom ? `${when} → ${roomTitle(trg.targetRoom)}` : when, on && trg.nextAt ? t('bots.autos.rowNext', { day: dayOf(trg.nextAt, now) }) : '', !on && !hookWaits(trg) && ORIGIN_TAG[trg.origin] ? ORIGIN_TAG[trg.origin] : ''].filter(Boolean).join(' · ')}</small>
                </button>
                <Toggle checked={on} label={whatOf(trg)} disabled={!!busy || (!on && (bot.state === 'paused' || trg.broken))} onChange={(v) => toggle(trg, v)} />
              </div>
            );
          })}
        </div>
      )}
      <section className="svc-set flat">
        <div className="svc-set-h">{t('bots.st.autoHead')} <small>{t('bots.st.autoHint')}</small></div>
        <AutoRows bot={bot} svc={svc} onToast={onToast} Row={AutoRow} now={now} />
      </section>
    </div>
  );
}
function AutoRow({ title, sub, mark, toggle, children }) {
  return <div className="svc-set-row sw"><div className="svc-set-k"><b>{title}{mark}</b><small>{sub}</small>{children}</div>{toggle}</div>;
}
