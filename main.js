"use strict";
// TG Sync — главный процесс: трей, окно, синхронизация в фоне, автозапуск.
const fs = require("fs");
const path = require("path");
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, Notification, nativeImage, nativeTheme } = require("electron");

app.disableHardwareAcceleration();
app.setAppUserModelId("dev.artflow.tgsync");

const log = require("./src/log");
const store = require("./src/store");
const media = require("./src/media");
const preview = require("./src/preview");
const { Telegram, UserError, friendlyError } = require("./src/tg");
const vault = require("./src/vault");
const review = require("./src/review");
const i18n = require("./ui/i18n");
const { t } = i18n;
const { isChatHead, mdFromDate } = require("./src/mdformat");

const VERSION = app.getVersion();
const ASSETS = path.join(__dirname, "assets");
const HIDDEN = process.argv.includes("--hidden");

if (!app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

let win = null;
let tray = null;
const tg = new Telegram();
const S = { auth: null, authChecked: false, busy: false, busyChat: null, queue: [], lastTry: 0, lastError: null, errors: {} };
const ALL_TIME = () => new Date(2013, 7, 1).toISOString(); // «весь чат»: Telegram появился в августе 2013

// ---------- события в окно ----------
function emit(evt, data = {}) {
  if (win && !win.isDestroyed()) win.webContents.send("evt", evt, data);
}
// журнал с пометкой чата: в окне у каждой вкладки свой статус и свой журнал
const recentLog = [];
log.onLine((item) => {
  const it = { ...item, chat_id: S.busyChat || null };
  recentLog.push(it);
  if (recentLog.length > 600) recentLog.shift();
  emit("log", it);
});

// ---------- состояние для интерфейса ----------
const p2 = (n) => String(n).padStart(2, "0");
const avatarOf = (id) => (id ? preview.avatarUri(path.join(store.file("avatars"), `${id}.jpg`)) : null);
function chatFields(ch) {
  if (!ch) return { chat_id: null, chat_name: "", chat_username: null, output_dir: "", from_date: "", from_time: "", chat_avatar: null };
  let from_date = "", from_time = "";
  if (ch.from) {
    const d = new Date(ch.from);
    from_date = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    from_time = `${p2(d.getHours())}:${p2(d.getMinutes())}`;
  }
  return { chat_id: ch.chat_id, chat_name: ch.chat_name, chat_username: ch.chat_username, output_dir: ch.output_dir,
    from_date, from_time, chat_avatar: avatarOf(ch.chat_id) };
}
function publicCfg() {
  const c = store.settings();
  const sec = store.loadSecrets();
  return {
    transcribe: c.transcribe, language: c.language || "", whisper_model: c.whisper_model,
    use_gpu: c.use_gpu !== false, whisper_power: c.whisper_power || "max", cpu_threads: require("os").cpus().length,
    frame_interval_sec: c.frame_interval_sec, max_frames: c.max_frames, max_file_mb: c.max_file_mb,
    auto_sync: c.auto_sync, sync_every_min: c.sync_every_min, autostart: c.autostart,
    minimize_to_tray: c.minimize_to_tray, theme: c.theme, ui_lang: i18n.getLang(), review_mode: c.review_mode === true, hide_secrets: c.hide_secrets !== false,
    api_id: c.api_id || "", has_api: !!(c.api_id && sec.api_hash),
    ...chatFields(store.activeChat()),
    chats: store.chats().map((ch) => ({ id: ch.chat_id, name: ch.chat_name, username: ch.chat_username,
      avatar: avatarOf(ch.chat_id), busy: S.busyChat === ch.chat_id, queued: S.queue.includes(ch.chat_id),
      error: S.errors[ch.chat_id] || null, pending: review.count(ch.chat_id) })),
  };
}
function stats() {
  const ch = store.activeChat();
  const st = ch ? store.loadState(ch.chat_id) : {};
  return { count: st.count || 0, last_sync: st.last_sync || null, busy: S.busy,
    busy_here: !!ch && S.busyChat === ch.chat_id, busy_name: S.busyChat ? (store.getChat(S.busyChat) || {}).chat_name : null,
    last_try: S.lastTry / 1000, pending: ch ? review.count(ch.chat_id) : 0, ...(ch ? preview.mediaStats(store.chatCfg(ch.chat_id)) : { files: 0, videos: 0 }) };
}
const activePreview = () => { const ch = store.activeChat(); return ch ? preview.readPreview(store.chatCfg(ch.chat_id)) : []; };
const snapshot = () => ({ cfg: publicCfg(), auth: S.auth, auth_checked: S.authChecked, stats: stats(),
  preview: activePreview(), version: VERSION, log: recentLog.slice(-400), busy_chat: S.busyChat });
const viewState = () => ({ cfg: publicCfg(), stats: stats(), preview: activePreview() });

// ---------- вход ----------
async function checkAuth(thenSync = false) {
  try { S.auth = await tg.whoami(); }
  catch (e) {
    S.auth = null;
    if (!(e instanceof UserError)) log.error(t("Ошибка: ") + friendlyError(e));
  }
  S.authChecked = true;
  emit("auth", { auth: S.auth, cfg: publicCfg() });
  updateTray();
  if (S.auth && thenSync && store.settings().auto_sync) startSync(store.chats().map((c) => c.chat_id));
}

// ---------- скрытие паролей в уже собранной переписке ----------
function scrubIfNeeded(force = false) {
  const c = store.settings();
  if (c.hide_secrets === false || S.busy) return;
  const done = new Set(Array.isArray(c.scrubbed_dirs) ? c.scrubbed_dirs : []);
  let total = 0, changed = false;
  for (const ch of store.chats()) {
    const mark = `${vault.SCRUB_VERSION}|${ch.output_dir}`;
    if (!force && (done.has(mark) || c.scrubbed === mark)) continue;
    try {
      total += vault.scrubFolder(store.chatCfg(ch.chat_id));
      done.add(mark); changed = true;
    } catch (e) { log.error(t("Не удалось проверить папку {dir} на пароли: {err}", { dir: ch.output_dir, err: e.message })); }
  }
  if (!changed) return;
  store.saveSettings({ scrubbed_dirs: [...done] });
  log.info(total ? t("🔒 Проверил папки для Claude: скрыл секреты в {n} местах", { n: total }) : t("🔒 Проверил папки для Claude: паролей и ключей не нашёл"));
  if (total) emit("sync", { busy: S.busy, ...viewState() });
}

// ---------- починка: вложения, на которых 3.0–3.1 падали с ошибкой GramJS ----------
function repairBrokenAttachments() {
  for (const ch of store.chats()) {
    try {
      const md = path.join(ch.output_dir, "chat.md");
      if (!fs.existsSync(md) || !fs.readFileSync(md, "utf8").includes("Right-hand side of 'instanceof'")) continue;
      store.saveState(ch.chat_id, { force_rebuild: true }); // chat.md соберётся заново; скачанные файлы не качаются повторно
      log.info(t("«{name}»: нашёл вложения, которые не обработались из-за ошибки прошлой версии — пересоберу chat.md", { name: ch.chat_name }));
    } catch {}
  }
}

// ---------- синхронизация: чаты по очереди ----------
function startSync(ids) {
  const list = (ids && ids.length ? ids : [store.settings().active]).filter((id) => {
    const ch = store.getChat(id);
    return ch && ch.from && ch.output_dir;
  });
  for (const id of list) if (id !== S.busyChat && !S.queue.includes(id)) S.queue.push(id);
  if (!S.queue.length || S.busy) { emit("cfg", { cfg: publicCfg() }); return S.busy; }
  S.busy = true;
  S.lastTry = Date.now();
  tg.cancel = false;
  updateTray();
  (async () => {
    let totalNew = 0; const parts = [];
    while (S.queue.length) {
      const id = S.queue.shift();
      const cfg = store.chatCfg(id);
      if (!cfg) continue;
      S.busyChat = id;
      emit("sync", { busy: true, chat_id: id, ...viewState() });
      try {
        const n = await tg.sync(cfg);
        delete S.errors[id];
        totalNew += n;
        const toReview = cfg.review_mode === true;
        if (n) parts.push(toReview ? t("{name}: {n} ждут проверки", { name: cfg.chat_name, n }) : `${cfg.chat_name}: ${n}`);
        emit("synced", { n, edited: tg.lastEdited || 0, review: toReview, pending: review.count(id), chat_id: id, name: cfg.chat_name });
      } catch (e) {
        const msg = friendlyError(e);
        S.errors[id] = msg;
        emit("sync_error", { error: msg, chat_id: id, name: cfg.chat_name });
        log.error(`«${cfg.chat_name}»: ${msg}`);
        if (e.authLost || /AUTH_KEY_UNREGISTERED|SESSION_REVOKED/.test(String(e.errorMessage || e.message || ""))) {
          S.auth = null; S.queue = []; emit("auth", { auth: null, cfg: publicCfg() });
        }
      }
      if (tg.cancel) { S.queue = []; break; }
    }
    S.lastError = Object.values(S.errors)[0] || null;
    S.busy = false; S.busyChat = null;
    emit("sync", { busy: false, ...viewState() });
    updateTray();
    if (totalNew && (!win || !win.isVisible()) && Notification.isSupported()) {
      const nt = new Notification({ title: t("TG Sync — новые сообщения"), body: parts.join("\n"), icon: path.join(ASSETS, "icon.png") });
      nt.on("click", openWindow);
      nt.show();
    }
  })();
  return true;
}
setInterval(() => {
  const c = store.settings();
  if (c.auto_sync && S.auth && store.chats().length && !S.busy &&
      Date.now() - S.lastTry >= Math.max(1, Number(c.sync_every_min) || 10) * 60e3) startSync(store.chats().map((x) => x.chat_id));
}, 10e3);

// ---------- автозапуск ----------
function applyAutostart(on) {
  if (!app.isPackaged || process.platform !== "win32") return;
  const opts = { path: process.execPath, args: ["--hidden"] };
  app.setLoginItemSettings({ ...opts, openAtLogin: !!on, enabled: !!on });
}
const autostartOn = () => {
  if (!app.isPackaged) return !!store.settings().autostart;
  return app.getLoginItemSettings({ path: process.execPath, args: ["--hidden"] }).openAtLogin;
};

// ---------- окно ----------
function themeBg() {
  const t = store.settings().theme;
  const dark = t === "dark" || (t === "system" && nativeTheme.shouldUseDarkColors);
  return dark ? "#0E131A" : "#EEF1F5";
}
function openWindow() {
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show(); win.focus();
    return;
  }
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 940, minHeight: 640, show: false,
    title: "TG Sync", backgroundColor: themeBg(), autoHideMenuBar: true,
    icon: path.join(ASSETS, "icon.ico"),
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, spellcheck: false },
  });
  win.removeMenu();
  win.loadFile(path.join(__dirname, "ui", "index.html"));
  win.once("ready-to-show", () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { if (url.startsWith("https://")) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.on("close", () => {
    tg.qrCancel = true;
    if (!store.settings().minimize_to_tray) quit();
  });
  win.on("closed", () => { win = null; });
}

// ---------- трей ----------
let trayKey = "";
function updateTray() {
  if (!tray) return;
  const c = store.settings();
  const ch = store.activeChat();
  const busyName = S.busyChat ? (store.getChat(S.busyChat) || {}).chat_name : "";
  const status = !S.authChecked ? t("Запускаюсь…") : !S.auth ? t("Нужен вход в Telegram") : !store.chats().length ? t("Добавь чат")
    : S.busy ? t("Синхронизирую «{name}»…", { name: busyName }) : S.lastError ? t("Ошибка — открой журнал") : t("Работает в фоне · чатов: {n}", { n: store.chats().length });
  tray.setToolTip(`TG Sync — ${status}`);
  const auto = autostartOn();
  const key = `${i18n.getLang()}|${status}|${auto}|${S.busy}|${ch ? ch.chat_id : ""}`;
  if (key === trayKey) return;
  trayKey = key;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t("Открыть TG Sync"), click: openWindow },
    { label: status, enabled: false },
    { type: "separator" },
    { label: t("Синхронизировать все чаты"), enabled: !S.busy && !!S.auth && store.chats().length > 0, click: () => startSync(store.chats().map((x) => x.chat_id)) },
    { label: ch ? t("Открыть chat.md «{name}»", { name: ch.chat_name }) : t("Открыть chat.md"), enabled: !!ch, click: () => ch && shell.openPath(path.join(ch.output_dir, "chat.md")) },
    { label: t("Открыть папку с перепиской"), enabled: !!ch, click: () => { if (ch) { fs.mkdirSync(ch.output_dir, { recursive: true }); shell.openPath(ch.output_dir); } } },
    { label: t("Открыть журнал"), click: () => shell.openPath(log.file) },
    { type: "separator" },
    { label: t("Запускать вместе с Windows"), type: "checkbox", checked: auto,
      click: (mi) => { store.saveSettings({ autostart: mi.checked }); applyAutostart(mi.checked); trayKey = ""; updateTray(); emit("cfg", { cfg: publicCfg() }); } },
    { type: "separator" },
    { label: t("Выход"), click: quit },
  ]));
}

