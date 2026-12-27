// The only door between the Dive pages and the desktop app (ADR-0393).
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("dive", {
  send: (message) => ipcRenderer.send("dive", message),
  on: (hear) => { ipcRenderer.on("dive", (_e, message) => hear(message)); },
});
