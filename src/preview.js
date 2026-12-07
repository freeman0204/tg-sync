"use strict";
// Данные для «зеркала» chat.md, миниатюры и статистика файлов.
const fs = require("fs");
const path = require("path");
const { nativeImage } = require("electron");
const { ME } = require("./mdformat");

const HDR = /^### #(\d+) · (\d\d\.\d\d\.\d{4}) (\d\d:\d\d) · (.+)$/;
const PATH = /`([^`]+)`/;
const thumbCache = new Map();

function thumbUri(p, width = 360) {
  let st;
  try { st = fs.statSync(p); } catch { return null; }
  const key = `${p}|${st.mtimeMs}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  let uri = null;
  try {
    let img = nativeImage.createFromPath(p);
    if (!img.isEmpty()) {
      const { width: w } = img.getSize();
      if (w > width) img = img.resize({ width, quality: "good" });
      uri = "data:image/jpeg;base64," + img.toJPEG(78).toString("base64");
    }
  } catch {}
  thumbCache.set(key, uri);
  return uri;
}

function avatarUri(file) {
  try { return "data:image/jpeg;base64," + fs.readFileSync(file).toString("base64"); } catch { return null; }
}

function readPreview(cfg, limit = 14) {
  const root = cfg.output_dir;
  const md = path.join(root, "chat.md");
  if (!fs.existsSync(md)) return [];
  const blocks = [];
  let cur = null;
  for (const line of fs.readFileSync(md, "utf8").split(/\r?\n/)) {
    const m = HDR.exec(line);
    if (m) {
      cur = { id: Number(m[1]), date: m[2], time: m[3], author: m[4], out: ME.has(m[4]), lines: [] };
      blocks.push(cur);
    } else if (cur) cur.lines.push(line);
  }
  return blocks.slice(-limit).map((b) => {
    const text = []; const mediaList = []; let reply = null; let fwd = false; let edited = false; let last = null;
    for (const ln of b.lines) {
      if (/^↪ (?:ответ на|reply to) #/.test(ln)) reply = ln.split("#")[1];
      else if (ln === "_(пересланное)_" || ln === "_(forwarded)_") fwd = true;
      else if (/^_\((?:изменено|edited) .*\)_$/.test(ln)) edited = true;
      else if (ln.startsWith("📎 ")) {
        const body = ln.slice(2).trim();
        const label = body.includes("`") ? body.slice(0, body.indexOf("`")).replace(/[:\s]+$/, "") : body;
        const pm = PATH.exec(ln);
        last = { label, path: pm ? pm[1] : null, thumb: null, frames: 0, transcript: [] };
        if (pm && /^(Фото|Photo)/.test(label)) last.thumb = thumbUri(path.join(root, pm[1]));
        mediaList.push(last);
      } else if (/^🖼 (?:Кадры|Frames):/.test(ln) && last) {
        const pm = PATH.exec(ln);
        const cnt = /\((\d+)(?: шт|,)/.exec(ln);
        last.frames = cnt ? Number(cnt[1]) : 0;
        if (pm) {
          try {
            const dir = path.join(root, pm[1]);
            const frames = fs.readdirSync(dir).filter((f) => f.endsWith(".jpg")).sort();
            if (frames.length) last.thumb = thumbUri(path.join(dir, frames[Math.min(frames.length - 1, Math.floor(frames.length / 3))]));
          } catch {}
        }
      } else if (ln.startsWith("> ") && last) last.transcript.push(ln.slice(2).replace(/^\[\d\d:\d\d\]\s*/, ""));
      else if (ln.startsWith("🗣")) continue;
      else if (ln.trim() || text.length) text.push(ln);
    }
    for (const it of mediaList) {
      const t = it.transcript.join(" ");
      it.transcript = t.length > 220 ? t.slice(0, 220) + "…" : t;
    }
    const { lines, ...rest } = b;
    return { ...rest, text: text.join("\n").trim(), media: mediaList, reply, fwd, edited };
  });
}

function mediaStats(cfg) {
  const d = path.join(cfg.output_dir, "media");
  let files = [];
  try { files = fs.readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile() && !e.name.endsWith(".transcript.txt") && !e.name.endsWith(".part")); } catch {}
  const videos = files.filter((e) => /\.(mp4|mov|webm|mkv|avi)$/i.test(e.name)).length;
  return { files: files.length, videos };
}

module.exports = { readPreview, mediaStats, thumbUri, avatarUri };
