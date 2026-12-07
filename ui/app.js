/* TG Sync — логика интерфейса. Главный процесс доступен как window.tgsync (preload.js) */
"use strict";

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

// ---------- иконки (контурные, 24×24) ----------
const ICONS = {
  chat: '<path d="M4 5h16v11H9l-5 4z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sliders: '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  chevron: '<path d="m7 10 5 5 5-5"/>',
  folder: '<path d="M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2h8.5A1.5 1.5 0 0 1 21 8.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.5z"/>',
  sync: '<path d="M20 11a8 8 0 0 0-14.3-4.9L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.3 4.9L20 16"/><path d="M20 20v-4h-4"/>',
  file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5M10 13h6M10 17h4"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  play: '<path d="M8 5v14l11-7z" fill="currentColor" stroke="none"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  clip: '<path d="m20 12-8 8a5 5 0 0 1-7-7l8.5-8.5a3.5 3.5 0 0 1 5 5L10 18a2 2 0 0 1-3-3l7.5-7.5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  frames: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18M3 15h18M8 5v14M16 5v14"/>',
};
const icon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ""}</svg>`;
function paintIcons(root = document) {
  $$("[data-icon]", root).forEach((el) => { el.outerHTML = icon(el.dataset.icon); });
}

// ---------- утилиты ----------
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ALL_DATE = "2013-08-01"; // «Весь чат»: раньше Telegram не было
const chipDate = (days) => (days === "all" ? ALL_DATE : ymd(new Date(Date.now() - Number(days) * 864e5)));
const { t: T, pl, getLang } = window.I18N;
const MONTHS_RU = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа", "сентября", "октября", "ноября", "декабря"];
const MONTHS_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const month = (i) => (getLang() === "en" ? MONTHS_EN : MONTHS_RU)[i];
function ago(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const s = Math.round((Date.now() - d) / 1000);
  if (s < 45) return T("только что");
  if (s < 3600) { const m = Math.round(s / 60); return `${m} ${pl(m, ["минуту", "минуты", "минут"], ["minute", "minutes"])} ${T("назад")}`; }
  const today = ymd(new Date()) === ymd(d);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return today ? T("сегодня в {t}", { t: hm }) : `${d.getDate()} ${month(d.getMonth())}, ${hm}`;
}
function hueOf(s) { let h = 0; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; }
function initials(name) {
  const parts = String(name || "?").replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "•";
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}
function avatarHTML(name, src, size = "md", key = name) {
  if (src) return `<span class="avatar ${size}"><img src="${src}" alt=""></span>`;
  return `<span class="avatar ${size}" style="--h:${hueOf(key)}">${esc(initials(name))}</span>`;
}
function setAvatar(el, name, src, key) {
  el.style.setProperty("--h", hueOf(key ?? name));
  el.classList.toggle("empty", !name);
  el.innerHTML = src ? `<img src="${src}" alt="">` : esc(name ? initials(name) : "?");
}

// статичный текст страницы: русский в разметке — ключ словаря
function translateDOM(root = document.body) {
  if (getLang() === "ru") return;
  const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement.closest("script,style,[data-notr]") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = tw.nextNode(); n; n = tw.nextNode()) {
    const s = n.nodeValue, k = s.trim();
    if (!k) continue;
    const v = T(k);
    if (v !== k) n.nodeValue = s.slice(0, s.indexOf(k)) + v + s.slice(s.indexOf(k) + k.length);
  }
  for (const a of ["title", "placeholder", "aria-label"]) {
    $$(`[${a}]`, root).forEach((el) => { const v = T(el.getAttribute(a)); el.setAttribute(a, v); });
  }
  document.documentElement.lang = getLang();
}

function toast(text, kind = "") {
  const t = document.createElement("div");
  t.className = `toast ${kind}`;
  t.textContent = text;
  $("#toasts").append(t);
  setTimeout(() => t.remove(), kind === "bad" ? 7000 : 3200);
}

// ---------- связь с Python ----------
const S = { cfg: {}, auth: null, auth_checked: false, stats: {}, preview: [], busy: false, chats: [], lastIds: new Set() };

async function call(method, ...args) {
  try {
    const res = await window.tgsync.call(method, args);
    if (res && res.ok === false) { toast(res.error, "bad"); return null; }
    return res;
  } catch (e) {
    toast(String(e), "bad");
    return null;
  }
}

// события из Python: app.on("имя", данные)
window.app = {
  on(evt, data) { (HANDLERS[evt] || (() => {}))(data || {}); },
};

// ---------- статус по чатам: у каждой вкладки своя строка статуса, прогресс и журнал ----------
S.status = {};
S.logs = [];
const st = (id) => (S.status[id] = S.status[id] || { live: "", tprog: null });
const isHere = (id) => !id || id === S.cfg.chat_id;
function setLive(id, text) {
  if (!id) { if (S.cfg.chat_id) st(S.cfg.chat_id).live = text; }
  else st(id).live = text;
  renderStatus();
}
function renderStatus() {
  const s = S.cfg.chat_id ? st(S.cfg.chat_id) : { live: "", tprog: null };
  let live = s.live;
  if (!live && S.busy && !S.stats.busy_here && S.stats.busy_name) live = T("Сейчас синхронизируется «{name}»", { name: S.stats.busy_name });
  $("#live").textContent = live || "";
  const p = s.tprog, box = $("#tprog");
  box.hidden = !p;
  if (!p) return;
  $("#tprogName").textContent = `🗣 ${T("Расшифровываю")} ${p.name}${p.secs ? ` (${Math.floor(p.secs / 60)}:${String(Math.floor(p.secs % 60)).padStart(2, "0")})` : ""}`;
  $("#tprogPct").textContent = p.done ? (p.error ? T("не получилось") : T("готово")) : `${p.pct}% · ${p.gpu ? T("видеокарта") : T("процессор")}`;
  $("#tprogFill").style.width = `${p.done && !p.error ? 100 : p.pct || 0}%`;
}
function logLi(it) {
  const [time, ...rest] = it.line.split("  ");
  const li = document.createElement("li");
  li.className = it.level;
  li.innerHTML = `<time>${esc(time)}</time>${esc(rest.join("  "))}`;
  return li;
}
function renderJournal() {
  const log = $("#log");
  log.replaceChildren(...S.logs.filter((it) => isHere(it.chat_id)).slice(-300).map(logLi));
  log.scrollTop = log.scrollHeight;
}

const HANDLERS = {
  log(it) {
    S.logs.push(it);
    if (S.logs.length > 800) S.logs.shift();
    const msg = it.line.split("  ").slice(1).join("  ");
    if (isHere(it.chat_id)) {
      const log = $("#log");
      log.append(logLi(it));
      while (log.children.length > 300) log.firstChild.remove();
      log.scrollTop = log.scrollHeight;
    }
    if (it.chat_id && (S.busy || it.level === "error")) { st(it.chat_id).live = msg; if (isHere(it.chat_id)) renderStatus(); }
    if (S.view === "account" && !S.auth) $("#qrNote").textContent = msg;
  },
  cfg({ cfg }) { if (cfg) { S.cfg = { ...cfg, chat_avatar: cfg.chat_avatar || S.cfg.chat_avatar }; renderSettings(); renderTabs(); } },
  transcribe(p) {
    const id = p.chat_id || S.cfg.chat_id;
    const s = st(id);
    clearTimeout(s.timer);
    s.tprog = p;
    if (p.done) s.timer = setTimeout(() => { s.tprog = null; if (isHere(id)) renderStatus(); }, 1500);
    if (isHere(id)) renderStatus();
  },
  gpu_off() { toast(T("Видеокарта для расшифровки не подошла — расшифровываю на процессоре.")); },
  model({ pct, chat_id }) {
    setLive(chat_id, pct >= 100 ? T("Модель распознавания речи готова") : T("Скачиваю модель распознавания речи (один раз): {pct}%", { pct }));
  },
  auth({ auth, cfg }) {
    S.auth = auth; S.auth_checked = true;
    if (cfg) S.cfg = cfg;
    renderAll();
    if (!auth) { go("account"); return; }
    if (S.view === "account") {
      toast(T("Вход выполнен"), "ok");
      go("chat");
    }
    if (!S.cfg.chat_id) openSheet();
  },
  sync({ busy, chat_id, cfg, stats, preview }) {
    S.busy = busy;
    if (cfg) S.cfg = { ...cfg, chat_avatar: cfg.chat_avatar || S.cfg.chat_avatar };
    if (stats) S.stats = stats;
    if (preview) S.preview = preview;
    if (busy && chat_id) st(chat_id).live = T("Подключаюсь…");
    renderTabs(); renderSync(); renderFacts(); renderPulse(); renderStatus();
    if (preview) renderStream(true);
  },
  synced({ n, stopped, chat_id, review, edited }) {
    S.lastError = null;
    setLive(chat_id, (stopped ? T("Остановлено — продолжу с того же места") : n ? (review ? T("Новых сообщений: {n} — ждут проверки", { n }) : T("Новых сообщений: {n}", { n })) : T("Новых сообщений нет")) + (edited ? ` · ${T("обновлено изменённых: {n}", { n: edited })}` : ""));
    if (n && review && isHere(chat_id) && !$("#review").hidden) openReview();
  },
  sync_error({ error, name, chat_id }) {
    setLive(chat_id, error);
    S.lastError = error;
    renderPulse();
    if (document.visibilityState === "visible") toast((S.cfg.chats || []).length > 1 && name ? `«${name}»: ${error}` : error, "bad");
  },
  qr({ svg }) {
    $("#qrFrame").innerHTML = svg;
  },
  qr_done({ result, error }) {
    S.qrRunning = false;
    if (result === "password") { $("#pwBox").hidden = false; $("#pw").focus(); resetQR(T("Телефон подтвердил вход. Осталось ввести облачный пароль.")); }
    else if (result === "error") { resetQR(error); toast(error, "bad"); }
    else if (result === "cancel") resetQR();
  },
  avatar({ id, src }) {
    const c = S.chats.find((x) => x.id === id);
    if (c) c.avatar = src;
    const el = $(`[data-chat="${id}"] .avatar`);
    if (el) el.outerHTML = avatarHTML("", src, "md");
    if (S.cfg.chat_id === id) { S.cfg.chat_avatar = src; renderHead(); }
    const t = (S.cfg.chats || []).find((x) => x.id === id);
    if (t) { t.avatar = src; renderTabs(); }
  },
};

// ---------- навигация ----------
function go(view) {
  S.view = view;
  $$(".view").forEach((v) => { v.hidden = v.id !== `view-${view}`; });
  $$(".nav").forEach((b) => b.classList.toggle("on", b.dataset.view === view));
  if (view !== "account" && S.qrRunning) call("qr_cancel");
}

// ---------- отрисовка ----------
function applyTheme() {
  const t = S.cfg.theme || "system";
  document.documentElement.dataset.theme = t;
  const dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.toggleAttribute("data-dark", dark);
}

function renderHead() {
  const c = S.cfg;
  setAvatar($("#chatAvatar"), c.chat_name, c.chat_avatar, c.chat_name);
  $("#chatName").textContent = c.chat_name || T("Добавить чат");
  $("#chatSub").textContent = c.chat_id
    ? [c.chat_username ? "@" + c.chat_username : null, T("у чата своя папка и дата")].filter(Boolean).join(" · ")
    : T("Выбери переписку с заказчиком — её и будет читать Claude");
}

// вкладки чатов
function renderTabs() {
  const list = S.cfg.chats || [];
  const box = $("#tabs");
  const html = list.map((c) => {
    const dot = c.busy ? `<i class="tab-dot busy" title="${T("Синхронизирую")}"></i>`
      : c.error ? `<i class="tab-dot bad" title="${esc(c.error)}"></i>`
      : c.queued ? `<i class="tab-dot wait" title="${T("В очереди")}"></i>` : "";
    const cnt = c.pending ? `<i class="tab-count" title="${T("Ждут проверки")}">${c.pending}</i>` : "";
    return `<div class="tab${c.id === S.cfg.chat_id ? " on" : ""}" data-tab="${c.id}" role="tab" tabindex="0" title="${esc(c.name)}">`
      + `${avatarHTML(c.name, c.avatar, "xs", c.name)}<span class="tab-name">${esc(c.name)}</span>${cnt}${dot}`
      + `<button class="tab-x" data-remove="${c.id}" title="${T("Убрать из списка (файлы останутся)")}" aria-label="${T("Убрать чат")}">${icon("x")}</button></div>`;
  }).join("") + `<button class="tab-add" id="addChat" title="${T("Добавить чат")}">${icon("plus")}<span>${T("Чат")}</span></button>`;
  if (box.dataset.html !== html) { box.innerHTML = html; box.dataset.html = html; }
}
function applyView(r) {
  if (!r) return;
  S.cfg = r.cfg; S.stats = r.stats; S.preview = r.preview || [];
  S.lastIds = new Set(); S.lastError = null;
  renderAll();
}

function renderPeriod() {
  const c = S.cfg;
  if (document.activeElement !== $("#fromDate")) $("#fromDate").value = c.from_date || ymd(new Date(Date.now() - 7 * 864e5));
  if (document.activeElement !== $("#fromTime")) $("#fromTime").value = c.from_time || "00:00";
  $("#fromDate").max = ymd(new Date());
  checkPeriod();
}
function checkPeriod() {
  const d = $("#fromDate").value, t = $("#fromTime").value || "00:00";
  const changed = S.cfg.from_date && (d !== S.cfg.from_date || t !== (S.cfg.from_time || "00:00"));
  $("#periodHint").hidden = !changed;
  $$("#chips button").forEach((b) => {
    b.classList.toggle("on", d === chipDate(b.dataset.days) && t === "00:00");
  });
}

function renderSync() {
  const zone = $(".sync-zone");
  const here = S.busy && S.stats.busy_here;
  const queued = ((S.cfg.chats || []).find((c) => c.id === S.cfg.chat_id) || {}).queued;
  $("#syncBtn").disabled = here || queued;
  $("#syncLabel").textContent = here ? T("Синхронизирую…") : queued ? T("В очереди…") : T("Синхронизировать");
  zone.classList.toggle("busy", here);
  $("#stopBtn").hidden = !here;
}

function renderFacts() {
  const st = S.stats || {};
  $("#fCount").textContent = S.cfg.chat_id ? (st.count ?? 0) : "—";
  $("#fFiles").textContent = st.files ? `${st.files}${st.videos ? ` · ${st.videos} ${T("видео")}` : ""}` : (S.cfg.chat_id ? "0" : "—");
  $("#fLast").textContent = st.last_sync ? ago(st.last_sync) : "—";
  let next = T("выключено");
  if (S.cfg.auto_sync) {
    if (S.busy) next = T("идёт сейчас");
    else if (!st.last_try) next = T("каждые {n} мин", { n: S.cfg.sync_every_min });
    else {
      const left = Math.max(0, Math.round((st.last_try * 1000 + S.cfg.sync_every_min * 60e3 - Date.now()) / 60e3));
      next = left <= 0 ? T("сейчас") : T("через {n} мин", { n: left });
    }
  }
  $("#fNext").textContent = next;
  renderReviewBar();
}
function renderReviewBar() {
  const n = (S.cfg.chat_id && S.stats.pending) || 0;
  $("#reviewBar").hidden = !n;
  if (n) $("#reviewText").textContent = T("Ждут проверки: {n}", { n });
}

function renderPulse() {
  const p = $("#pulse");
  let state = "idle", text = T("Запускаюсь…");
  if (!S.auth_checked) { state = "idle"; }
  else if (!S.auth) { state = "warn"; text = T("Нужен вход в Telegram"); }
  else if (!S.cfg.chat_id) { state = "warn"; text = T("Добавь чат"); }
  else if (S.busy) { state = "busy"; text = S.stats.busy_name ? T("Синхронизирую «{name}»", { name: S.stats.busy_name }) : T("Синхронизирую"); }
  else if (S.lastError) { state = "bad"; text = T("Ошибка — см. журнал"); }
  else { state = "ok"; text = S.stats.last_sync ? T("Синхронизировано {ago}", { ago: ago(S.stats.last_sync) }) : T("Готово к работе"); }
  p.dataset.state = state;
  $("#pulseText").textContent = text;
  $("#navAccountDot").hidden = !(S.auth_checked && !S.auth);
}

function renderMe() {
  $("#meChip").hidden = !S.auth;
  if (S.auth) {
    const name = S.auth.replace(/\s*\(@.*\)$/, "");
    setAvatar($("#meAvatar"), name, null, S.auth);
    $("#meName").textContent = name;
  }
}

function dayLabel(dmy) {
  const [d, m, y] = dmy.split(".").map(Number);
  const date = new Date(y, m - 1, d);
  const today = new Date(); const yest = new Date(Date.now() - 864e5);
  if (ymd(date) === ymd(today)) return T("Сегодня");
  if (ymd(date) === ymd(yest)) return T("Вчера");
  return `${d} ${month(m - 1)}${y !== today.getFullYear() ? " " + y : ""}`;
}

// «[🔒 скрыто: пароль]» → аккуратная плашка
const secretPills = (html) => html.replace(/\[🔒 (?:скрыто|hidden): ([^\]]+)\]/g, (_, what) => `<span class="secret" title="${T("Скрыто от Claude. Оригинал — в Настройки → Скрытое")}">${icon("lock")}${what}</span>`);

function mediaHTML(m) {
  const isVideo = /^(Видео|Кружок|Video)/.test(m.label);
  const isAudio = /^(Голосовое|Аудио|Voice|Audio)/.test(m.label);
  const dur = (m.label.match(/\((\d\d:\d\d)\)/) || [])[1];
  let html = "";
  if (m.thumb) {
    const badge = isVideo
      ? `${icon("play")}${dur || T("видео")}${m.frames ? ` · ${m.frames} ${pl(m.frames, ["кадр", "кадра", "кадров"], ["frame", "frames"])}` : ""}`
      : `${icon("image")}${T("фото")}`;
    html += `<button class="att-media" data-open="${esc(m.path || "")}" title="${T("Открыть файл")}"><img src="${m.thumb}" alt=""><span class="att-badge">${badge}</span></button>`;
  } else {
    const ic = isAudio ? "mic" : isVideo ? "frames" : "clip";
    const name = m.path ? m.path.split("/").pop().replace(/^\d{4}-\d\d-\d\d_\d{4}_\d+_/, "") : "";
    html += `<div class="att-line">${icon(ic)}<span>${esc(m.label)}${name && !isAudio ? " — " + esc(name) : ""}</span></div>`;
  }
  if (m.transcript) html += `<p class="att-quote">${secretPills(esc(m.transcript))}</p>`;
  return `<div class="att">${html}</div>`;
}

function renderStream(animate = false) {
  const box = $("#stream");
  const list = S.preview || [];
  if (!S.cfg.chat_id || !list.length) {
    const title = !S.auth ? T("Сначала войди в Telegram") : !S.cfg.chat_id ? T("Чатов пока нет") : T("Здесь появится переписка");
    const text = !S.auth ? T("Раздел «Аккаунт» — это займёт минуту.")
      : !S.cfg.chat_id ? T("Добавь переписку с заказчиком кнопкой «+ Чат» сверху. Чатов может быть сколько угодно — у каждого своя папка.")
      : T("Нажми «Синхронизировать». Сообщения, фото, кадры из видео и расшифровки голосовых будут видны здесь и в chat.md.");
    box.innerHTML = `<div class="empty"><div class="empty-art"><span></span><span></span><span></span></div><b>${title}</b>${text}</div>`;
    S.lastIds = new Set();
    return;
  }
  let html = "", lastDay = "";
  for (const m of list) {
    if (m.date !== lastDay) { html += `<div class="day">${dayLabel(m.date)}</div>`; lastDay = m.date; }
    const fresh = animate && S.lastIds.size && !S.lastIds.has(m.id);
    const author = m.out ? T("Я") : m.author.replace(/^Заказчик \((.+)\)$/, "$1");
    const tags = [m.edited ? T("Изменено") : null, m.fwd ? T("Переслано") : null, m.reply ? T("В ответ на #{id}", { id: m.reply }) : null].filter(Boolean).join(" · ");
    html += `<div class="msg ${m.out ? "out" : "in"}${fresh ? " fresh" : ""}">`;
    html += `<div class="meta"><b>${esc(author)}</b>${m.time} · #${m.id}</div>`;
    if (m.text || tags) html += `<div class="bubble">${tags ? `<span class="tag">${esc(tags)}</span>` : ""}${secretPills(esc(m.text))}</div>`;
    for (const md of m.media) html += mediaHTML(md);
    html += `</div>`;
  }
  box.innerHTML = html;
  S.lastIds = new Set(list.map((m) => m.id));
  const toBottom = () => { box.scrollTop = box.scrollHeight; };
  toBottom();
  $$("img", box).forEach((img) => { if (!img.complete) img.addEventListener("load", toBottom, { once: true }); });
  requestAnimationFrame(toBottom);
}

