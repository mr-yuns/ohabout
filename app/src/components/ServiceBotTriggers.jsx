import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Confirm, Icon, Menu, MenuItem, Select, Seg, SlideGroup, Toggle, radioKeys, radioTabs } from '../ui.jsx';
import { SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import { EVENTS } from '../../core/hookPresets/events.mjs';
import { failText } from '../lib/svcText.js';
import { GithubRuleFields, ghRuleOf, ghRuleOut, ghSentence } from './ServiceBotGithub.jsx';
import { JiraRuleFields, jiraRuleOf, jiraRuleOut } from './ServiceBotJira.jsx';
import { SlackRuleFields, slackRuleOf, slackRuleOut } from './ServiceBotSlack.jsx';
import { slackRuleSentence, glRuleSentence, jiraRuleSentence } from '../lib/svcText.js';
import { CalendarRuleFields, GmailRuleFields, calendarRuleOf, calendarRuleOut, calendarRuleSentence, gmailRuleOf, gmailRuleOut, gmailRuleSentence } from './ServiceBotGoogle.jsx';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import {
  KIND_LABEL, ORIGIN_TAG, PRESET_LABEL, weekdayName, agoText, firstLine, lastRunOf, nextText, scheduleForm, scheduleFromForm, took, triggerFilter, triggerSentence, triggerTitle,
} from '../lib/serviceBots.js';
import { useT } from '../lib/i18n.jsx';
import { tTable } from '../lib/tTable.js';
import { t as tNow } from '../../core/i18n/index.mjs';

// 봇 자세히의 트리거 탭(서비스 봇 설계안 7.3.3): 목록(거르기 칩·찾기·정렬) + 줄을 열면 개요(폼)·실행 기록.
// 만드는 길은 대화가 먼저이고(결정 32), [트리거 더하기] 메뉴의 [폼으로 만들기]가 보조예요. 폼으로 만든 트리거는 켜진 채 생겨요(내가 직접 만든 것).
// 지금 서버에 있는 종류: 예약·웹훅(범용·GitHub·GitLab·Jira 프리셋)·멘션·GitHub 앱 연결 규칙(이벤트 묶음 13개, PR 9)·GitLab 규칙(같은 묶음)·Jira 규칙(묶음 6개, PR 10).
// Gmail(새 이메일)·Google Calendar(곧 시작할 일정·새 초대) 규칙(PR 12): 이 Mac 이 1분마다 확인해요. 원본에도 답 = 이메일 스레드에 답장 초안 / 일정 설명에 메모.
// 연결 규칙은 봇에서 그 연결을 켰을 때만 고를 수 있어요.

const FILTERS = ['all', 'on', 'paused', 'failed', 'never'].map((k) => [k]);
// 트리거가 이만큼 넘어야 거르기·검색·정렬을 보여요(그보다 적으면 한눈에 보여요)
const MANY_TRIGGERS = 6;
const EVERY = [...['hour', 'day', 'weekdays', 'week'].map((value) => ({ value, get label() { return tNow(`bots.tf.every.${value}`); } })), { value: 'cron', label: 'cron' }];
const EVENT_LABEL = tTable('bots.tf.event', {
  'pull_request.opened': 'prOpened', 'pull_request.closed': 'prClosed', 'pull_request.merged': 'prMerged', 'pull_request.reopened': 'prReopened', 'pull_request.review_requested': 'reviewRequested', 'pull_request.ready_for_review': 'readyForReview',
  'issues.opened': 'issueOpened', 'issues.closed': 'issueClosed', 'issues.reopened': 'issueReopened', 'issues.assigned': 'assigned', 'workflow_run.failed': 'ciFailed',
  'merge_request.open': 'mrOpened', 'merge_request.close': 'mrClosed', 'merge_request.merge': 'mrMerged', 'merge_request.reopen': 'mrReopened', 'merge_request.approved': 'mrApproved', 'merge_request.reviewers': 'reviewers',
  'pipeline.failed': 'pipelineFailed', 'note.merge_request': 'mrComment', 'note.issue': 'issueComment', 'issue.open': 'issueOpened', 'issue.close': 'issueClosed', 'issue.reopen': 'issueReopened',
  issue_created: 'issueOpened', issue_status: 'jiraStatus', issue_assignee: 'jiraAssignee', comment_created: 'jiraComment',
});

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

function TriggerForm({ bot, trg, draft, svc, roomTitle, onDone, onToast, isNew = false, ext = {} }) {
  const { t } = useT();
  const github = ext.github || null;
  const [edit, setEdit] = useState(null);
  const [created, setCreated] = useState(null); // 첫 요청은 끝났고 초기 지시문 저장만 남았어요.
  const creationId = useRef(null);
  const [awaitingCreate, setAwaitingCreate] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [hook, setHook] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [busy, run] = useBusy();
  const latest = trg ?? (created && ((svc.triggers[bot.id] || []).find((row) => row.id === created.id) ?? created));
  const source = edit ? edit.source : latest;
  const original = initialForm(source, draft);
  const f = edit?.values ?? original;
  const creating = isNew && !created;
  const conflict = !!source && ((source.configVersion ?? source.updatedAt) !== (latest?.configVersion ?? latest?.updatedAt) || source.rev !== latest?.rev);
  const update = (fn) => { if (!busy && !awaitingCreate) setEdit((cur) => ({ source, values: fn(cur?.values ?? original) })); };
  const set = (patch) => update((x) => ({ ...x, ...patch }));
  const setSched = (patch) => update((x) => ({ ...x, sched: { ...x.sched, ...patch } }));
  const resolveConflict = (keep) => {
    setEdit(keep ? { source: latest, values: reapplyTriggerEdits(original, f, initialForm(latest, draft)) } : null);
    setStale(false);
    setError('');
  };
  const kinds = [{ value: 'schedule', label: KIND_LABEL.schedule }, { value: 'webhook', label: KIND_LABEL.webhook }, { value: 'mention', label: KIND_LABEL.mention, disabled: (svc.triggers[bot.id] || []).some((x) => x.kind === 'mention') },
    ...EXT.filter((p) => ext[p] || trg?.kind === p).map((p) => ({ value: p, label: EXT_LABEL[p] }))];
  const places = (bot.places || []).map((p) => ({ value: String(p.roomId), label: roomTitle(p.roomId) }));
  const schedule = scheduleFromForm(f.sched);
  const ro = { room: f.room ? roomTitle(f.room) : '', action: f.action, replySource: f.replySource };
  const sentence = f.kind === 'github' ? ghSentence(f.gh, ro) : f.kind === 'gitlab' ? glRuleSentence(f.gh, ro) : f.kind === 'jira' ? jiraRuleSentence(f.jira, ro) : f.kind === 'slack' ? slackRuleSentence(f.slack, { ...ro, channelName: (c) => (ext.slack?.channels || []).find((x) => x.id === c)?.name || c }) : f.kind === 'gmail' ? gmailRuleSentence(f.gmail, { ...ro, labelName: (l) => (ext.gmail?.labels || []).find((x) => x.id === l)?.name || l }) : f.kind === 'calendar' ? calendarRuleSentence(f.calendar, { ...ro, calendarName: (c) => (ext.calendar?.calendars || []).find((x) => x.id === c)?.name || c }) : triggerSentence({ kind: f.kind, schedule: f.sched.every === 'cron' ? { cron: f.sched.cron, tz: f.sched.tz } : { cron: cronOf(f.sched), tz: f.sched.tz }, preset: f.preset, action: f.action, room: f.room ? roomTitle(f.room) : '', events: f.events });
  const save = () => run('save', async () => {
    if (conflict || stale) return;
    setError('');
    try {
      const filter = f.kind === 'webhook' && f.preset !== 'generic' ? { events: f.events, branches: f.branches.split(',').map((x) => x.trim()).filter(Boolean) } : undefined;
      let body = {};
      if (creating) {
        creationId.current ??= crypto.randomUUID();
        body = { kind: f.kind, creationId: creationId.current, ...(f.kind === 'mention' ? {} : { action: f.kind === 'schedule' ? 'ai' : f.action, targetRoom: f.room }), ...(f.kind === 'schedule' ? { schedule, missed: f.missed } : {}), ...(f.kind === 'webhook' ? { preset: f.preset, ...(filter ? { filter } : {}) } : {}),
          ...(EXT.includes(f.kind) ? { events: extEvents(f), replySource: f.replySource } : {}) };
      } else {
        if (source.kind !== 'mention') { if (original.room !== f.room) body.targetRoom = f.room; if (['webhook', ...EXT].includes(source.kind) && original.action !== f.action) body.action = f.action; }
        if (EXT.includes(source.kind)) {
          const events = extEvents(f);
          if (differs(events, extEvents(original))) body.events = events;
          if (original.replySource !== f.replySource) body.replySource = f.replySource;
        }
        if (source.kind === 'schedule') { if (differs(original.sched, f.sched)) body.schedule = schedule; if (original.missed !== f.missed) body.missed = f.missed; }
        if (filter && (differs(original.events, f.events) || original.branches !== f.branches)) body.filter = filter;
      }
      const text = f.kind === 'mention' || (['webhook', ...EXT].includes(f.kind) && f.action === 'raw') ? '' : f.instructions.trim();
      // 원본 답 전 내 확인(M3)은 지시문과 함께 잠가 둬요(서버가 읽지 못함). 기본 켬이라 끈 것만 저장돼요.
      const confirmChanged = EXT.includes(f.kind) && f.replyConfirm !== (source ? source.replyConfirm !== false : true);
      const saveText = text !== (source?.instructions || '') || confirmChanged;
      if (saveText && source?.instructionsError) { setError(t('bots.tf.needOtherMac')); return; }
      const options = saveText ? { text, replyConfirm: f.replyConfirm, baseRev: source?.rev } : null;
      if (!creating && (saveText || Object.keys(body).length) && source.configVersion) body.configVersion = source.configVersion;
      const r = creating || saveText || Object.keys(body).length ? await window.room.svcBotSaveTrigger(bot.id, source?.id ?? null, body, options) : { trigger: source };
      setAwaitingCreate(false);
      if (r.hook) setHook(r.hook);
      if (r.setupError) {
        setCreated(r.trigger);
        setEdit({ source: r.trigger, values: f });
        setError(t('bots.tf.partial', { error: r.setupError }));
        await svc.loadBot(bot.id);
        return;
      }
      await svc.loadBot(bot.id);
      setCreated(null);
      setEdit(null);
      onToast(r.replayed ? (f.kind === 'webhook' ? t('bots.tf.foundHook') : t('bots.tf.opened'))
        : creating ? t('bots.tf.created') : t('bots.tf.saved'));
      if (!hook && !r.hook) onDone(r.trigger.id);
    } catch (e) {
      if (e.code === 'svc_trigger_create_uncertain') {
        setAwaitingCreate(true);
        setError(t('bots.tf.unconfirmed'));
        await svc.loadBot(bot.id);
        return;
      }
      setAwaitingCreate(false);
      if (e.code !== 'stale') { setError(e.message); return; }
      setStale(true);
      await svc.loadBot(bot.id);
    }
  });
  const drop = () => run('drop', async () => {
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/triggers/${trg.id}`); await svc.loadBot(bot.id); onToast(t('bots.tf.deleted')); onDone(null); } catch (e) { setDeleting(false); setError(e.message); }
  });
  const onKey = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } };
  const hookReceipt = hook && (
    <div className="svc-hook-once">
      <div><span>{t('bots.svcChat.hookUrl')}</span><code>{hook.url}</code></div>
      <div><span>{t('bots.svcChat.hookSecret')}</span><code>{hook.secret}</code></div>
      <small><Icon.Lock size={11} />{t('bots.tf.secretNote')}</small>
    </div>
  );
  if (hook && !created) {
    return (
      <div className="svc-form">
        {hookReceipt}
        <div className="svc-form-f"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => onDone(null)}>{t('bots.tf.done')}</button></div>
      </div>
    );
  }
  return (
    <div className="svc-form" onKeyDown={onKey}>
      {hookReceipt}
      <fieldset className="svc-form" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} disabled={!!busy || awaitingCreate}>
      {creating && <div className="svc-form-row"><span className="svc-form-k">{t('bots.tf.type')}</span><div className="svc-form-v"><Seg value={f.kind} onChange={(kind) => set({ kind })} options={kinds} aria-label={t('bots.tf.typeAria')} /></div></div>}
      {f.kind === 'schedule' && (
        <div className="svc-form-row">
          <span className="svc-form-k">{t('bots.tf.when')}<small>{f.sched.tz}</small></span>
          <div className="svc-form-v">
            <Seg value={f.sched.every} onChange={(every) => setSched({ every })} options={EVERY} aria-label={t('bots.tf.repeat')} />
            <div className="svc-form-line">
              {f.sched.every === 'week' && <Select size="sm" value={String(f.sched.day)} onChange={(v) => setSched({ day: Number(v) })} aria-label={t('bots.tf.dayAria')} options={Array.from({ length: 7 }, (_, i) => ({ value: String(i), label: weekdayName(i) }))} />}
              {['day', 'weekdays', 'week'].includes(f.sched.every) && <input className="input sm" type="time" value={f.sched.time} onChange={(e) => setSched({ time: e.target.value })} aria-label={t('bots.tf.time')} />}
              {f.sched.every === 'hour' && <label className="svc-inline"><input className="input sm num" type="number" min={0} max={59} value={f.sched.minute} onChange={(e) => setSched({ minute: Math.max(0, Math.min(59, Number(e.target.value) || 0)) })} aria-label={t('bots.tf.minute')} />{t('bots.tf.minuteSuffix')}</label>}
              {f.sched.every === 'cron' && <input className="input sm mono" value={f.sched.cron} placeholder={t('bots.tf.cronPh')} onChange={(e) => setSched({ cron: e.target.value })} aria-label="cron" />}
              {trg?.nextAt && trg.state === 'on' && <span className="svc-mut">{t('bots.homeTab.next', { when: nextText(trg.nextAt) })}</span>}
            </div>
            <div className="svc-form-line"><span className="svc-mut">{t('bots.tf.missed')}</span><Seg value={f.missed} onChange={(missed) => set({ missed })} options={[{ value: 'once', label: t('bots.tf.catchUp') }, { value: 'skip', label: t('bots.tf.skip') }]} aria-label={t('bots.tf.missedAria')} /></div>
          </div>
        </div>
      )}
      {f.kind === 'webhook' && (
        <>
          <div className="svc-form-row">
            <span className="svc-form-k">{t('bots.tf.source')}</span>
            <div className="svc-form-v">
              {creating ? <Seg value={f.preset} onChange={(preset) => set({ preset, events: [] })} options={Object.entries(PRESET_LABEL).map(([value, label]) => ({ value, label }))} aria-label={t('bots.tf.presetAria')} /> : <span><b>{PRESET_LABEL[f.preset]}</b> <span className="svc-mut">{t('bots.tf.presetFixed')}</span></span>}
              <small className="svc-mut">{f.preset === 'generic' ? t('bots.tf.genericNote') : t('bots.tf.presetNote', { preset: PRESET_LABEL[f.preset] })}</small>
            </div>
          </div>
          {f.preset !== 'generic' && (
            <div className="svc-form-row">
              <span className="svc-form-k">{t('bots.tf.what')}<small>{t('bots.tf.whatHint')}</small></span>
              <div className="svc-form-v">
                <div className="svc-events">
                  {(EVENTS[f.preset] || []).map((ev) => (
                    <label key={ev} className={`svc-event${f.events.includes(ev) ? ' on' : ''}`}>
                      <Toggle checked={f.events.includes(ev)} label={EVENT_LABEL[ev] || ev} onChange={(on) => set({ events: on ? [...f.events, ev] : f.events.filter((x) => x !== ev) })} />
                      <span>{EVENT_LABEL[ev] || ev}</span>
                    </label>
                  ))}
                </div>
                <div className="svc-form-line"><span className="svc-mut">{t('bots.tf.branch')}</span><input className="input sm" value={f.branches} placeholder={t('bots.tf.branchPh')} onChange={(e) => set({ branches: e.target.value })} aria-label={t('bots.tf.branchAria')} /></div>
              </div>
            </div>
          )}
          <div className="svc-form-row">
            <span className="svc-form-k">{t('bots.tf.action')}</span>
            <div className="svc-form-v"><Seg value={f.action} onChange={(action) => set({ action })} options={[{ value: 'ai', label: t('bots.setup.row.handToAgent') }, { value: 'raw', label: t('bots.hk.raw') }]} aria-label={t('bots.tf.action')} /></div>
          </div>
        </>
      )}
      {EXT.includes(f.kind) && (
        <>
          {f.kind === 'gmail' ? <GmailRuleFields rule={f.gmail} setRule={(gmail) => set({ gmail })} labels={ext.gmail?.labels || []} />
            : f.kind === 'calendar' ? <CalendarRuleFields rule={f.calendar} setRule={(calendar) => set({ calendar })} calendars={ext.calendar?.calendars || []} />
            : f.kind === 'slack' ? <SlackRuleFields rule={f.slack} setRule={(slack) => set({ slack })} channels={ext.slack?.channels || []} handle={bot.handle} />
            : f.kind === 'jira'
            ? <JiraRuleFields rule={f.jira} setRule={(jira) => set({ jira })} scopes={ext.jira?.scopes || []} prefix={ext.jira?.prefix || '/ohabout'} handle={bot.handle} />
            : <GithubRuleFields rule={f.gh} setRule={(gh) => set({ gh })} scopes={ext[f.kind]?.scopes || []} slug={github?.slug || ''} handle={bot.handle} provider={f.kind} />}
          <div className="svc-form-row">
            <span className="svc-form-k">{t('bots.tf.action')}</span>
            <div className="svc-form-v"><Seg value={f.action} onChange={(action) => set({ action })} options={[{ value: 'ai', label: t('bots.setup.row.handToAgent') }, { value: 'raw', label: t('bots.hk.raw') }]} aria-label={t('bots.tf.action')} /></div>
          </div>
        </>
      )}
      {f.kind !== 'mention' && !(['webhook', ...EXT].includes(f.kind) && f.action === 'raw') && (
        <div className="svc-form-row">
          <span className="svc-form-k">{t('bots.tf.instruction')}</span>
          <div className="svc-form-v"><AutoTextarea className="input svc-textarea" min={56} max={200} value={f.instructions} placeholder={t('bots.tf.instructionPh')} onChange={(e) => set({ instructions: e.target.value })} aria-label={t('bots.svcChat.instructions')} /></div>
        </div>
      )}
      {f.kind !== 'mention' && (
        <div className="svc-form-row">
          <span className="svc-form-k">{t('bots.tf.result')}</span>
          <div className="svc-form-v">
            <Select size="sm" value={f.room ? String(f.room) : ''} onChange={(v) => set({ room: v ? Number(v) : null })} aria-label={t('bots.svcChat.targetLabel')}
              options={[{ value: '', label: t('bots.tf.screenOnly') }, ...places]} />
            {!places.length && <small className="svc-mut">{t('bots.tf.placeFirst')}</small>}
            {EXT.includes(f.kind) && <label className="svc-form-line"><span className="svc-mut">{t('bots.tf.alsoReply')}</span><Toggle checked={f.replySource} label={t('bots.tf.alsoReply')} onChange={(replySource) => set({ replySource })} /><span className="svc-mut">{REPLY_NOTE[f.kind]}</span></label>}
            {EXT.includes(f.kind) && f.replySource && !['gmail', 'calendar'].includes(f.kind) && <label className="svc-form-line"><span className="svc-mut">{t('bots.tf.confirmFirst')}</span><Toggle checked={f.replyConfirm} label={t('bots.tf.confirmFirst')} onChange={(replyConfirm) => set({ replyConfirm })} /><span className="svc-mut">{t('bots.tf.confirmWhy')}</span></label>}
          </div>
        </div>
      )}
      </fieldset>
      <div className="svc-sentence"><Icon.Bolt size={13} /><span>{sentence}</span></div>
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {(conflict || stale) && <div className="svc-setup-error" role="alert">
        <p>{t('bots.tf.conflict')}</p>
        {conflict ? <>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => resolveConflict(false)}>{t('bots.tf.latestOnly')}</button>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => resolveConflict(true)}>{t('bots.tf.reapply')}</button>
        </> : <button type="button" className="btn sm" disabled={!!busy} onClick={() => run('reload', () => svc.loadBot(bot.id))}>{t('bots.tf.reload')}</button>}
      </div>}
      <div className="svc-form-f">
        {!isNew && <button type="button" className="btn sm danger-text" disabled={!!busy} onClick={() => setDeleting(true)}>{t('bots.action.delete')}</button>}
        <span className="grow" />
        <button type="button" className="btn sm text" disabled={!!busy} onClick={() => onDone(created?.id ?? trg?.id ?? null, !created)}>{t('common.cancel')}</button>
        <button type="button" className="btn sm primary" disabled={!!busy || conflict || stale} onClick={save}>{awaitingCreate ? t('bots.tf.checkAgain') : creating ? t('bots.setup.action.create') : t('common.save')} <kbd>⌘↵</kbd></button>
      </div>
      {deleting && <Confirm title={trg.kind === 'webhook' ? t('bots.hk.deleteAsk') : t('bots.tf.deleteAsk')} danger confirmLabel={t('bots.action.delete')} onConfirm={drop} onClose={() => setDeleting(false)} />}
    </div>
  );
}
const cronOf = (f) => (f.every === 'hour' ? `${f.minute} * * * *` : f.every === 'week' ? `${Number(f.time.slice(3))} ${Number(f.time.slice(0, 2))} * * ${f.day}` : `${Number(f.time.slice(3))} ${Number(f.time.slice(0, 2))} * * ${f.every === 'day' ? '*' : '1-5'}`);

function RunHistory({ runs, now }) {
  const { t } = useT();
  if (!runs.length) return <p className="svc-mut svc-pad">{t('bots.tf.noRuns')}</p>;
  return (
    <div className="svc-hist">
      {runs.map((r) => (
        <div key={r.id} className="svc-run">
          <span className={`svc-run-st ${r.state}`}>{r.state === 'done' ? t('bots.homeTab.chip.done') : r.state === 'failed' ? t('bots.homeTab.result.failed') : r.state === 'cancelled' ? t('bots.homeTab.result.cancelled') : r.state === 'waiting_mac' ? t('bots.tf.waiting') : t('bots.tf.running')}</span>
          <b className="svc-run-title">{agoText(r.createdAt, now)}</b>
          <small className="svc-run-where">{r.state === 'failed' ? failText(r.error) : r.summary?.text ? firstLine(r.summary.text, 60) : ''}</small>
          <small className="svc-run-took">{r.usage?.ms ? took(r.usage.ms) : ''}</small>
        </div>
      ))}
    </div>
  );
}

/** 이 봇에서 켠 GitHub·GitLab·Jira 연결(규칙 시트의 저장소·프로젝트·부르는 말). 켜지 않은 공급자는 빠져요 → { github?, gitlab?, jira? } */
function useExtConnectors(bot, user) {
  const on = user?.features?.svcBotConnectors === true;
  const [list, setList] = useState([]);
  const [slackChannels, setSlackChannels] = useState([]); // Slack 규칙의 채널(봇이 들어간 채널, GET /api/svc-bots/:id/slack)
  const [google, setGoogle] = useState({ labels: [], calendars: [] }); // Gmail 라벨·캘린더(이 Mac 의 Google 로그인)
  useEffect(() => {
    if (!on) return undefined;
    let live = true;
    const load = () => window.room.api('GET', `/api/svc-bots/${bot.id}/connectors`).then((r) => {
      if (!live) return;
      const on2 = (r.connectors || []).filter((c) => c.state === 'on');
      setList(on2);
      if (on2.some((c) => c.provider === 'slack')) window.room.api('GET', `/api/svc-bots/${bot.id}/slack`).then((d) => { if (live) setSlackChannels(d.channels || []); }, () => {});
      // Gmail 라벨·캘린더 목록은 이 Mac 의 Google 로그인으로 읽어요(실행 Mac 이 아니거나 로그인 전이면 기본값만)
      if (on2.some((c) => c.provider === 'gmail')) window.room.svcGoogleLabels?.().then((l) => { if (live) setGoogle((g) => ({ ...g, labels: l })); }, () => {});
      if (on2.some((c) => c.provider === 'calendar')) window.room.svcGoogleCalendars?.().then((c) => { if (live) setGoogle((g) => ({ ...g, calendars: c })); }, () => {});
    }, () => {});
    void load();
    const off = window.room.onEvent?.((msg) => { if (msg?.type === 'svc.changed' && msg.botId === bot.id) void load(); });
    return () => { live = false; off?.(); };
  }, [bot.id, on]);
  const out = {};
  for (const k of list) if (EXT.includes(k.provider)) out[k.provider] = { scopes: k.scopes || [], slug: k.provider === 'github' ? k.connection?.extAccount || '' : '', prefix: k.provider === 'jira' ? String(k.how?.[0] || '').split(' ')[0] : '' };
  if (out.slack) out.slack.channels = slackChannels;
  if (out.gmail) out.gmail.labels = google.labels;
  if (out.calendar) out.calendar.calendars = google.calendars;
  return out;
}

export default function ServiceBotTriggers({ bot, svc, roomTitle, onTab, onToast, view, now, user }) {
  const { t } = useT();
  const ext = useExtConnectors(bot, user);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('recent');
  const [open, setOpen] = useState(view?.trigger ?? null);
  const [sub, setSub] = useState('form');
  const [adding, setAdding] = useState(view?.draft ? { draft: view.draft } : null);
  const [menu, setMenu] = useState(null);
  const [busy, run] = useBusy();
  const all = plainTriggers(svc.triggers[bot.id]); // 둘러보기·기억 정리는 설정 탭 "자동"에서
  const runs = svc.runs[bot.id] || [];
  useEffect(() => { if (view?.trigger) setOpen(view.trigger); }, [view?.trigger]);
  // 설정 화면이 이미 열려 있을 때 다른 묶음·대화 카드에서 [수정]·[예약 만들기]로 부르면 새 트리거 폼을 그 자리에서 열어요
  useEffect(() => { if (view?.draft) { setAdding({ draft: view.draft }); setOpen(null); } }, [view?.draft, view?.jump]);
  // 거르기·검색·정렬은 트리거가 많을 때만(r3 D6: 몇 개 안 될 때는 [트리거 더하기] 하나만)
  const many = all.length >= MANY_TRIGGERS;
  const shown = useMemo(() => {
    const key = many ? query.trim().toLowerCase() : '';
    const list = all.filter((trg) => triggerFilter(trg, runs, many ? filter : 'all') && (!key || `${triggerTitle(trg, bot.name)} ${trg.instructions || ''}`.toLowerCase().includes(key)));
    const at = (trg) => Date.parse(lastRunOf(trg.id, runs)?.createdAt || trg.lastAt || '') || 0;
    return list.sort((a, b) => (many && sort === 'name' ? triggerTitle(a, bot.name).localeCompare(triggerTitle(b, bot.name), 'ko') : at(b) - at(a)));
  }, [all, runs, many, filter, query, sort, bot.name, t]); // 이름 검색·정렬이 번역된 제목을 쓰므로 언어가 바뀌면 다시
  const groups = ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar', 'schedule', 'webhook', 'mention'].map((k) => ({ k, list: shown.filter((trg) => trg.kind === k) })).filter((g) => g.list.length);
  const toggle = (trg, on) => run(`t:${trg.id}`, async () => {
    try { await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${trg.id}`, { state: on ? 'on' : 'paused' }); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const tabFilter = radioTabs(FILTERS.map(([k]) => filter === k));
  return (
    <div className="svc-scroll">
      <div className="svc-trig-top">
        {!all.length && <p className="svc-mut">{t('bots.tf.empty')}</p>}
        {many && (
          <>
            <SlideGroup className="svc-filters" role="radiogroup" aria-label={t('bots.tf.filterAria')} onKeyDown={radioKeys}>
              {FILTERS.map(([k], i) => {
                const label = t(`bots.tf.filter.${k}`);
                const n = all.filter((trg) => triggerFilter(trg, runs, k)).length;
                return <button key={k} type="button" role="radio" aria-checked={filter === k} tabIndex={tabFilter(i)} className={`svc-filter${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{label} <span>{n}</span></button>;
              })}
            </SlideGroup>
            <label className="side-find side-find-input svc-trig-find"><Icon.Search size={13} /><input value={query} placeholder={t('bots.tf.find')} aria-label={t('bots.tf.find')} onChange={(e) => setQuery(e.target.value)} /></label>
            <Select size="sm" value={sort} onChange={setSort} aria-label={t('bots.tf.sortAria')} scratch options={[{ value: 'recent', label: t('bots.tf.sortRecent') }, { value: 'name', label: t('bots.dlg.name') }]} />
          </>
        )}
        <button type="button" className="btn sm primary" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.Plus size={13} />{t('bots.tf.add')}</button>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={230} label={t('bots.tf.add')}>
            <MenuItem icon={<Icon.Chat size={14} />} hint={t('bots.tf.recommended')} onClick={() => { setMenu(null); onTab('chat'); }}>{t('bots.tf.viaChat')}</MenuItem>
            <MenuItem icon={<Icon.Edit size={14} />} onClick={() => { setMenu(null); setAdding({}); setOpen(null); }}>{t('bots.tf.viaForm')}</MenuItem>
          </Menu>
        )}
      </div>
      {adding && (
        <div className="svc-card svc-new">
          <div className="svc-new-h"><b>{t('bots.tf.newTrigger')}</b></div>
          <TriggerForm bot={bot} svc={svc} draft={adding.draft} roomTitle={roomTitle} onToast={onToast} isNew ext={ext} onDone={(id, cancelled) => { setAdding(null); if (id && !cancelled) setOpen(id); }} />
        </div>
      )}
      {all.length > 0 && !shown.length && <p className="svc-mut svc-pad">{t('bots.tf.noMatch')}</p>}
      {groups.length > 0 && (
        <div className="svc-card svc-trig-list">
          {groups.map((g) => (
            <React.Fragment key={g.k}>
              <div className="svc-trig-g">{KIND_LABEL[g.k]}</div>
              {g.list.map((trg) => {
                const last = lastRunOf(trg.id, runs);
                const on = trg.state === 'on';
                const isOpen = open === trg.id;
                const hist = runs.filter((r) => r.triggerId === trg.id);
                return (
                  <div key={trg.id} className={`svc-trig${isOpen ? ' open' : ''}`}>
                    <div className="svc-trig-row">
                      <button type="button" className="svc-trig-main" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : trg.id); setSub('form'); }}>
                        <Icon.Right size={12} className="svc-chev" />
                        <TriggerIcon kind={trg.kind} />
                        <span className="svc-trig-t">
                          <b>{triggerTitle(trg, bot.name, (c) => (ext.slack?.channels || []).find((x) => x.id === c)?.name || c)}{trg.instructions ? ` · ${firstLine(trg.instructions, 28)}` : ''}{trg.targetRoom && <> <Icon.Right size={11} /> <SvcRoomChip id={trg.targetRoom} title={roomTitle(trg.targetRoom)} /></>}{!on && ORIGIN_TAG[trg.origin] && <span className="svc-chip">{ORIGIN_TAG[trg.origin]}</span>}</b>
                          {trg.kind === 'schedule' && on && trg.nextAt && <small>{t('bots.homeTab.next', { when: nextText(trg.nextAt, now) })}</small>}
                        </span>
                      </button>
                      <span className={`svc-act${trg.action === 'raw' ? ' raw' : ''}`}>{trg.kind === 'mention' ? t('bots.tf.actCall') : trg.action === 'raw' ? t('bots.tf.actRaw') : t('bots.tf.actAgent')}</span>
                      <span className="svc-last"><i className={`svc-dot ${last?.state === 'failed' ? 'bad' : last?.state === 'done' ? 'ok' : 'idle'}`} />{last ? agoText(last.endedAt || last.createdAt, now) : t('bots.tf.filter.never')}</span>
                      <Toggle checked={on} label={on ? t('bots.homeTab.on') : t('bots.paused')} disabled={!!busy} onChange={(v) => toggle(trg, v)} />
                    </div>
                    {isOpen && (
                      <div className="svc-trig-open">
                        <SlideGroup className="svc-subtabs" role="tablist">
                          <button type="button" role="tab" aria-selected={sub === 'form'} className={sub === 'form' ? 'on' : ''} onClick={() => setSub('form')}>{t('bots.tf.overview')}</button>
                          <button type="button" role="tab" aria-selected={sub === 'runs'} className={sub === 'runs' ? 'on' : ''} onClick={() => setSub('runs')}>{t('bots.tf.runsTab', { n: hist.length })}</button>
                        </SlideGroup>
                        {sub === 'form'
                          ? <TriggerForm key={trg.id} bot={bot} trg={trg} svc={svc} roomTitle={roomTitle} onToast={onToast} onDone={(id, cancelled) => setOpen(cancelled ? null : id)} ext={ext} />
                          : <RunHistory runs={hist} now={now} />}
                      </div>
                    )}
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>
      )}
    </div>
  );
}
