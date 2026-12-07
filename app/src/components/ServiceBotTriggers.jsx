import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, Confirm, Icon, Menu, MenuItem, Select, Seg, Toggle, radioKeys, radioTabs } from '../ui.jsx';
import { SvcRoomChip, TriggerIcon, useBusy } from './ServiceBotParts.jsx';
import { EVENTS } from '../../core/hookPresets/events.mjs';
import { failText } from '../../core/serviceBotText.mjs';
import { GithubRuleFields, ghRuleOf, ghRuleOut, ghSentence } from './ServiceBotGithub.jsx';
import { JiraRuleFields, jiraRuleOf, jiraRuleOut } from './ServiceBotJira.jsx';
import { SlackRuleFields, slackRuleOf, slackRuleOut } from './ServiceBotSlack.jsx';
import { slackRuleSentence } from '../../core/hookPresets/slack.mjs';
import { glRuleSentence } from '../../core/hookPresets/gitlab.mjs';
import { jiraRuleSentence } from '../../core/hookPresets/jira.mjs';
import { CalendarRuleFields, GmailRuleFields, calendarRuleOf, calendarRuleOut, calendarRuleSentence, gmailRuleOf, gmailRuleOut, gmailRuleSentence } from './ServiceBotGoogle.jsx';
import { plainTriggers } from '../../core/serviceBotAuto.mjs';
import {
  KIND_LABEL, ORIGIN_TAG, PRESET_LABEL, WEEKDAYS, agoText, firstLine, lastRunOf, nextText, scheduleForm, scheduleFromForm, took, triggerFilter, triggerSentence, triggerTitle,
} from '../lib/serviceBots.js';

// 봇 자세히의 트리거 탭(서비스 봇 설계안 7.3.3): 목록(거르기 칩·찾기·정렬) + 줄을 열면 개요(폼)·실행 기록.
// 만드는 길은 대화가 먼저이고(결정 32), [트리거 더하기] 메뉴의 [폼으로 만들기]가 보조예요. 폼으로 만든 트리거는 켜진 채 생겨요(내가 직접 만든 것).
// 지금 서버에 있는 종류: 예약·웹훅(범용·GitHub·GitLab·Jira 프리셋)·멘션·GitHub 앱 연결 규칙(이벤트 묶음 13개, PR 9)·GitLab 규칙(같은 묶음)·Jira 규칙(묶음 6개, PR 10).
// Gmail(새 이메일)·Google Calendar(곧 시작할 일정·새 초대) 규칙(PR 12): 이 Mac 이 1분마다 확인해요. 원본에도 답 = 이메일 스레드에 답장 초안 / 일정 설명에 메모.
// 연결 규칙은 봇에서 그 연결을 켰을 때만 고를 수 있어요.

const FILTERS = [['all', '전체'], ['on', '켬'], ['paused', '멈춤'], ['failed', '실패'], ['never', '한 번도 안 돎']];
const EVERY = [{ value: 'hour', label: '매시간' }, { value: 'day', label: '매일' }, { value: 'weekdays', label: '평일' }, { value: 'week', label: '매주' }, { value: 'cron', label: 'cron' }];
const EVENT_LABEL = {
  'pull_request.opened': 'PR 열림', 'pull_request.closed': 'PR 닫힘', 'pull_request.merged': 'PR 병합', 'pull_request.reopened': 'PR 다시 열림', 'pull_request.review_requested': '리뷰 요청', 'pull_request.ready_for_review': '리뷰 준비',
  'issues.opened': '새 이슈', 'issues.closed': '이슈 닫힘', 'issues.reopened': '이슈 다시 열림', 'issues.assigned': '담당 지정', 'workflow_run.failed': 'CI 실패',
  'merge_request.open': 'MR 열림', 'merge_request.close': 'MR 닫힘', 'merge_request.merge': 'MR 병합', 'merge_request.reopen': 'MR 다시 열림', 'merge_request.approved': 'MR 승인', 'merge_request.reviewers': '리뷰어 지정',
  'pipeline.failed': '파이프라인 실패', 'note.merge_request': 'MR 답글', 'note.issue': '이슈 답글', 'issue.open': '새 이슈', 'issue.close': '이슈 닫힘', 'issue.reopen': '이슈 다시 열림',
  issue_created: '새 이슈', issue_status: '상태 바뀜', issue_assignee: '담당 바뀜', comment_created: '새 답글',
};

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
const REPLY_NOTE = { github: '그 이슈·PR에 ohabout 앱 이름으로 답글', gitlab: '그 MR·이슈에 봇 사용자로 답글', slack: '그 메시지 스레드에 봇 앱으로 답', jira: '그 이슈에 내 이름 + 머리말로 답글', gmail: '그 이메일 스레드에 답장 초안(보내지 않아요)', calendar: '일정 설명 끝에 메모(봇에서 일정 수정 허용이 필요해요)' };
const differs = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
const record = (v) => v != null && Object.getPrototypeOf(v) === Object.prototype;
export function reapplyTriggerEdits(original, values, latest) {
  if (!differs(values, original)) return latest;
  if (![original, values, latest].every(record)) return values;
  const changed = Object.entries(values).filter(([key, value]) => differs(value, original[key]));
  return { ...latest, ...Object.fromEntries(changed.map(([key, value]) => [key, reapplyTriggerEdits(original[key], value, latest[key])])) };
}