function renderSettings() {
  const c = S.cfg;
  $$("[data-set]").forEach((el) => {
    const v = c[el.dataset.set];
    if (el.type === "checkbox") el.checked = !!v;
    else if (document.activeElement !== el) el.value = v ?? "";
  });
  $$("[data-seg]").forEach((seg) => {
    $$("button", seg).forEach((b) => b.classList.toggle("on", b.value === String(c[seg.dataset.seg] ?? "")));
  });
  $$("[data-needs]").forEach((row) => row.classList.toggle("off", !c[row.dataset.needs]));
  if (c.cpu_threads) {
    const n = c.cpu_threads, t = { eco: Math.max(2, Math.floor(n / 4)), normal: Math.max(2, Math.floor(n / 2)), max: Math.max(2, n) }[c.whisper_power || "max"];
    $("#powerHint").textContent = T("Сколько ядер отдавать расшифровке на процессоре. Сейчас: {t} из {n}.", { t, n });
  }
}

function renderAccount() {
  const logged = !!S.auth;
  $("#accLogged").hidden = !logged;
  $("#accLogin").hidden = logged || !S.auth_checked;
  if (logged) {
    const name = S.auth.replace(/\s*\(@.*\)$/, "");
    setAvatar($("#accAvatar"), name, null, S.auth);
    $("#accName").textContent = S.auth;
    return;
  }
  const has = S.cfg.has_api;
  $("#keysBox").open = !has;
  $("#keysState").textContent = has ? "✓" : "1";
  $("#keysState").classList.toggle("done", has);
  $("#keysSummary").textContent = has ? T("api_id {id} — сохранено", { id: S.cfg.api_id }) : T("Нужны Telegram, чтобы пустить программу к переписке");
  if (document.activeElement !== $("#apiId")) $("#apiId").value = S.cfg.api_id || "";
  $("#loginBox").classList.toggle("locked", !has);
}

