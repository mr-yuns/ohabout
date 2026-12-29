import React, { useEffect, useRef, useState } from 'react';
import { BusyButton, Confirm, ErrorLine, Icon } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { GOOGLE_STEPS, isProjectId } from '../../core/googleSteps.mjs';
import { CheckLine, useBusy } from './ServiceBotParts.jsx';
import { ServiceLogo } from './SvcServices.jsx';
import Wiz, { How } from './SvcWiz.jsx';

// Google 앱 만들기: 창 하나에 한 걸음씩 넷. 프로젝트 → 메일·일정 켜기 → 로그인 화면 → 로그인 파일. 로그인은 그다음 연결 창에서 해요.
//   회사 관리자는 회사가 함께 쓸 것을 한 번 만들고(company), 회사가 없는 사람은 제 것을 만들어 이 Mac 에만 둬요.
//   이 Mac 에서 대신 해 줄 수 있는 걸음(gcloud 로그인됨)은 [자동으로 만들기]가 먼저 보이고, 아니면 Google 화면을 열어요.
//   누를 곳을 표시한 그림과 글로만 된 안내는 [Google 화면 보기]에 접어 뒀어요.
//   어디까지 했는지와 프로젝트 ID, 외부·테스트로 골랐는지는 이 Mac 에 기억해요(예전 마법사와 같은 자리라 하던 것을 이어서 해요).

const KEY = 'ohabout.googleWizard';
const load = (key) => { try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { return {}; } };
const save = (key, v) => { try { localStorage.setItem(key, JSON.stringify({ ...load(key), ...v })); } catch {} };
const IDS = GOOGLE_STEPS.map((s) => s.id).filter((x) => x !== 'login');
const WORDS = { project: 3, apis: 2, consent: 3, client: 3 }; // 글로만 된 안내의 줄 수
const open = (url) => window.room.openExternal(url);

/** Google 화면을 단순하게 옮긴 그림. 누를 곳에만 파란 테두리 */
function Shot({ step, project }) {
  const { t } = useT();
  const s = (key) => t(`bots.gsetup.shot.${step}.${key}`);
  const press = (key) => <span className="svc-shot-btn press">{s(key)}</span>;
  const field = (key, value) => <span className="svc-shot-field"><small>{s(key)}</small><i>{value}</i></span>;
  return (
    <div className="svc-shot" aria-hidden="true">
      <div className="svc-shot-top"><ServiceLogo id="google" size={14} /><b>Google Cloud</b>{step === 'project' ? <span className="svc-shot-tab press">{s('top')}</span> : <span className="svc-shot-tab">{project || 'ohabout-bots'}</span>}</div>
      <div className="svc-shot-main">
        <b>{s('title')}</b>
        {step === 'project' ? <>{field('name', 'ohabout-bots')}{press('go')}</>
          : step === 'apis' ? <>{['Gmail API', 'Google Calendar API'].map((x) => <span key={x} className="svc-shot-line"><i>{x}</i>{press('go')}</span>)}</>
            : step === 'consent' ? <><span className="svc-shot-line svc-shot-radio"><em className="on" /><i>{s('inside')}</i></span><span className="svc-shot-line svc-shot-radio"><em /><i>{s('outside')}</i></span>{press('go')}</>
              : <>{field('kind', s('kindIs'))}{press('go')}</>}
      </div>
    </div>
  );
}

/**
 * g: useGoogle 의 자료 · start: 처음 볼 걸음 · onDone(): 네 걸음을 마침(이어서 로그인하는 쪽이 받아요. 없으면 닫아요)
 * company: 회사가 함께 쓸 것을 만들 때 서버의 google 칸({ set, testing, clientHint }). 없으면 이 Mac 에만 두는 내 것이에요
 */