async function quit() {
  media.killWorker();
  tg.cancel = true; tg.qrCancel = true;
  try { await Promise.race([tg.drop(), new Promise((r) => setTimeout(r, 2000))]); } catch {}
  if (tray) { tray.destroy(); tray = null; }
  app.exit(0);
}

// ---------- папка для нового чата ----------
// Если в C:\\ClientChat (или рядом) уже есть chat.md этого чата — берём ту папку, иначе C:\\ClientChat\\<имя>.
function suggestDir(name) {
  const BASE = "C:\\ClientChat";
  const used = new Set(store.chats().map((x) => path.resolve(x.output_dir).toLowerCase()));
  // где искать уже существующий chat.md этого чата: C:\\ClientChat, прошлая общая папка, их подпапки и соседи
  const roots = new Set([BASE, store.settings().output_dir, ...store.chats().map((x) => path.dirname(x.output_dir))].filter(Boolean));
  const candidates = new Set();
  for (const r of roots) {
    candidates.add(r);
    try { for (const e of fs.readdirSync(r, { withFileTypes: true })) if (e.isDirectory()) candidates.add(path.join(r, e.name)); } catch {}
  }
  for (const dir of candidates) {
    if (used.has(path.resolve(dir).toLowerCase())) continue;
    try {
      const head = fs.readFileSync(path.join(dir, "chat.md"), "utf8").slice(0, 300);
      if (isChatHead(head, name)) return dir;
    } catch {}
  }
  const safe = String(name || "Чат").replace(/[<>:"/\\|?*\x00-\x1f]/g, "").replace(/[. ]+$/, "").trim().slice(0, 60) || "Чат";
  let dir = path.join(BASE, safe), i = 2;
  while (used.has(path.resolve(dir).toLowerCase())) dir = path.join(BASE, `${safe} ${i++}`);
  return dir;
}

// дата начала из уже существующего chat.md («Сообщения с 24.10.2026 00:00.»)
function existingFrom(dir, name) {
  try {
    const head = fs.readFileSync(path.join(dir, "chat.md"), "utf8").slice(0, 600);
    if (!isChatHead(head, name)) return null;
    const d = mdFromDate(head);
    return d ? d.toISOString() : null;
  } catch { return null; }
}

// ---------- API для интерфейса ----------
const api = {
  state: () => snapshot(),

  save_api(apiId, apiHash) {
    apiId = String(apiId || "").trim(); apiHash = String(apiHash || "").trim();
    if (!/^\d+$/.test(apiId) || apiHash.length < 20)
      throw new UserError(t("api_id — это цифры, api_hash — длинная строка из букв и цифр. Скопируй оба поля с my.telegram.org."));
    store.saveSettings({ api_id: Number(apiId) });
    store.saveSecrets({ api_hash: apiHash });
    return { cfg: publicCfg() };
  },

  qr_start() {
    tg.qrCancel = false;
    const QR = require("qrcode");
    (async () => {
      try {
        const res = await tg.qrLogin(async (url) => {
          const svg = await QR.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
          emit("qr", { svg });
        });
        emit("qr_done", { result: res });
        if (res === "ok") await checkAuth();
      } catch (e) {
        emit("qr_done", { result: "error", error: friendlyError(e) });
      }
    })();
    return {};
  },
  qr_cancel() { tg.qrCancel = true; return {}; },

  async send_code(phone) {
    const digits = String(phone || "").replace(/\D/g, "");
    if (digits.length < 9) throw new UserError(t("Введи номер полностью, например +380991234567"));
    const where = await tg.sendCode("+" + digits);
    log.info(t("Код отправлен {where}", { where }));
    return { where };
  },
  async sign_in(code) {
    const res = await tg.signIn(String(code || "").replace(/\D/g, ""));
    if (res === "ok") await checkAuth();
    return { result: res };
  },
  async sign_in_password(pw) {
    await tg.signInPassword(String(pw || ""));
    await checkAuth();
    return { result: "ok" };
  },
  async logout() {
    await tg.logout();
    S.auth = null;
    log.info(t("Вышел из аккаунта"));
    updateTray();
    return { cfg: publicCfg() };
  },

  async list_chats() {
    const chats = await tg.listChats();
    const dir = store.file("avatars");
    for (const ch of chats) ch.avatar = preview.avatarUri(path.join(dir, `${ch.id}.jpg`));
    const need = chats.filter((c) => !c.avatar).slice(0, 80).map((c) => c.id);
    tg.fetchAvatars(need, (id, file) => {
      const src = preview.avatarUri(file);
      emit("avatar", { id, src });
    }).catch(() => {});
    return { chats };
  },
  // вкладки: добавить (или переключиться, если уже есть), переключить, убрать
  add_chat(id, name, username) {
    id = String(id);
    if (!store.getChat(id)) {
      const dir = suggestDir(name);
      // если в папке уже есть chat.md этого чата — берём его дату, чтобы продолжить, а не пересобирать с нуля
      store.addChat({ chat_id: id, chat_name: name, chat_username: username || null, from: existingFrom(dir, name) || ALL_TIME(), output_dir: dir });
      log.info(t("Добавил чат «{name}» → {dir}", { name, dir: store.getChat(id).output_dir }));
      scrubIfNeeded();
    } else store.saveSettings({ active: id });
    updateTray();
    return viewState();
  },
  choose_chat(id, name, username) { return api.add_chat(id, name, username); },
  switch_chat(id) {
    if (!store.getChat(id)) throw new UserError(t("Такого чата нет в списке."));
    store.saveSettings({ active: String(id) });
    updateTray();
    return viewState();
  },
  remove_chat(id) {
    const ch = store.getChat(id);
    if (!ch) return viewState();
    if (S.busyChat === ch.chat_id) throw new UserError(t("Этот чат сейчас синхронизируется — останови или подожди."));
    S.queue = S.queue.filter((x) => x !== ch.chat_id);
    store.removeChat(ch.chat_id);
    log.info(t("Убрал «{name}» из списка. Папка {dir} осталась как есть.", { name: ch.chat_name, dir: ch.output_dir }));
    updateTray();
    return viewState();
  },
  set_period(dateS, timeS) {
    const ch = store.activeChat();
    if (!ch) throw new UserError(t("Сначала добавь чат."));
    let d;
    if (dateS === "all") d = new Date(ALL_TIME());
    else {
      const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(String(dateS || ""));
      const t = /^(\d\d):(\d\d)$/.exec(String(timeS || "00:00")) || [0, "00", "00"];
      if (!m) throw new UserError(t("Укажи дату полностью."));
      d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(t[1]), Number(t[2]));
    }
    if (d > new Date()) throw new UserError(t("Дата в будущем — выбери прошедшую."));
    const changed = !ch.from || new Date(ch.from).getTime() !== d.getTime();
    if (changed) store.updateChat(ch.chat_id, { from: d.toISOString() });
    return { changed, cfg: publicCfg() };
  },

  sync() {
    const ch = store.activeChat();
    if (!S.auth) throw new UserError(t("Сначала войди в Telegram."));
    if (!ch) throw new UserError(t("Сначала добавь чат."));
    return { started: startSync([ch.chat_id]) };
  },
  sync_all() {
    if (!S.auth) throw new UserError(t("Сначала войди в Telegram."));
    return { started: startSync(store.chats().map((x) => x.chat_id)) };
  },
  stop() {
    tg.cancel = true;
    S.queue = [];
    log.info(t("Останавливаю…"));
    setTimeout(() => { if (S.busy) tg.drop(); }, 3000); // если завис на сети — обрываем соединение
    return {};
  },

  async choose_dir() {
    const ch = store.activeChat();
    if (!ch) throw new UserError(t("Сначала добавь чат."));
    const r = await dialog.showOpenDialog(win, { title: t("Куда сохранять переписку «{name}»", { name: ch.chat_name }), defaultPath: ch.output_dir, properties: ["openDirectory", "createDirectory"] });
    if (!r.canceled && r.filePaths[0]) {
      const dir = path.normalize(r.filePaths[0]);
      const other = store.chats().find((x) => x.chat_id !== ch.chat_id && path.resolve(x.output_dir).toLowerCase() === path.resolve(dir).toLowerCase());
      if (other) throw new UserError(t("Эта папка уже у чата «{name}». Выбери другую — у каждого чата своя.", { name: other.chat_name }));
      store.updateChat(ch.chat_id, { output_dir: dir });
      scrubIfNeeded();
    }
    return viewState();
  },
  open_folder() { const ch = store.activeChat(); if (!ch) throw new UserError(t("Сначала добавь чат.")); fs.mkdirSync(ch.output_dir, { recursive: true }); shell.openPath(ch.output_dir); return {}; },
  open_chat_md() {
    const ch = store.activeChat();
    const p = ch && path.join(ch.output_dir, "chat.md");
    if (!p || !fs.existsSync(p)) throw new UserError(t("chat.md появится после первой синхронизации."));
    shell.openPath(p); return {};
  },
  open_media(rel) {
    const ch = store.activeChat();
    if (!ch) throw new UserError(t("Файл не найден."));
    const root = path.resolve(ch.output_dir);
    const p = path.resolve(root, String(rel || ""));
    if (!p.startsWith(root + path.sep) || !fs.existsSync(p)) throw new UserError(t("Файл не найден."));
    shell.openPath(p); return {};
  },
  // ---------- проверка перед зеркалированием ----------
  review_list() {
    const ch = store.activeChat();
    if (!ch) return { items: [] };
    return { items: review.load(ch.chat_id).slice(0, 300), total: review.count(ch.chat_id) };
  },
  review_approve(ids, edits) {
    const ch = store.activeChat();
    if (!ch) throw new UserError(t("Сначала добавь чат."));
    if (S.busyChat === ch.chat_id) throw new UserError(t("Этот чат сейчас синхронизируется — подожди минуту."));
    const cfg = store.chatCfg(ch.chat_id);
    if (ids === "all") ids = review.load(ch.chat_id).map((x) => x.id);
    review.approve(cfg, Array.isArray(ids) ? ids : [], edits || {});
    updateTray();
    return viewState();
  },
  review_skip(ids) {
    const ch = store.activeChat();
    if (!ch) throw new UserError(t("Сначала добавь чат."));
    if (S.busyChat === ch.chat_id) throw new UserError(t("Этот чат сейчас синхронизируется — подожди минуту."));
    review.skip(store.chatCfg(ch.chat_id), Array.isArray(ids) ? ids : []);
    return viewState();
  },
  open_data_dir() { shell.openPath(store.dir()); return {}; },
  open_hidden() {
    if (!fs.existsSync(vault.vaultFile())) throw new UserError(t("Пока ничего не скрыто."));
    shell.openPath(vault.vaultFile()); return {};
  },
  open_log() { shell.openPath(log.file); return {}; },
  open_url(url) { if (String(url).startsWith("https://")) shell.openExternal(url); return {}; },

  save_settings(patch) {
    const allowed = {
      transcribe: Boolean, language: (v) => v || null, whisper_model: String, frame_interval_sec: Number,
      max_frames: (v) => Math.round(Number(v)), max_file_mb: (v) => Math.round(Number(v)), auto_sync: Boolean,
      sync_every_min: (v) => Math.round(Number(v)), autostart: Boolean, minimize_to_tray: Boolean, theme: String,
      hide_secrets: Boolean, review_mode: Boolean, use_gpu: Boolean, whisper_power: String, ui_lang: (v) => (v === "en" ? "en" : "ru"),
    };
    const next = {};
    for (const [k, v] of Object.entries(patch || {})) {
      if (!allowed[k]) continue;
      const val = allowed[k](v);
      if (typeof val === "number" && !(val > 0)) throw new UserError(t("Значение должно быть больше нуля."));
      next[k] = val;
    }
    store.saveSettings(next);
    if ("ui_lang" in next) {
      i18n.setLang(next.ui_lang); trayKey = ""; updateTray();
      // окно перерисовывается целиком на новом языке (location.reload блокирует will-navigate)
      if (win) setTimeout(() => { if (win && !win.isDestroyed()) win.webContents.reload(); }, 50);
    }
    if ("autostart" in next) { applyAutostart(next.autostart); trayKey = ""; updateTray(); }
    if ("theme" in next && win) win.setBackgroundColor(themeBg());
    if (next.hide_secrets === true) scrubIfNeeded(true);
    if ("use_gpu" in next || "whisper_model" in next) { media.resetGpu(); media.killWorker(); }
    return { cfg: publicCfg() };
  },
};

ipcMain.handle("api", async (_e, method, args) => {
  const fn = api[method];
  if (!fn) return { ok: false, error: t("Неизвестная команда") };
  try {
    const res = await fn(...(Array.isArray(args) ? args : []));
    return { ok: true, ...(res || {}) };
  } catch (e) {
    const msg = friendlyError(e);
    if (!(e instanceof UserError)) log.error(t("Ошибка: ") + msg);
    return { ok: false, error: msg };
  }
});

// ---------- удаление следов Python-версии ----------
function cleanupPythonVersion() {
  if (process.platform !== "win32") return;
  try {
    const startup = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Startup", "TG Sync.lnk");
    if (fs.existsSync(startup)) {
      const target = shell.readShortcutLink(startup).target || "";
      if (/python/i.test(target)) { fs.rmSync(startup, { force: true }); log.info(t("Убрал автозапуск старой версии")); }
    }
  } catch {}
  const { execFile } = require("child_process");
  // старая версия могла остаться в трее — закрываем только её (pythonw с app.py)
  execFile("powershell", ["-NoProfile", "-Command",
    "Get-CimInstance Win32_Process -Filter \"name='pythonw.exe'\" | Where-Object { $_.CommandLine -like '*app.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"],
    { windowsHide: true }, () => {});
  execFile("schtasks", ["/Delete", "/TN", "TG Client Sync", "/F"], { windowsHide: true }, () => {});
}

// ---------- язык ----------
// Первый запуск: язык интерфейса и речи — по языку Windows; дальше — как выбрал пользователь.
function initLang() {
  const c = store.settings();
  const loc = String(app.getLocale() || "").toLowerCase();
  const ruish = /^(ru|uk|be|kk)\b/.test(loc);
  const patch = {};
  if (!c.ui_lang) patch.ui_lang = ruish ? "ru" : "en";
  if (c.language === undefined) patch.language = /^uk/.test(loc) ? "uk" : /^ru/.test(loc) ? "ru" : null;
  if (Object.keys(patch).length) store.saveSettings(patch);
  i18n.setLang(store.settings().ui_lang);
}

// ---------- запуск ----------
app.on("second-instance", () => openWindow());
app.on("window-all-closed", () => { /* живём в трее */ });

app.whenReady().then(async () => {
  log.setDir(store.dir());
  initLang();
  log.info(`TG Sync ${VERSION} ${t("запущен")}${HIDDEN ? t(" (в фоне)") : ""}`);
  media.init(process.resourcesPath);
  media.setModelsDir(store.file("models"));
  media.setModelProgress(({ name, pct }) => emit("model", { name, pct, chat_id: S.busyChat }));
  media.setTranscribeProgress((p) => emit("transcribe", { ...p, chat_id: p.chat_id || S.busyChat }));
  media.setGpuBrokenHandler((why) => emit("gpu_off", { why }));
  store.loadSettings();

  const firstRun = !store.settings().first_run_done;
  if (firstRun) {
    cleanupPythonVersion();
    await store.migrateFromPython();
    store.saveSettings({ first_run_done: true });
    applyAutostart(store.settings().autostart);
  } else if (app.isPackaged && store.settings().autostart !== autostartOn()) {
    applyAutostart(store.settings().autostart);
  }

  scrubIfNeeded();
  repairBrokenAttachments();

  const icon = nativeImage.createFromPath(path.join(ASSETS, process.platform === "win32" ? "icon.ico" : "tray.png"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromPath(path.join(ASSETS, "tray.png")) : icon);
  tray.on("click", openWindow);
  updateTray();

  const c = store.settings();
  const configured = c.api_id && store.loadSecrets().session && store.chats().length;
  if (!HIDDEN || !configured) openWindow();
  checkAuth(true);
});

module.exports = { api, snapshot, startSync, S }; // для тестов