function renderAll() {
  applyTheme();
  renderTabs(); renderHead(); renderPeriod(); renderSync(); renderFacts(); renderPulse(); renderMe();
  renderStatus(); renderJournal();
  renderStream(); renderSettings(); renderAccount();
  $("#dirPath").textContent = S.cfg.output_dir || "";
}

// ---------- выбор чата ----------
async function openSheet() {
  if (!S.auth) { go("account"); toast(T("Сначала войди в Telegram")); return; }
  $("#sheet").hidden = false;
  $("#chatSearch").value = "";
  $("#chatSearch").focus();
  if (!S.chats.length) {
    $("#chatList").innerHTML = `<li class="note">${T("Загружаю чаты…")}</li>`;
    const res = await call("list_chats");
    if (!res) { closeSheet(); return; }
    S.chats = res.chats;
  }
  renderChats();
}
function closeSheet() { $("#sheet").hidden = true; }
function renderChats() {
  const q = $("#chatSearch").value.trim().toLowerCase().replace(/^@/, "");
  const list = S.chats.filter((c) => !q || c.name.toLowerCase().includes(q) || (c.username || "").toLowerCase().includes(q));
  $("#chatList").innerHTML = list.length ? list.slice(0, 150).map((c) => `
    <li><button data-chat="${c.id}" class="${(S.cfg.chats || []).some((t) => t.id === c.id) ? "on" : ""}">
      ${avatarHTML(c.name, c.avatar, "md", c.name)}
      <span class="nm"><b>${esc(c.name)}</b><span>${c.username ? "@" + esc(c.username) : c.group ? T("группа") : T("личный чат")}</span></span>
    </button></li>`).join("") : `<li class="note">${T("Никого не нашёл по «{q}»", { q: esc(q) })}</li>`;
}
async function pickChat(id) {
  const c = S.chats.find((x) => x.id === id);
  if (!c) return;
  const isNew = !(S.cfg.chats || []).some((t) => t.id === c.id);
  const res = await call("add_chat", c.id, c.name, c.username || null);
  if (!res) return;
  closeSheet(); applyView(res);
  if (isNew) {
    toast(T("«{name}» добавлен. Скачиваю всю переписку в {dir} — папку и дату можно поменять.", { name: c.name, dir: res.cfg.output_dir }));
    call("sync");
  }
}