export default function GoogleSetup({ g, company = null, onClose, start = '', onDone = null }) {
  const { t } = useT();
  const st = g.st;
  const key = company ? `${KEY}.company` : KEY;
  const [put1, setPut1] = useState(false); // 회사 것을 이 창에서 막 넣었는지(서버 알림이 오기 전에도 넘어가게)
  const has = company ? company.set || put1 : !!st?.hasClient;
  const was = !!(company ? company.testing : st?.testing);
  const [step, setStep] = useState(() => [start, load(key).step].find((x) => IDS.includes(x)) || (has ? 'client' : 'project'));
  const [project, setProject] = useState(load(key).projectId || '');
  const [gc, setGc] = useState(null); // gcloud 로 대신 해 줄 수 있는지
  const [client, setClient] = useState({ id: '', secret: '' });
  const [typing, setTyping] = useState(false); // 값을 직접 붙여 넣기
  const [tried, setTried] = useState(false); // [완료]를 눌러 봤으면 빈 자리 아래에 무엇이 없는지 말해요
  const [testing, setTesting] = useState(() => { const kept = load(key).testing; return typeof kept === 'boolean' ? kept : was; }); // 고른 것은 마칠 때 저장돼요. 그 전에 닫아도 남게 기억해 둬요(MA6b-13)
  const pickTesting = (v) => { setTesting(v); save(key, { testing: v }); };
  const [look, setLook] = useState(false); // Google 화면 그림과 글 안내
  const [more, setMore] = useState(start === 'consent' || testing); // 가끔만 쓰는 칸(프로젝트 ID, 앱 게시를 안 했는지)
  const [over, setOver] = useState(false); // 파일을 끌어 온 중
  const [ask, setAsk] = useState(null); // 지금 로그인이 끊기는 파일 바꾸기: 확인 뒤에 저장할 일
  const [error, setError] = useState('');
  const [busy, run] = useBusy();
  const live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  useEffect(() => { void window.room.svcGoogleGcloud?.('check').then((x) => { if (live.current) setGc(x); }, () => { if (live.current) setGc({ installed: false }); }); }, []);
  const n = Math.max(0, IDS.indexOf(step));
  const cur = GOOGLE_STEPS[n];
  const id = project.trim();
  const known = isProjectId(id) ? id : '';
  const go = (i) => { setError(''); setTried(false); setLook(false); setStep(IDS[i]); save(key, { step: IDS[i], ...(known ? { projectId: known } : {}) }); };
  const act = (name, fn) => () => run(name, async () => { setError(''); try { await fn(); } catch (e) { if (e?.code !== 'cancelled' && live.current) setError(e.message); } });
  const auto = !!cur.gcloud && !!gc?.installed && !!gc.account;
  const doIt = act('auto', async () => {
    const want = id || 'ohabout-bots';
    if (!isProjectId(want)) throw new Error(t('bots.svcGg.badProject'));
    const r = await window.room.svcGoogleGcloud(cur.gcloud, { projectId: want });
    if (r.projectId) { setProject(r.projectId); save(key, { projectId: r.projectId }); }
    go(n + 1);
  });
  /** 네 걸음을 마침: 바뀐 것(앱 게시를 안 했는지)을 저장하고 부른 곳으로 */
  const finish = async (fresh = false) => {
    if (!fresh && testing !== was) await (company ? window.room.api('PUT', '/api/svc-connect/google/company', { testing }) : window.room.svcGoogleSetTesting(testing));
    save(key, { step: '', testing: undefined });
    if (!live.current) return;
    if (onDone) await onDone(); else onClose();
  };
  // ---------- 로그인 파일: 지금 로그인을 쓰고 있으면 바꾸기 전에 물어요(다시 로그인할 때까지 메일·일정 확인이 멈춰요, MA6b-21). 회사 것은 새 로그인부터 쓰여요
  const put = (fn) => {
    const go1 = act('client', async () => { await fn(company ? { company: true, testing } : { testing }); if (live.current && company) setPut1(true); await g.load(); setClient({ id: '', secret: '' }); setTried(false); await finish(true); });
    if (!company && st?.connected && !st.relogin) setAsk({ go: go1 }); else void go1();
  };
  const file = async (f) => {
    setError('');
    const text = f && f.size <= 20000 ? await f.text().catch(() => '') : '';
    if (!/"client_id"/.test(text)) { setError(t('bots.svcGg.badFile')); return; }
    put((o) => window.room.svcGoogleClientJson(text, o));
  };
  const lack = { id: tried && !client.id.trim(), secret: tried && !client.secret.trim() };
  const noFile = tried && !typing && !has; // 파일 없이 [완료]를 눌렀어요
  const save1 = act('client', () => finish());
  const done = () => { if (has) return save1(); setTried(true); return undefined; };
  const typed = () => {
    const [clientId, clientSecret] = [client.id.trim(), client.secret.trim()];
    if (has && !clientId && !clientSecret) { setTried(false); void done(); return; } // 넣어 둔 파일을 그대로 써요
    setTried(true);
    if (clientId && clientSecret) put((o) => window.room.svcGoogleSaveClient({ clientId, clientSecret, ...o }));
  };

  const hint = company ? company.clientHint : st?.clientHint;
  const back = n ? <button type="button" className="btn text" disabled={!!busy} onClick={() => go(n - 1)}>{t('bots.svcWiz.back')}</button> : null;
  const next = step === 'client' ? <BusyButton className="btn primary" busy={busy === 'client'} disabled={!!busy} onClick={typing ? typed : done}>{t('bots.gsetup.done')}</BusyButton>
    : <button type="button" className="btn primary" disabled={!!busy || (step === 'project' && !!id && !known)} onClick={() => go(n + 1)}>{t('bots.svcWiz.next')}</button>;
  // 메일과 일정은 켜는 화면이 따로라 단추도 둘이에요
  const outs = step === 'apis' ? cur.links(known).map((url, i) => [t(i ? 'bots.gsetup.openCal' : 'bots.gsetup.openMail'), url]) : [[t('bots.gsetup.open'), cur.links(known)[0]]];
  const links = outs.map(([label, url]) => <button key={url} type="button" className="btn" onClick={() => open(url)}>{label}</button>);
  const drop = { onDragOver: (e) => { e.preventDefault(); setOver(true); }, onDragLeave: () => setOver(false), onDrop: (e) => { e.preventDefault(); setOver(false); void file(e.dataTransfer.files?.[0]); } };
  const fold = (on, flip, label) => <button type="button" className="svc-one-more" aria-expanded={on} onClick={() => flip(!on)}><Icon.Right size={12} />{label}</button>;
  return (
    <Wiz id="google" n={n + 1} total={IDS.length} title={t(`bots.gsetup.${step}.title`)} back={back} next={next} busy={!!busy} dirty={!!(client.id || client.secret)}
      note={step === 'project' && id && !known ? t('bots.gsetup.badId') : ''} onClose={onClose}>
      <How items={[t(`bots.gsetup.${step}.a`), t(`bots.gsetup.${step}.b`)]} />
      {step === 'client' ? (
        <>
          <div className={`svc-wiz-acts svc-wiz-drop${over ? ' over' : ''}`} {...drop}>{links}
            <label className="btn">{t('bots.gsetup.file')}<input type="file" accept="application/json,.json" className="sr-only" disabled={!!busy} onChange={(e) => { void file(e.target.files?.[0]); e.target.value = ''; }} /></label>
          </div>
          {has ? <p className="svc-wiz-ok"><Icon.Check size={13} />{t('bots.gsetup.has')}{hint ? <code>{hint}</code> : null}</p> : null}
        </>
      ) : (
        <div className="svc-wiz-acts">
          {auto ? <BusyButton className="btn" busy={busy === 'auto'} busyText={t('bots.gsetup.doing')} disabled={!!busy} onClick={doIt}>{t(`bots.gsetup.${step}.auto`)}</BusyButton> : null}
          {links}
        </div>
      )}
      {error || noFile ? <ErrorLine text={error || t('bots.gsetup.needFile')} /> : null}
      {step === 'client' ? (typing ? (
        <>
          <label className="svc-wiz-f"><span>{t('bots.svcGg.clientId')}</span><input className={`input mono${lack.id ? ' bad' : ''}`} value={client.id} autoComplete="off" aria-invalid={lack.id || undefined} onChange={(e) => setClient({ ...client, id: e.target.value })} />{lack.id ? <ErrorLine text={t('bots.gsetup.needId')} /> : null}</label>
          <label className="svc-wiz-f"><span>{t('bots.svcGg.clientSecret')}</span><input className={`input mono${lack.secret ? ' bad' : ''}`} type="password" value={client.secret} autoComplete="off" aria-invalid={lack.secret || undefined} onChange={(e) => setClient({ ...client, secret: e.target.value })} />{lack.secret ? <ErrorLine text={t('bots.gsetup.needSecret')} /> : null}</label>
        </>
      ) : fold(false, (on) => { setTried(false); setTyping(on); }, t('bots.gsetup.type'))) : null}
      {fold(look, setLook, t('bots.gsetup.look'))}
      {look ? <><Shot step={step} project={known} /><How items={Array.from({ length: WORDS[step] }, (_, i) => t(`bots.svcGg.screen.${step}.${i}`))} /></> : null}
      {step === 'project' || step === 'consent' ? fold(more, setMore, t('bots.autos.more')) : null}
      {more && step === 'project' ? <label className="svc-wiz-f"><span>{t('bots.gsetup.projectId')}</span><input className="input mono" value={project} placeholder="ohabout-bots" autoComplete="off" spellCheck={false} onChange={(e) => setProject(e.target.value)} /><small>{t('bots.gsetup.projectNote')}</small></label> : null}
      {more && step === 'consent' ? <CheckLine checked={testing} onChange={pickTesting}>{t('bots.gsetup.testing')}</CheckLine> : null}
      {ask ? <Confirm title={t('bots.gsetup.swapAsk')} confirmLabel={t('bots.svcList.change')} onClose={() => setAsk(null)} onConfirm={async () => { const f = ask.go; setAsk(null); await f(); }}>{t('bots.gsetup.swapBody')}</Confirm> : null}
    </Wiz>
  );
}
