"use client";

import { useEffect } from "react";

export function SwRegister() {
  useEffect(() => {
    if (typeof window === "undefined" || !("serviceWorker" in navigator)) return;
    const notificationsGranted =
      "Notification" in window && Notification.permission === "granted";
    if (process.env.NODE_ENV !== "production" && !notificationsGranted) return;
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  }, []);

  return null;
}