// ---------- проверка перед зеркалированием ----------
function reviewMeta(head) {
  const m = /^### #(\d+) · (\S+ \S+) · (.+)$/.exec(head) || [];
  return `<b>${esc(m[3] || "")}</b>${esc(m[2] || "")} · #${esc(m[1] || "")}`;
}
async function openReview() {
  const r = await call("review_list");
  if (!r) return;
  $("#review").hidden = false;
  const items = r.items || [];
  $("#reviewList").innerHTML = items.length ? items.map((it) => `
    <li class="review-item" data-id="${it.id}">
      <div class="rmeta">${reviewMeta(it.head)}</div>
      <textarea spellcheck="false" rows="${Math.min(12, Math.max(3, it.body.split("\n").length + 1))}">${esc(it.body)}</textarea>
      <div class="ract"><button class="btn ghost" data-skip>${T("Пропустить")}</button><button class="btn" data-ok>${T("Добавить")}</button></div>
    </li>`).join("") : `<li class="note">${T("Всё проверено — новых сообщений нет.")}</li>`;
  $("#reviewCount").textContent = items.length ? T("Ждут проверки: {n}", { n: r.total }) + (r.total > items.length ? ` · ${T("показаны первые {n}", { n: items.length })}` : "") : "";
  $("#reviewAll").hidden = !items.length;
}
function closeReview() { $("#review").hidden = true; }
const editsOf = (lis) => Object.fromEntries(lis.map((li) => [li.dataset.id, $("textarea", li).value]));
async function reviewDo(method, ids, edits) {
  const r = await call(method, ids, edits);
  if (!r) return;
  applyView(r);
  if (S.stats.pending) openReview(); else { closeReview(); toast(T("Готово — chat.md обновлён"), "ok"); }
}

