// 설정 › 앱: 의견 보내기(Mac 계정 메뉴 › 의견 보내기와 같은 요청·규칙)와 새로운 기능(릴리스 노트, Mac 설정 › 앱 정보 › 새로운 기능).
// 의견 보내기는 글만 보내요(첨부·최근 로그 붙이기는 Mac 전용: 첨부 올리기는 Mac 앱의 파일 경로를 쓰고, 로그는 Mac 의 기록이에요).
// 새로운 기능은 노트(app/src/whats-new.md)가 하나라도 있을 때만 들어가는 줄이 보여요(Mac 과 같이, 없으면 숨김). Mac 에만 있는 기능은 빼고, 글은 보는 사람의 언어로 보여요.
import React, { useEffect, useRef, useState } from 'react';
import { Device } from '@capacitor/device';
import { FEEDBACK_BODY_MAX, FEEDBACK_KINDS, FEEDBACK_TITLE_MAX, bodyPlaceholder, envNote, feedbackProblem, feedbackProblemAt } from '@app/lib/feedback.js';
import { featureWords, notesForApp, releaseGroups, releaseHistory } from '@app/lib/whatsNew.js';
import { dateText } from '@app/lib/format.js';
import { useT } from '@app/lib/i18n.jsx';
import whatsNewText from '@app/whats-new.md?raw';
import pkg from '../../package.json';
import { Busy, Field, Header, Icon, Section, SlideGroup, errorText, haptic, toView } from './parts.jsx';
import { LeaveAsk } from './leaveAsk.jsx';
import { leaveSaved } from './leaveThen.js';
import './orgAdmin.css';

export const RELEASES = notesForApp(releaseHistory(whatsNewText), 'phone');

function Page({ title, onBack, right = null, children }) {
  return (
    <div className="screen">
      <Header title={title} onBack={onBack} right={right} />
      <div className="scroll grouped">{children}</div>
    </div>
  );
}

// 함께 보내는 앱 정보: 앱 버전과 OS(예: iOS 18.2). 서버가 다시 거르므로 모양만 맞춰요.
async function phoneEnv() {
  let os = '';
  try { const info = await Device.getInfo(); os = `${info.operatingSystem === 'ios' ? 'iOS' : info.operatingSystem === 'android' ? 'Android' : ''} ${info.osVersion || ''}`.trim(); } catch { os = ''; }
  return { appVersion: pkg.version, os };
}

