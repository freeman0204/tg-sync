"use strict";
// Оригиналы скрытого: только на этом компьютере, в папке программы (не в папке для Claude).
const fs = require("fs");
const path = require("path");
const store = require("./store");
const { redactLang, TEXT_EXT } = require("./redact");
const log = require("./log");
const { t } = require("../ui/i18n");
const fmt = require("./mdformat");

const vaultFile = () => store.file("hidden.md");
const filesDir = () => store.file("hidden-files");

function add(source, original, found) {
  const p = vaultFile();
  if (!fs.existsSync(p)) {
    fs.writeFileSync(p, t("# Скрытое из переписки\n\nТолько на этом компьютере. В папку для Claude это не попадает.\n\n"), "utf8");
  }
  fs.appendFileSync(p, `### ${source} — ${found.join(", ")}\n${original}\n\n`, "utf8");
}

// Текст сообщения/расшифровки: вернёт безопасную версию, оригинал положит в хранилище.
function clean(text, source, cfg) {
  if (!text || cfg.hide_secrets === false) return text;
  const r = redactLang(text, cfg.md_lang);
  if (!r.found.length) return text;
  add(source, text, r.found);
  log.info(t("🔒 Скрыл в {where}: {list}", { where: source, list: r.found.join(", ") }));
  return r.text;
}

// Текстовый файл (.txt, .env…): безопасная копия остаётся в папке, оригинал уходит в хранилище.
function cleanFile(file, source, cfg) {
  if (cfg.hide_secrets === false || !TEXT_EXT.test(file)) return null;
  let st; try { st = fs.statSync(file); } catch { return null; }
  if (st.size > 2 * 1048576) return null;
  const text = fs.readFileSync(file, "utf8");
  const r = redactLang(text, cfg.md_lang);
  if (!r.found.length) return null;
  fs.mkdirSync(filesDir(), { recursive: true });
  fs.copyFileSync(file, path.join(filesDir(), path.basename(file)));
  fs.writeFileSync(file, r.text, "utf8");
  add(source + ` (${t("файл")} ${path.basename(file)})`, `(${t("оригинал файла")}: ${path.join(filesDir(), path.basename(file))})`, r.found);
  log.info(t("🔒 Скрыл в файле {file}: {list}", { file: path.basename(file), list: r.found.join(", ") }));
  return r.found;
}

// Перепроверка того, что уже лежит в папке для Claude (после обновления или включения настройки).
const SCRUB_VERSION = 1;
function scrubFolder(cfg) {
  const root = cfg.output_dir;
  const md = path.join(root, "chat.md");
  let hits = 0;
  if (fs.existsSync(md)) {
    const lines = fs.readFileSync(md, "utf8").split("\n");
    cfg = { ...cfg, md_lang: fmt.mdLang(lines[0] + "\n") || "ru" };
    const out = [];
    let header = "chat.md";
    let run = [];
    const special = (l) => fmt.SPECIAL.test(l);
    const flush = () => {
      if (!run.length) return;
      const text = run.join("\n");
      const safe = clean(text, header, cfg);
      if (safe !== text) hits++;
      out.push(...safe.split("\n"));
      run = [];
    };
    for (const l of lines) {
      if (l.startsWith("> ")) {
        flush();
        const safe = clean(l.slice(2), `${header} (${t("расшифровка")})`, cfg);
        if (safe !== l.slice(2)) hits++;
        out.push("> " + safe);
      } else if (special(l) || l === "") {
        flush();
        if (l.startsWith("### #")) header = l.replace(/^### /, "");
        out.push(l);
      } else run.push(l);
    }
    flush();
    if (hits) {
      const tmp = md + ".tmp";
      fs.writeFileSync(tmp, out.join("\n"), "utf8");
      fs.renameSync(tmp, md);
    }
  }
  const mediaDir = path.join(root, "media");
  if (fs.existsSync(mediaDir)) {
    for (const f of fs.readdirSync(mediaDir)) {
      const p = path.join(mediaDir, f);
      if (f.endsWith(".transcript.txt")) {
        const t = fs.readFileSync(p, "utf8");
        const safe = clean(t, f, cfg);
        if (safe !== t) { fs.writeFileSync(p, safe, "utf8"); hits++; }
      } else if (TEXT_EXT.test(f)) {
        if (cleanFile(p, f, cfg)) hits++;
      }
    }
  }
  return hits;
}

module.exports = { clean, cleanFile, scrubFolder, vaultFile, SCRUB_VERSION };