function TriggerForm({ bot, t, draft, svc, roomTitle, onDone, onToast, isNew = false, ext = {} }) {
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
  const latest = t ?? (created && ((svc.triggers[bot.id] || []).find((row) => row.id === created.id) ?? created));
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
  const kinds = [{ value: 'schedule', label: '예약' }, { value: 'webhook', label: '웹훅' }, { value: 'mention', label: '멘션', disabled: (svc.triggers[bot.id] || []).some((x) => x.kind === 'mention') },
    ...EXT.filter((p) => ext[p] || t?.kind === p).map((p) => ({ value: p, label: EXT_LABEL[p] }))];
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
      if (saveText && source?.instructionsError) { setError('기존 지시문을 볼 수 있는 Mac에서 다시 저장해 주세요.'); return; }
      const options = saveText ? { text, replyConfirm: f.replyConfirm, baseRev: source?.rev } : null;
      if (!creating && (saveText || Object.keys(body).length) && source.configVersion) body.configVersion = source.configVersion;
      const r = creating || saveText || Object.keys(body).length ? await window.room.svcBotSaveTrigger(bot.id, source?.id ?? null, body, options) : { trigger: source };
      setAwaitingCreate(false);
      if (r.hook) setHook(r.hook);
      if (r.setupError) {
        setCreated(r.trigger);
        setEdit({ source: r.trigger, values: f });
        setError(`트리거는 만들었어요. 지시문과 확인 옵션을 다시 저장해 주세요. ${r.setupError}`);
        await svc.loadBot(bot.id);
        return;
      }
      await svc.loadBot(bot.id);
      setCreated(null);
      setEdit(null);
      onToast(r.replayed ? (f.kind === 'webhook' ? '앞서 만든 웹훅을 찾았어요. 비밀값은 연결 탭에서 새로 만들 수 있어요.' : '앞서 만든 트리거를 열었어요.')
        : creating ? '트리거를 만들었어요. 켜진 채로 시작해요.' : '저장했어요.');
      if (!hook && !r.hook) onDone(r.trigger.id);
    } catch (e) {
      if (e.code === 'svc_trigger_create_uncertain') {
        setAwaitingCreate(true);
        setError('트리거가 생성됐는지 확인하지 못했어요. [다시 확인]을 누르면 같은 요청의 결과를 확인해요.');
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
    try { await window.room.api('DELETE', `/api/svc-bots/${bot.id}/triggers/${t.id}`); await svc.loadBot(bot.id); onToast('트리거를 지웠어요.'); onDone(null); } catch (e) { setDeleting(false); setError(e.message); }
  });
  const onKey = (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); save(); } };
  const hookReceipt = hook && (
    <div className="svc-hook-once">
      <div><span>받기 주소</span><code>{hook.url}</code></div>
      <div><span>서명 비밀값</span><code>{hook.secret}</code></div>
      <small><Icon.Lock size={11} />비밀값은 지금 한 번만 보여요. 보내는 쪽에 시각(X-Ohabout-Timestamp: 유닉스 초)과 "시각.본문"의 HMAC-SHA256 서명(X-Ohabout-Signature: sha256=…)을 넣어 주세요. 5분이 지난 요청은 받지 않아요.</small>
    </div>
  );
  if (hook && !created) {
    return (
      <div className="svc-form">
        {hookReceipt}
        <div className="svc-form-f"><span className="grow" /><button type="button" className="btn sm primary" onClick={() => onDone(null)}>다 했어요</button></div>
      </div>
    );
  }
  return (
    <div className="svc-form" onKeyDown={onKey}>
      {hookReceipt}
      <fieldset className="svc-form" style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }} disabled={!!busy || awaitingCreate}>
      {creating && <div className="svc-form-row"><span className="svc-form-k">종류</span><div className="svc-form-v"><Seg value={f.kind} onChange={(kind) => set({ kind })} options={kinds} aria-label="트리거 종류" /></div></div>}
      {f.kind === 'schedule' && (
        <div className="svc-form-row">
          <span className="svc-form-k">언제<small>{f.sched.tz}</small></span>
          <div className="svc-form-v">
            <Seg value={f.sched.every} onChange={(every) => setSched({ every })} options={EVERY} aria-label="반복" />
            <div className="svc-form-line">
              {f.sched.every === 'week' && <Select size="sm" value={String(f.sched.day)} onChange={(v) => setSched({ day: Number(v) })} aria-label="요일" options={WEEKDAYS.map((d, i) => ({ value: String(i), label: `${d}요일` }))} />}
              {['day', 'weekdays', 'week'].includes(f.sched.every) && <input className="input sm" type="time" value={f.sched.time} onChange={(e) => setSched({ time: e.target.value })} aria-label="시각" />}
              {f.sched.every === 'hour' && <label className="svc-inline"><input className="input sm num" type="number" min={0} max={59} value={f.sched.minute} onChange={(e) => setSched({ minute: Math.max(0, Math.min(59, Number(e.target.value) || 0)) })} aria-label="분" />분마다</label>}
              {f.sched.every === 'cron' && <input className="input sm mono" value={f.sched.cron} placeholder="분 시 일 월 요일 (예: 0 9 * * 1-5)" onChange={(e) => setSched({ cron: e.target.value })} aria-label="cron" />}
              {t?.nextAt && t.state === 'on' && <span className="svc-mut">다음 {nextText(t.nextAt)}</span>}
            </div>
            <div className="svc-form-line"><span className="svc-mut">Mac이 꺼져 놓친 예약</span><Seg value={f.missed} onChange={(missed) => set({ missed })} options={[{ value: 'once', label: '한 번 따라잡기' }, { value: 'skip', label: '건너뛰기' }]} aria-label="놓친 예약" /></div>
          </div>
        </div>
      )}
      {f.kind === 'webhook' && (
        <>
          <div className="svc-form-row">
            <span className="svc-form-k">출처</span>
            <div className="svc-form-v">
              {creating ? <Seg value={f.preset} onChange={(preset) => set({ preset, events: [] })} options={Object.entries(PRESET_LABEL).map(([value, label]) => ({ value, label }))} aria-label="프리셋" /> : <span><b>{PRESET_LABEL[f.preset]}</b> <span className="svc-mut">· 프리셋은 만든 뒤 바꿀 수 없어요</span></span>}
              <small className="svc-mut">{f.preset === 'generic' ? '아무 도구에서 주소로 POST 하면 받아요. 서명 비밀값은 ohabout이 만들어요.' : `${PRESET_LABEL[f.preset]}의 웹훅 설정에 주소와 비밀값을 넣어요(손 웹훅, 받기만 해요).`}</small>
            </div>
          </div>
          {f.preset !== 'generic' && (
            <div className="svc-form-row">
              <span className="svc-form-k">무엇<small>선택하지 않으면 모두</small></span>
              <div className="svc-form-v">
                <div className="svc-events">
                  {(EVENTS[f.preset] || []).map((ev) => (
                    <label key={ev} className={`svc-event${f.events.includes(ev) ? ' on' : ''}`}>
                      <Toggle checked={f.events.includes(ev)} label={EVENT_LABEL[ev] || ev} onChange={(on) => set({ events: on ? [...f.events, ev] : f.events.filter((x) => x !== ev) })} />
                      <span>{EVENT_LABEL[ev] || ev}</span>
                    </label>
                  ))}
                </div>
                <div className="svc-form-line"><span className="svc-mut">브랜치</span><input className="input sm" value={f.branches} placeholder="main, release (비우면 모두)" onChange={(e) => set({ branches: e.target.value })} aria-label="브랜치 거르기" /></div>
              </div>
            </div>
          )}
          <div className="svc-form-row">
            <span className="svc-form-k">동작</span>
            <div className="svc-form-v"><Seg value={f.action} onChange={(action) => set({ action })} options={[{ value: 'ai', label: '에이전트에게 맡기기' }, { value: 'raw', label: '그대로 올리기' }]} aria-label="동작" /></div>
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
            <span className="svc-form-k">동작</span>
            <div className="svc-form-v"><Seg value={f.action} onChange={(action) => set({ action })} options={[{ value: 'ai', label: '에이전트에게 맡기기' }, { value: 'raw', label: '그대로 올리기' }]} aria-label="동작" /></div>
          </div>
        </>
      )}
      {f.kind !== 'mention' && !(['webhook', ...EXT].includes(f.kind) && f.action === 'raw') && (
        <div className="svc-form-row">
          <span className="svc-form-k">지시</span>
          <div className="svc-form-v"><AutoTextarea className="input svc-textarea" min={56} max={200} value={f.instructions} placeholder="이 트리거로 깨어나면 할 일(비우면 봇의 목적대로)" onChange={(e) => set({ instructions: e.target.value })} aria-label="지시문" /></div>
        </div>
      )}
      {f.kind !== 'mention' && (
        <div className="svc-form-row">
          <span className="svc-form-k">결과</span>
          <div className="svc-form-v">
            <Select size="sm" value={f.room ? String(f.room) : ''} onChange={(v) => set({ room: v ? Number(v) : null })} aria-label="결과 올릴 곳"
              options={[{ value: '', label: '봇 화면에만' }, ...places]} />
            {!places.length && <small className="svc-mut">결과는 봇을 둔 곳에만 올릴 수 있어요. 연결 탭에서 먼저 두세요.</small>}
            {EXT.includes(f.kind) && <label className="svc-form-line"><span className="svc-mut">원본에도 답 달기</span><Toggle checked={f.replySource} label="원본에도 답 달기" onChange={(replySource) => set({ replySource })} /><span className="svc-mut">{REPLY_NOTE[f.kind]}</span></label>}
            {EXT.includes(f.kind) && f.replySource && !['gmail', 'calendar'].includes(f.kind) && <label className="svc-form-line"><span className="svc-mut">답하기 전에 내 확인</span><Toggle checked={f.replyConfirm} label="답하기 전에 내 확인" onChange={(replyConfirm) => set({ replyConfirm })} /><span className="svc-mut">남이 시작한 실행의 답에 봇의 기억·지시문이 섞여 나가지 않게, 보내기 전에 내가 봐요</span></label>}
          </div>
        </div>
      )}
      </fieldset>
      <div className="svc-sentence"><Icon.Bolt size={13} /><span>{sentence}</span></div>
      {error && <p className="svc-setup-error" role="alert">{error}</p>}
      {(conflict || stale) && <div className="svc-setup-error" role="alert">
        <p>다른 기기에서 설정을 바꿨어요. 내가 고친 값을 다시 반영하면 겹치는 항목은 이 Mac에서 입력한 값으로 바뀌어요.</p>
        {conflict ? <>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => resolveConflict(false)}>최신 설정만 보기</button>
          <button type="button" className="btn sm" disabled={!!busy} onClick={() => resolveConflict(true)}>내가 고친 값 다시 반영</button>
        </> : <button type="button" className="btn sm" disabled={!!busy} onClick={() => run('reload', () => svc.loadBot(bot.id))}>최신 설정 다시 받기</button>}
      </div>}
      <div className="svc-form-f">
        {!isNew && <button type="button" className="btn sm danger-text" disabled={!!busy} onClick={() => setDeleting(true)}>지우기</button>}
        <span className="grow" />
        <button type="button" className="btn sm text" disabled={!!busy} onClick={() => onDone(created?.id ?? t?.id ?? null, !created)}>취소</button>
        <button type="button" className="btn sm primary" disabled={!!busy || conflict || stale} onClick={save}>{awaitingCreate ? '다시 확인' : creating ? '만들기' : '저장'} <kbd>⌘↵</kbd></button>
      </div>
      {deleting && <Confirm title={t.kind === 'webhook' ? '웹훅을 지울까요? 보내는 쪽 설정도 바꿔야 해요.' : '이 트리거를 지울까요?'} danger confirmLabel="지우기" onConfirm={drop} onClose={() => setDeleting(false)} />}
    </div>
  );
}
const cronOf = (f) => (f.every === 'hour' ? `${f.minute} * * * *` : f.every === 'week' ? `${Number(f.time.slice(3))} ${Number(f.time.slice(0, 2))} * * ${f.day}` : `${Number(f.time.slice(3))} ${Number(f.time.slice(0, 2))} * * ${f.every === 'day' ? '*' : '1-5'}`);

