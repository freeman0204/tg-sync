"use strict";
// Кадры из видео (ffmpeg) и расшифровка речи (whisper.cpp), всё локально.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const log = require("./log");
const { t } = require("../ui/i18n");

let RES = null; // папка с ffmpeg.exe и whisper.node в установленной программе
function init(resourcesDir) { RES = resourcesDir; }

function ffmpegPath() {
  if (process.platform === "win32" && RES) {
    const p = path.join(RES, "bin", "ffmpeg.exe");
    if (fs.existsSync(p)) return p;
  }
  return "ffmpeg";
}

function run(args, { maxBuffer = 512 * 1024 * 1024, timeoutMs = 10 * 60e3 } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath(), args, { windowsHide: true });
    const out = []; let size = 0; let err = "";
    p.stdout.on("data", (d) => { size += d.length; if (size <= maxBuffer) out.push(d); });
    p.stderr.on("data", (d) => { err = (err + d).slice(-2000); });
    const timer = setTimeout(() => { p.kill(); reject(new Error(t("ffmpeg: слишком долго"))); }, timeoutMs);
    p.on("error", (e) => { clearTimeout(timer); reject(e); });
    p.on("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(Buffer.concat(out));
      else reject(new Error(err.trim().split("\n").pop() || `ffmpeg code ${code}`));
    });
  });
}

const fmtTs = (sec) => { sec = Math.floor(sec || 0); return `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`; };

async function extractFrames(video, duration, cfg) {
  let interval = Math.max(0.5, Number(cfg.frame_interval_sec) || 2);
  if (duration && duration / interval > cfg.max_frames) interval = duration / cfg.max_frames;
  const outDir = path.join(path.dirname(video), path.parse(video).name + "_frames");
  if (fs.existsSync(outDir) && fs.readdirSync(outDir).some((f) => f.endsWith(".jpg"))) return { dir: outDir, interval };
  fs.mkdirSync(outDir, { recursive: true });
  try {
    await run(["-hide_banner", "-loglevel", "error", "-y", "-i", video,
      "-vf", `fps=1/${interval.toFixed(3)},scale='min(1280,iw)':-2`, "-q:v", "4",
      path.join(outDir, "frame_%03d.jpg")]);
  } catch (e) {
    log.warn(t("Не удалось вытащить кадры из {file}: {err}", { file: path.basename(video), err: e.message }));
    return null;
  }
  return { dir: outDir, interval };
}

// ---------- whisper ----------
const MODEL_SIZES = { base: 148, small: 488, medium: 1530 }; // МБ, для прогресса
let modelsDir = null;
let onModelProgress = () => {};
function setModelsDir(d) { modelsDir = d; fs.mkdirSync(d, { recursive: true }); }
function setModelProgress(fn) { onModelProgress = fn; }

async function ensureModel(name) {
  const target = path.join(modelsDir, `ggml-${name}.bin`);
  if (fs.existsSync(target)) return target;
  const url = `https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-${name}.bin`;
  log.info(t("Скачиваю модель распознавания речи «{name}» (~{mb} МБ), это один раз…", { name, mb: MODEL_SIZES[name] || "?" }));
  const { net } = require("electron");
  // ограничения по времени: 40 с на ответ сервера, 60 с без новых данных — обрыв
  const ac = new AbortController();
  let stall = setTimeout(() => ac.abort(), 40000);
  let res;
  try { res = await net.fetch(url, { signal: ac.signal }); }
  catch { clearTimeout(stall); throw new Error(t("модель не скачалась — нет связи с huggingface.co")); }
  if (!res.ok) { clearTimeout(stall); throw new Error(t("модель не скачалась (HTTP {code})", { code: res.status })); }
  const total = Number(res.headers.get("content-length")) || (MODEL_SIZES[name] || 0) * 1048576;
  const part = target + ".part";
  const fh = fs.openSync(part, "w");
  let got = 0, lastPct = -1;
  try {
    const reader = res.body.getReader();
    for (;;) {
      clearTimeout(stall);
      stall = setTimeout(() => ac.abort(), 60000);
      let chunk;
      try { chunk = await reader.read(); }
      catch { throw new Error(t("загрузка модели оборвалась — продолжу при следующем голосовом")); }
      const { done, value } = chunk;
      if (done) break;
      fs.writeSync(fh, value);
      got += value.length;
      const pct = total ? Math.min(99, Math.floor((got / total) * 100)) : 0;
      if (pct !== lastPct) { lastPct = pct; onModelProgress({ name, pct }); }
    }
  } catch (e) {
    fs.closeSync(fh); fs.rmSync(part, { force: true });
    throw e;
  } finally { clearTimeout(stall); }
  try { fs.closeSync(fh); } catch {}
  if (got < 1e6 || (total && got < total * 0.98)) { fs.rmSync(part, { force: true }); throw new Error(t("модель скачалась не полностью")); }
  fs.renameSync(part, target);
  onModelProgress({ name, pct: 100 });
  log.info(t("Модель «{name}» готова", { name }));
  return target;
}