export function FeedbackPage({ room, toast, onBack }) {
  const { t } = useT();
  const [kind, setKind] = useState('request');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [error, setError] = useState(''); // 보내지 못한 까닭
  const [missed, setMissed] = useState(''); // 채워야 보낼 수 있는 칸('title'·'body'): 그 칸 바로 아래에 말해요
  const fields = { title: useRef(null), body: useRef(null) };
  const [env, setEnv] = useState(null);
  useEffect(() => { phoneEnv().then(setEnv); }, []);
  const problem = feedbackProblem({ kind, title, body });
  const changeKind = (next) => { haptic('select'); setKind(next); setError(''); };
  const edit = (at, set) => (e) => { set(e.target.value); setError(''); setMissed((cur) => (cur === at ? '' : cur)); };
  const send = async () => {
    if (problem) { const at = feedbackProblemAt({ title }); haptic('bad'); setError(''); setMissed(at); fields[at].current?.focus(); return; }
    setError(''); setMissed('');
    const r = await room.api('POST', '/api/feedback', { kind, title: title.trim(), body, appVersion: env?.appVersion || '', os: env?.os || '' });
    // 다 보냈다고 알려요(서버가 이때 이슈를 올림). 실패해도 서버가 알아서 올리므로 보낸 결과는 그대로예요.
    await room.api('POST', `/api/feedback/${r.id}/submit`).catch(() => {});
    haptic('ok');
    toast(t('chat.feedback.sent'));
    leaveSaved();
    onBack();
  };
  const miss = problem ? <p id="fb-missed" className="field-error" role="alert">{problem}</p> : null;
  return (
    <Page title={t('chat.feedback.dlgTitle')} onBack={onBack}
      right={<Busy className="bar-save" onClick={send} onError={(e) => { haptic('bad'); setError(errorText(e)); }}>{t('composer.send')}</Busy>}>
      {/* 제목·내용이 모자라도 누를 수 있어요: 누르면 모자란 칸으로 가서 그 아래에 알려요(꺼 두면 까닭이 끝내 보이지 않았어요, MF-09) */}
      <LeaveAsk dirty={!!(title.trim() || body.trim())} />
      {error ? <p ref={toView} className="inline-error top-error" role="alert"><Icon.Info size={16} /> {error}</p> : null}
      <Section className="seg-section fb-kind" title={t('chat.feedback.kind')}>
        {/* 설정 › 화면의 고르기 막대와 같은 짜임(text-size-pick · seg-n · 글자 span) */}
        <div className="text-size-pick">
          <SlideGroup variant="seat" className="seg seg-n" role="radiogroup" aria-label={t('chat.feedback.kind')} style={{ gridTemplateColumns: `repeat(${FEEDBACK_KINDS.length}, minmax(0, 1fr))` }}>
            {FEEDBACK_KINDS.map((k) => <button key={k.value} type="button" role="radio" aria-checked={kind === k.value} className={kind === k.value ? 'on' : ''} onClick={() => changeKind(k.value)}><span>{k.label}</span></button>)}
          </SlideGroup>
        </div>
      </Section>
      <Section>
        <div className="form-card fb-form">
          <Field label={t('chat.feedback.subject')} hint={`${title.length}/${FEEDBACK_TITLE_MAX}`}><input ref={fields.title} value={title} maxLength={FEEDBACK_TITLE_MAX} aria-invalid={missed === 'title' || undefined} aria-describedby={missed === 'title' ? 'fb-missed' : undefined} onChange={edit('title', setTitle)} /></Field>
          {missed === 'title' ? miss : null}
          <Field label={t('chat.feedback.body')}><textarea ref={fields.body} value={body} placeholder={bodyPlaceholder(kind)} maxLength={FEEDBACK_BODY_MAX} aria-invalid={missed === 'body' || undefined} aria-describedby={missed === 'body' ? 'fb-missed' : undefined} onChange={edit('body', setBody)} /></Field>
          {missed === 'body' ? miss : null}
        </div>
      </Section>
      <div className="fb-notes">
        <p><Icon.Info size={14} />{t('chat.feedback.adminSees')}</p>
        {envNote(env) ? <p>{envNote(env)}</p> : null}
      </div>
    </Page>
  );
}

export function WhatsNewPage({ onBack, prefs = null, releases = RELEASES }) {
  const { t, locale } = useT();
  const langOf = (words) => (words.lang === locale ? undefined : words.lang);
  useEffect(() => { if (releases[0]) prefs?.set('whatsNew', releases[0].id); }, [prefs, releases]); // 열면 본 것
  return (
    <Page title={t('settings.whatsNew.title')} onBack={onBack}>
      <Section>
        {releases.map((release) => (
          <article key={release.id} className="wn-rel">
            <header><h3>{release.id}</h3><time dateTime={release.date}>{dateText(release.date)}</time></header>
            {release.intro ? <p lang={langOf(featureWords(release.intro, locale))}>{featureWords(release.intro, locale).text}</p> : null}
            {releaseGroups(release, locale).map(({ key, label, items }) => (
              <section key={key} aria-labelledby={`wn-${release.id}-${key}`}>
                <h4 id={`wn-${release.id}-${key}`}>{t(`settings.whatsNew.${label}`)}</h4>
                <ul className={key === 'features' ? undefined : 'wn-list'}>
                  {items.map((words) => <li key={words.name || words.text} lang={langOf(words)}>{words.name ? <b>{words.name}</b> : null}<p>{words.text}</p></li>)}
                </ul>
              </section>
            ))}
          </article>
        ))}
      </Section>
    </Page>
  );
}
