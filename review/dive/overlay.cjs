// A see-through window over the whole screen, as recorders, game bars and assistants have one. What the picture shows behind it is the point.
const { app, BrowserWindow, screen } = require("electron");
app.disableHardwareAcceleration();
app.whenReady().then(() => {
  const w = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, transparent: true, frame: false, alwaysOnTop: true, skipTaskbar: true, show: false, hasShadow: false, resizable: false, title: "overlay" });
  if (process.argv.includes("through")) w.setIgnoreMouseEvents(true);
  void w.loadURL("data:text/html,<title>overlay</title><body style='background:transparent;margin:0'><div style='position:fixed;left:20px;top:20px;background:%23333;color:%23fff;padding:12px;font:14px sans-serif'>recording</div>");
  w.webContents.once("did-finish-load", () => { w.showInactive(); setTimeout(() => console.log("up"), 900); });
});
