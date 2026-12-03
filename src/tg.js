"use strict";
// Telegram (GramJS): вход, список чатов, аватарки, выгрузка переписки в chat.md.
const fs = require("fs");
const path = require("path");
const { TelegramClient, Api } = require("telegram");
const { StringSession } = require("telegram/sessions");
const { computeCheck } = require("telegram/Password");
const store = require("./store");
const media = require("./media");
const log = require("./log");
const vault = require("./vault");

class UserError extends Error {}
class RetryLater extends Error {}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function withTimeout(promise, ms, onTimeout) {
  if (process.env.TGSYNC_FAST) ms = Math.min(ms, 1500); // только для тестов
  let t;
  const p = promise.finally(() => clearTimeout(t));
  p.catch(() => {}); // если сработал таймаут, поздняя ошибка не должна теряться как необработанная
  return Promise.race([
    p,
    new Promise((_, rej) => { t = setTimeout(() => rej(onTimeout || new Error("TIMEOUT")), ms); }),
  ]);
}
const isNet = (e) => e && (e.message === "TIMEOUT" || /TIMEOUT|ECONN|EPIPE|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket|Not connected|disconnect/i.test(e.message || ""));

function friendlyError(e) {
  if (!e) return "Неизвестная ошибка";
  if (e instanceof UserError) return e.message;
  const m = e.errorMessage || e.message || String(e);
  if (e.seconds && /FLOOD/.test(m)) return `Telegram просит подождать ${e.seconds} сек. и попробовать снова.`;
  const map = {
    PHONE_CODE_INVALID: "Неверный код из Telegram.",
    PHONE_CODE_EXPIRED: "Код устарел. Запроси новый.",
    PASSWORD_HASH_INVALID: "Неверный облачный пароль.",
    API_ID_INVALID: "Неверные api_id или api_hash. Проверь их на my.telegram.org.",
    API_ID_PUBLISHED_FLOOD: "Эти api_id/api_hash заблокированы Telegram — создай новое приложение на my.telegram.org.",
    PHONE_NUMBER_INVALID: "Неверный номер телефона. Формат: +380991234567",
    PHONE_NUMBER_BANNED: "Этот номер заблокирован в Telegram.",
    SEND_CODE_UNAVAILABLE: "Код уже отправлен раньше — посмотри в чате «Telegram» и введи последний.",
    AUTH_KEY_UNREGISTERED: "Вход в Telegram больше не действует — войди заново в разделе «Аккаунт».",
    SESSION_REVOKED: "Сеанс завершён в настройках Telegram — войди заново в разделе «Аккаунт».",
    TIMEOUT: "Telegram не отвечает. Попробую снова при следующей проверке.",
  };
  for (const k of Object.keys(map)) if (m.includes(k)) return map[k];
  if (isNet(e)) return "Нет связи с Telegram. Проверь интернет — попробую снова при следующей проверке.";
  return m;
}

const KIND_LABEL = { video_note: "Кружок", video: "Видео", voice: "Голосовое", audio: "Аудио", photo: "Фото", file: "Файл" };
const MIME_EXT = {
  "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif", "video/mp4": ".mp4",
  "video/quicktime": ".mov", "video/webm": ".webm", "audio/ogg": ".ogg", "audio/mpeg": ".mp3", "audio/mp4": ".m4a",
  "application/pdf": ".pdf", "application/zip": ".zip",
};
function mediaKind(m) {
  if (m.sticker) return "sticker";
  if (m.gif) return "gif";
  if (m.videoNote) return "video_note";
  if (m.video) return "video";
  if (m.voice) return "voice";
  if (m.audio) return "audio";
  if (m.photo) return "photo";
  if (m.document) return "file";
  return null;
}
// Длительность видео/аудио из атрибутов документа.
// (Геттер GramJS file.duration падает с «Right-hand side of 'instanceof' is not callable».)
function docDuration(m) {
  const doc = m.document || (m.media && m.media.document);
  const attrs = (doc && doc.attributes) || [];
  const a = attrs.find((x) => x && (x.className === "DocumentAttributeVideo" || x.className === "DocumentAttributeAudio"));
  const d = a ? Number(a.duration) : 0;
  return d > 0 ? d : null;
}
const pad = (n) => String(n).padStart(2, "0");

