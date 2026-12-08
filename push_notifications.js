/**
 * Browser Web Push subscribe / unsubscribe for GPSL chat mentions.
 * iOS Safari needs the site added to the Home Screen first.
 */

import { supabase, SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase_client.js";

function urlBase64ToUint8Array(base64String) {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

export function pushSupported() {
  return (
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window
  );
}

export function isIosSafari() {
  const ua = navigator.userAgent || "";
  const iOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const webkit = /WebKit/.test(ua);
  const notCriOS = !/CriOS|FxiOS|EdgiOS/.test(ua);
  return iOS && webkit && notCriOS;
}

export function isStandaloneDisplay() {
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    // iOS Home Screen
    Boolean(navigator.standalone)
  );
}

export async function getPushConfig() {
  const { data, error } = await supabase.rpc("gpsl_push_public_config");
  if (error) return { ok: false, enabled: false, reason: error.message };
  return data || { ok: false, enabled: false };
}

export async function getPushStatus() {
  const { data, error } = await supabase.rpc("gpsl_push_my_status");
  if (error) return { ok: false, subscribed: false, reason: error.message };
  return data || { ok: false, subscribed: false };
}

async function ensureServiceWorker() {
  const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
  await navigator.serviceWorker.ready;
  return reg;
}

export async function enablePushNotifications() {
  if (!pushSupported()) {
    return {
      ok: false,
      reason: isIosSafari() && !isStandaloneDisplay()
        ? "ios_homescreen"
        : "unsupported",
    };
  }

  const cfg = await getPushConfig();
  if (!cfg?.enabled || !cfg.vapid_public_key) {
    return { ok: false, reason: "not_configured" };
  }

  if (isIosSafari() && !isStandaloneDisplay()) {
    return { ok: false, reason: "ios_homescreen" };
  }

  const permission = await Notification.requestPermission();
  if (permission !== "granted") {
    return { ok: false, reason: "denied" };
  }

  const reg = await ensureServiceWorker();
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(cfg.vapid_public_key),
    });
  }

  const json = sub.toJSON();
  const { data, error } = await supabase.rpc("gpsl_push_subscribe", {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys?.p256dh,
    p_auth: json.keys?.auth,
    p_user_agent: navigator.userAgent || "",
  });
  if (error || !data?.ok) {
    return { ok: false, reason: data?.reason || error?.message || "save_failed" };
  }
  return { ok: true, subscribed: true };
}

export async function disablePushNotifications() {
  try {
    const reg = await navigator.serviceWorker.getRegistration("./");
    const sub = await reg?.pushManager?.getSubscription?.();
    const endpoint = sub?.endpoint || null;
    if (sub) await sub.unsubscribe();
    await supabase.rpc("gpsl_push_unsubscribe", { p_endpoint: endpoint });
  } catch {
    try {
      await supabase.rpc("gpsl_push_unsubscribe", { p_endpoint: null });
    } catch {
      /* ignore */
    }
  }
  return { ok: true, subscribed: false };
}

/** Fire-and-forget flush so mentions leave the outbox quickly after a post. */
export async function kickPushDispatch() {
  try {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) return;
    const url = `${SUPABASE_URL}/functions/v1/web-push-dispatch`;
    await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: SUPABASE_ANON_KEY,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ source: "client_kick" }),
    });
  } catch {
    /* optional */
  }
}

/**
 * Wire a button: updates label from status; click toggles subscribe.
 * @param {HTMLButtonElement | null} btn
 * @param {{ onHint?: (text: string, isErr?: boolean) => void }} [opts]
 */
export async function bindPushToggleButton(btn, opts = {}) {
  if (!btn) return;

  const hint = (text, isErr = false) => {
    if (typeof opts.onHint === "function") opts.onHint(text, isErr);
  };

  const paint = async () => {
    if (!pushSupported()) {
      btn.hidden = false;
      btn.disabled = true;
      btn.textContent = isIosSafari() && !isStandaloneDisplay()
        ? "Alerts (add to Home Screen)"
        : "Alerts unavailable";
      btn.title = isIosSafari()
        ? "On iPhone/iPad: Share → Add to Home Screen, open GPSL from that icon, then enable Alerts."
        : "This browser does not support Web Push.";
      return;
    }

    const cfg = await getPushConfig();
    if (!cfg?.enabled) {
      btn.hidden = true;
      return;
    }

    btn.hidden = false;
    btn.disabled = false;
    const st = await getPushStatus();
    if (st?.subscribed) {
      btn.textContent = "Alerts on";
      btn.setAttribute("aria-pressed", "true");
      btn.title = "Browser alerts are on for chat mentions. Click to turn off.";
      btn.classList.add("is-on");
    } else {
      btn.textContent = "Enable alerts";
      btn.setAttribute("aria-pressed", "false");
      btn.title = "Get a browser notification when someone tags you in chat.";
      btn.classList.remove("is-on");
    }
  };

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const st = await getPushStatus();
      if (st?.subscribed) {
        await disablePushNotifications();
        hint("Browser alerts turned off.");
      } else {
        const res = await enablePushNotifications();
        if (res.ok) {
          hint("Browser alerts on — you will be notified when tagged.");
        } else if (res.reason === "ios_homescreen") {
          hint(
            "On iPhone/iPad: Safari Share → Add to Home Screen, open that icon, then tap Enable alerts.",
            true
          );
        } else if (res.reason === "denied") {
          hint("Notifications are blocked for this site. Allow them in browser settings.", true);
        } else if (res.reason === "not_configured") {
          hint("Alerts are not configured on the server yet.", true);
        } else if (res.reason === "unsupported") {
          hint("This browser cannot receive Web Push alerts.", true);
        } else {
          hint(`Could not enable alerts (${res.reason || "error"}).`, true);
        }
      }
    } finally {
      await paint();
    }
  });

  await paint();
}
