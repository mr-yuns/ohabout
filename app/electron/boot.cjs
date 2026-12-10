// 묶은 앱의 진입점: ESM 메인(main.mjs)을 불러옵니다.
// 불러오기에 실패하면 원인을 임시 폴더의 ohabout-boot.log 에 남기고 끝냅니다.
// 설치본은 밖에서 앱 화면을 조작할 수 있게 하는 실행 옵션을 받지 않습니다. 같은 계정의 다른 프로그램이 이 옵션으로 앱을 띄워
// 화면의 통로(로그인·내 AI)를 쓰는 것을 막습니다. 다른 무엇보다 먼저, 여기서 바로 끝냅니다. 개발 실행(npx electron .)은 그대로입니다.
const { app } = require('electron');
const BLOCKED_SWITCHES = ['remote-debugging-port', 'remote-debugging-pipe', 'remote-debugging-address', 'remote-allow-origins', 'inspect', 'inspect-brk', 'inspect-port', 'inspect-publish-uid', 'js-flags', 'load-extension', 'disable-extensions-except', 'disable-web-security', 'disable-site-isolation-trials',
  'proxy-server', 'proxy-pac-url', 'proxy-bypass-list', 'host-rules', 'host-resolver-rules', 'ignore-certificate-errors', 'ignore-certificate-errors-spki-list',
  'ignore-urlfetcher-cert-requests', 'log-net-log', 'ssl-key-log-file', 'auto-open-devtools-for-tabs'];
if (app.isPackaged) {
  const used = BLOCKED_SWITCHES.filter((name) => app.commandLine.hasSwitch(name));
  if (used.length) {
    process.stderr.write(`ohabout: 이 실행 옵션으로는 열 수 없어요: ${used.map((n) => `--${n}`).join(', ')}\n`); // hangul-ok: boot script (CommonJS, runs before the app, no dictionary)
    process.exit(1);
  }
}
const { pathToFileURL } = require('node:url');
const { join } = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

// Electron 45는 ready 이벤트 전에 앱 이름으로 macOS 키체인 서비스명을 정합니다. 앱 이름·키체인 이름은 ohabout 그대로 둡니다(바꾸면 저장된 로그인을 못 읽어요). 사람에게 보이는 이름은 OhAbout(APP_DISPLAY_NAME, Info.plist 의 CFBundleDisplayName).
app.setName('ohabout');

// 불러오기에 실패하면(새 판이 켜지지 않음) 원인을 임시 폴더의 ohabout-boot.log 와 앱 기록(logs/main.log)에 남기고 짧게 알립니다.
// 업데이트 직후라 옛 앱(<앱>.old)이 남아 있으면 되돌릴지 묻고, 승인하면 꺼진 뒤에 옛 앱으로 바꿔 엽니다(rollback.cjs).
import(pathToFileURL(join(__dirname, 'main.mjs')).href).catch((e) => {
  const line = `${new Date().toISOString()} ERROR [boot] 앱을 불러오지 못했어요 — ${String((e && e.stack) || e).replace(/\r?\n/g, ' ⏎ ').slice(0, 4000)}\n`; // hangul-ok: boot script (CommonJS, runs before the app, no dictionary)
  try { fs.appendFileSync(join(os.tmpdir(), 'ohabout-boot.log'), line); } catch {}
  let logDir = '';
  try {
    logDir = join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true, mode: 0o700 });
    fs.appendFileSync(join(logDir, 'main.log'), line, { mode: 0o600 });
  } catch {}
  app.whenReady().then(() => {
    const { dialog } = require('electron');
    const { spawn } = require('node:child_process');
    const { rollbackArgs } = require('./rollback.cjs');
    const bundle = require('node:path').resolve(process.execPath, '..', '..', '..');
    if (app.isPackaged && fs.existsSync(`${bundle}.old`)) {
      const r = dialog.showMessageBoxSync({ type: 'warning', message: '새 버전을 열지 못했어요. 이전 버전으로 되돌릴까요?', buttons: ['거절', '승인'], defaultId: 1, cancelId: 0, noLink: true }); // hangul-ok: boot script (CommonJS, runs before the app, no dictionary)
      if (r === 1) spawn('/bin/bash', rollbackArgs({ pid: process.pid, bundle }), { detached: true, stdio: 'ignore' }).unref();
    } else {
      dialog.showErrorBox('OhAbout을 열지 못했어요', `다시 설치해 주세요. 기록: ${logDir ? join(logDir, 'main.log') : join(os.tmpdir(), 'ohabout-boot.log')}`); // hangul-ok: boot script (CommonJS, runs before the app, no dictionary)
    }
  }).catch(() => {}).finally(() => process.exit(1));
});
