"use strict";
// Проверка перед зеркалированием: новые сообщения сначала ждут в папке программы (не в папке для Claude).
// Пользователь их одобряет (можно поправить текст) или пропускает; только одобренное попадает в chat.md,
// а вложения переезжают в media/ папки для Claude.
const fs = require("fs");
const path = require("path");
const store = require("./store");
const log = require("./log");
const { t } = require("../ui/i18n");

const root = (chatId) => store.file(path.join("review", String(chatId)));
const listFile = (chatId) => path.join(root(chatId), "pending.json");
const stagingRoot = (chatId) => { const r = root(chatId); fs.mkdirSync(path.join(r, "media"), { recursive: true }); return r; };
// файлы одного сообщения: «<дата>_<время>_<номер>_…» (сам файл, .transcript.txt, папка _frames)
const ofMsg = (id) => new RegExp(`^\\d{4}-\\d\\d-\\d\\d_\\d{4}_${id}_`);

function load(chatId) {
  try { const v = JSON.parse(fs.readFileSync(listFile(chatId), "utf8")); return Array.isArray(v) ? v : []; } catch { return []; }
}
function save(chatId, list) {
  fs.mkdirSync(root(chatId), { recursive: true });
  const p = listFile(chatId), tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(list, null, 1), "utf8");
  fs.renameSync(tmp, p);
}
const count = (chatId) => load(chatId).length;

// block — готовый кусок chat.md: «### #id · дата · автор\n…текст…\n\n»
function add(chatId, msgId, block) {
  const list = load(chatId);
  const nl = block.indexOf("\n");
  const item = { id: msgId, head: block.slice(0, nl), body: block.slice(nl + 1).replace(/\s+$/, "") };
  const i = list.findIndex((x) => x.id === msgId);
  if (i >= 0) list[i] = item; else list.push(item); // изменённое сообщение заменяет своё же в очереди
  save(chatId, list);
}

// chat.md собирается заново — старая очередь больше не нужна
function clear(chatId) { fs.rmSync(root(chatId), { recursive: true, force: true }); }

function move(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  try { fs.renameSync(src, dst); }
  catch { fs.cpSync(src, dst, { recursive: true }); fs.rmSync(src, { recursive: true, force: true }); } // другой диск
}

function files(chatId, id) {
  const dir = path.join(root(chatId), "media");
  try { return fs.readdirSync(dir).filter((n) => ofMsg(id).test(n)); } catch { return []; }
}

// одобрить: дописать в chat.md (с правками), перенести вложения, на которые текст всё ещё ссылается
function approve(cfg, ids, edits = {}) {
  const want = new Set(ids.map(Number));
  const list = load(cfg.chat_id);
  const take = list.filter((x) => want.has(x.id)).sort((a, b) => a.id - b.id);
  if (!take.length) return 0;
  const md = path.join(cfg.output_dir, "chat.md");
  const outMedia = path.join(cfg.output_dir, "media");
  const stMedia = path.join(root(cfg.chat_id), "media");
  let out = "";
  for (const it of take) {
    const body = String(edits[it.id] ?? it.body).replace(/\s+$/, "");
    const block = `${it.head}\n${body}`.replace(/\s+$/, "") + "\n\n";
    const names = files(cfg.chat_id, it.id);
    const kept = new Set(names.filter((n) => !n.endsWith(".transcript.txt") && block.includes(`media/${n}`)));
    for (const n of names) {
      const keep = kept.has(n) || (n.endsWith(".transcript.txt") && kept.has(n.slice(0, -".transcript.txt".length)));
      if (keep) { fs.mkdirSync(outMedia, { recursive: true }); move(path.join(stMedia, n), path.join(outMedia, n)); }
      else fs.rmSync(path.join(stMedia, n), { recursive: true, force: true });
    }
    out += block;
  }
  // изменённые сообщения, которые уже есть в chat.md, заменяются на месте; новые дописываются в конец
  const { replaceBlock } = require("./tg");
  let tail = "";
  for (const blk of out.split(/(?=^### #)/m)) {
    const id = (/^### #(\d+) · /.exec(blk) || [])[1];
    if (!(id && replaceBlock(md, id, blk))) tail += blk;
  }
  if (tail) fs.appendFileSync(md, tail, "utf8");
  const st = store.loadState(cfg.chat_id);
  store.saveState(cfg.chat_id, { ...st, count: (st.count || 0) + take.length, last_sync: new Date().toISOString() });
  save(cfg.chat_id, list.filter((x) => !want.has(x.id)));
  log.info(t("«{name}»: добавил в chat.md после проверки: {n}", { name: cfg.chat_name, n: take.length }));
  return take.length;
}

// пропустить: в chat.md не попадёт, скачанные вложения удаляются
function skip(cfg, ids) {
  const want = new Set(ids.map(Number));
  const list = load(cfg.chat_id);
  for (const it of list) if (want.has(it.id)) {
    for (const n of files(cfg.chat_id, it.id)) fs.rmSync(path.join(root(cfg.chat_id), "media", n), { recursive: true, force: true });
  }
  const left = list.filter((x) => !want.has(x.id));
  save(cfg.chat_id, left);
  log.info(t("«{name}»: пропустил при проверке: {n}", { name: cfg.chat_name, n: list.length - left.length }));
  return list.length - left.length;
}

module.exports = { load, count, add, clear, approve, skip, stagingRoot };
