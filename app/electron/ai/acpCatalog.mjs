// ACP 에이전트별로 마지막에 받은 세션 설정 목록(모델·모드·생각 수준 등)을 이 Mac 에 기억해 둡니다(시험: test/acpOptions.test.mjs).
// 고를 목록은 세션을 열어야 알 수 있어서, 대화를 열기 전(설정 › 에이전트 연결, 새 대화, 폰의 새 대화)에도 이 목록을 보여 줍니다(Orca 의 모델 목록 캐시와 같음).
// 세션을 열 때마다(AcpPool 의 onSettings) 새 목록으로 바꿉니다. 같은 목록이면 파일을 다시 쓰지 않습니다.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isAcpPlatform } from '../agentPlatforms.mjs';
import { cleanSettings } from './acpOptions.mjs';

function readJson(file) {
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8'));
    const out = {};
    for (const [agent, e] of Object.entries(raw && typeof raw === 'object' ? raw : {})) {
      if (!isAcpPlatform(agent)) continue;
      if (!Array.isArray(e?.settings)) continue;
      out[agent] = { at: Number(e.at) || 0, settings: cleanSettings(e.settings), ...(e.noList === true ? { noList: true } : {}) };
    }
    return out;
  } catch {
    return {};
  }
}

/** 화면에 보일 모양: 지금 값(current)은 지난 세션의 것이라 빼고 고를 것만 둡니다. */
const view = (settings) => settings.map(({ current, ...s }) => s); // eslint-disable-line no-unused-vars

export function createAcpCatalog({ file, now = Date.now }) {
  let data = readJson(file);
  const noList = new Set(Object.keys(data).filter((a) => data[a].noList)); // 이전 대화 목록(session/list)을 주지 않는 에이전트
  const write = () => {
    try {
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(`${file}.tmp`, JSON.stringify(data));
      renameSync(`${file}.tmp`, file);
    } catch { /* 기억하지 못해도 이번 실행에서는 그대로 */ }
  };
  return {
    /** 받은 목록을 기억합니다(빈 목록은 "이 에이전트는 설정을 주지 않음"으로 기억). */
    take(agent, settings) {
      if (!isAcpPlatform(agent)) return;
      const list = cleanSettings(settings);
      const old = data[agent];
      const same = old && JSON.stringify(view(old.settings)) === JSON.stringify(view(list));
      data = { ...data, [agent]: { at: now(), settings: list, ...(noList.has(agent) ? { noList: true } : {}) } };
      if (!same) write();
    },
    /** 이전 대화 목록을 주는지 기억합니다(띄울 때마다 에이전트가 알려 줌). → 바뀌었으면 true */
    takeList(agent, can) {
      if (!isAcpPlatform(agent) || noList.has(agent) === !can) return false;
      if (can) noList.delete(agent); else noList.add(agent);
      if (data[agent]) { // 설정 목록을 아직 받지 못했으면 받을 때 함께 적어요
        const { at, settings } = data[agent];
        data = { ...data, [agent]: { at, settings, ...(can ? {} : { noList: true }) } };
        write();
      }
      return true;
    },
    /** 이전 대화 목록을 주지 않는 에이전트들 */
    noList: () => [...noList],
    /** → { settings, at, state: 'saved'(기억한 목록) | 'none'(아직 받지 못함) } */
    get(agent) {
      const e = data[agent];
      return e ? { settings: view(e.settings), at: e.at, state: 'saved' } : { settings: [], at: 0, state: 'none' };
    },
  };
}
