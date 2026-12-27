// The only door between the page of a call and the desktop app (ADR-0457): sound and the state of the line out, Dive's voice and words in.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("impexCall", {
  send: (message) => ipcRenderer.send("dive-call", message),
  on: (hear) => { ipcRenderer.on("dive-call", (_e, message) => hear(message)); },
});
