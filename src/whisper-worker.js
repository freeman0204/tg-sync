"use strict";
// Отдельный процесс для расшифровки речи (Electron utilityProcess).
// Если видеокарта или модель уронят процесс — главная программа останется жива и повторит на процессоре.
const fs = require("fs");

let ctx = null;
let ctxKey = "";
const post = (m) => process.parentPort.postMessage(m);

process.parentPort.on("message", async (e) => {
  const job = e.data;
  if (!job || job.type !== "transcribe") return;
  try {
    const key = `${job.addon}|${job.model}|${job.gpu}`;
    if (!ctx || ctxKey !== key) {
      if (ctx) { try { await ctx.release(); } catch {} ctx = null; }
      const addon = require(job.addon);
      ctx = await new addon.WhisperContext({ filePath: job.model, useGpu: !!job.gpu });
      ctxKey = key;
      post({ type: "ready", id: job.id, gpu: !!job.gpu });
    }
    const pcm = fs.readFileSync(job.pcm);
    const ab = pcm.buffer.slice(pcm.byteOffset, pcm.byteOffset + pcm.byteLength);
    let last = -1;
    const { promise } = ctx.transcribeData(ab, {
      language: job.language || "auto",
      maxThreads: job.threads,
      temperature: 0,
      onProgress: (p) => {
        const pct = Math.max(0, Math.min(100, Math.round(p)));
        if (pct !== last) { last = pct; post({ type: "progress", id: job.id, pct }); }
      },
    });
    const res = await promise;
    post({ type: "done", id: job.id, segments: (res.segments || []).map((s) => ({ t0: s.t0, text: s.text })) });
  } catch (err) {
    post({ type: "error", id: job.id, error: String((err && err.message) || err) });
  }
});
