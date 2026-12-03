"use strict";
// Настройки, состояние синхронизации, секреты (зашифрованы через safeStorage) и перенос из Python-версии.
const fs = require("fs");
const path = require("path");
const { app, safeStorage } = require("electron");
const log = require("./log");
const { t } = require("../ui/i18n");

const DEFAULTS = {
  api_id: null,
  chat_id: null,
  chat_name: "",
  chat_username: null,
  from: null,
  output_dir: "C:\\ClientChat",
  transcribe: true,
  whisper_model: "small",
  use_gpu: true,
  whisper_power: "max",
  frame_interval_sec: 2,
  max_frames: 60,
  max_file_mb: 300,
  auto_sync: true,
  sync_every_min: 10,
  autostart: true,
  minimize_to_tray: true,
  theme: "system",
  hide_secrets: true,
  first_run_done: false,
  migrated: false,
};

const dir = () => app.getPath("userData");
const file = (name) => path.join(dir(), name);

function writeAtomic(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, p);
}
function readJSON(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return {}; }
}

// ---------- настройки ----------
let cfg = null;
function loadSettings() {
  cfg = { ...DEFAULTS, ...readJSON(file("settings.json")) };
  if (cfg.chat_id != null) cfg.chat_id = String(cfg.chat_id);
  // 3.2: несколько чатов. Переносим одиночный чат прошлых версий в список.
  if (!Array.isArray(cfg.chats)) {
    cfg.chats = [];
    if (cfg.chat_id) {
      cfg.chats.push({ chat_id: cfg.chat_id, chat_name: cfg.chat_name, chat_username: cfg.chat_username,
        from: cfg.from, output_dir: cfg.output_dir });
      cfg.active = cfg.chat_id;
      const st = readJSON(file("state.json"));
      if (String(st.chat_id ?? "") === cfg.chat_id) writeAtomic(stateFile(cfg.chat_id), JSON.stringify(st, null, 2));
    }
    writeAtomic(file("settings.json"), JSON.stringify(cfg, null, 2));
  }
  for (const ch of cfg.chats) ch.chat_id = String(ch.chat_id);
  if (cfg.active != null) cfg.active = String(cfg.active);
  if (!cfg.chats.some((c) => c.chat_id === cfg.active)) cfg.active = cfg.chats[0] ? cfg.chats[0].chat_id : null;
  return cfg;
}
function settings() { return cfg || loadSettings(); }
function saveSettings(patch = {}) {
  Object.assign(settings(), patch);
  writeAtomic(file("settings.json"), JSON.stringify(cfg, null, 2));
  return cfg;
}

// ---------- чаты (вкладки) ----------
const chats = () => settings().chats;
const getChat = (id) => chats().find((c) => c.chat_id === String(id)) || null;
const activeChat = () => getChat(settings().active);
// Настройки для синхронизации конкретного чата: общие + его собственные
const chatCfg = (id) => { const ch = getChat(id); return ch ? { ...settings(), ...ch } : null; };
function updateChat(id, patch) {
  const ch = getChat(id);
  if (!ch) return null;
  Object.assign(ch, patch);
  saveSettings();
  return ch;
}
function addChat(ch) {
  const c = { ...ch, chat_id: String(ch.chat_id) };
  if (!getChat(c.chat_id)) chats().push(c);
  saveSettings({ active: c.chat_id });
  return getChat(c.chat_id);
}
function removeChat(id) {
  const c = settings();
  c.chats = c.chats.filter((x) => x.chat_id !== String(id));
  if (c.active === String(id)) c.active = c.chats[0] ? c.chats[0].chat_id : null;
  saveSettings();
}

// ---------- состояние синхронизации — своё у каждого чата ----------
const stateFile = (id) => file(path.join("states", `${String(id).replace(/[^\w-]/g, "_")}.json`));
const loadState = (id) => readJSON(stateFile(id));
const saveState = (id, s) => writeAtomic(stateFile(id), JSON.stringify(s, null, 2));

