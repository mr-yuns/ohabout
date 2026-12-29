import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AutoTextarea, BusyButton, Confirm, ErrorLine, FailRow, Icon, LoadFail, LoadingText, Modal, SUBMIT_KEY, Select, Toggle } from '../ui.jsx';
import WhenPicker from './WhenPicker.jsx';
import AgentIcon from './AgentIcon.jsx';
import { SvcAvatar, SvcGlyph, useBusy, useChatPlatforms } from './ServiceBotParts.jsx';
import { agentIconOf } from '../lib/agentCatalog.js';
import { aiLabelOf, whenText } from '../lib/format.js';
import { NAME_MAX, TEMPLATES, firstLine, freeHandle, freeName, handleProblem, localZone, scheduleFromForm, scheduleText, shortPath, triggerSummary } from '../lib/serviceBots.js';
import { cronOf, nextOf, whenInText } from '../lib/when.js';
import { autoGrant } from '../../core/serviceBotAuto.mjs';
import { Fold } from '../lib/fold.jsx';
import { JUST_SHOWN_MS } from '../lib/pressGuard.js';
import { useRowGuard } from '../lib/rowGuard.js';
import { roomWord } from '../../core/roomTerms.mjs';
import { useT } from '../lib/i18n.jsx';

// 서비스 봇 만들기 창(서비스 봇 설계안 7.4)과 채널·다이렉트 메시지 ⋯ › 서비스 봇 창(7.5).

const noTime = (when) => when.every !== 'hour' && !when.time;
const timeOf = (when) => `${noTime(when) ? '?' : ''}${cronOf(when)}`; // 시각이 비었어도 요일이 다르면 다른 때예요
const goes = (x) => (x?.on ? timeOf(x.when) : ''); // 만들면 도는 때. 꺼졌거나 없으면 ''
const READ_WHEN_MS = 500; // 글을 적는 동안 자동 실행 제안이 들락날락하지 않게, 잠깐 멈추면 읽어요
export const CREATE_WAIT_MS = 30_000; // 만들기의 답을 창에서 기다리는 시간. 지나면 확인하지 못했다고 알리고 닫을 수 있게 해요

/**
 * 새 서비스 봇: "무슨 일을 맡길까요?" 하나만 적으면 만들 수 있어요. 이름·일할 AI 는 채워 두고, 영어 이름·폴더·저장소는 자세한 설정에.
 * 템플릿의 자동 실행은 멈춘 채 만들고, 더 할 일은 만든 뒤 홈의 [시작하기] 카드가 알려요.
 * 적은 글에 되풀이하는 때가 있으면("매일 아침 …") 글 바로 아래에 자동 실행을 제안해요. 언제 하는지 보이고 고치거나 끌 수 있어요. 꺼져 있으면 한 줄만 보이고, 켜면 채운 것이 있을 때만 고르는 칸이 펼쳐져요. 켤지는 늘 지금 글만 보고 정해서(whenAsk.js) 붙여넣든 이어 적든 같아요. 보이는 그대로 만들고, 읽은 것이 보이던 것과 다르면 그것부터 보인 뒤에 만들어요.
 * 스스로 하는 일(둘러보기·기억 정리)은 켜지 않은 채 시작해요(소유자 결정 46). 자동 실행 화면에서 켤 때 만들어져요.
 * 봇만 생기고 설정을 저장하지 못했으면 창을 닫지 않아요. [만들기]를 다시 누르면 남은 것만 이어서 저장해요.
 * 만드는 동안은 고치거나 닫을 수 없어요(취소해도 봇은 생겨요). waitMs 가 지나도 답이 없으면 닫을 수 있고, 다시 누르면 새로 보내지 않고 그 답을 이어서 기다려요.
 * 만들기 하나는 번호(id)가 하나예요. 만들어졌는지 모르는 채 끝나면 고쳐서 다시 눌러도 같은 번호로 보내, 앞의 것이 닿았으면 그 봇을 이어서 써요.
 * 그래서 보낸 일은 창이 아니라 세션에 둬요(svc.making). 창을 닫았다 열면 적은 것과 함께 그대로 이어져요:
 * { id, form: 보낸 때의 칸, key: 그 칸의 글, sent: 모르는 채 끝난 이름들, typed, job: 답을 기다리는 중, told: 확인하지 못했다고 알림, unsure: 모르는 채 끝남, view: 지금 보는 창 }
 */