// ---------- расшифровка в отдельном процессе ----------
let gpuBroken = false;          // видеокарта не подошла — до перезапуска/переключения настройки работаем на процессоре
let onGpuBroken = () => {};
let onTranscribeProgress = () => {};
function setGpuBrokenHandler(fn) { onGpuBroken = fn; }
function resetGpu() { gpuBroken = false; }
function setTranscribeProgress(fn) { onTranscribeProgress = fn; }

function addonPath(gpu) {
  if (process.env.TGSYNC_TEST_ADDON) return process.env.TGSYNC_TEST_ADDON + (gpu ? "-gpu.js" : "-cpu.js"); // только для тестов
  if (process.platform === "win32" && RES) return path.join(RES, "bin", gpu ? "whisper-vulkan.node" : "whisper.node");
  return require.resolve(`@fugood/node-whisper-${process.platform}-${process.arch}${gpu ? "-vulkan" : ""}`);
}

// сколько ядер отдавать расшифровке
function threadsFor(power) {
  const n = os.cpus().length || 4;
  if (power === "eco") return Math.max(2, Math.floor(n / 4));
  if (power === "normal") return Math.max(2, Math.floor(n / 2));
  return Math.max(2, n); // max
}

let worker = null, idleTimer = null, seq = 0;
const pending = new Map();
class WorkerCrash extends Error {}

function getWorker() {
  if (worker) return worker;
  const { utilityProcess } = require("electron");
  // в установленной программе скрипт лежит распакованным рядом с app.asar (asarUnpack)
  let script = path.join(__dirname, "whisper-worker.js");
  const unpacked = script.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
  if (unpacked !== script && fs.existsSync(unpacked)) script = unpacked;
  worker = utilityProcess.fork(script, [], { serviceName: "TG Sync Whisper", stdio: "ignore" });
  const w = worker;
  w.on("message", (m) => {
    const job = pending.get(m && m.id);
    if (!job) return;
    if (m.type === "progress") job.onProgress(m.pct);
    else if (m.type === "done") { pending.delete(m.id); job.resolve(m.segments); }
    else if (m.type === "error") { pending.delete(m.id); job.reject(new Error(m.error)); }
  });
  w.on("exit", (code) => {
    if (worker === w) worker = null;
    // отменяем только задания этого процесса, а не те, что уже отданы новому
    for (const [id, job] of pending) {
      if (job.worker !== w) continue;
      pending.delete(id);
      job.reject(new WorkerCrash(t("процесс распознавания завершился (код {code})", { code })));
    }
  });
  return w;
}
function stopWorkerSoon() {
  clearTimeout(idleTimer);
  // через 2 минуты без работы выгружаем модель из памяти
  idleTimer = setTimeout(() => { if (worker && !pending.size) { try { worker.kill(); } catch {} worker = null; } }, 120e3);
}
function killWorker() { clearTimeout(idleTimer); if (worker) { try { worker.kill(); } catch {} worker = null; } }

function runJob(job, onProgress) {
  clearTimeout(idleTimer);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    const w = getWorker();
    pending.set(id, { resolve, reject, onProgress, worker: w });
    w.postMessage({ type: "transcribe", id, ...job });
  }).finally(stopWorkerSoon);
}

