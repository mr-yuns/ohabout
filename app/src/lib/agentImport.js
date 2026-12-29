// 다른 곳에서 시작한 ACP 대화 가져오기 창(components/AgentImport.jsx)의 줄 계산(순수 함수, 시험: test/agentImport.test.mjs).
// sessions: window.room.soloImportList 의 sessions [{ id, cwd, title, at(ms), key? }] (메인이 최근 것부터 줌)

/** 창에 보일 줄: 제목이 없으면 '이름 없는 대화', 찾기 글(띄어 쓰면 모두 들어 있는 것)은 이름·폴더에서 찾습니다. 순서는 받은 그대로. */
import { t } from '../../core/i18n/index.mjs';

export function importRows(sessions, query = '') {
  const words = String(query || '').normalize('NFC').toLowerCase().split(/\s+/).filter(Boolean);
  return (sessions || []).filter((s) => s && typeof s.id === 'string' && s.id).map((s) => ({
    id: s.id, cwd: typeof s.cwd === 'string' ? s.cwd : '', at: Number(s.at) || 0,
    name: String(s.title || '').trim() || t('solo.unnamedTask'), ...(s.key ? { key: s.key } : {}),
  })).filter((r) => words.every((w) => `${r.name}\n${r.cwd}`.normalize('NFC').toLowerCase().includes(w)));
}
