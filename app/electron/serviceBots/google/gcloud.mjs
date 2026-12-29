// Google 처음 연결 "대신 해 주기"(core/googleSteps.mjs do 방식, 9절 PR 12): 이 Mac 에 gcloud 가 있고 로그인돼 있으면
// 1걸음(프로젝트 만들기)·2걸음(Gmail API·Calendar API 켜기)을 주인의 gcloud 로그인으로 대신 해요. 주인이 그 걸음의 [대신 해 주기]를 누를 때만 돌아요.
// 동의 화면·데스크톱 OAuth 클라이언트는 Google 이 gcloud·API 로 만들게 열어 두지 않아 콘솔 화면을 열어 드려요(약관 동의도 본인이).
import { BRAND_NAME } from '../../../core/brand.mjs';
import { execFile } from 'node:child_process';
import { isProjectId } from '../../../core/googleSteps.mjs';
import { t } from '../../../core/i18n/index.mjs';

const fail = (code, message) => Object.assign(new Error(message), { code, friendly: true });
/** gcloud 가 실패한 까닭: 날것 글은 detail 에만 두고 화면에는 할 일을 말해요(MA6b-17) */
const failed = (r, key) => Object.assign(fail(/PERMISSION_DENIED|permission|not authorized/i.test(r.stderr) ? 'gcloud_denied' : 'gcloud', t(/PERMISSION_DENIED|permission|not authorized/i.test(r.stderr) ? 'main.gcloud.denied' : key)), { detail: r.stderr.trim().split('\n').pop()?.slice(0, 160) || String(r.code || '') });
const run = (exec, args, env, timeoutMs = 120e3) => new Promise((resolve) => {
  exec('gcloud', args, { env, timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout, stderr) => resolve({ ok: !err, code: err?.code, stdout: String(stdout || ''), stderr: String(stderr || '') }));
});

/**
 * @param {{ exec?: Function, env?: () => object }} o  exec 는 child_process.execFile 모양(시험에서 바꿔 끼움)
 */
export function createGcloud({ exec = execFile, env = () => process.env } = {}) {
  return {
    /** gcloud 가 있는지·로그인한 계정 → { installed, account } */
    async check() {
      const v = await run(exec, ['--version'], env(), 15e3);
      if (!v.ok) return { installed: false, account: '' };
      const a = await run(exec, ['auth', 'list', '--filter=status:ACTIVE', '--format=value(account)'], env(), 15e3);
      return { installed: true, account: a.ok ? a.stdout.trim().split('\n')[0] || '' : '' };
    },
    /** 1걸음: 프로젝트 만들기(이미 내 것이면 그대로 써요) */
    async project(projectId) {
      if (!isProjectId(projectId)) throw fail('bad_project', t('main.gcloud.projectId630'));
      const r = await run(exec, ['projects', 'create', projectId, `--name=${BRAND_NAME} bots`, '--quiet'], env());
      if (r.ok) return { projectId, created: true };
      if (/already (exists|in use)/i.test(r.stderr)) {
        const d = await run(exec, ['projects', 'describe', projectId, '--format=value(projectId)'], env(), 30e3);
        if (d.ok && d.stdout.trim() === projectId) return { projectId, created: false };
        throw fail('project_taken', t('main.gcloud.someoneElseUsingProject'));
      }
      if (/terms of service|ToS/i.test(r.stderr)) throw fail('tos', t('main.gcloud.haventAcceptedGoogleCloud'));
      throw failed(r, 'main.gcloud.gcloudCouldntCreateProject');
    },
    /** 2걸음: Gmail API·Calendar API 켜기 */
    async apis(projectId) {
      if (!isProjectId(projectId)) throw fail('bad_project', t('main.gcloud.projectIdIsntValid'));
      const r = await run(exec, ['services', 'enable', 'gmail.googleapis.com', 'calendar-json.googleapis.com', `--project=${projectId}`, '--quiet'], env(), 240e3);
      if (!r.ok) throw failed(r, 'main.gcloud.gcloudCouldntTurnApi');
      return { projectId, enabled: ['gmail.googleapis.com', 'calendar-json.googleapis.com'] };
    },
  };
}
