// macOS 메뉴 막대의 템플릿(순수 함수). 글은 부를 때마다 번역기(t)에서 읽어서, 언어가 바뀌면 메뉴를 다시 만들 때 새 언어로 나와요.
// 동작(send·changeChatFont·appWindows)은 main.mjs 가 넘겨줘요. 시험: test/i18nDesktop.test.mjs
export function menuTemplate({ t, appName, isPackaged, send, changeChatFont, appWindows }) {
  const command = (name) => () => send('menu:command', name);
  return [
    {
      label: appName,
      submenu: [
        { role: 'about', label: t('desktop.menu.about', { app: appName }) },
        { type: 'separator' },
        { role: 'services', label: t('desktop.menu.services') },
        { type: 'separator' },
        { role: 'hide', label: t('desktop.menu.hide', { app: appName }) },
        { role: 'hideOthers', label: t('desktop.menu.hideOthers') },
        { role: 'unhide', label: t('desktop.menu.unhide') },
        { type: 'separator' },
        { role: 'quit', label: t('desktop.menu.quit', { app: appName }) },
      ],
    },
    {
      label: t('desktop.menu.file'),
      submenu: [
        { label: t('desktop.menu.agents'), accelerator: 'CmdOrCtrl+Shift+H', click: command('home') },
        // 서비스 봇(서비스 봇 설계안 7.1): 막대의 [서비스 봇] 단추와 같게 둘째 칸 목록만 바꿔요. 서버가 서비스 봇을 끈 계정에서는 화면이 무시해요.
        { label: t('desktop.menu.serviceBots'), accelerator: 'CmdOrCtrl+Shift+B', click: command('svcBots') },
        { label: t('nav.lists.tools'), accelerator: 'CmdOrCtrl+Shift+M', click: command('tools') },
        { label: t('desktop.menu.newChannel'), accelerator: 'CmdOrCtrl+N', click: command('newRoom') },
        { label: t('desktop.menu.newDm'), click: command('newDm') },
        { label: t('desktop.menu.newTask'), accelerator: 'CmdOrCtrl+Shift+N', click: command('newTask') },
        { label: t('desktop.menu.search'), accelerator: 'CmdOrCtrl+K', click: command('search') },
        { label: t('desktop.menu.workspace'), accelerator: 'CmdOrCtrl+J', click: command('aiPanel') },
        { type: 'separator' },
        { label: t('desktop.menu.settings'), accelerator: 'CmdOrCtrl+,', click: command('settings') },
        { type: 'separator' },
        { label: t('desktop.menu.closeTab'), accelerator: 'Command+W', click: (_item, focused) => {
          // 화면이 정합니다(홈: 세션 탭 닫기, 탭이 없는 화면: 창 닫기). 따로 연 채널 창도 같습니다.
          if (focused && appWindows().includes(focused)) focused.webContents.send('menu:command', 'closeSessionTab');
        } },
        { role: 'close', label: t('desktop.menu.closeWindow'), accelerator: 'Command+Shift+W' },
      ],
    },
    {
      label: t('desktop.menu.edit'),
      submenu: [
        { role: 'undo', label: t('desktop.menu.undo') },
        { role: 'redo', label: t('desktop.menu.redo') },
        { type: 'separator' },
        { role: 'cut', label: t('desktop.menu.cut') },
        { role: 'copy', label: t('desktop.menu.copy') },
        { role: 'paste', label: t('desktop.menu.paste') },
        { role: 'selectAll', label: t('desktop.menu.selectAll') },
      ],
    },
    {
      label: t('desktop.menu.view'),
      submenu: [
        // 새로고침(U-003): 배포판에도 늘 있어요. 창 전체를 다시 띄우지 않고 화면이 지금 보이는 칸을 모두 새로 읽어요(App.jsx runMenu 'refresh' → usePullRefresh refreshVisible).
        // F5 는 같은 동작의 숨은 항목(macOS 는 숨은 항목의 단축키도 들어요). 목록 칸 안에서 누른 F5 는 그 칸이 먼저 받아 그 칸만 새로 읽어요.
        { label: t('desktop.menu.refresh'), accelerator: 'CmdOrCtrl+R', click: command('refresh') },
        { label: t('desktop.menu.refresh'), accelerator: 'F5', visible: false, acceleratorWorksWhenHidden: true, click: command('refresh') },
        { type: 'separator' },
        { label: t('desktop.menu.theme'), accelerator: 'CmdOrCtrl+Shift+L', click: command('theme') },
        { label: t('desktop.menu.sidebar'), accelerator: 'CmdOrCtrl+\\', click: command('sidebar') },
        { label: t('desktop.menu.infoPanel'), accelerator: 'CmdOrCtrl+I', click: command('sessionInfo') },
        { type: 'separator' },
        { label: t('desktop.menu.fontSmaller'), accelerator: 'CmdOrCtrl+-', click: (_item, focused) => changeChatFont('chatFontDown', focused) },
        { label: t('desktop.menu.fontLarger'), accelerator: 'CmdOrCtrl+Plus', click: (_item, focused) => changeChatFont('chatFontUp', focused) },
        { label: t('desktop.menu.fontReset'), accelerator: 'CmdOrCtrl+0', click: (_item, focused) => changeChatFont('chatFontReset', focused) },
        { label: t('desktop.menu.zoom'), submenu: [
          { role: 'resetZoom', label: t('desktop.menu.resetZoom'), accelerator: '', registerAccelerator: false },
          { role: 'zoomIn', label: t('desktop.menu.zoomIn'), accelerator: '', registerAccelerator: false },
          { role: 'zoomOut', label: t('desktop.menu.zoomOut'), accelerator: '', registerAccelerator: false },
        ] },
        { type: 'separator' },
        { role: 'togglefullscreen', label: t('desktop.menu.fullscreen') },
        // 개발판의 창 다시 띄우기는 ⌥⌘R 로(⌘R 은 위 새로고침).
        ...(isPackaged ? [] : [{ type: 'separator' }, { role: 'reload', label: t('desktop.menu.reload'), accelerator: 'Alt+CmdOrCtrl+R' }, { role: 'toggleDevTools', label: t('desktop.menu.devTools') }]),
      ],
    },
    {
      // windowMenu: macOS 가 이 메뉴 끝에 열린 창 목록(주 창·채널별 별도 창)을 붙입니다.
      role: 'windowMenu',
      label: t('desktop.menu.window'),
      submenu: [
        { role: 'minimize', label: t('desktop.menu.minimize') },
        { role: 'zoom', label: t('desktop.menu.zoomWindow') },
        { type: 'separator' },
        { role: 'front', label: t('desktop.menu.front') },
      ],
    },
    {
      role: 'help',
      label: t('desktop.menu.help'),
      submenu: [
        { label: t('desktop.menu.shortcuts'), accelerator: 'CmdOrCtrl+/', click: command('help') },
        { label: t('desktop.menu.replaySetup'), click: command('replaySetup') },
      ],
    },
  ];
}
