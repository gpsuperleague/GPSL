/* GPSL service worker — Web Push for chat mentions */
/* eslint-disable no-restricted-globals */

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(Promise.resolve());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  let data = { title: "GPSL", body: "", url: "chat.html?mentions=1", tag: "gpsl" };
  try {
    if (event.data) {
      const parsed = event.data.json();
      data = { ...data, ...parsed };
    }
  } catch {
    try {
      const text = event.data?.text?.() || "";
      if (text) data.body = text;
    } catch {
      /* ignore */
    }
  }

  const title = String(data.title || "GPSL");
  const options = {
    body: String(data.body || "Open Chat"),
    icon: "images/League/Logos/GPSL_icon.png",
    badge: "images/League/Logos/GPSL_icon.png",
    tag: String(data.tag || "gpsl"),
    renotify: true,
    data: { url: String(data.url || "chat.html?mentions=1") },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification?.data?.url || "chat.html?mentions=1";
  const base = self.registration.scope || "/";
  let target;
  try {
    target = new URL(raw, base).href;
  } catch {
    target = base + String(raw).replace(/^\//, "");
  }

  event.waitUntil(
    (async () => {
      const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      for (const client of all) {
        if ("focus" in client) {
          try {
            await client.focus();
            if ("navigate" in client) {
              await client.navigate(target);
            }
            return;
          } catch {
            /* try next */
          }
        }
      }
      if (self.clients.openWindow) {
        await self.clients.openWindow(target);
      }
    })()
  );
});