// ---------- секреты: api_hash и сессия Telegram ----------
function loadSecrets() {
  try {
    const raw = fs.readFileSync(file("auth.bin"));
    const text = safeStorage.isEncryptionAvailable() && raw[0] !== 0x7b
      ? safeStorage.decryptString(raw) : raw.toString("utf8");
    return JSON.parse(text);
  } catch { return {}; }
}
function saveSecrets(patch) {
  const next = { ...loadSecrets(), ...patch };
  const text = JSON.stringify(next);
  const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(text) : Buffer.from(text, "utf8");
  writeAtomic(file("auth.bin"), buf);
  return next;
}

// ---------- перенос из Python-версии (%APPDATA%\TGSync) ----------
async function telethonToStringSession(sessionPath) {
  const initSqlJs = require("sql.js/dist/sql-wasm.js");
  const SQL = await initSqlJs({ locateFile: (f) => path.join(path.dirname(require.resolve("sql.js/dist/sql-wasm.js")), f) });
  const db = new SQL.Database(fs.readFileSync(sessionPath));
  try {
    const res = db.exec("SELECT dc_id, server_address, port, auth_key FROM sessions LIMIT 1");
    if (!res.length || !res[0].values.length) return null;
    const [dcId, address, port, key] = res[0].values[0];
    if (!key || !address) return null;
    const { StringSession } = require("telegram/sessions");
    const { AuthKey } = require("telegram/crypto/AuthKey");
    const s = new StringSession("");
    s.setDC(Number(dcId), String(address), Number(port));
    const ak = new AuthKey();
    await ak.setKey(Buffer.from(key));
    s.authKey = ak;
    return s.save();
  } finally { db.close(); }
}

async function migrateFromPython() {
  const c = settings();
  if (c.migrated) return false;
  const old = path.join(app.getPath("appData"), "TGSync");
  saveSettings({ migrated: true });
  if (!fs.existsSync(path.join(old, "config.json"))) return false;
  try {
    const oc = readJSON(path.join(old, "config.json"));
    const keep = ["chat_name", "chat_username", "from", "output_dir", "transcribe", "language", "whisper_model",
      "frame_interval_sec", "max_frames", "max_file_mb", "auto_sync", "sync_every_min", "minimize_to_tray", "theme"];
    const patch = {};
    for (const k of keep) if (oc[k] !== undefined && oc[k] !== null) patch[k] = oc[k];
    if (oc.chat_id != null) patch.chat_id = String(oc.chat_id);
    if (oc.api_id) patch.api_id = Number(oc.api_id);
    saveSettings(patch);
    if (oc.api_hash) saveSecrets({ api_hash: oc.api_hash });

    const os_ = readJSON(path.join(old, "state.json"));
    if (os_.chat_id != null) {
      os_.chat_id = String(os_.chat_id);
      writeAtomic(file("state.json"), JSON.stringify(os_, null, 2));
    }
    // одиночный чат из Python-версии → список чатов
    cfg.chats = undefined;
    writeAtomic(file("settings.json"), JSON.stringify({ ...cfg, chats: undefined }, null, 2));
    loadSettings();
    const sess = path.join(old, "telegram.session");
    if (fs.existsSync(sess)) {
      const str = await telethonToStringSession(sess);
      if (str) saveSecrets({ session: str });
    }
    // кэш аватарок
    const av = path.join(old, "avatars");
    if (fs.existsSync(av)) {
      fs.mkdirSync(file("avatars"), { recursive: true });
      for (const f of fs.readdirSync(av)) fs.copyFileSync(path.join(av, f), path.join(file("avatars"), f));
    }
    log.info(t("Перенёс настройки, вход и чат из прошлой версии"));
    return true;
  } catch (e) {
    log.error(t("Не удалось перенести данные прошлой версии: ") + e.message);
    return false;
  }
}

module.exports = {
  DEFAULTS, settings, loadSettings, saveSettings, loadState, saveState,
  chats, getChat, activeChat, chatCfg, updateChat, addChat, removeChat,
  loadSecrets, saveSecrets, migrateFromPython, telethonToStringSession, dir, file,
};
