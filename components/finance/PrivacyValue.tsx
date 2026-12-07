"use client";

import { useSyncExternalStore } from "react";
import { formatEur } from "@/lib/finance-catalog";
import { cn } from "@/lib/utils";

const PRIVACY_KEY = "pos:finance-privacy";
const PRIVACY_EVENT = "pos:finance-privacy-change";

function subscribePrivacy(cb: () => void) {
  window.addEventListener("storage", cb);
  window.addEventListener(PRIVACY_EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(PRIVACY_EVENT, cb);
  };
}

function getPrivacySnapshot(): boolean {
  try {
    return localStorage.getItem(PRIVACY_KEY) === "1";
  } catch {
    return false;
  }
}

export function usePrivacyMode(): [boolean, () => void] {
  const hidden = useSyncExternalStore(subscribePrivacy, getPrivacySnapshot, () => false);

  function toggle() {
    const next = !hidden;
    try {
      localStorage.setItem(PRIVACY_KEY, next ? "1" : "0");
      window.dispatchEvent(new Event(PRIVACY_EVENT));
    } catch {
      // ignore storage errors
    }
  }

  return [hidden, toggle];
}

export function Money({
  value,
  hidden,
  signed = false,
  className,
}: {
  value: number;
  hidden: boolean;
  signed?: boolean;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "font-mono tabular-nums transition-[filter] duration-150",
        hidden && "blur-[6px] select-none",
        className,
      )}
      aria-label={hidden ? "Importe oculto por modo privacidad" : undefined}
    >
      {hidden ? "••••,•• €" : formatEur(value, { signed })}
    </span>
  );
}
