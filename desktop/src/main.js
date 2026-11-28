'use strict';
/**
 * App de desktop do Resenha.
 *
 * É uma "casca" que abre o Resenha hospedado (o mesmo do navegador), então novidades do site
 * chegam aqui na hora, sem reinstalar. O app acrescenta o que o navegador não consegue:
 *  - atalhos globais (push-to-talk, silenciar) que funcionam com o jogo em primeiro plano;
 *  - transmissão sem os freios de segundo plano do navegador e usando a placa de vídeo dedicada;
 *  - seletor de tela/janela com áudio do computador;
 *  - ícone na bandeja e atualização automática da própria casca.
 */
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { app, BrowserWindow, Menu, Tray, desktopCapturer, globalShortcut, ipcMain, nativeImage, Notification, screen, session, shell } = require('electron');
const settings = require('./settings');
const { buildKeymap, MOUSE } = require('./keymap');
const { watchGames } = require('./games');
const { watchMusic } = require('./music');
const appIcon = require('./appIcon');
const overlay = require('./overlay');
const { setGpuPriority, getGpuPriority } = require('./gpuPriority');
const { planPriority, cpuPriorityName } = require('./priorityPlan');
const capSrc = require('./captureSource');
const { createCaptureLab } = require('./captureLab');
const { createSampler } = require('./labSample');
const sysaudio = require('./sysaudio');

const DEFAULT_URL = 'https://resenha-m2bt.onrender.com';
const argUrl = process.argv.find((a) => a.startsWith('--url='))?.slice(6);
const APP_URL = (argUrl || process.env.RESENHA_URL || DEFAULT_URL).replace(/\/$/, '');
const APP_ORIGIN = new URL(APP_URL).origin;
const START_HIDDEN = process.argv.includes('--hidden');
// perfil separado (desenvolvimento/testes): --profile=C:\caminho
const argProfile = process.argv.find((a) => a.startsWith('--profile='))?.slice(10);
if (argProfile) app.setPath('userData', path.resolve(argProfile));
const ICON = path.join(__dirname, 'assets', 'icon.png');

// ---------- sem freios: o navegador reduz o ritmo de janelas em segundo plano/escondidas ----------
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
// notebooks com duas placas: usa a dedicada (a mesma do jogo) para capturar e codificar
app.commandLine.appendSwitch('force_high_performance_gpu');
// ATENÇÃO (Capture Lab, fase 2.2): estes nomes foram conferidos no binário do Electron 44.9.0 para Windows. NÃO existem lá
// (em nenhuma forma): WebRtcAllowWgcScreenCapturer, WebRtcAllowWgcWindowCapturer e MediaFoundationH264CbpEncoding; o Chromium
// ignora nomes desconhecidos, então essas três não têm efeito nesta versão. MediaFoundationVideoEncodeAccelerator existe.
// Foram mantidas sem mudar para não alterar o comportamento do app fora do laboratório; remover só com aprovação do dono.
// Quem decide o capturador de verdade (WGC, DXGI ou GDI) é o Chromium: o Capture Lab mede qual rodou (histogramas).
// Original: captura do Windows para tela e janelas de jogos e H.264 codificado pela placa de vídeo no perfil do WebRTC.
app.commandLine.appendSwitch(
  'enable-features',
  'WebRtcAllowWgcScreenCapturer,WebRtcAllowWgcWindowCapturer,MediaFoundationH264CbpEncoding,MediaFoundationVideoEncodeAccelerator',
);

// Capture Lab, diagnóstico OPCIONAL (RESENHA_LAB=1 e RESENHA_LAB_LOG=1): grava o log do Chromium num arquivo local para
// procurar INDÍCIOS do backend de captura (WGC/DXGI/GDI) e do encoder. Os padrões de arquivo do --vmodule vêm dos nomes
// dos fontes do Chromium/WebRTC e NÃO foram verificados nesta versão; sem indício, o backend fica "não identificado".
// Não use em benchmark: log extra pode alterar a medição. O arquivo fica só neste aparelho.
const LAB_LOG = process.env.RESENHA_LAB === '1' && process.env.RESENHA_LAB_LOG === '1';
const LAB_LOG_FILE = path.join(app.getPath('userData'), 'lab-chromium.log');
if (LAB_LOG) {
  app.commandLine.appendSwitch('enable-logging', 'file');
  app.commandLine.appendSwitch('log-file', LAB_LOG_FILE);
  app.commandLine.appendSwitch('vmodule', '*wgc*=1,*dxgi_duplicator*=1,*screen_capturer_win*=1,*window_capturer_win*=1,*desktop_capture_device*=1');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.setAppUserModelId('app.resenha.desktop');

/** @type {BrowserWindow | null} */
let win = null;
/** @type {Tray | null} */
let tray = null;
let quitting = false;
let trayState = { muted: false, deafened: false, inCall: false };
let updateState = { state: app.isPackaged ? 'none' : 'dev' };

const send = (channel, data) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
};

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

