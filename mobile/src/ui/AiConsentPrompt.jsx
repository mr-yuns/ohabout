import React, { useEffect, useRef, useState } from 'react';
import { useT } from '@app/lib/i18n.jsx';
import { calledRows, consentNames, postsHereOnly, receiverName, spaceEligible } from '@app/lib/botConsent.js';
import { consentAnswers, consentFacts, consentFiles, consentPlace } from '@app/lib/consentFacts.js';
import { PressGuard } from '@app/lib/pressGuard.js';
import { Choice, ConfirmSheet, Section, Switch } from './parts.jsx';
import { installConsent } from './aiConsent.js';
import '@app/components/WorkspaceConsent.css'; // 먼저: 아래 폰 모양이 Mac 의 같은 이름(.consent-slot)을 이겨야 설명과 다음 카드 사이가 붙지 않아요
import './aiConsentSettings.css';

export default function AiConsentPrompt({ room, userId, rooms, spaces = [], toast }) {
  const { t } = useT();
  const [prompt, setPrompt] = useState(null);
  const [selected, setSelected] = useState(null);
  const [withFiles, setWithFiles] = useState(true);
  const asked = useRef(0); // 물음마다 다른 번호: 이어서 뜬 물음도 뜬 직후부터 다시 세요
  const roomsRef = useRef(rooms);
  roomsRef.current = rooms;
  const epoch = room.epoch;
  useEffect(() => {
    setPrompt(null);
    return installConsent(room, userId, (next) => {
      setSelected(null); // 늘 좁은 쪽('이 채널만')이 먼저(Mac 과 같음, 결정 45)
      setWithFiles(true);
      setPrompt(next && { ...next, id: (asked.current += 1) }); // null: 물음이 끝남
    }, () => toast(t('mobile.aiConsent.required'), 'bad'), (id) => roomsRef.current.find((r) => r.id === id));
  }, [room, userId, epoch, toast, t]);
  if (!prompt) return null;
  const { grant: { scope, provider, roomId }, posts, files, call, off, post, attached, answer } = prompt; // posts·files·call: 봇을 부를 때 내 글·첨부한 파일도 함께 묻는지(requireGrants)
  const channel = rooms.find((r) => r.id === roomId);
  const names = consentNames(t, rooms, spaces);
  const title = channel ? names.room(roomId) : t('composer.consent.here'); // 내부 번호는 보이지 않아요(MA7-08)
  const spaceId = spaceEligible(prompt.grant, channel) ? channel.spaceId : null;
  const all = !!spaceId && selected === spaceId;
  const spaceName = names.spaceOf(spaceId);
  const facts = consentFacts(t, scope === 'service' && !roomId ? 'serviceDm' : scope, { provider: receiverName(provider), room: (all && spaceName) || title, posts, files: files === 'on' ? consentFiles(t, attached) : '', place: consentPlace(channel, all), again: prompt.again });
  const answers = consentAnswers(t, { posts, files, call, post });
  const respond = (choice) => { setPrompt(null); answer(files && !withFiles && choice && choice !== 'without' ? { choice, files: false } : choice); };
  const sheet = (
    <ConfirmSheet open settle={prompt.id} title={facts.title}
      cancel={answers.no}
      onClose={() => respond(null)} onCancel={() => respond(answers.refuse)} confirm={answers.yes} danger={false} onConfirm={() => respond(all ? { spaceId } : true)}>
      {/* 어느 용도든 보내는 것·보내지 않는 것·사용하는 곳을 줄로 나눠요(Mac 과 같은 글, DM-113·S5P-45) */}
      <dl className="consent-facts">{[...calledRows(t, prompt.grant), ...facts.rows].map((r) => <div key={r.id}><dt>{r.label}</dt><dd>{r.text}</dd></div>)}</dl>
      {files === true && <Section className="permission-range"><Switch label={t('composer.consent.facts.files')} hint={consentFiles(t, attached)} checked={withFiles} onChange={setWithFiles} /></Section>}
      {spaceId && <Section className="permission-range" footer={all ? t('composer.consent.spaceHint', { split: postsHereOnly(off, spaceId, rooms) }) : null}>
        <Choice name="consent-range" label={t('composer.consent.roomOnly')} checked={!all} onChange={() => setSelected(null)} />
        <Choice name="consent-range" label={t('composer.consent.spaceAll')} checked={all} onChange={() => setSelected(spaceId)}
          hint={spaceName} />
      </Section>}
      <p className="sheet-note confirm-note">{facts.next}</p>
    </ConfirmSheet>
  );
  return prompt.sudden ? <PressGuard keys ids={`${provider}/${roomId}`}>{sheet}</PressGuard> : sheet;
}
