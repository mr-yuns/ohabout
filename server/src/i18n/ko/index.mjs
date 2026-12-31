// 한국어 사전. 키는 '<영역>.<경로>' 이고, 영역별 파일을 여기서 모아요.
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
import ai from './ai.mjs';
import flow from './flow.mjs';
import report from './report.mjs';
import session from './session.mjs';
import agent from './agent.mjs';
import bots from './bots.mjs';
import games from './games.mjs';
import alerts from './alerts.mjs';
import presets from './presets.mjs';
import misc from './misc.mjs';
import errors from './errors.mjs';
import mobile from './mobile.mjs';
import desktop from './desktop.mjs';
import system from './system.mjs';
import push from './push.mjs';
import mail from './mail.mjs';
import main from './main.mjs';
import notes from './notes.mjs';
import core from './core.mjs';
import agents from './agents.mjs';
import stages from './stages.mjs';
import server from './server.mjs';
import hooks from './hooks.mjs';
import review from './review.mjs';
import tools from './tools.mjs';

// 언어 팩 정보(packs.mjs 가 읽음). 이름은 늘 그 언어 글자로 써요.
export const meta = { code: 'ko', name: '한국어', englishName: 'Korean', dir: 'ltr', fallback: 'en', status: 'complete' };

export default { common, settings, time, nav, home, workspace, room, space, solo, ui, chat, composer, account, auth, onboarding, ai, flow, report, session, agent, bots, games, alerts, presets, misc, errors, mobile, desktop, system, push, mail, notes, core, agents, stages, main, server, hooks, review, tools };
