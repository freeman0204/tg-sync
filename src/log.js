"use strict";
// Журнал: файл userData/tg-sync.log (до ~200 КБ) + трансляция строк в окно.
const fs = require("fs");
const path = require("path");

const MAX = 200 * 1024;
const listeners = new Set();
const recent = [];
let filePath = null;

function setDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
  filePath = path.join(dir, "tg-sync.log");
}
const pad = (n) => String(n).padStart(2, "0");
function stamp(d = new Date()) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function write(level, msg) {
  const now = new Date();
  const line = `${stamp(now)}  ${msg}`;
  const item = { line, level };
  recent.push(item);
  if (recent.length > 300) recent.shift();
  for (const fn of listeners) { try { fn(item); } catch {} }
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).size > MAX) {
      const tail = fs.readFileSync(filePath, "utf8").slice(-MAX / 2);
      fs.writeFileSync(filePath, tail);
    }
    fs.appendFileSync(filePath, `${now.toISOString().slice(0, 10)} ${line}  [${level}]\n`);
  } catch {}
}

module.exports = {
  setDir,
  get file() { return filePath; },
  recent: () => recent.slice(-150),
  onLine: (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
  info: (m) => write("info", m),
  warn: (m) => write("warning", m),
  error: (m) => write("error", m),
};