let queue = Promise.resolve(); // по одной расшифровке за раз
async function transcribe(file, cfg, source) {
  if (!cfg.transcribe) return null;
  const cache = file + ".transcript.txt";
  if (fs.existsSync(cache)) return fs.readFileSync(cache, "utf8") || null;
  const job = queue.then(() => doTranscribe(file, cfg, cache, source || path.basename(file)));
  queue = job.catch(() => {});
  return job;
}

async function doTranscribe(file, cfg, cache, source) {
  const name = path.basename(file).replace(/^\d{4}-\d\d-\d\d_\d{4}_\d+_/, "");
  let pcm;
  try {
    pcm = await run(["-hide_banner", "-loglevel", "error", "-i", file, "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "pipe:1"]);
  } catch (e) {
    log.warn(t("Нет звука в {file}: {err}", { file: path.basename(file), err: e.message }));
    fs.writeFileSync(cache, "");
    return null;
  }
  if (!pcm.length) { fs.writeFileSync(cache, ""); return null; }
  const secs = pcm.length / 32000;
  const tmp = path.join(modelsDir, `job-${process.pid}-${Date.now()}.pcm`);
  try {
    const model = await ensureModel(cfg.whisper_model || "small");
    fs.writeFileSync(tmp, pcm);
    const base = { model, pcm: tmp, language: cfg.language || "auto", threads: threadsFor(cfg.whisper_power) };
    let gpu = cfg.use_gpu !== false && !gpuBroken;
    const progress = (pct) => onTranscribeProgress({ name, pct, gpu, secs, chat_id: cfg.chat_id });
    log.info(t("Расшифровываю {name} ({dur})", { name, dur: fmtTs(secs) }) + (gpu ? t(" на видеокарте") : "") + "…");
    progress(0);
    const t0 = Date.now();
    let segments;
    try {
      segments = await runJob({ ...base, addon: addonPath(gpu), gpu }, progress);
    } catch (e) {
      if (!gpu) throw e;
      // видеокарта не завелась (нет Vulkan, драйвер, нехватка памяти) — молча переходим на процессор
      gpuBroken = true;
      onGpuBroken(e.message);
      log.warn(t("Видеокарта для расшифровки не подошла ({err}) — дальше расшифровываю на процессоре", { err: e.message }));
      killWorker();
      gpu = false;
      try {
        segments = await runJob({ ...base, addon: addonPath(false), gpu: false }, (pct) => onTranscribeProgress({ name, pct, gpu: false, secs, chat_id: cfg.chat_id }));
      } catch (e2) {
        // и на процессоре модель не загрузилась — файл модели повреждён: удаляем, в следующий раз скачается заново
        if (/initialize|load|model/i.test(e2.message)) {
          killWorker();
          fs.rmSync(model, { force: true });
          gpuBroken = false;
          log.warn(t("Файл модели распознавания повреждён — удалил, скачаю заново при следующем голосовом"));
        }
        throw e2;
      }
    }
    onTranscribeProgress({ name, pct: 100, gpu, secs, done: true, chat_id: cfg.chat_id });
    const took = (Date.now() - t0) / 1000;
    log.info(t("Расшифровал {name} за {s} с ({how})", { name, s: took.toFixed(0), how: gpu ? t("видеокарта") : t("процессор, {n} потоков", { n: base.threads }) }));
    const raw = (segments || [])
      .map((s) => ({ t: s.t0 / 100, text: String(s.text || "").trim() }))
      .filter((s) => s.text)
      .map((s) => `[${fmtTs(s.t)}] ${s.text}`).join("\n");
    // голосом тоже диктуют пароли — скрываем до того, как текст попадёт в папку для Claude
    const text = require("./vault").clean(raw, source, cfg);
    fs.writeFileSync(cache, text);
    return text || null;
  } catch (e) {
    onTranscribeProgress({ name, pct: 0, error: true, done: true, chat_id: cfg.chat_id });
    log.warn(t("Не удалось расшифровать {name}: {err}", { name, err: e.message }));
    return null;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

module.exports = { init, ffmpegPath, extractFrames, transcribe, setModelsDir, setModelProgress, setTranscribeProgress,
  setGpuBrokenHandler, resetGpu, killWorker, threadsFor, fmtTs, run, ensureModel };
