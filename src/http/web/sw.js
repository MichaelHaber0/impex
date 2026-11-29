// IMPEX's service worker: shows the notifications IMPEX pushes (PC browser and iPhone Home Screen app),
// and opens IMPEX when one is tapped.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("push", (e) => {
  let msg = { title: "IMPEX", body: "" };
  try { msg = { ...msg, ...e.data.json() }; } catch { if (e.data) msg.body = e.data.text(); }
  e.waitUntil(self.registration.showNotification(msg.title || "IMPEX", {
    body: msg.body,
    icon: "/icon-512.png?v=mascot-fit",
    badge: "/icon-512.png?v=mascot-fit",
    tag: "impex-" + Date.now(),
    data: { url: msg.id ? "/#read=" + msg.id : "/" },
  }));
});

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const url = (e.notification.data && e.notification.data.url) || "/";
    const open = wins.find((w) => new URL(w.url).origin === self.location.origin);
    if (open) { await open.focus(); open.postMessage({ read: url.split("read=")[1] }); return; }
    return self.clients.openWindow(url);
  })());
});