function RunHistory({ runs, now }) {
  if (!runs.length) return <p className="svc-mut svc-pad">아직 실행 기록이 없어요.</p>;
  return (
    <div className="svc-hist">
      {runs.map((r) => (
        <div key={r.id} className="svc-run">
          <span className={`svc-run-st ${r.state}`}>{r.state === 'done' ? '끝' : r.state === 'failed' ? '실패' : r.state === 'cancelled' ? '멈춤' : r.state === 'waiting_mac' ? '대기' : '진행'}</span>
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
  const shown = useMemo(() => {
    const key = query.trim().toLowerCase();
    const list = all.filter((t) => triggerFilter(t, runs, filter) && (!key || `${triggerTitle(t, bot.name)} ${t.instructions || ''}`.toLowerCase().includes(key)));
    const at = (t) => Date.parse(lastRunOf(t.id, runs)?.createdAt || t.lastAt || '') || 0;
    return list.sort((a, b) => (sort === 'name' ? triggerTitle(a, bot.name).localeCompare(triggerTitle(b, bot.name), 'ko') : at(b) - at(a)));
  }, [all, runs, filter, query, sort, bot.name]);
  const groups = ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar', 'schedule', 'webhook', 'mention'].map((k) => ({ k, list: shown.filter((t) => t.kind === k) })).filter((g) => g.list.length);
  const toggle = (t, on) => run(`t:${t.id}`, async () => {
    try { await window.room.api('PATCH', `/api/svc-bots/${bot.id}/triggers/${t.id}`, { state: on ? 'on' : 'paused' }); await svc.loadBot(bot.id); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const tabFilter = radioTabs(FILTERS.map(([k]) => filter === k));
  return (
    <div className="svc-scroll">
      <div className="svc-trig-top">
        <div className="svc-filters" role="radiogroup" aria-label="거르기" onKeyDown={radioKeys}>
          {FILTERS.map(([k, label], i) => {
            const n = all.filter((t) => triggerFilter(t, runs, k)).length;
            return <button key={k} type="button" role="radio" aria-checked={filter === k} tabIndex={tabFilter(i)} className={`svc-filter${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{label} <span>{n}</span></button>;
          })}
        </div>
        <label className="side-find side-find-input svc-trig-find"><Icon.Search size={13} /><input value={query} placeholder="트리거 찾기" aria-label="트리거 찾기" onChange={(e) => setQuery(e.target.value)} /></label>
        <Select size="sm" value={sort} onChange={setSort} aria-label="정렬" scratch options={[{ value: 'recent', label: '최근 실행' }, { value: 'name', label: '이름' }]} />
        <button type="button" className="btn sm primary" aria-haspopup="menu" aria-expanded={!!menu} onClick={(e) => setMenu(menu ? null : e.currentTarget)}><Icon.Plus size={13} />트리거 더하기</button>
        {menu && (
          <Menu anchor={menu} align="right" onClose={() => setMenu(null)} width={230} label="트리거 더하기">
            <MenuItem icon={<Icon.Chat size={14} />} hint="권해요" onClick={() => { setMenu(null); onTab('chat'); }}>대화로 만들기</MenuItem>
            <MenuItem icon={<Icon.Edit size={14} />} onClick={() => { setMenu(null); setAdding({}); setOpen(null); }}>폼으로 만들기</MenuItem>
          </Menu>
        )}
      </div>
      <div className="svc-note"><Icon.Info size={14} /><span>예약·웹훅은 ‘누가 부를 수 있나’와 상관없이 내 권한으로 돌아요. 템플릿·옛 봇에서 온 트리거는 멈춘 채 시작하고, 폼·대화 카드로 직접 만든 것만 켜진 채 생겨요.</span></div>
      {adding && (
        <div className="svc-card svc-new">
          <div className="svc-new-h"><b>새 트리거</b></div>
          <TriggerForm bot={bot} svc={svc} draft={adding.draft} roomTitle={roomTitle} onToast={onToast} isNew ext={ext} onDone={(id, cancelled) => { setAdding(null); if (id && !cancelled) setOpen(id); }} />
        </div>
      )}
      {!all.length && !adding && <div className="svc-home-empty"><p>아직 트리거가 없어요. 대화에서 ‘평일 9시에 …’처럼 말하거나 폼으로 만들어 보세요.</p><button type="button" className="btn sm" onClick={() => setAdding({})}>폼으로 만들기</button></div>}
      {all.length > 0 && !shown.length && <p className="svc-mut svc-pad">맞는 트리거가 없어요.</p>}
      {groups.length > 0 && (
        <div className="svc-card svc-trig-list">
          {groups.map((g) => (
            <React.Fragment key={g.k}>
              <div className="svc-trig-g">{KIND_LABEL[g.k]}</div>
              {g.list.map((t) => {
                const last = lastRunOf(t.id, runs);
                const on = t.state === 'on';
                const isOpen = open === t.id;
                const hist = runs.filter((r) => r.triggerId === t.id);
                return (
                  <div key={t.id} className={`svc-trig${isOpen ? ' open' : ''}`}>
                    <div className="svc-trig-row">
                      <button type="button" className="svc-trig-main" aria-expanded={isOpen} onClick={() => { setOpen(isOpen ? null : t.id); setSub('form'); }}>
                        <Icon.Right size={12} className="svc-chev" />
                        <TriggerIcon kind={t.kind} />
                        <span className="svc-trig-t">
                          <b>{triggerTitle(t, bot.name, (c) => (ext.slack?.channels || []).find((x) => x.id === c)?.name || c)}{t.instructions ? ` · ${firstLine(t.instructions, 28)}` : ''}{t.targetRoom && <> <Icon.Right size={11} /> <SvcRoomChip id={t.targetRoom} title={roomTitle(t.targetRoom)} /></>}{!on && ORIGIN_TAG[t.origin] && <span className="svc-chip">{ORIGIN_TAG[t.origin]}</span>}</b>
                          {t.kind === 'schedule' && on && t.nextAt && <small>다음 {nextText(t.nextAt, now)}</small>}
                        </span>
                      </button>
                      <span className={`svc-act${t.action === 'raw' ? ' raw' : ''}`}>{t.kind === 'mention' ? '부르기' : t.action === 'raw' ? '그대로' : '에이전트'}</span>
                      <span className="svc-last"><i className={`svc-dot ${last?.state === 'failed' ? 'bad' : last?.state === 'done' ? 'ok' : 'idle'}`} />{last ? agoText(last.endedAt || last.createdAt, now) : '한 번도 안 돎'}</span>
                      <Toggle checked={on} label={on ? '켬' : '멈춤'} disabled={!!busy} onChange={(v) => toggle(t, v)} />
                    </div>
                    {isOpen && (
                      <div className="svc-trig-open">
                        <div className="svc-subtabs" role="tablist">
                          <button type="button" role="tab" aria-selected={sub === 'form'} className={sub === 'form' ? 'on' : ''} onClick={() => setSub('form')}>개요</button>
                          <button type="button" role="tab" aria-selected={sub === 'runs'} className={sub === 'runs' ? 'on' : ''} onClick={() => setSub('runs')}>실행 기록 {hist.length}</button>
                        </div>
                        {sub === 'form'
                          ? <TriggerForm key={t.id} bot={bot} t={t} svc={svc} roomTitle={roomTitle} onToast={onToast} onDone={(id, cancelled) => setOpen(cancelled ? null : id)} ext={ext} />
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
      <p className="svc-foot-note"><Icon.ServiceBot size={13} />트리거 더하기는 대화로 열어요(‘어떤 때 깨울까요?’). 폼이 편하면 메뉴의 [폼으로 만들기].</p>
    </div>
  );
}
