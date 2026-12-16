// FitLog service worker: shows reminders and opens the app when one is tapped.
function safePath(value) {
  if (typeof value !== "string") return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return "/";
  return value;
}

self.addEventListener("push", (event) => {
  if (!event.data) return;
  let data;
  try {
    data = event.data.json();
  } catch {
    return;
  }
  const url = safePath(data.url);
  event.waitUntil(
    self.registration.showNotification(data.title || "FitLog", {
      body: data.body || "",
      icon: "/icon",
      badge: "/icon",
      data: { url },
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const parsed = new URL(safePath(event.notification.data?.url), self.location.origin);
  const url = parsed.origin === self.location.origin ? parsed.href : self.location.origin + "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((w) => w.url.startsWith(self.location.origin));
      if (open) {
        open.navigate(url);
        return open.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