// ---------- QR ----------
function resetQR(note) {
  $("#qrFrame").innerHTML = `<button class="btn primary" id="qrStart">${note ? T("Показать QR-код снова") : T("Показать QR-код")}</button>`;
  $("#qrStart").onclick = startQR;
  $("#qrNote").textContent = note || T("Код обновляется сам примерно раз в 30 секунд");
}
async function startQR() {
  $("#qrFrame").innerHTML = `<span class="muted">${T("Готовлю код…")}</span>`;
  S.qrRunning = true;
  if (!(await call("qr_start"))) { S.qrRunning = false; resetQR(); }
}

// ---------- обработчики ----------
function bind() {
  paintIcons();
  $$("[data-view]").forEach((b) => b.addEventListener("click", () => go(b.dataset.view)));

  // переписка
  $("#pickChat").onclick = openSheet;
  $("#tabs").addEventListener("click", async (e) => {
    const rm = e.target.closest("[data-remove]");
    if (rm) {
      e.stopPropagation();
      const ch = (S.cfg.chats || []).find((x) => x.id === rm.dataset.remove);
      if (!ch || !confirm(T("Убрать «{name}» из списка?\n\nПапка с перепиской и файлами останется на месте. Вернуть чат можно кнопкой «+ Чат».", { name: ch.name }))) return;
      applyView(await call("remove_chat", ch.id));
      return;
    }
    if (e.target.closest("#addChat")) { openSheet(); return; }
    const tab = e.target.closest("[data-tab]");
    if (tab && tab.dataset.tab !== S.cfg.chat_id) applyView(await call("switch_chat", tab.dataset.tab));
  });
  $("#tabs").addEventListener("keydown", (e) => {
    const tab = e.target.closest("[data-tab]");
    if (tab && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); tab.click(); }
  });
  $("#fromDate").addEventListener("input", checkPeriod);
  $("#fromTime").addEventListener("input", checkPeriod);
  $$("#chips button").forEach((b) => b.addEventListener("click", () => {
    $("#fromDate").value = chipDate(b.dataset.days);
    $("#fromTime").value = "00:00";
    checkPeriod();
  }));
  $("#syncBtn").onclick = async () => {
    if (!S.auth) { go("account"); return; }
    if (!S.cfg.chat_id) { openSheet(); return; }
    const p = await call("set_period", $("#fromDate").value, $("#fromTime").value);
    if (!p) return;
    S.cfg = { ...p.cfg, chat_avatar: S.cfg.chat_avatar };
    S.lastError = null;
    checkPeriod();
    await call("sync");
  };
  $("#stopBtn").onclick = () => call("stop");
  $("#openFolder").onclick = () => call("open_folder");
  $("#changeDir").onclick = async () => {
    const r = await call("choose_dir");
    if (r) applyView(r);
  };
  $("#openMd").onclick = () => call("open_chat_md");
  $("#stream").addEventListener("click", (e) => {
    const b = e.target.closest("[data-open]");
    if (b && b.dataset.open) call("open_media", b.dataset.open);
  });

  // проверка перед зеркалированием
  $("#reviewBar").onclick = openReview;
  $("#reviewClose").onclick = closeReview;
  $("#review").addEventListener("click", (e) => {
    if (e.target.id === "review") { closeReview(); return; }
    const li = e.target.closest(".review-item");
    if (!li) return;
    if (e.target.closest("[data-ok]")) reviewDo("review_approve", [Number(li.dataset.id)], editsOf([li]));
    else if (e.target.closest("[data-skip]")) reviewDo("review_skip", [Number(li.dataset.id)]);
  });
  $("#reviewAll").onclick = () => {
    const lis = $$("#reviewList .review-item");
    reviewDo("review_approve", lis.map((li) => Number(li.dataset.id)), editsOf(lis));
  };

  // выбор чата
  $("#sheetClose").onclick = closeSheet;
  $("#sheet").addEventListener("click", (e) => { if (e.target.id === "sheet") closeSheet(); });
  let searchT; $("#chatSearch").addEventListener("input", () => { clearTimeout(searchT); searchT = setTimeout(renderChats, 90); });
  $("#chatSearch").addEventListener("keydown", (e) => {
    if (e.key === "Enter") { const first = $("#chatList button"); if (first) pickChat(first.dataset.chat); }
  });
  $("#chatList").addEventListener("click", (e) => { const b = e.target.closest("[data-chat]"); if (b) pickChat(b.dataset.chat); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if (!$("#sheet").hidden) closeSheet(); if (!$("#review").hidden) closeReview(); } });

  // настройки — сохраняются сразу
  const save = async (patch) => {
    const r = await call("save_settings", patch);
    if (r && "ui_lang" in patch) return; // окно перезагрузит главный процесс
    if (r) { S.cfg = { ...r.cfg, chat_avatar: S.cfg.chat_avatar }; renderSettings(); renderFacts(); applyTheme(); }
  };
  $$("[data-set]").forEach((el) => el.addEventListener("change", () => {
    let v = el.type === "checkbox" ? el.checked : el.value;
    if (el.type === "number" || el.dataset.set === "sync_every_min") v = Number(String(v).replace(",", "."));
    save({ [el.dataset.set]: v });
  }));
  $$("[data-seg]").forEach((seg) => seg.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (b) save({ [seg.dataset.seg]: b.value });
  }));
  $("#openData").onclick = () => call("open_data_dir");
  $("#openLog").onclick = () => call("open_log");
  $("#openHidden").onclick = () => call("open_hidden");
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);

  // аккаунт
  $("#openMyTg").onclick = () => call("open_url", "https://my.telegram.org/apps");
  $("#saveKeys").onclick = async () => {
    const r = await call("save_api", $("#apiId").value, $("#apiHash").value);
    if (r) { S.cfg = r.cfg; $("#apiHash").value = ""; renderAccount(); toast(T("Ключи сохранены. Теперь войди по QR-коду."), "ok"); }
  };
  $("#qrStart").onclick = startQR;
  $("#pwBtn").onclick = async () => {
    const r = await call("sign_in_password", $("#pw").value);
    if (r) { $("#pw").value = ""; $("#pwBox").hidden = true; }
  };
  $("#pw").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#pwBtn").click(); });
  $("#codeBtn").onclick = async () => {
    $("#codeBtn").disabled = true; $("#codeBtn").textContent = T("Отправляю…");
    const r = await call("send_code", $("#phone").value);
    $("#codeBtn").disabled = false; $("#codeBtn").textContent = r ? T("Ещё раз") : T("Получить код");
    if (r) { $("#code").disabled = false; $("#codeSignIn").disabled = false; $("#code").focus(); toast(T("Код отправлен {where}", { where: r.where })); }
  };
  $("#codeSignIn").onclick = async () => {
    const r = await call("sign_in", $("#code").value);
    if (r && r.result === "password") { $("#pwBox").hidden = false; $("#pw").focus(); }
  };
  $("#code").addEventListener("keydown", (e) => { if (e.key === "Enter") $("#codeSignIn").click(); });
  $("#logoutBtn").onclick = async () => {
    if (!confirm(T("Выйти из аккаунта Telegram на этом компьютере?"))) return;
    const r = await call("logout");
    if (r) { S.auth = null; S.cfg = r.cfg; S.chats = []; renderAll(); go("account"); }
  };

  // «через N мин» и «N минут назад» обновляются сами
  setInterval(() => { renderFacts(); renderPulse(); }, 30e3);
}

async function start() {
  const st = await call("state");
  if (!st) return;
  window.I18N.setLang(st.cfg.ui_lang);
  translateDOM();
  bind();
  Object.assign(S, { cfg: st.cfg, auth: st.auth, auth_checked: st.auth_checked, stats: st.stats, preview: st.preview, busy: st.stats.busy });
  $("#version").textContent = `TG Sync ${st.version}`;
  S.logs = (st.log || []).slice();
  if (st.busy_chat) S.status[st.busy_chat] = { live: T("Синхронизирую…"), tprog: null };
  renderJournal(); renderStatus();
  renderAll();
  go(st.auth_checked && !st.auth ? "account" : "chat");
}

window.tgsync.on((evt, data) => app.on(evt, data));
start();