// ---------- janela principal ----------

async function waitForServer() {
  // o Render grátis "dorme": o primeiro acesso pode levar ~1 min para acordar
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${APP_URL}/api/health`, { signal: AbortSignal.timeout(15000) });
      if (res.ok) return;
    } catch {
      /* ainda acordando ou sem internet */
    }
    const secs = Math.round((Date.now() - started) / 1000);
    const detail =
      secs < 90
        ? `Acordando o servidor (${secs}s). No plano gratuito ele dorme quando ninguém usa; leva até 1 minuto.`
        : 'O servidor não respondeu. Confira sua internet; continuamos tentando.';
    win?.webContents.executeJavaScript(`setStatus(${JSON.stringify('Conectando…')}, ${JSON.stringify(detail)})`).catch(() => {});
    await new Promise((r) => setTimeout(r, attempt < 3 ? 1000 : 3000));
  }
}

function createWindow() {
  const s = settings.load();
  win = new BrowserWindow({
    width: s.bounds?.width ?? 1280,
    height: s.bounds?.height ?? 800,
    x: s.bounds?.x,
    y: s.bounds?.y,
    minWidth: 380,
    minHeight: 500,
    show: false,
    backgroundColor: '#111318',
    title: 'Resenha',
    icon: appIcon.currentIcon(ICON),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      spellcheck: true,
    },
  });
  // sem barra de menu: com ela escondida, apertar Alt mostrava "File Edit View Window"
  win.removeMenu();
  if (s.bounds?.maximized) win.maximize();

  // botões "voltar"/"avançar" do mouse (e teclas de navegador): num app não existe página anterior.
  // Antes eles voltavam para a tela de espera do início e parecia que o app tinha reiniciado.
  win.on('app-command', (e, cmd) => {
    if (cmd === 'browser-backward' || cmd === 'browser-forward') e.preventDefault();
  });
  win.webContents.on('did-finish-load', () => {
    if (win.webContents.getURL().startsWith(APP_ORIGIN)) win.webContents.navigationHistory.clear();
  });

  win.once('ready-to-show', () => {
    if (!START_HIDDEN) win.show();
  });

  const saveBounds = () => {
    if (!win || win.isDestroyed() || win.isMinimized()) return;
    settings.save({ bounds: { ...win.getNormalBounds(), maximized: win.isMaximized() } });
  };
  win.on('resize', saveBounds);
  win.on('move', saveBounds);

  // fechar = esconder na bandeja (a chamada continua); "Sair" no menu da bandeja encerra
  win.on('close', (e) => {
    if (!quitting && settings.load().closeToTray) {
      e.preventDefault();
      win.hide();
      if (!settings.load().trayHintShown && Notification.isSupported()) {
        new Notification({ title: 'Resenha continua aberto', body: 'Ele fica no ícone perto do relógio. Use "Sair" lá para fechar de vez.', icon: appIcon.currentIcon(ICON) }).show();
        settings.save({ trayHintShown: true });
      }
    }
  });

  // links externos abrem no navegador; navegação fica restrita ao Resenha
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (new URL(url).origin !== APP_ORIGIN) {
      e.preventDefault();
      if (/^https?:/.test(url)) void shell.openExternal(url);
    }
  });
  // se a conexão cair no carregamento, volta para a tela de espera e tenta de novo
  win.webContents.on('did-fail-load', (_e, code, desc, url, isMainFrame) => {
    console.log(`[boot] did-fail-load code=${code} ${desc} main=${isMainFrame} ${url}`);
    if (isMainFrame && url.startsWith(APP_ORIGIN) && code !== -3) void boot();
  });

  void boot();
}

async function boot() {
  if (!win) return;
  console.log('[boot] carregando tela de espera');
  await win.loadFile(path.join(__dirname, 'splash.html'));
  await waitForServer();
  await win.loadURL(APP_URL);
}

// ---------- permissões e seletor de tela ----------

function setupSession() {
  const allowed = new Set(['media', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen', 'display-capture']);
  const trusted = (url) => {
    try {
      return new URL(url).origin === APP_ORIGIN;
    } catch {
      return false;
    }
  };
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb) => cb(trusted(wc.getURL()) && allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((wc, permission) => !!wc && trusted(wc.getURL()) && allowed.has(permission));

  // getDisplayMedia() do site abre o nosso seletor de tela/janela
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const choice = await openPicker();
      if (!choice) return callback({});
      const sources = await desktopCapturer.getSources({ types: ['screen', 'window'] });
      const source = sources.find((s) => s.id === choice.id);
      if (!source) return callback({});
      // só tipo e taxa de atualização (nunca o título da janela): para o Capture Lab saber se foi monitor ou janela
      lastCaptureSource = { type: capSrc.sourceKind(source.id), refreshHz: capSrc.refreshForSource(source, screen.getAllDisplays()), at: Date.now() };
      if (choice.audio && (process.platform === 'win32' || process.env.RESENHA_SYSAUDIO_HELPER)) {
        // som do PC SEM o Resenha (a voz da call não volta para quem assiste): a página monta a faixa
        // com o que o programa nativo manda. Num Windows antigo, cai no som do sistema inteiro.
        const target = win?.webContents;
        const ok = await sysaudio.start((chunk) => target && !target.isDestroyed() && target.send('resenha:sysaudio', chunk));
        if (ok) return callback({ video: source });
        if (process.platform === 'win32') return callback({ video: source, audio: 'loopback' });
      }
      callback({ video: source });
    } catch (err) {
      console.error('[picker]', err);
      callback({});
    }
  });
}

/** @returns {Promise<{id: string, audio: boolean} | null>} */
function openPicker() {
  return new Promise((resolve) => {
    const picker = new BrowserWindow({
      parent: win ?? undefined,
      modal: !!win,
      width: 820,
      height: 600,
      minWidth: 520,
      minHeight: 400,
      title: 'Escolha o que transmitir',
      backgroundColor: '#111318',
      icon: appIcon.currentIcon(ICON),
      autoHideMenuBar: true,
      webPreferences: { preload: path.join(__dirname, 'picker-preload.js'), contextIsolation: true, sandbox: true },
    });
    picker.setMenuBarVisibility(false);
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      ipcMain.removeHandler('picker:sources');
      ipcMain.removeAllListeners('picker:choose');
      ipcMain.removeAllListeners('picker:cancel');
      if (!picker.isDestroyed()) picker.close();
      resolve(value);
    };
    ipcMain.handle('picker:sources', async () => {
      const sources = await desktopCapturer.getSources({
        types: ['screen', 'window'],
        thumbnailSize: { width: 400, height: 225 },
        fetchWindowIcons: true,
      });
      const list = sources
        .filter((s) => s.name !== 'Resenha' && s.name !== 'Escolha o que transmitir' && s.name !== 'Resenha overlay')
        .map((s) => ({
          id: s.id,
          name: s.id.startsWith('screen') ? (s.name === 'Entire screen' || s.name === 'Entire Screen' ? 'Tela inteira' : s.name) : s.name,
          type: s.id.startsWith('screen') ? 'screen' : 'window',
          thumbnail: s.thumbnail.toDataURL(),
          icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null,
        }));
      // jogo aberto (mesma detecção do "Jogando agora") que NÃO aparece entre as janelas:
      // quase sempre é tela cheia exclusiva, que o Windows minimiza quando você sai do jogo
      const game = gameWatcher?.current() ?? null;
      const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, '');
      const gameMissing = !!game && !list.some((s) => s.type === 'window' && norm(s.name).includes(norm(game)));
      return { sources: list, game, gameMissing };
    });
    ipcMain.once('picker:choose', (_e, choice) => finish(choice));
    ipcMain.once('picker:cancel', () => finish(null));
    picker.on('closed', () => finish(null));
    void picker.loadFile(path.join(__dirname, 'picker.html'));
  });
}

// ---------- atalhos globais (funcionam com o jogo em primeiro plano) ----------

let watchedPtt = null;
let pttDown = false;

function setupGlobalHook() {
  let hook;
  try {
    hook = require('uiohook-napi');
  } catch (err) {
    console.warn('[atalhos] hook global indisponível:', err.message);
    return;
  }
  const { uIOhook, UiohookKey } = hook;
  const keymap = buildKeymap(UiohookKey);

  const pressPtt = (down) => {
    if (down === pttDown) return; // ignora a repetição automática da tecla segurada
    pttDown = down;
    send('resenha:global-key', { type: down ? 'ptt-down' : 'ptt-up' });
  };

  uIOhook.on('keydown', (e) => {
    const code = keymap.get(e.keycode);
    if (!code) return;
    // só repassa as teclas configuradas (nada de "keylogger")
    if (code === watchedPtt) return pressPtt(true);
    if (e.ctrlKey && e.shiftKey && !e.altKey && code === 'KeyM') send('resenha:global-key', { type: 'toggle-mute' });
    if (e.ctrlKey && e.shiftKey && !e.altKey && code === 'KeyD') send('resenha:global-key', { type: 'toggle-deafen' });
  });
  uIOhook.on('keyup', (e) => {
    if (keymap.get(e.keycode) === watchedPtt) pressPtt(false);
  });
  uIOhook.on('mousedown', (e) => {
    if (MOUSE[e.button] && MOUSE[e.button] === watchedPtt) pressPtt(true);
  });
  uIOhook.on('mouseup', (e) => {
    if (MOUSE[e.button] && MOUSE[e.button] === watchedPtt) pressPtt(false);
  });

  try {
    uIOhook.start();
    app.on('will-quit', () => uIOhook.stop());
  } catch (err) {
    console.warn('[atalhos] não foi possível iniciar o hook global:', err.message);
  }
}

// ---------- bandeja ----------

function trayIcon() {
  const img = appIcon.currentIcon(ICON);
  return img.isEmpty() ? img : img.resize({ width: process.platform === 'win32' ? 16 : 22 });
}

function buildTrayMenu() {
  if (!tray) return;
  const s = settings.load();
  const update =
    updateState.state === 'ready'
      ? [{ label: `Reiniciar e atualizar (v${updateState.version})`, click: () => installUpdate() }]
      : [{ label: 'Procurar atualizações', enabled: app.isPackaged, click: () => void checkForUpdates(true) }];
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Abrir Resenha', click: showWindow },
      { type: 'separator' },
      { label: 'Silenciar microfone', type: 'checkbox', checked: trayState.muted, click: () => send('resenha:tray-action', 'toggle-mute') },
      { label: 'Desativar áudio', type: 'checkbox', checked: trayState.deafened, click: () => send('resenha:tray-action', 'toggle-deafen') },
      { label: 'Sair da chamada', enabled: trayState.inCall, click: () => send('resenha:tray-action', 'leave-call') },
      { type: 'separator' },
      { label: 'Abrir junto com o Windows', type: 'checkbox', checked: s.openAtLogin, click: (i) => applySettings({ openAtLogin: i.checked }) },
      { label: 'Fechar para a bandeja', type: 'checkbox', checked: s.closeToTray, click: (i) => applySettings({ closeToTray: i.checked }) },
      ...update,
      { type: 'separator' },
      { label: `Resenha v${app.getVersion()}`, enabled: false },
      {
        label: 'Sair',
        click: () => {
          quitting = true;
          app.quit();
        },
      },
    ]),
  );
  tray.setToolTip(trayState.inCall ? `Resenha — em chamada${trayState.muted ? ' (silenciado)' : ''}` : 'Resenha');
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
  buildTrayMenu();
}

function applySettings(patch) {
  const s = settings.save(patch);
  if ('openAtLogin' in patch && app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: s.openAtLogin, args: ['--hidden'] });
  }
  buildTrayMenu();
  return publicSettings();
}

const publicSettings = () => {
  const s = settings.load();
  return {
    closeToTray: s.closeToTray,
    openAtLogin: s.openAtLogin,
    overlay: { showWhen: 'game', ...settings.load().overlay },
    gamePriority: s.gamePriority !== false,
    appIconId: s.appIconId ?? 'classic',
    version: app.getVersion(),
    platform: process.platform,
    update: updateState,
  };
};

// ---------- atualização automática (da casca; o site se atualiza sozinho) ----------

let autoUpdater = null;

function setUpdate(state) {
  updateState = state;
  send('resenha:update', state);
  buildTrayMenu();
}

function setupUpdater() {
  if (!app.isPackaged) return;
  ({ autoUpdater } = require('electron-updater'));
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => setUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => setUpdate({ state: 'downloading', version: i.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => setUpdate({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => setUpdate({ ...updateState, state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => {
    setUpdate({ state: 'ready', version: i.version });
    notifyUpdateWhenFree(i.version);
  });
  autoUpdater.on('error', (err) => setUpdate({ state: 'error', message: String(err?.message ?? err).slice(0, 200) }));
  setTimeout(() => void checkForUpdates(false), 10_000);
  setInterval(() => void checkForUpdates(false), 4 * 3600_000);
}

async function checkForUpdates(manual) {
  if (!autoUpdater) return updateState;
  if (updateState.state === 'downloading' || updateState.state === 'ready') return updateState;
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    setUpdate({ state: 'error', message: String(err?.message ?? err).slice(0, 200) });
  }
  if (manual) showWindow();
  return updateState;
}

/**
 * Aviso de atualização pronta: nunca no meio do jogo ou da call (a notificação do Windows aparece
 * por cima do jogo). Espera os dois acabarem; a atualização entra quando você fechar o app.
 */
function notifyUpdateWhenFree(version) {
  const busy = () => !!gameWatcher?.current() || trayState.inCall;
  const show = () => {
    if (!Notification.isSupported()) return;
    const n = new Notification({ title: 'Atualização do Resenha pronta', body: `Versão ${version}. Reinicie quando quiser (ou ela entra na próxima vez que abrir).`, icon: appIcon.currentIcon(ICON) });
    n.on('click', showWindow);
    n.show();
  };
  if (!busy()) return show();
  const t = setInterval(() => {
    if (busy()) return;
    clearInterval(t);
    show();
  }, 30_000);
}

function installUpdate() {
  if (updateState.state !== 'ready' || !autoUpdater) return;
  quitting = true;
  autoUpdater.quitAndInstall(true, true);
}

// ---------- comunicação com o site ----------

ipcMain.on('resenha:set-keys', (_e, keys) => {
  const next = typeof keys?.ptt === 'string' ? keys.ptt : null;
  if (next !== watchedPtt && pttDown) {
    pttDown = false;
    send('resenha:global-key', { type: 'ptt-up' });
  }
  watchedPtt = next;
});
ipcMain.on('resenha:tray-state', (_e, state) => {
  trayState = { muted: !!state?.muted, deafened: !!state?.deafened, inCall: !!state?.inCall };
  buildTrayMenu();
});
ipcMain.handle('resenha:get-settings', () => publicSettings());

// ícone do app escolhido em Configurações → Aparência (o site manda o desenho em PNG)
ipcMain.handle('resenha:set-app-icon', (_e, payload) => {
  try {
    const r = appIcon.setIcon(payload?.id, payload?.png);
    if (!r.ok) return r;
    settings.save({ appIconId: payload.id });
    const img = appIcon.currentIcon(ICON);
    if (win && !win.isDestroyed()) win.setIcon(img);
    tray?.setImage(trayIcon());
    return r;
  } catch (err) {
    return { ok: false, error: 'Não deu para trocar o ícone.' };
  }
});
ipcMain.handle('resenha:set-settings', (_e, patch) => {
  const clean = {};
  if (typeof patch?.closeToTray === 'boolean') clean.closeToTray = patch.closeToTray;
  if (typeof patch?.openAtLogin === 'boolean') clean.openAtLogin = patch.openAtLogin;
  if (typeof patch?.gamePriority === 'boolean') {
    clean.gamePriority = patch.gamePriority;
    setTimeout(applyPriority, 0);
  }
  if (patch?.overlay && typeof patch.overlay === 'object') {
    const o = patch.overlay;
    const next = { ...settings.load().overlay };
    if (typeof o.enabled === 'boolean') next.enabled = o.enabled;
    if (typeof o.onlySpeaking === 'boolean') next.onlySpeaking = o.onlySpeaking;
    if (['top-left', 'top-right', 'bottom-left', 'bottom-right'].includes(o.position)) next.position = o.position;
    if (typeof o.opacity === 'number' && o.opacity >= 0.3 && o.opacity <= 1) next.opacity = o.opacity;
    if (o.showWhen === 'game' || o.showWhen === 'always') next.showWhen = o.showWhen;
    clean.overlay = next;
    overlay.configure(next);
  }
  return applySettings(clean);
});

// ---------- overlay no jogo ----------

const fromMainWindow = (e) => !!win && !win.isDestroyed() && e.sender === win.webContents;
const str = (v, max = 64) => (typeof v === 'string' ? v.slice(0, max) : '');
ipcMain.on('resenha:overlay-state', (e, s) => {
  if (!fromMainWindow(e)) return;
  // só passa o que o overlay precisa (e fotos só do próprio Resenha)
  const people = Array.isArray(s?.people)
    ? s.people.slice(0, 25).map((p) => ({
        id: str(p?.id),
        name: str(p?.name, 40) || 'Alguém',
        color: /^#[0-9a-f]{3,8}$/i.test(p?.color ?? '') ? p.color : '#555',
        avatar: typeof p?.avatar === 'string' && p.avatar.startsWith(`${APP_ORIGIN}/api/images/`) ? p.avatar.slice(0, 200) : null,
        speaking: !!p?.speaking,
        muted: !!p?.muted,
        deafened: !!p?.deafened,
        streaming: !!p?.streaming,
        me: !!p?.me,
      }))
    : [];
  overlay.setState({ inCall: !!s?.inCall, channel: str(s?.channel, 40), people });
});
ipcMain.on('resenha:overlay-event', (e, ev) => {
  if (!fromMainWindow(e) || ev?.type !== 'sound') return;
  overlay.event({ type: 'sound', id: str(ev.id), name: str(ev.name, 40), sound: str(ev.sound, 40), emoji: str(ev.emoji, 16) });
});
ipcMain.handle('resenha:check-updates', () => checkForUpdates(true));
ipcMain.on('resenha:install-update', () => installUpdate());

// ---------- ciclo de vida ----------

app.on('second-instance', showWindow);
app.on('before-quit', () => {
  quitting = true;
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', showWindow);

// ---------- "Jogando agora" ----------

let gameWatcher = null;
function setupGameWatcher() {
  const intervalMs = Number(process.env.RESENHA_GAME_INTERVAL_MS) || 15_000;
  gameWatcher = watchGames((game) => {
    send('resenha:activity', { name: game });
    overlay.setGameOpen(!!game);
    applyPriority();
  }, intervalMs);
  overlay.setGameOpen(!!gameWatcher.current());
  applyPriority();
  // processos novos (a página recarregou, o da placa de vídeo reiniciou) também ficam atrás do jogo
  win?.webContents.on('did-finish-load', applyPriority);
  setInterval(applyPriority, 10_000).unref();
  // a página recarregou (ou abriu agora): manda o jogo atual de novo
  win?.webContents.on('did-finish-load', () => send('resenha:activity', { name: gameWatcher?.current() ?? null }));
  app.on('will-quit', () => gameWatcher?.stop());
}
ipcMain.handle('resenha:get-activity', () => ({ name: gameWatcher?.current() ?? null }));

// ---------- "Ouvindo agora" (Spotify do PC) ----------

let musicWatcher = null;
function setupMusicWatcher() {
  const intervalMs = Number(process.env.RESENHA_MUSIC_INTERVAL_MS) || 10_000;
  musicWatcher = watchMusic((music) => send('resenha:music', music), intervalMs);
  win?.webContents.on('did-finish-load', () => send('resenha:music', musicWatcher?.current() ?? null));
  app.on('will-quit', () => musicWatcher?.stop());
}
ipcMain.handle('resenha:get-music', () => musicWatcher?.current() ?? null);

// ---------- prioridades (processador e placa de vídeo) ----------
// Jogando SEM transmitir: o Resenha fica "abaixo do normal" no processador (o jogo primeiro).
// Jogando E transmitindo: a captura da tela, a codificação e a página ficam "acima do normal" no
// processador e com prioridade ALTA na placa de vídeo (como o OBS). Elas usam pouco, mas precisam ser
// atendidas na hora; senão o jogo ocupa tudo e o FPS da transmissão despenca.
let streaming = false;
let priorityMode = 'normal';
/** tipo (monitor/janela) e taxa de atualização da última origem escolhida no seletor; sem título, sem ids */
let lastCaptureSource = null;
/** resultado da última aplicação (só tipos de processo do Resenha; vai no relatório do Capture Lab) */
let lastPriority = null;
const PRIORITY_CPU = { above_normal: os.constants.priority.PRIORITY_ABOVE_NORMAL, normal: os.constants.priority.PRIORITY_NORMAL, below_normal: os.constants.priority.PRIORITY_BELOW_NORMAL };
function applyPriority() {
  const game = !!gameWatcher?.current();
  const mode = streaming ? 'stream' : game && settings.load().gamePriority !== false ? 'game' : 'normal';
  if (mode === 'normal' && priorityMode === 'normal') return;
  // a decisão é uma função pura (priorityPlan.js); sem experimento do Capture Lab ela é a de sempre
  const plan = planPriority({ mode, lab: lab.current(), processes: app.getAppMetrics() });
  const rows = [];
  for (const p of plan) {
    let cpuOk = true;
    try {
      os.setPriority(p.pid, PRIORITY_CPU[p.cpu]);
    } catch {
      cpuOk = false; // processo já fechou
    }
    const gpuOk = process.platform === 'win32' ? setGpuPriority(p.pid, p.gpu) : null;
    // CONFERE o que foi aplicado (reler): "a chamada deu certo" não prova a prioridade efetiva do processo
    let cpuActual = null;
    try {
      cpuActual = cpuPriorityName(os.getPriority(p.pid), os.constants.priority);
    } catch {
      /* processo já fechou */
    }
    const gpuActual = process.platform === 'win32' ? getGpuPriority(p.pid) : null;
    const gpuWant = p.gpu === 'high' ? 'high' : 'normal';
    rows.push({ type: p.type, cpu: p.cpu, cpuOk, cpuActual, cpuMatch: cpuActual === null ? null : cpuActual === p.cpu, gpu: p.gpu, gpuOk, gpuActual, gpuMatch: gpuActual === null ? null : gpuActual === gpuWant });
  }
  priorityMode = mode;
  lastPriority = {
    at: Date.now(),
    mode,
    lab: lab.get().active ? lab.current() : null,
    processes: rows,
    cpuApplied: rows.filter((r) => r.cpuOk).length,
    cpuFailed: rows.filter((r) => !r.cpuOk).length,
    gpuApplied: rows.filter((r) => r.gpuOk === true).length,
    gpuFailed: rows.filter((r) => r.gpuOk === false).length,
    // processos cuja prioridade RELIDA não bate com a pedida (null no total = nada pôde ser relido)
    cpuMismatch: rows.some((r) => r.cpuMatch !== null) ? rows.filter((r) => r.cpuMatch === false).length : null,
    gpuMismatch: rows.some((r) => r.gpuMatch !== null) ? rows.filter((r) => r.gpuMatch === false).length : null,
  };
}

// ---------- Capture Lab (experimentos locais; desligado por padrão) ----------
// Só com RESENHA_LAB=1 ou --capture-lab. Tudo em memória, só neste aparelho; volta ao padrão sozinho.
const LAB_ENABLED = process.env.RESENHA_LAB === '1' || process.argv.includes('--capture-lab');
const lab = createCaptureLab({ enabled: LAB_ENABLED, onChange: () => applyPriority() });
const labSampler = createSampler({
  getMetrics: () => app.getAppMetrics(),
  cpuTimes: () => {
    let idle = 0;
    let total = 0;
    for (const c of os.cpus()) {
      idle += c.times.idle;
      total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
    }
    return { idle, total };
  },
  cores: os.cpus().length,
});
let gpuInfoCache = null;
async function labGpuInfo() {
  if (gpuInfoCache) return gpuInfoCache;
  let info = null;
  try {
    // timeout curto: nunca travar o painel por causa disso
    info = capSrc.activeGpu(await Promise.race([app.getGPUInfo('basic'), new Promise((_r, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]));
  } catch {
    info = null;
  }
  gpuInfoCache = { active: info, features: capSrc.featureStatus(app.getGPUFeatureStatus()) };
  return gpuInfoCache;
}
ipcMain.handle('resenha:lab-get', async (e) => {
  if (!fromMainWindow(e) || !LAB_ENABLED) return { enabled: false };
  const gpu = await labGpuInfo();
  return {
    ...lab.get(),
    versions: { electron: process.versions.electron, chrome: process.versions.chrome },
    logicalCores: os.cpus().length,
    totalMemMb: Math.round(os.totalmem() / 1048576),
    // Windows: versão e build reais (os.release() = "10.0.<build>"); sem nome de máquina nem de usuário
    system: { platform: process.platform, release: os.release(), version: typeof os.version === 'function' ? os.version() : null, arch: process.arch },
    displays: capSrc.describeDisplays(screen.getAllDisplays()),
    gpu,
    priority: lastPriority,
    streaming,
    logging: LAB_LOG,
    // flags PEDIDAS (não provam o backend em uso)
    enableFeatures: app.commandLine.getSwitchValue('enable-features').split(',').filter(Boolean),
  };
});
// tipo (monitor/janela) e taxa de atualização da origem escolhida no seletor
ipcMain.handle('resenha:lab-capture-info', (e) => (!fromMainWindow(e) || !LAB_ENABLED ? null : lastCaptureSource ? { type: lastCaptureSource.type, refreshHz: lastCaptureSource.refreshHz } : { type: null, refreshHz: null }));
// INDÍCIOS do backend no log do Chromium (só contagens por palavra; nunca o conteúdo). Só com RESENHA_LAB_LOG=1.
// Histogramas de captura do Chromium (confirmados no binário do Electron 44.9.0): mostram qual capturador (WGC, DXGI, GDI)
// recebeu amostras. Lê chrome://histograms numa janela escondida, só sob demanda e só no modo laboratório; NÃO verificado num
// Electron real (se a página não existir ou o formato mudar, devolve null e o backend fica "não identificado").
ipcMain.handle('resenha:lab-histograms', async (e) => {
  if (!fromMainWindow(e) || !LAB_ENABLED) return null;
  const read = async (query) => {
    const w = new BrowserWindow({ show: false, width: 800, height: 600, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    try {
      await Promise.race([w.loadURL(`chrome://histograms/${query}`), new Promise((_r, rej) => setTimeout(() => rej(new Error('timeout')), 4000))]);
      return String(await w.webContents.executeJavaScript('document.body ? document.body.innerText : ""'));
    } finally {
      if (!w.isDestroyed()) w.destroy();
    }
  };
  try {
    const text = `${await read('WebRTC.DesktopCapture')}\n${await read('Media.VideoCaptureManager.DesktopCapture')}`;
    return capSrc.parseHistograms(text);
  } catch {
    return null;
  }
});
ipcMain.handle('resenha:lab-log-evidence', (e) => {
  if (!fromMainWindow(e) || !LAB_ENABLED) return null;
  if (!LAB_LOG) return { logging: false, lines: 0, counts: null };
  try {
    const st = fs.statSync(LAB_LOG_FILE);
    const fd = fs.openSync(LAB_LOG_FILE, 'r');
    const len = Math.min(st.size, 8 * 1024 * 1024); // só o final do arquivo
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, st.size - len);
    fs.closeSync(fd);
    return { logging: true, bytes: st.size, ...capSrc.logEvidence(buf.toString('utf8')) };
  } catch {
    return { logging: true, bytes: 0, lines: 0, counts: null };
  }
});
ipcMain.handle('resenha:lab-set', (e, patch) => (fromMainWindow(e) ? lab.set(patch) : { ok: false, error: 'forbidden' }));
ipcMain.handle('resenha:lab-reset', (e) => (fromMainWindow(e) && LAB_ENABLED ? lab.reset('reset') : { ok: false, error: 'forbidden' }));
ipcMain.handle('resenha:lab-sample', (e) => {
  if (!fromMainWindow(e) || !LAB_ENABLED) return null;
  return {
    ...labSampler(),
    window: win && !win.isDestroyed() ? { focused: win.isFocused(), minimized: win.isMinimized(), visible: win.isVisible() } : null,
    priority: lastPriority,
    // utilização de GPU e do motor de codificação: o Electron não expõe sem subprocesso/contadores do Windows
    gpuUtilPct: null,
  };
});
ipcMain.on('resenha:streaming', (e, on) => {
  if (!fromMainWindow(e)) return;
  streaming = !!on;
  applyPriority();
});
// som do PC na transmissão: a página pergunta se está vindo do programa nativo e avisa quando parar
ipcMain.handle('resenha:sysaudio-status', (e) => (fromMainWindow(e) ? sysaudio.status() : { active: false, lastError: null }));
ipcMain.on('resenha:sysaudio-stop', (e) => fromMainWindow(e) && sysaudio.stop());
app.on('will-quit', () => sysaudio.stop());