export function ServiceBotCreate({ svc, start = {}, onClose, onCreated, onToast, onOpenApp = null, waitMs = CREATE_WAIT_MS }) {
  const { t } = useT();
  const [kept] = useState(() => svc.making.current); // 창을 열 때 남아 있던, 만들어졌는지 모르는 만들기
  const was = kept?.form || {};
  const [tmpl, setTmpl] = useState(was.tmpl || '');
  const [purpose, setPurpose] = useState(was.purpose || '');
  const [name, setName] = useState(was.name || '');
  const [handle, setHandle] = useState(was.handle || ''); // 직접 고친 영어 이름. 비면 이름에서 저절로 만들어요
  const [platform, setPlatform] = useState(was.platform || '');
  const [folder, setFolder] = useState(was.folder || '');
  const [repo, setRepo] = useState(was.repo || '');
  const [auto, setAuto] = useState(was.auto || null); // 글에서 찾은 자동 실행 { when: WhenPicker 의 값, on, edit: 때를 고치는 중, mine: 사람이 고침, chosen: 사람이 켜거나 끔 }
  const [more, setMore] = useState(!!was.more);
  const [open, setOpen] = useState(kept ? (kept.job ? 'late' : 'unsure') : ''); // 'late' 답이 아직 오지 않음 · 'unsure' 만들어졌는지 모르는 채 끝남
  const [error, setError] = useState(kept && !kept.job ? { field: '', text: t('bots.dlg.unsure') } : null); // { field: '' | 'name' | 'handle', text }
  const [part, setPart] = useState(null); // { bot, setup } 봇은 생겼고 설정이 덜 저장됨
  const saving = useRef(null); // 남은 설정을 저장하는 중(part)
  const device = svc.device;
  const formRef = useRef(null);
  const nameByMe = useRef(!!was.nameByMe);
  const mine = useRef(was.mine ?? null); // 카드를 고르기 전에 직접 적은 글(되돌릴 수 있게, MA6a-04). null: 카드 글을 그대로 둔 채
  const [busy, run] = useBusy();
  const platforms = useChatPlatforms();
  const bots = svc.bots || [];
  // 마지막에 만든 봇이 쓰는 AI, 없으면 연결된 첫 AI 를 실제 이름으로 채워 둬요
  useEffect(() => {
    if (!platforms?.length || platform) return;
    setPlatform([...bots].reverse().map((b) => b.settings?.platform).find((id) => platforms.includes(id)) || platforms[0]);
  }, [platforms]); // eslint-disable-line react-hooks/exhaustive-deps
  const template = TEMPLATES.find((x) => x.id === tmpl) || null;
  // 카드에 정해 둔 때가 있으면 그 자동 실행이 있으니 따로 제안하지 않아요. 되풀이해 달라는 부탁인지 또렷하지 않으면 꺼 둬요. 요일이나 시각을 채웠으면 켤 때 고르는 칸도 펼쳐요(edit). 사람이 고친 때와 끈 것은 글을 더 적어도 그대로예요. 켠 것은 읽은 때가 그대로인 동안만
  const timed = !!template?.triggers.some((x) => x.kind === 'schedule');
  const readAt = useRef(null); // 때를 읽은 글(카드가 바뀌면 다시 읽어요)
  const readKey = `${timed}/${purpose}`;
  const autoRef = useRef(null);
  const shownAt = useRef(0); // 만들지 않고 자동 실행 줄부터 보인 때(아니면 0)
  const timeRef = useRef(null);
  const turnedOn = useRef(false); // 방금 스위치를 켬
  const [asked, setAsked] = useState(0); // 시각이 빈 채 [만들기]를 누른 횟수
  const off = useRef(!!was.auto?.chosen && !was.auto.on); // 사람이 직접 껐어요: 때를 지웠다 다시 적어도 끈 채예요
  const readAuto = (cur) => {
    const found = timed ? null : whenInText(purpose);
    if (!found || cur?.mine) return found && cur;
    const chosen = off.current || (!!cur?.chosen && timeOf(cur.when) === timeOf(found.when)); // 켠 뒤 때가 다른 글이 되면 새 글로 다시 정해요
    return { when: found.when, on: chosen ? !off.current : found.sure, chosen, edit: !found.full };
  };
  useEffect(() => {
    const id = setTimeout(() => { readAt.current = readKey; setAuto(readAuto); }, READ_WHEN_MS);
    return () => clearTimeout(id);
  }, [purpose, timed]); // eslint-disable-line react-hooks/exhaustive-deps
  /** 적자마자 눌러 이제야 읽은 것이 보이던 것과 다르면(켜짐·꺼짐·때) 그것부터 보여요 → 아직 만들면 안 되는지 */
  const showFirst = () => {
    if (readAt.current === readKey) return false;
    const found = readAuto(auto);
    if (goes(found) === goes(auto)) return false;
    readAt.current = readKey;
    setAuto(found);
    requestAnimationFrame(() => autoRef.current?.scrollIntoView?.({ block: 'nearest' }));
    return true;
  };
  /** 켜 두었는데 시각이 비었으면 만들지 않고 물어봐요 → 물었는지 */
  const askTime = () => {
    const now = readAt.current === readKey ? auto : readAuto(auto);
    if (!now?.on || !noTime(now.when)) return false;
    readAt.current = readKey;
    setAuto(now);
    setAsked((n) => n + 1);
    return true;
  };
  useEffect(() => { if (asked) timeRef.current?.focus(); }, [asked]);
  const flip = (on) => { turnedOn.current = on; off.current = !on; setAsked(0); setAuto({ ...auto, on, chosen: true }); };
  // 켜면: 시각이 비었을 때는 바로 써넣게 칸에 초점을 두고, 다 펼쳐지면 그 자리에 목록을 열어요. 창 아래로 넘어간 칸은 보이게 굴려요
  useEffect(() => {
    if (!turnedOn.current) return undefined;
    turnedOn.current = false;
    const missing = noTime(auto.when);
    if (missing) timeRef.current?.focus();
    const done = () => { autoRef.current?.scrollIntoView({ block: 'nearest' }); if (missing) timeRef.current?.open(); };
    const moving = autoRef.current?.querySelector('.foldaway[data-run]');
    if (!moving) { done(); return undefined; }
    moving.addEventListener('foldend', done, { once: true });
    return () => moving.removeEventListener('foldend', done);
  }, [auto?.on]); // eslint-disable-line react-hooks/exhaustive-deps
  const pickTemplate = (id) => {
    const next = TEMPLATES.find((x) => x.id === id);
    if (!next) return;
    if (tmpl === id) { back(); return; }
    if (!template) mine.current = purpose;
    else if (purpose !== template.purpose) mine.current = purpose; // 카드 글을 고쳤으면 고친 글이 내 글
    setTmpl(id);
    setPurpose(next.purpose);
    if (!nameByMe.current) setName(freeName(next.name, bots.map((b) => b.name)));
    setError(null);
  };
  // 고른 카드를 다시 누르거나 [적던 글로 되돌리기]: 카드를 빼고 적던 글로. 카드 글을 고쳤으면 고친 글은 그대로 둬요
  const back = () => {
    setTmpl('');
    if (purpose === template?.purpose) setPurpose(mine.current || '');
    if (!nameByMe.current) setName('');
    mine.current = null;
  };
  useEffect(() => { if (start.template && !kept) pickTemplate(start.template); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  let no = bots.length + 1;
  while (bots.some((b) => b.name === t('bots.dlg.autoName', { n: no }))) no += 1;
  const autoName = t('bots.dlg.autoName', { n: no });
  const realName = name.trim() || autoName;
  const handleBase = template && !nameByMe.current ? template.handle : name;
  const h = handle.trim() || freeHandle(handleBase, bots.map((b) => b.handle));
  const hErr = handleProblem(h);
  const rawTemplate = !!template?.triggers.length && template.triggers.every((x) => x.action === 'raw') && !auto?.on;
  const ready = device.session && purpose.trim() && !hErr && (rawTemplate || platform);
  const form = { tmpl, purpose, name, handle, platform, folder, repo, auto };
  const key = JSON.stringify(form);
  /** 창이 닫힌 뒤에 끝난 일은 알림으로 알려요. 저장하지 못한 설정은 그 자리에서 다시 저장할 수 있게 */
  const saveLater = (bot, setup) => onToast(t('bots.dlg.leftErr', { name: bot.name }), null, 'error', { label: t('bots.dlg.saveAgain'), run: async () => {
    if (!svc.isCurrent()) return; // 다른 서버나 계정으로 옮겼으면 같은 번호가 다른 봇이에요
    try { const done = await window.room.svcBotFinish(bot.id, setup); if (svc.isCurrent()) { svc.addBot(done); void svc.loadBot(done.id); } } catch (e) { if (svc.isCurrent() && e.code !== 'no_svc_bot') saveLater(bot, setup); }
  } });
  /** 봇을 만들어요 → { bot, setup?, setupError? } */
  const send = async (one) => {
    const mineText = template && purpose.trim() !== template.purpose.trim() ? purpose.trim() : ''; // 카드를 고른 뒤 고쳐 적었으면 자동 실행도 그 글대로 일해요
    const triggers = (template?.triggers || []).map((x) => ({
      kind: x.kind, origin: 'template', action: x.action || 'ai', instructions: x.instructions && (mineText || x.instructions),
      ...(x.kind === 'schedule' ? { schedule: { ...x.schedule, tz: localZone() } } : {}),
      ...(x.kind === 'webhook' ? { preset: x.preset, ...(x.filter ? { filter: x.filter } : {}) } : {}),
    }));
    const timer = readAt.current === readKey ? auto : readAuto(auto); // 적자마자 눌러 아직 읽지 않았어도(보이던 것과 다르면 showFirst 가 먼저 보여요)
    if (timer?.on) triggers.push({ kind: 'schedule', action: 'ai', instructions: purpose.trim(), schedule: scheduleFromForm(timer.when) });
    // 영어 이름은 서버 전체에서 하나예요. 직접 적지 않았는데 다른 사람이 쓰고 있으면 다음 번호로 다시 만들어요(MA6a-18)
    const taken = bots.map((b) => b.handle);
    const typed = `${name.trim()}/${handle.trim()}/${tmpl}`;
    const before = one.key;
    let again = one.typed === typed ? one.sent.at(-1) : null; // 이름을 고치지 않았으면 저절로 정한 이름도 앞서 보낸 그대로
    Object.assign(one, { form: { ...form, more, nameByMe: nameByMe.current, mine: mine.current }, key, typed });
    // 앞서 생긴 봇을 그사이 지웠거나 다른 일을 시키고 있으면, 지금 적은 것은 새 봇이에요
    const renew = () => { again = null; one.sent = []; one.id = crypto.randomUUID(); };
    const post = async (use, fresh = false) => {
      const as = { name: again?.name || realName, handle: again?.handle || use };
      try {
        const r = await window.room.svcBotCreate({ expectedSession: device.session, creationId: one.id, before: one.sent, ...as, settings: { purpose: purpose.trim(), platform, folder, repo }, triggers });
        if (!r.used || before === key || fresh) return r;
      } catch (e) {
        if (e.code === 'svc_bot_create_uncertain') one.sent = [...one.sent.filter((x) => x.name !== as.name || x.handle !== as.handle), as];
        if (e.code === 'svc_bot_handle_taken' && !again && !handle.trim() && taken.length <= bots.length + 20) { taken.push(use); return post(freeHandle(handleBase, taken), fresh); }
        if (e.code !== 'no_svc_bot' || fresh) throw e;
      }
      renew();
      return post(use, true);
    };
    return post(h);
  };
  const view = useRef({}).current; // 보낸 일이 끝나면 지금 열려 있는 창에 옮겨요
  Object.assign(view, { form: formRef, setOpen, onCreated,
    left: (bot, setup) => { setPart({ bot, setup }); setError({ field: '', text: t('bots.dlg.createErr') }); },
    fail: (e) => {
      const field = ['svc_bot_handle_taken', 'bad_svc_bot_handle'].includes(e.code) ? 'handle' : ['svc_bot_name_taken', 'bad_svc_bot_name'].includes(e.code) ? 'name' : '';
      if (field === 'handle') setMore(true);
      setError({ field, text: e.code === 'svc_bot_create_uncertain' ? t('bots.dlg.unsure') : e.message });
    } });
  const viewOf = (one) => (one.view.form.current ? one.view : null);
  /** 만들기를 보내고 답을 창에 옮겨요. 창이 닫혔으면 저장하지 못한 것과 만들지 못한 것만 알려요 */
  const make = async (one) => {
    let r;
    try { r = await send(one); } catch (e) {
      one.job = null;
      const lost = e.code === 'svc_bot_create_uncertain';
      one.unsure ||= lost;
      if (!one.unsure && svc.making.current === one) svc.making.current = null; // 만들지 못한 것이 확실해요
      if (!svc.isCurrent()) return;
      const at = viewOf(one);
      at?.setOpen(one.unsure ? 'unsure' : '');
      if (at) at.fail(e); else if (!lost || !one.told) onToast(lost ? t('bots.dlg.unsure') : e.message, null, 'error');
      return;
    }
    // 봇을 다 읽을 때까지는 보낸 일을 비우지 않아요: 그사이 [만들기]를 누르면 새로 보내지 않고 이 답을 함께 기다려요
    try {
      if (svc.isCurrent()) { svc.addBot(r.bot); await svc.loadBot(r.bot.id); }
    } finally {
      one.job = null;
      if (svc.making.current === one) svc.making.current = null;
    }
    if (!svc.isCurrent()) return;
    const at = viewOf(one);
    at?.setOpen('');
    if (!r.setupError) at?.onCreated(r.bot, 'home');
    else if (at) at.left(r.bot, r.setup);
    else saveLater(r.bot, r.setup);
  };
  /** 만든 봇에 남은 설정을 이어서 저장해요 */
  const finish = async (one) => {
    try {
      const bot = await window.room.svcBotFinish(part.bot.id, part.setup);
      if (!svc.isCurrent()) return;
      svc.addBot(bot);
      await svc.loadBot(bot.id);
      if (svc.isCurrent() && formRef.current) onCreated(bot, 'home');
    } catch (e) {
      if (!svc.isCurrent()) return;
      if (formRef.current) setError({ field: '', text: t('bots.dlg.createErr') }); else if (e.code !== 'no_svc_bot') saveLater(part.bot, part.setup);
    } finally { one.job = null; }
  };
  const focused = useRef(null); // 만드는 동안 칸을 잠그면 풀리는 포커스
  const save = () => run('create', async () => {
    if (!svc.isCurrent()) return;
    setError(null);
    const one = part ? (saving.current ||= {}) : (svc.making.current ||= { id: crypto.randomUUID(), sent: [] });
    one.view = view;
    if (formRef.current?.contains(document.activeElement)) focused.current = document.activeElement;
    one.job ||= part ? finish(one) : make(one);
    let timer;
    const late = new Promise((r) => { timer = setTimeout(() => r(true), waitMs); });
    try {
      if (!await Promise.race([one.job, late]) || !formRef.current) return;
      one.told = true;
      if (!part) setOpen('late');
      setError({ field: '', text: t(part ? 'bots.dlg.createErr' : 'bots.dlg.unsure') });
    } finally { clearTimeout(timer); }
  });
  /** 만들면서 켜는 자동 실행도 보내기 허용을 먼저 물어요(이미 허용했으면 묻지 않아요). 허용하지 않으면 자동 실행만 끄고 창에 남아요 → 만들어도 되는지 */
  const askSend = (grant) => run('ask', async () => {
    try {
      if (await svc.approveGrants([grant])) return true;
      flip(false);
    } catch (e) { setError({ field: '', text: e.message }); }
    return false;
  });
  /** [만들기]·⌘↵. again: 누르고 있어 되풀이한 신호(방금 보인 줄을 보고 누른 것이 아니에요) */
  const create = (again = false) => {
    if (busy || (shownAt.current && (again || performance.now() - shownAt.current < JUST_SHOWN_MS))) return undefined;
    if (!part && askTime()) return undefined;
    shownAt.current = !part && showFirst() ? performance.now() : 0;
    if (shownAt.current) return undefined;
    const grant = !part && auto?.on ? autoGrant({ settings: { platform } }, { kind: 'schedule' }) : null;
    if (!grant) return save();
    void askSend(grant).then((ok) => { if (ok) void save(); }); // 묻는 동안은 만드는 중이 아니라서 단추에 알리지 않아요
    return undefined;
  };
  const live = useRef(create);
  live.current = create; // 시각 칸에 써넣은 채 ⌘↵ 를 누르면 그 시각을 넣은 뒤의 것으로 만들어요
  useEffect(() => { if (kept) kept.view = view; if (kept?.job) void save(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const stuck = !!busy && !open; // 확인하지 못했다고 알린 뒤에는 언제든 닫아도 돼요(보낸 일은 세션에 남음)
  const locked = !!part || busy === 'create' || open === 'late'; // 보낸 것과 보이는 것이 달라지지 않게
  useEffect(() => { if (locked || !focused.current) return; if (!formRef.current?.contains(document.activeElement)) focused.current.focus?.(); focused.current = null; }, [locked]);
  const pick = async (set) => { try { const p = await window.room.pickFolder(); if (p) set(p); } catch (e) { onToast(e.message, null, 'error'); } };
  const onKey = (e) => { if (e.nativeEvent?.isComposing || e.keyCode === 229) return; if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && (ready || part)) { e.preventDefault(); live.current(e.repeat); } };
  const close = () => (part ? onCreated(part.bot, 'settings') : onClose()); // 이미 생긴 봇은 설정 탭에서 마저 할 수 있어요
  const bad = (field) => error?.field === field && <p className="svc-new-err" role="alert">{error.text}</p>;
  return (
    <Modal title={t('bots.list.new')} size="lg" onClose={stuck ? undefined : close} dirty={open ? !locked && key !== svc.making.current?.key : undefined}
      foot={<>
        <span className="foot-reason">{purpose.trim() ? t('bots.dlg.startNote') : ''}</span>
        <button type="button" className="btn text" disabled={stuck} onClick={close}>{t(part || open ? 'common.close' : 'common.cancel')}</button>
        <BusyButton className="btn primary" busy={busy === 'create'} busyText={t(part ? 'bots.mem.saving' : 'bots.dlg.creating')} disabled={(!ready && !part) || !!busy} why={purpose.trim() ? '' : t('bots.dlg.needWhat')} {...SUBMIT_KEY} onKeyDown={(e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); }} onClick={() => create()}>{t(part ? 'common.save' : 'bots.setup.action.create')}</BusyButton>
      </>}>
      <div ref={formRef} className="svc-create svc-new" onKeyDown={onKey}>
        <fieldset disabled={locked} style={{ display: 'contents' }}>
        <div className="svc-new-f">
          <label className="svc-new-q" htmlFor="svc-purpose">{t('bots.dlg.what')}</label>
          <AutoTextarea id="svc-purpose" className="input area svc-new-what" min={76} max={150} autoFocus value={purpose} maxLength={300} placeholder={t('bots.dlg.whatPh')} onChange={(e) => setPurpose(e.target.value)} />
          {auto && (
            <div ref={autoRef} className={`svc-new-auto${auto.on ? '' : ' off'}`} role="group" aria-label={t('bots.section.triggers')}>
              <div className="svc-new-auto-h">
                <div role="status"><b>{t('bots.dlg.auto', { when: noTime(auto.when) ? '' : scheduleText({ cron: cronOf(auto.when) }) })}</b>
                  <Fold open={auto.on && !auto.edit}>{auto.on && !auto.edit && <small>{t('bots.dlg.autoNext', { when: whenText(nextOf(auto.when)) })}</small>}</Fold></div>
                {auto.on && !auto.edit && <button type="button" className="btn sm text" aria-label={`${t('bots.section.triggers')} ${t('common.edit')}`} onClick={() => setAuto({ ...auto, edit: true })}>{t('common.edit')}</button>}
                <Toggle checked={auto.on} label={t('bots.section.triggers')} disabled={locked} onChange={flip} />
              </div>
              <Fold open={auto.on && auto.edit}>
                <WhenPicker empty={asked ? 'pick' : ''} timeCtl={timeRef} hourly={auto.when.every === 'hour'} value={auto.when} onChange={(when) => { setAuto({ ...auto, when, mine: true, chosen: true }); if (!noTime(when)) setAsked(0); }} />
              </Fold>
            </div>
          )}
          <div className="svc-ideas-l" id="svc-ideas-l">{t('bots.dlg.ideas')}</div>
          <div className="svc-ideas" role="group" aria-labelledby="svc-ideas-l">
            {TEMPLATES.map((x) => (
              <button key={x.id} type="button" aria-pressed={tmpl === x.id} className={`svc-idea${tmpl === x.id ? ' on' : ''}`} onClick={() => pickTemplate(x.id)}>
                <SvcGlyph kind={x.icon} size={16} />
                <span><b>{x.name}</b><small>{x.when}</small></span>
              </button>
            ))}
          </div>
          {template && !!mine.current?.trim() && purpose === template.purpose && <button type="button" className="link-btn svc-new-back" onClick={back}><Icon.Undo size={13} />{t('bots.dlg.back')}</button>}
        </div>
        <div className="svc-new-two">
          <div className="svc-new-f">
            <label className="svc-new-l" htmlFor="svc-name">{t('bots.dlg.name')}</label>
            <input id="svc-name" className="input" value={name} maxLength={NAME_MAX} placeholder={autoName} aria-invalid={error?.field === 'name' || undefined} onChange={(e) => { nameByMe.current = !!e.target.value; setName(e.target.value); if (error?.field === 'name') setError(null); }} />
            {bad('name')}
          </div>
          <div className="svc-new-f">
            <span className="svc-new-l">{t('bots.dlg.runsWith')}</span>
            {platforms === null && <LoadingText text={t('bots.dlg.checkingPlat')} />}
            {platforms?.length === 0 && <div className="svc-new-pick"><span>{t(rawTemplate ? 'bots.dlg.rawNote' : 'bots.chips.noPlatforms')}</span>{onOpenApp && !rawTemplate && <button type="button" className="btn sm" onClick={() => onOpenApp('ai')}>{t('bots.svcWiz.connect')}</button>}</div>}
            {platforms?.length > 0 && (
              <Select value={platform} onChange={setPlatform} aria-label={t('bots.dlg.runsWith')}
                options={platforms.map((id) => ({ value: id, label: aiLabelOf(id) || id, icon: <AgentIcon icon={agentIconOf(id)} label={aiLabelOf(id)} size={16} /> }))} />
            )}
          </div>
        </div>
        <div className="svc-new-f">
          <button type="button" className="svc-more-btn" aria-expanded={more} onClick={() => setMore(!more)}><Icon.Right size={13} />{t('bots.dlg.moreSet')}</button>
          {more && (
            <div className="svc-new-more">
              <label htmlFor="svc-handle">{t('bots.dlg.engName')}</label>
              <div>
                <input id="svc-handle" className="input" value={handle} maxLength={30} placeholder={h} onChange={(e) => { setHandle(e.target.value.toLowerCase()); if (error?.field === 'handle') setError(null); }} aria-invalid={!!hErr || error?.field === 'handle' || undefined} />
                {hErr ? <p className="svc-new-err">{hErr}</p> : error?.field === 'handle' ? bad('handle') : <small>{t('bots.dlg.engHint', { handle: h })}</small>}
              </div>
              <span>{t('bots.dlg.workFolder')}</span>
              <div className="svc-new-pick">
                <span title={folder || undefined}>{folder ? shortPath(folder) : t('bots.dlg.ownFolder')}</span>
                {folder && <button type="button" className="btn sm text" onClick={() => setFolder('')}>{t('bots.dlg.remove')}</button>}
                <button type="button" className="btn sm" onClick={() => pick(setFolder)}>{t('bots.dlg.pickBtn')}</button>
              </div>
              <span>{t('bots.dlg.codeRepo')}</span>
              <div>
                <div className="svc-new-pick">
                  <span title={repo || undefined}>{repo ? shortPath(repo) : t('bots.dlg.noRepo')}</span>
                  {repo && <button type="button" className="btn sm text" onClick={() => setRepo('')}>{t('bots.dlg.remove')}</button>}
                  <button type="button" className="btn sm" onClick={() => pick(setRepo)}>{t('bots.dlg.pickBtn')}</button>
                </div>
                <small>{t('bots.dlg.repoHint')}</small>
              </div>
            </div>
          )}
        </div>
        </fieldset>
        {error && !error.field && <p className="svc-new-err" role="alert">{error.text}</p>}
      </div>
    </Modal>
  );
}

/** 방 목록의 트리거 요약 한 줄: "예약 평일 09:00 · GitHub 웹훅(그대로 올리기) · 멘션" */
export { triggerSummary }; // 폰 방 정보·봇 자세히도 같은 글을 써서 lib/serviceBots.js 로 옮김

/** 채널·다이렉트 메시지 ⋯ › 서비스 봇(설계안 7.5): 내 봇 줄마다 [넣기]·[이 봇으로 바꾸기]·[빼기], 다른 사람의 봇 빼기(주인에게 알림) */
export function ServiceBotsRoom({ room, user, svc, onClose, onOpenScreen, onToast }) {
  const { t } = useT();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [ask, setAsk] = useState(null); // { bot, to? } 빼기·바꾸기 확인
  const [busy, run] = useBusy();
  const at = { where: roomWord(room, '', t), dm: !!room.dm };
  const load = () => window.room.api('GET', `/api/rooms/${room.id}/svc-bots`).then((r) => { setData(r); setError(null); }, (e) => setError(e));
  useEffect(() => {
    void load();
    const off = window.room.onEvent?.((m) => { if (m?.type === 'event' && m.roomId === room.id && m.event === 'svc.placed') void load(); });
    return () => off?.();
  }, [room.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = data?.bots.find((b) => b.mine) || null;
  const others = (data?.bots || []).filter((b) => !b.mine);
  const rows = (svc.bots || []).filter((b) => b.id !== mine?.id);
  const place = (botId) => run(`put:${botId}`, async () => {
    try { await window.room.api('PUT', `/api/rooms/${room.id}/svc-bots/mine`, { botId }); await load(); void svc.reload(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const remove = (b) => run(`rm:${b.id}`, async () => {
    try { await window.room.api('DELETE', `/api/rooms/${room.id}/svc-bots/${b.id}`); await load(); void svc.reload(); } catch (e) { onToast(e.message, null, 'error'); }
  });
  const guard = useRowGuard(data ? data.bots.map((b) => b.id).join(' ') : null); // 넣으면 줄이 위로 옮겨 가요. 이어 누른 것이 다른 봇에 닿지 않게
  const does = (b) => firstLine((svc.bots || []).find((x) => x.id === b.id)?.settings?.purpose, 80) || triggerSummary(b.triggers || svc.triggers?.[b.id]) || '';
  const drop = ask && (ask.to
    ? { title: t('bots.dlg.room.swapAsk', { name: ask.to.name }), body: t('bots.dlg.room.swapBody', { ...at, name: ask.bot.name }), label: t('bots.dlg.room.swap'), danger: false, go: () => place(ask.to.id) }
    : ask.bot.mine ? { title: t('bots.dlg.room.dropAsk', { ...at, name: ask.bot.name }), body: t('bots.dlg.room.dropBody', at), label: t('bots.dlg.remove'), danger: true, go: () => remove(ask.bot) }
      : { title: t('bots.dlg.room.removeAsk', { name: ask.bot.name, owner: ask.bot.ownerName || t('bots.dlg.room.ownerDefault') }), label: t('bots.dlg.remove'), danger: true, go: () => remove(ask.bot) });
  return (
    <Modal title={t('bots.dlg.room.title', at)} desc={room.title} icon={<SvcGlyph size={18} />} onClose={onClose}
      foot={<button type="button" className="btn" onClick={onClose}>{t('common.close')}</button>}>{/* 정보 창이라 [닫기]는 보조(MX-017) */}
      <div className="svc-roomwin">
        {error && (data ? <FailRow later error={error} onRetry={load} /> : <LoadFail error={error} onRetry={load} />)}
        {!data && !error && <p role="status"><LoadingText text={t('common.loading')} /></p>}
        {data && (
          <>
            <div className="svc-rw-h"><b>{t('bots.dlg.room.mine')}</b><small>{t('bots.dlg.room.oneMax', at)}</small></div>
            <div className="svc-rw-list" {...guard}>
              {mine && (
                <div className="svc-rw-row">
                  <SvcAvatar bot={mine} size={32} bolt={false} />
                  <div className="svc-rw-t"><b>{mine.name} <span className="svc-rw-here"><Icon.Check size={11} />{t('bots.dlg.room.here')}</span></b>{does(mine) && <small>{does(mine)}</small>}</div>
                  <button type="button" className="btn sm" disabled={!!busy} onClick={() => setAsk({ bot: mine })}>{t('bots.dlg.remove')}</button>
                </div>
              )}
              {rows.map((b) => (
                <div key={b.id} className="svc-rw-row">
                  <SvcAvatar bot={b} size={32} bolt={false} />
                  <div className="svc-rw-t"><b>{b.name}</b>{does(b) && <small>{does(b)}</small>}</div>
                  {mine ? <button type="button" className="btn sm" disabled={!!busy} onClick={() => setAsk({ bot: mine, to: b })}>{t('bots.dlg.room.swap')}</button>
                    : <BusyButton className="btn sm" busy={busy === `put:${b.id}`} disabled={!!busy} onClick={() => place(b.id)}>{t('bots.setup.action.place')}</BusyButton>}
                </div>
              ))}
              {svc.bots === null && (svc.error ? <ErrorLine text={t('bots.dlg.room.mineFailed')} onRetry={() => svc.reload()} /> : <p role="status"><LoadingText text={t('common.loading')} /></p>)}
              {svc.bots && !mine && !rows.length && <div className="svc-rw-none"><span>{t('bots.dlg.room.none')}</span><button type="button" className="btn sm" onClick={onOpenScreen}>{t('bots.dlg.room.create')}</button></div>}
            </div>
            {others.length > 0 && <>
              <div className="svc-rw-h"><b>{t('bots.dlg.room.others')}</b></div>
              <div className="svc-rw-list">
                {others.map((b) => (
                  <div key={b.id} className="svc-rw-row">
                    <SvcAvatar bot={b} size={32} bolt={false} />
                    <div className="svc-rw-t"><b>{b.name} <span className="svc-owner">{t('bots.dlg.room.owner', { name: b.ownerName })}</span></b><small>{[b.triggers?.length ? triggerSummary(b.triggers) : '', b.canAsk ? '' : t('bots.dlg.room.cantCall')].filter(Boolean).join(' · ')}</small></div>
                    <button type="button" className="btn sm" disabled={!!busy} onClick={() => setAsk({ bot: b })}>{t('bots.dlg.remove')}</button>
                  </div>
                ))}
              </div>
            </>}
            <button type="button" className="link-btn" onClick={onOpenScreen}>{t('bots.dlg.room.openScreen')} <Icon.Right size={11} /></button>
          </>
        )}
      </div>
      {drop && <Confirm title={[drop.title, drop.body].filter(Boolean).join('\n')} confirmLabel={drop.label} danger={drop.danger} onClose={() => setAsk(null)} onConfirm={async () => { await drop.go(); setAsk(null); }} />}
    </Modal>
  );
}
