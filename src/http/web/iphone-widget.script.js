// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: orange; icon-glyph: bell;

const KEYCHAIN = "impex.reminders.widget.v1";
const pairingPattern = /^(https:\/\/(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::[0-9]{1,5})?)#(impex_widget_[A-Za-z0-9_-]{43})$/i;
// Bundled from the IMPEX web icon so the mark is available offline.
const LOGO_PNG = [
  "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",
].join("");
const palette = {
  bg: new Color("#151515"), warm: new Color("#ffab78"),
  text: new Color("#f3f1ef"), dim: new Color("#b5b0ac"),
};

async function fetchReminders(pairing) {
  const [, origin, key] = pairing;
  const request = new Request(origin + "/v1/widget/reminders");
  request.headers = { Authorization: `Bearer ${key}` };
  request.timeoutInterval = 10;
  request.onRedirect = () => null;
  try {
    const body = await request.loadJSON();
    if (request.response?.statusCode === 200 && Array.isArray(body?.reminders) && Number.isInteger(body.total)) return body;
  } catch { /* a connection failure gets the same offline state */ }
  if (request.response?.statusCode === 401) return { message: "Pair IMPEX again", rePair: true };
  return { message: "IMPEX unavailable" };
}

function label(parent, value, font, color, lines = 1) {
  const text = parent.addText(value);
  text.font = font;
  text.textColor = color;
  text.lineLimit = lines;
  return text;
}

function dueLabel(date, now, tomorrow, times, dates, compact) {
  if (date <= now) return "Due now";
  const time = times.string(date);
  if (date.toDateString() === now.toDateString()) return compact ? time : `Today · ${time}`;
  if (date.toDateString() === tomorrow.toDateString()) return compact ? `Tomorrow ${time}` : `Tomorrow · ${time}`;
  return `${dates.string(date)} · ${time}`;
}

function render(data, family, origin) {
  const small = family === "small";
  const large = family === "large" || family === "extraLarge";
  const limit = small ? 2 : large ? 7 : 3;
  const widget = new ListWidget();
  widget.backgroundColor = palette.bg;
  widget.setPadding(13, 14, 12, 14);
  widget.refreshAfterDate = new Date(Date.now() + 15 * 60_000);
  if (origin) widget.url = origin + (data.rePair ? "/iphone-widget" : "/?open=scheduled");

  const header = widget.addStack();
  header.centerAlignContent();
  label(header, "Reminders", Font.boldSystemFont(small ? 15 : 17), palette.text);
  header.addSpacer();
  const logo = Image.fromData(Data.fromBase64String(LOGO_PNG));
  if (logo) header.addImage(logo).imageSize = new Size(20, 20);
  widget.addSpacer(10);

  if (!data.reminders?.length) {
    label(widget, data.message || "No reminders", Font.mediumSystemFont(12), palette.dim, 2);
    widget.addSpacer();
    return widget;
  }

  const now = new Date();
  const tomorrow = new Date(now);
  tomorrow.setDate(now.getDate() + 1);
  const times = new DateFormatter();
  times.useShortTimeStyle();
  const dates = new DateFormatter();
  dates.dateFormat = "MMM d";

  for (const reminder of data.reminders.slice(0, limit)) {
    const date = new Date(reminder.due);
    const row = widget.addStack();
    if (small) row.layoutVertically();
    else row.centerAlignContent();
    label(row, reminder.text, Font.semiboldSystemFont(12), palette.text);
    if (small) row.addSpacer(2);
    else row.addSpacer();
    const dateText = reminder.sent ? `Sent ${times.string(date)}` : dueLabel(date, now, tomorrow, times, dates, small);
    const dueToday = !reminder.sent && (date <= now || date.toDateString() === now.toDateString());
    label(row, dateText, Font.mediumSystemFont(10), dueToday ? palette.warm : palette.dim);
    widget.addSpacer(large ? 10 : small ? 7 : 8);
  }
  widget.addSpacer();
  return widget;
}

async function promptPairing() {
  const alert = new Alert();
  alert.title = "Pair IMPEX Reminders";
  alert.message = "Paste the pairing code from Scheduled → iPhone widget in IMPEX.";
  alert.addSecureTextField("IMPEX pairing code", "");
  alert.addAction("Connect");
  alert.addCancelAction("Cancel");
  if (await alert.presentAlert() !== 0) return;
  const candidate = alert.textFieldValue(0).trim();
  const pairing = pairingPattern.exec(candidate);
  const data = pairing ? await fetchReminders(pairing) : { rePair: true };
  if (!data.reminders) {
    const error = new Alert();
    error.title = data.rePair ? "Couldn’t use that pairing code" : "Couldn’t reach IMPEX";
    error.message = data.rePair ? "Copy a fresh code from IMPEX and run this script again." : "Check your connection and run this script again.";
    error.addAction("OK");
    await error.presentAlert();
    return;
  }
  Keychain.set(KEYCHAIN, candidate);
  return { pairing, data };
}

const pairing = Keychain.contains(KEYCHAIN) ? pairingPattern.exec(Keychain.get(KEYCHAIN)) : null;
if (config.runsInWidget) {
  const data = pairing ? await fetchReminders(pairing) : { message: "Run IMPEX Reminders to pair" };
  Script.setWidget(render(data, config.widgetFamily, pairing?.[1]));
} else if (!pairing) {
  const connected = await promptPairing();
  if (connected) await render(connected.data, "medium", connected.pairing[1]).presentMedium();
} else {
  const menu = new Alert();
  menu.title = "IMPEX Reminders";
  menu.addAction("Preview widget");
  menu.addAction("Change pairing code");
  menu.addCancelAction("Cancel");
  const choice = await menu.presentAlert();
  if (choice === 0) await render(await fetchReminders(pairing), "medium", pairing[1]).presentMedium();
  if (choice === 1) {
    const connected = await promptPairing();
    if (connected) await render(connected.data, "medium", connected.pairing[1]).presentMedium();
  }
}
Script.complete();