// размер файла совпадает с тем, что сообщает Telegram (±2%)
function sizeOk(p, sizeMb) {
  try {
    const st = fs.statSync(p);
    if (!st.isFile() || !st.size) return false;
    return !sizeMb || Math.abs(st.size / 1048576 - sizeMb) <= Math.max(0.05, sizeMb * 0.02);
  } catch { return false; }
}

// уже скачанный файл этого сообщения: «<дата>_<время>_<номер>_<имя>», не .part и не расшифровка
function findExisting(mediaDir, msgId, sizeMb) {
  let names = [];
  try { names = fs.readdirSync(mediaDir); } catch { return null; }
  const re = new RegExp(`^\\d{4}-\\d\\d-\\d\\d_\\d{4}_${msgId}_`);
  for (const n of names) {
    if (!re.test(n) || n.endsWith(".part") || n.endsWith(".transcript.txt")) continue;
    const p = path.join(mediaDir, n);
    if (sizeOk(p, sizeMb)) return p; // размер не тот — значит недокачан, такой не берём
  }
  return null;
}

// chat.md с тем же чатом и той же датой начала → { last_id, count } последнего сообщения
function resumeFromFile(chatMd, name, fromDt) {
  let text;
  try { text = fs.readFileSync(chatMd, "utf8"); } catch { return null; }
  const head = text.slice(0, 600);
  if (!head.startsWith(`# Переписка: ${name}\n`)) return null;
  if (!head.includes(`Сообщения с ${dmyHM(fromDt)}.`)) return null;
  const ids = [...text.matchAll(/^### #(\d+) · /gm)].map((x) => Number(x[1]));
  if (!ids.length) return null;
  return { last_id: Math.max(...ids), count: ids.length, last_sync: new Date().toISOString() };
}
const dmyHM = (d) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fileStamp = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
const safeName = (s) => String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").slice(0, 120);

class Telegram {
  constructor() {
    this.client = null;
    this.key = null;
    this.phone = null;
    this.phoneCodeHash = null;
    this.cancel = false;
    this.qrCancel = false;
    this.entities = new Map();
  }

  creds() {
    const c = store.settings();
    const s = store.loadSecrets();
    if (!c.api_id || !s.api_hash) throw new UserError("Сначала введи api_id и api_hash в разделе «Аккаунт».");
    return { apiId: Number(c.api_id), apiHash: s.api_hash, session: s.session || "" };
  }

  saveSession() {
    if (this.client) store.saveSecrets({ session: this.client.session.save() });
  }

  async drop() {
    const c = this.client;
    this.client = null; this.key = null;
    if (c) { try { await withTimeout(c.destroy(), 5000); } catch {} }
  }

  async getClient() {
    const { apiId, apiHash, session } = this.creds();
    const key = `${apiId}:${apiHash}`;
    if (!this.client || this.key !== key) {
      if (this.client) await this.drop();
      this.client = new TelegramClient(new StringSession(session), apiId, apiHash, {
        connectionRetries: 3, retryDelay: 2000, timeout: 15, autoReconnect: true, requestRetries: 3,
        deviceModel: "TG Sync", systemVersion: "Windows", appVersion: "3.0", langCode: "ru", systemLangCode: "ru",
      });
      this.client.setLogLevel("error");
      this.key = key;
    }
    if (!this.client.connected) {
      log.info("Подключаюсь к Telegram…");
      try {
        await withTimeout(this.client.connect(), 45000);
      } catch (e) {
        await this.drop();
        throw new UserError("Не получается подключиться к Telegram. Проверь интернет. Если включён VPN, прокси или антивирус с проверкой трафика — выключи на минуту.");
      }
      log.info("Подключился");
    }
    return this.client;
  }

  async whoami() {
    const c = await this.getClient();
    if (!(await withTimeout(c.checkAuthorization(), 30000))) return null;
    const me = await withTimeout(c.getMe(), 30000);
    this.saveSession();
    const name = [me.firstName, me.lastName].filter(Boolean).join(" ");
    return name + (me.username ? ` (@${me.username})` : "");
  }

  // ---------- вход по коду ----------
  async sendCode(phone) {
    const c = await this.getClient();
    const { apiId, apiHash } = this.creds();
    this.phone = phone;
    log.info(`Запрашиваю код для ${phone}…`);
    try {
      const r = await withTimeout(c.sendCode({ apiId, apiHash }, phone), 60000);
      this.phoneCodeHash = r.phoneCodeHash;
      return r.isCodeViaApp ? "в приложение Telegram — открой чат «Telegram» (с синей галочкой), не SMS" : "по SMS";
    } catch (e) {
      if (String(e.errorMessage || e.message).includes("SEND_CODE_UNAVAILABLE") && this.phoneCodeHash)
        return "раньше. Введи последний код из чата «Telegram» (с синей галочкой)";
      throw e;
    }
  }

  async signIn(code) {
    const c = await this.getClient();
    if (!this.phoneCodeHash) throw new UserError("Сначала нажми «Получить код».");
    try {
      const r = await withTimeout(c.invoke(new Api.auth.SignIn({ phoneNumber: this.phone, phoneCodeHash: this.phoneCodeHash, phoneCode: code })), 60000);
      if (r instanceof Api.auth.AuthorizationSignUpRequired) throw new UserError("К этому номеру не привязан аккаунт Telegram.");
    } catch (e) {
      if (String(e.errorMessage || "").includes("SESSION_PASSWORD_NEEDED")) return "password";
      throw e;
    }
    this.saveSession();
    return "ok";
  }

  async signInPassword(password) {
    const c = await this.getClient();
    const p = await withTimeout(c.invoke(new Api.account.GetPassword()), 30000);
    const check = await computeCheck(p, password);
    await withTimeout(c.invoke(new Api.auth.CheckPassword({ password: check })), 30000);
    this.saveSession();
    return "ok";
  }

  // ---------- вход по QR ----------
  async qrLogin(onUrl) {
    const c = await this.getClient();
    if (await c.checkAuthorization()) return "ok";
    const { apiId, apiHash } = this.creds();
    let scanned = false;
    const { Raw } = require("telegram/events");
    const ev = new Raw({});
    const handler = (u) => { if (u instanceof Api.UpdateLoginToken) scanned = true; };
    c.addEventHandler(handler, ev);
    log.info("Показываю QR-код — отсканируй его в Telegram на телефоне");
    try {
      const deadline = Date.now() + 10 * 60e3;
      while (Date.now() < deadline) {
        if (this.qrCancel) return "cancel";
        let r;
        try {
          r = await withTimeout(c.invoke(new Api.auth.ExportLoginToken({ apiId, apiHash, exceptIds: [] })), 30000);
        } catch (e) {
          if (String(e.errorMessage || "").includes("SESSION_PASSWORD_NEEDED")) return "password";
          throw e;
        }
        if (r instanceof Api.auth.LoginTokenMigrateTo) {
          await c._switchDC(r.dcId);
          r = await c.invoke(new Api.auth.ImportLoginToken({ token: r.token }));
        }
        if (r instanceof Api.auth.LoginTokenSuccess) { this.saveSession(); return "ok"; }
        if (!(r instanceof Api.auth.LoginToken)) throw new Error("Неожиданный ответ Telegram при входе по QR");
        onUrl("tg://login?token=" + Buffer.from(r.token).toString("base64url"));
        const until = Math.min(Date.now() + 25000, r.expires * 1000);
        while (Date.now() < until && !scanned && !this.qrCancel) await sleep(400);
        if (scanned) { scanned = false; continue; } // токен подтверждён — следующий Export вернёт Success
      }
      throw new UserError("QR-код так и не отсканировали. Попробуй ещё раз.");
    } finally {
      try { c.removeEventHandler(handler, ev); } catch {}
    }
  }

  async logout() {
    const c = await this.getClient();
    try { await withTimeout(c.invoke(new Api.auth.LogOut()), 15000); } catch {}
    await this.drop();
    store.saveSecrets({ session: "" });
  }

  // ---------- чаты ----------
  async listChats() {
    const c = await this.getClient();
    const out = [];
    for await (const d of c.iterDialogs({ limit: 200 })) {
      const e = d.entity;
      if (!e || !(d.isUser || d.isGroup) || e.bot) continue;
      const id = d.id.toString();
      this.entities.set(id, e);
      out.push({ id, name: e.self ? "Избранное" : (d.name || d.title || "Без имени"),
        username: e.username || null, group: d.isGroup });
    }
    return out;
  }

  async fetchAvatars(ids, onAvatar) {
    const c = await this.getClient();
    const dir = store.file("avatars");
    fs.mkdirSync(dir, { recursive: true });
    for (const id of ids) {
      const p = path.join(dir, `${id}.jpg`);
      if (fs.existsSync(p)) continue;
      const e = this.entities.get(id);
      if (!e || !e.photo || e.photo.className === "UserProfilePhotoEmpty" || e.photo.className === "ChatPhotoEmpty") continue;
      try {
        const buf = await withTimeout(c.downloadProfilePhoto(e, { isBig: false }), 20000);
        if (buf && buf.length) { fs.writeFileSync(p, buf); onAvatar(id, p); }
      } catch {}
    }
  }

  async entity(c, chatId) {
    if (this.entities.has(chatId)) return this.entities.get(chatId);
    for await (const d of c.iterDialogs({ limit: 500 })) {
      this.entities.set(d.id.toString(), d.entity);
      if (d.id.toString() === chatId) return d.entity;
    }
    throw new UserError("Чат не найден. Выбери его заново.");
  }

  // ---------- выгрузка ----------
  async sync(cfg) {
    this.cancel = false;
    if (!cfg.chat_id) throw new UserError("Не выбран чат.");
    if (!cfg.from) throw new UserError("Не выбрана дата, с которой читать.");
    let c = await this.getClient();
    let ok;
    try { ok = await withTimeout(c.checkAuthorization(), 30000); }
    catch { await this.drop(); throw new UserError("Telegram не отвечает. Попробую снова при следующей проверке."); }
    if (!ok) throw new UserError("Нет входа в Telegram — войди в разделе «Аккаунт».");

    const fromDt = new Date(cfg.from);
    const outRoot = cfg.output_dir;
    fs.mkdirSync(outRoot, { recursive: true });
    const chatMd = path.join(outRoot, "chat.md");
    const name = cfg.chat_name || "Заказчик";
    let ent;
    try { ent = await withTimeout(this.entity(c, cfg.chat_id), 60000); }
    catch (e) { if (e instanceof UserError) throw e; await this.drop(); throw new UserError("Telegram не отвечает. Попробую снова при следующей проверке."); }

    const sig = { chat_id: cfg.chat_id, from: cfg.from, output_dir: cfg.output_dir };
    const save = () => store.saveState(cfg.chat_id, state);
    let state = store.loadState(cfg.chat_id);
    if (Object.keys(sig).some((k) => String(state[k] ?? "") !== String(sig[k]))) {
      // состояние потерялось (переустановка, повторно добавленный чат), но chat.md с этой же даты уже есть —
      // продолжаем с последнего сообщения в файле, а не собираем всё заново
      const resumed = state.force_rebuild ? null : resumeFromFile(chatMd, name, fromDt);
      if (resumed) {
        state = { ...sig, ...resumed };
        save();
        log.info(`«${name}»: нашёл уже собранный chat.md (${resumed.count} сообщ.) — продолжаю с #${resumed.last_id}, заново не качаю`);
      }
    }
    if (Object.keys(sig).some((k) => String(state[k] ?? "") !== String(sig[k])) || !fs.existsSync(chatMd)) {
      log.info(`Собираю chat.md заново: «${name}», с ${dmyHM(fromDt)}`);
      state = { ...sig, last_id: 0, count: 0 };
      const note = cfg.hide_secrets === false ? "" : " Пароли, ключи и номера карт заменены пометкой [🔒 скрыто: …] — если нужен доступ, попроси владельца переписки.";
      fs.writeFileSync(chatMd, `# Переписка: ${name}\n\nСообщения с ${dmyHM(fromDt)}. Новые дописываются в конец, \`#N\` — номер сообщения в Telegram.${note}\n\n`, "utf8");
      save();
    } else {
      log.info(`Проверяю новые сообщения: «${name}»…`);
    }

    // История идёт страницами по 100 сообщений, у каждой страницы своё ограничение по времени.
    // Каждое сообщение сразу пишется в chat.md, так что длинный чат не упирается в общий таймаут,
    // а после обрыва продолжаем с того же места.
    const PAGE = 100;
    const fetchPage = async (opts) => {
      for (const attempt of [1, 2]) {
        try { return [...await withTimeout(c.getMessages(ent, { limit: PAGE, reverse: true, ...opts }), 45000)]; }
        catch (e) {
          if (!isNet(e)) throw e;
          await this.drop();
          if (attempt === 2) { save(); throw new UserError("Telegram не отвечает. Продолжу с этого места при следующей проверке."); }
          log.warn("Связь с Telegram оборвалась — переподключаюсь…");
          c = await this.getClient();
          this.entities.clear();
          ent = await withTimeout(this.entity(c, cfg.chat_id), 60000);
        }
      }
    };

    let n = 0, pages = 0;
    let opts = state.last_id ? { minId: state.last_id } : { offsetDate: Math.floor(fromDt.getTime() / 1000) };
    for (;;) {
      if (this.cancel) { log.info("Остановлено. В следующий раз продолжу с этого места."); break; }
      const list = await fetchPage(opts);
      pages++;
      for (const m of list) {
        if (this.cancel) break;
        if (m.className === "MessageService" || !m.date || m.date * 1000 < fromDt.getTime()) {
          if (m.id > (state.last_id || 0)) { state.last_id = m.id; }
          continue;
        }
        let block;
        try { block = await this.render(m, name, outRoot, cfg); }
        catch (e) {
          if (e instanceof RetryLater || isNet(e)) {
            await this.drop();
            save();
            throw new UserError(`Связь с Telegram оборвалась на сообщении #${m.id}. Продолжу с этого места при следующей проверке.`);
          }
          throw e;
        }
        fs.appendFileSync(chatMd, block, "utf8");
        state.last_id = m.id;
        state.count = (state.count || 0) + 1;
        state.last_sync = new Date().toISOString();
        save();
        n++;
      }
      if (list.length < PAGE || this.cancel) break;
      opts = { minId: list[list.length - 1].id };
      if (pages % 5 === 0) log.info(`«${name}»: загружено ${n} сообщений, продолжаю…`);
    }
    state.last_sync = new Date().toISOString();
    save();
    log.info(`«${name}»: готово, новых сообщений: ${n}`);
    return n;
  }

  async render(m, otherName, outRoot, cfg) {
    let author = m.out ? "Я" : otherName;
    if (!m.out && m.isGroup) {
      try {
        const s = await withTimeout(m.getSender(), 15000);
        author = (s && (s.firstName || s.title)) || author;
      } catch {}
    }
    const date = new Date(m.date * 1000);
    const parts = [`### #${m.id} · ${dmyHM(date)} · ${author}`];
    if (m.fwdFrom) parts.push("_(пересланное)_");
    if (m.replyToMsgId) parts.push(`↪ ответ на #${m.replyToMsgId}`);
    if (m.message) parts.push(vault.clean(m.message, `#${m.id} · ${dmyHM(date)} · ${author}`, cfg));
    const kind = mediaKind(m);
    if (kind) {
      try { parts.push(...await this.media(m, kind, outRoot, cfg, date)); }
      catch (e) {
        if (e instanceof RetryLater || isNet(e)) throw e;
        log.error(`Ошибка вложения в #${m.id}: ${e.message}`);
        parts.push(`📎 вложение не скачалось: ${e.message}`);
      }
    }
    return parts.join("\n") + "\n\n";
  }

  async media(m, kind, outRoot, cfg, date) {
    const f = m.file;
    if (kind === "sticker") return [`[стикер ${(f && f.emoji) || ""}]`.replace(" ]", "]")];
    if (kind === "gif") return ["[GIF]"];
    const sizeMb = Number((f && f.size && f.size.toString()) || 0) / 1048576;
    if (sizeMb > cfg.max_file_mb) return [`📎 ${KIND_LABEL[kind]}: не скачан, ${sizeMb.toFixed(0)} МБ (лимит ${cfg.max_file_mb} МБ)`];

    const mediaDir = path.join(outRoot, "media");
    fs.mkdirSync(mediaDir, { recursive: true });
    const ext = kind === "photo" ? ".jpg" : (MIME_EXT[(f && f.mimeType) || ""] || (kind === "voice" ? ".ogg" : ""));
    const fname = safeName((f && f.name) || `${kind}${ext}`);
    let target = path.join(mediaDir, `${fileStamp(date)}_${m.id}_${fname}`);
    if (fs.existsSync(target) && !sizeOk(target, sizeMb)) {
      log.warn(`${path.basename(target)} недокачан — скачаю заново`);
      fs.rmSync(target, { force: true });
    }
    if (!fs.existsSync(target)) {
      // уже скачан раньше (другой версией, в другом часовом поясе или под другим именем)? — узнаём по номеру сообщения
      const found = findExisting(mediaDir, m.id, sizeMb);
      if (found) target = found;
    }
    if (!fs.existsSync(target)) {
      log.info(`Скачиваю ${path.basename(target)} (${sizeMb.toFixed(1)} МБ)…`);
      const tmp = target + ".part";
      // Пишем сами и синхронно: GramJS со строковым путём возвращает управление раньше,
      // чем файл дописан на диск (поток закрывается без ожидания).
      const fd = fs.openSync(tmp, "w");
      let closed = false, written = 0;
      const writer = {
        write(chunk) { fs.writeSync(fd, chunk); written += chunk.length; },
        close() { if (!closed) { closed = true; fs.closeSync(fd); } },
      };
      try {
        await withTimeout(this.client.downloadMedia(m, { outputFile: writer }), (120 + sizeMb * 10) * 1000);
      } catch (e) {
        writer.close();
        fs.rmSync(tmp, { force: true });
        throw new RetryLater(e.message || "таймаут загрузки");
      }
      writer.close();
      if (!written) { fs.rmSync(tmp, { force: true }); throw new Error("Telegram не отдал файл"); }
      fs.renameSync(tmp, target);
    }
    const duration = docDuration(m);
    const rel = path.relative(outRoot, target).split(path.sep).join("/");
    const lines = [`📎 ${KIND_LABEL[kind]}${duration ? ` (${media.fmtTs(duration)})` : ""}: \`${rel}\``];
    if (kind === "file") {
      const hidden = vault.cleanFile(target, `#${m.id}`, cfg);
      if (hidden) lines.push(`🔒 В файле скрыто: ${hidden.join(", ")} — оригинал есть только у владельца переписки`);
    }

    if (kind === "video" || kind === "video_note") {
      const fr = await media.extractFrames(target, duration, cfg);
      if (fr) {
        const cnt = fs.readdirSync(fr.dir).filter((x) => x.endsWith(".jpg")).length;
        const relDir = path.relative(outRoot, fr.dir).split(path.sep).join("/");
        lines.push(`🖼 Кадры: \`${relDir}/\` (${cnt} шт., примерно каждые ${fr.interval.toFixed(1)} с)`);
      }
    }
    if (["video", "video_note", "voice", "audio"].includes(kind)) {
      const text = await media.transcribe(target, cfg, `#${m.id} (расшифровка)`);
      if (text) { lines.push("🗣 Расшифровка:"); for (const t of text.split("\n")) lines.push(`> ${t}`); }
    }
    return lines;
  }
}

module.exports = { Telegram, UserError, RetryLater, friendlyError, withTimeout, isNet, dmyHM, docDuration };