app.whenReady().then(() => {
  setupSession();
  createWindow();
  overlay.configure({ showWhen: 'game', ...settings.load().overlay });
  // com a janela do Resenha na frente, o overlay sai do caminho
  win.on('focus', () => overlay.setAppFocused(true));
  win.on('blur', () => overlay.setAppFocused(false));
  win.on('hide', () => overlay.setAppFocused(false));
  win.on('minimize', () => overlay.setAppFocused(false));
  overlay.setAppFocused(win.isFocused());
  // Ctrl+Shift+O: esconde/mostra o overlay no meio da partida
  globalShortcut.register('CommandOrControl+Shift+O', () => overlay.toggle());
  app.on('will-quit', () => globalShortcut.unregisterAll());
  // um experimento nunca sobrevive a recarregar a página nem a fechar a janela
  win.webContents.on('did-start-navigation', (_e, _url, inPlace, isMainFrame) => isMainFrame && !inPlace && lab.reset('navigation'));
  win.webContents.on('render-process-gone', () => lab.reset('crash'));
  win.on('closed', () => lab.reset('closed'));
  createTray();
  setupGlobalHook();
  setupUpdater();
  setupGameWatcher();
  setupMusicWatcher();
  // uma atualização do app recria os atalhos com o ícone original: põe o escolhido de novo
  setTimeout(() => appIcon.reapplyShortcuts(), 3000);
});
