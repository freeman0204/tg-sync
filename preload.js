"use strict";
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("tgsync", {
  call: (method, args) => ipcRenderer.invoke("api", method, args),
  on: (cb) => ipcRenderer.on("evt", (_e, evt, data) => cb(evt, data)),
});
