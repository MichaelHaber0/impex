// The only bridge between the pet's page and its main process: a fixed list of messages each way.
"use strict";
const { contextBridge, ipcRenderer } = require("electron");

const OUT = new Set(["hit", "click", "menu", "drag-start", "drag-end", "ask", "answered", "bubble-closed", "open-chat"]);
const IN = new Set(["state", "look", "bubble", "answer"]);

contextBridge.exposeInMainWorld("pet", {
  send: (channel, data) => { if (OUT.has(channel)) ipcRenderer.send(channel, data); },
  on: (channel, fn) => { if (IN.has(channel)) ipcRenderer.on(channel, (_e, data) => fn(data)); },
});
