// 영어 사전. 구조는 ko/index.mjs 와 같아요.
import common from './common.mjs';
import settings from './settings.mjs';
import time from './time.mjs';
import nav from './nav.mjs';
import home from './home.mjs';
import workspace from './workspace.mjs';
import room from './room.mjs';
import space from './space.mjs';
import solo from './solo.mjs';
import ui from './ui.mjs';
import chat from './chat.mjs';
import composer from './composer.mjs';
import account from './account.mjs';
import auth from './auth.mjs';
import onboarding from './onboarding.mjs';

// 영어 값에 한글이 있어도 되는 키('<영역>.<경로>'). 언어 이름은 그 언어 글자로 보여 줘요.
export const I18N_EN_HANGUL_OK = new Set(['common.languageKo']);
import ai from './ai.mjs';
import flow from './flow.mjs';
import report from './report.mjs';
import session from './session.mjs';
import agent from './agent.mjs';
import bots from './bots.mjs';
import games from './games.mjs';

export default { common, settings, time, nav, home, workspace, room, space, solo, ui, chat, composer, account, auth, onboarding, ai, flow, report, session, agent, bots, games };
