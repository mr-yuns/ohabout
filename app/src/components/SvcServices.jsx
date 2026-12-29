import React from 'react';
import { Icon, Modal } from '../ui.jsx';
import { useT } from '../lib/i18n.jsx';
import { providerIcon } from '../lib/serviceBots.js';
import { tTable } from '../lib/tTable.js';

// 서비스 연결 화면이 함께 쓰는 것: 서비스 그림과 이름, 연결하면 봇이 하는 일 한 줄, 고르는 것의 단위(저장소·프로젝트).
// 그림은 그 서비스를 알아보게 하는 데만 쓰고, 색과 모양을 바꾸지 않아요. 모르는 서비스는 앱의 선 그림이에요.

const MARK = {
  github: [16, <path key="a" fill="currentColor" d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 3.58-8 8-8Z" />],
  gitlab: [24, <g key="a"><path fill="#E24329" d="M12 21.8 16.3 8.9H7.7Z" /><path fill="#FC6D26" d="M12 21.8 7.7 8.9h-6Z" /><path fill="#FCA326" d="m1.7 8.9-1.3 4a.9.9 0 0 0 .3 1L12 21.8Z" /><path fill="#E24329" d="M1.7 8.9h6L5.1 1a.45.45 0 0 0-.85 0Z" /><path fill="#FC6D26" d="M12 21.8l4.3-12.9h6Z" /><path fill="#FCA326" d="m22.3 8.9 1.3 4a.9.9 0 0 1-.3 1L12 21.8Z" /><path fill="#E24329" d="M22.3 8.9h-6L18.9 1a.45.45 0 0 1 .85 0Z" /></g>],
  jira: [24, <g key="a"><path fill="#2684FF" d="M11.53 2c0 2.4 1.97 4.35 4.35 4.35h1.78v1.7c0 2.4 1.94 4.34 4.34 4.35V2.84a.84.84 0 0 0-.84-.84Z" /><path fill="#1D6FE8" d="M6.77 6.8a4.36 4.36 0 0 0 4.34 4.34h1.8v1.72a4.36 4.36 0 0 0 4.34 4.34V7.63a.84.84 0 0 0-.83-.83Z" /><path fill="#0052CC" d="M2 11.6c0 2.4 1.95 4.34 4.35 4.34h1.78v1.72c.01 2.39 1.95 4.33 4.34 4.34v-9.57a.84.84 0 0 0-.84-.83Z" /></g>],
  slack: [24, <g key="a"><path fill="#E01E5A" d="M5.04 15.17a2.53 2.53 0 0 1-2.52 2.52A2.53 2.53 0 0 1 0 15.17a2.53 2.53 0 0 1 2.52-2.52h2.52Zm1.27 0a2.53 2.53 0 0 1 2.52-2.52 2.53 2.53 0 0 1 2.52 2.52v6.31A2.53 2.53 0 0 1 8.83 24a2.53 2.53 0 0 1-2.52-2.52Z" /><path fill="#36C5F0" d="M8.83 5.04a2.53 2.53 0 0 1-2.52-2.52A2.53 2.53 0 0 1 8.83 0a2.53 2.53 0 0 1 2.52 2.52v2.52Zm0 1.27a2.53 2.53 0 0 1 2.52 2.52 2.53 2.53 0 0 1-2.52 2.52H2.52A2.53 2.53 0 0 1 0 8.83a2.53 2.53 0 0 1 2.52-2.52Z" /><path fill="#2EB67D" d="M18.96 8.83a2.53 2.53 0 0 1 2.52-2.52A2.53 2.53 0 0 1 24 8.83a2.53 2.53 0 0 1-2.52 2.52h-2.52Zm-1.27 0a2.53 2.53 0 0 1-2.52 2.52 2.53 2.53 0 0 1-2.52-2.52V2.52A2.53 2.53 0 0 1 15.17 0a2.53 2.53 0 0 1 2.52 2.52Z" /><path fill="#ECB22E" d="M15.17 18.96a2.53 2.53 0 0 1 2.52 2.52A2.53 2.53 0 0 1 15.17 24a2.53 2.53 0 0 1-2.52-2.52v-2.52Zm0-1.27a2.53 2.53 0 0 1-2.52-2.52 2.53 2.53 0 0 1 2.52-2.52h6.31A2.53 2.53 0 0 1 24 15.17a2.53 2.53 0 0 1-2.52 2.52Z" /></g>],
  gmail: [24, <g key="a"><path fill="#4285F4" d="M2 6.7v11.7c0 .9.7 1.6 1.6 1.6h2.9v-9.8Z" /><path fill="#34A853" d="M22 6.7v11.7c0 .9-.7 1.6-1.6 1.6h-2.9v-9.8Z" /><path fill="#EA4335" d="M6.5 10.2V4.9L12 9l5.5-4.1v5.3L12 14.4Z" /><path fill="#C5221F" d="M2 5.9v.8l4.5 3.5V4.9l-.9-.7C4.1 3.1 2 4.1 2 5.9Z" /><path fill="#FBBC04" d="M22 5.9v.8l-4.5 3.5V4.9l.9-.7c1.5-1.1 3.6-.1 3.6 1.7Z" /></g>],
  calendar: [24, <g key="a"><path fill="#fff" d="M6 6h12v12H6Z" /><path fill="#4285F4" d="M18 6V2H4.5A2.5 2.5 0 0 0 2 4.5V18h4V6Z" /><path fill="#1967D2" d="M18 2h1.5A2.5 2.5 0 0 1 22 4.5V6h-4Z" /><path fill="#FBBC04" d="M18 6h4v12h-4Z" /><path fill="#34A853" d="M6 18h12v4H6Z" /><path fill="#188038" d="M2 18h4v4H4.5A2.5 2.5 0 0 1 2 19.5Z" /><path fill="#EA4335" d="M18 18h4l-4 4Z" /><path fill="#4285F4" d="M8.3 10.3c.3-1 1.1-1.6 2.2-1.6 1.3 0 2.2.7 2.2 1.8 0 .7-.4 1.2-1 1.4.8.2 1.2.8 1.2 1.6 0 1.3-1 2.1-2.5 2.1-1.2 0-2.1-.6-2.4-1.7l1.1-.4c.2.6.6 1 1.3 1s1.2-.4 1.2-1c0-.7-.5-1-1.4-1h-.5v-1h.5c.7 0 1.2-.4 1.2-1 0-.5-.4-.8-1-.8-.6 0-1 .3-1.1.9Zm5.7-.3 1.9-1.3h.8v6.8h-1.2v-5.2l-1 .7Z" /></g>],
  google: [48, <g key="a"><path fill="#4285F4" d="M45.12 24.5c0-1.56-.14-3.06-.4-4.5H24v8.51h11.84c-.51 2.75-2.06 5.08-4.39 6.64v5.52h7.11c4.16-3.83 6.56-9.47 6.56-16.17Z" /><path fill="#34A853" d="M24 46c5.94 0 10.92-1.97 14.56-5.33l-7.11-5.52c-1.97 1.32-4.49 2.1-7.45 2.1-5.73 0-10.58-3.87-12.31-9.07H4.34v5.7C7.96 41.07 15.4 46 24 46Z" /><path fill="#FBBC05" d="M11.69 28.18a13.2 13.2 0 0 1 0-8.36v-5.7H4.34a22 22 0 0 0 0 19.76Z" /><path fill="#EA4335" d="M24 10.75c3.23 0 6.13 1.11 8.41 3.29l6.31-6.31C34.91 4.18 29.93 2 24 2 15.4 2 7.96 6.93 4.34 14.12l7.35 5.7c1.73-5.2 6.58-9.07 12.31-9.07Z" /></g>],
};

/** 서비스 그림. 이름이 곁에 있을 때만 쓰므로 화면 읽기는 건너뛰어요 */
export function ServiceLogo({ id, size = 24 }) {
  const m = MARK[id];
  if (!m) { const G = Icon[id === 'webhook' ? 'Hook' : providerIcon(id)] || Icon.Plug; return <span className="svc-logo" aria-hidden="true"><G size={Math.round(size * .8)} /></span>; }
  return <span className="svc-logo" aria-hidden="true"><svg width={size} height={size} viewBox={`0 0 ${m[0]} ${m[0]}`}>{m[1]}</svg></span>;
}

export const SERVICE_NAME = { github: 'GitHub', gitlab: 'GitLab', jira: 'Jira', slack: 'Slack', gmail: 'Gmail', calendar: 'Google Calendar', google: 'Google' };
export const serviceName = (id, fallback = '') => SERVICE_NAME[id] || fallback || id;

/** 연결하면 봇이 하는 일 한 줄 */
export const SERVICE_DOES = tTable('bots.svcList.does', ['github', 'gitlab', 'jira', 'slack', 'gmail', 'calendar']);

/** 연결을 끊은 뒤 그 서비스에 남은 앱: 지우는 것은 그 서비스에서 본인만 할 수 있어 그 쪽을 열어 줘요. items: [{ name, url }] */
export function LeftApps({ id, items, note = '', onClose }) {
  const { t } = useT();
  const name = serviceName(id);
  return (
    <Modal title={t('bots.svcAcc.leftTitle', { name })} desc={note} icon={<ServiceLogo id={id} size={22} />} onClose={onClose} foot={<button type="button" className="btn primary" onClick={onClose}>{t('common.close')}</button>}>
      <ul className="svc-conns-list">{items.map((a) => <li key={a.url} className="svc-crow"><span className="svc-crow-main"><span><b>{a.name}</b></span></span><button type="button" className="btn sm" onClick={() => window.room.openExternal(a.url)}>{t('bots.svcAcc.leftOpen', { name })}<Icon.Out size={12} /></button></li>)}</ul>
    </Modal>
  );
}
