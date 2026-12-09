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
  const iOS =
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const webkit = /WebKit/.test(ua);
  const notCriOS = !/CriOS|FxiOS|EdgiOS/.test(ua);
  return iOS && webkit && notCriOS;
}

export function isStandaloneDisplay() {
  return (
    window.matchMedia?.("(display-mode: standalone)")?.matches ||
    Boolean(navigator.standalone)
  );
}

export async function getPushConfig() {
  const { data, error } = await supabase.rpc("gpsl_push_public_config");
  if (error) {
    return {
      ok: false,
      enabled: false,
      reason: error.message || "config_error",
      error: error.message,
    };
  }
  return data || { ok: false, enabled: false };
}

/** This browser's PushManager subscription (null if none / unsupported). */
export async function getLocalPushSubscription() {
  if (!pushSupported()) return null;
  try {
    const scopeUrl = new URL(".", window.location.href);
    const reg = await navigator.serviceWorker.getRegistration(scopeUrl.href);
    if (!reg?.pushManager) return null;
    return (await reg.pushManager.getSubscription()) || null;
  } catch {
    return null;
  }
}

/**
 * Alert status for the Chat toggle.
 * `subscribed` is THIS device only (local PushManager), not "any device on the account".
 * `account_devices` is how many endpoints the account has registered overall.
 */
export async function getPushStatus() {
  const local = await getLocalPushSubscription();
  const localOn = Boolean(local?.endpoint);

  const { data, error } = await supabase.rpc("gpsl_push_my_status");
  if (error) {
    return {
      ok: false,
      subscribed: localOn,
      this_device: localOn,
      account_devices: localOn ? 1 : 0,
      reason: error.message || "status_error",
      error: error.message,
    };
  }
  const accountDevices = Number(data?.devices) || 0;
  return {
    ok: true,
    enabled: Boolean(data?.enabled),
    // Per-device: button follows this browser, even if another phone/PC is on.
    subscribed: localOn,
    this_device: localOn,
    account_devices: accountDevices,
    account_subscribed: accountDevices > 0,
  };
}

async function ensureServiceWorker() {
  const swUrl = new URL("sw.js", window.location.href);
  const scopeUrl = new URL(".", window.location.href);
  const reg = await navigator.serviceWorker.register(swUrl.href, {
    scope: scopeUrl.href,
  });
  await navigator.serviceWorker.ready;
  return reg;
}

/**
 * Ask for notification permission as early as possible (must stay close to the click).
 * @returns {Promise<'granted'|'denied'|'default'>}
 */
export async function requestNotificationPermissionNow() {
  if (!pushSupported()) return "denied";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return Notification.requestPermission();
}

export async function enablePushNotifications({ permission } = {}) {
  if (!pushSupported()) {
    return {
      ok: false,
      reason:
        isIosSafari() && !isStandaloneDisplay() ? "ios_homescreen" : "unsupported",
    };
  }

  if (isIosSafari() && !isStandaloneDisplay()) {
    return { ok: false, reason: "ios_homescreen" };
  }

  let perm = permission || Notification.permission;
  if (perm === "default") {
    perm = await Notification.requestPermission();
  }
  if (perm !== "granted") {
    return { ok: false, reason: "denied" };
  }

  const cfg = await getPushConfig();
  if (cfg?.error && /permission denied|does not exist|schema cache/i.test(cfg.error)) {
    return { ok: false, reason: "sql_missing", detail: cfg.error };
  }
  if (!cfg?.enabled || !cfg.vapid_public_key) {
    return { ok: false, reason: "not_configured", detail: cfg?.error || cfg?.reason };
  }

  let reg;
  try {
    reg = await ensureServiceWorker();
  } catch (err) {
    return {
      ok: false,
      reason: "sw_failed",
      detail: String(err?.message || err),
    };
  }

  let sub;
  try {
    sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(cfg.vapid_public_key),
      });
    }
  } catch (err) {
    return {
      ok: false,
      reason: "subscribe_failed",
      detail: String(err?.message || err),
    };
  }

  const json = sub.toJSON();
  const { data, error } = await supabase.rpc("gpsl_push_subscribe", {
    p_endpoint: json.endpoint,
    p_p256dh: json.keys?.p256dh,
    p_auth: json.keys?.auth,
    p_user_agent: navigator.userAgent || "",
  });
  if (error || !data?.ok) {
    return {
      ok: false,
      reason: data?.reason || "save_failed",
      detail: error?.message || data?.reason,
    };
  }
  return { ok: true, subscribed: true };
}

export async function disablePushNotifications() {
  // Only drop THIS device. Never call unsubscribe with a null endpoint —
  // that would wipe every device on the account.
  try {
    const sub = await getLocalPushSubscription();
    const endpoint = sub?.endpoint || null;
    if (sub) {
      try {
        await sub.unsubscribe();
      } catch {
        /* still remove server row below */
      }
    }
    if (endpoint) {
      await supabase.rpc("gpsl_push_unsubscribe", { p_endpoint: endpoint });
    }
  } catch (err) {
    console.warn("disablePushNotifications", err);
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

function explainEnableFailure(res) {
  const detail = res?.detail ? ` (${res.detail})` : "";
  switch (res?.reason) {
    case "ios_homescreen":
      return "On iPhone/iPad: Safari Share → Add to Home Screen, open that icon, then tap Enable alerts.";
    case "denied":
      return "Notifications are blocked for this site. In the address bar site settings, set Notifications to Allow, then try again.";
    case "not_configured":
      return `Alerts are not configured on the server yet${detail}.`;
    case "sql_missing":
      return `Push SQL is missing or not granted${detail}. Run gpsl_web_push_20261208.sql, then sign in again.`;
    case "unsupported":
      return "This browser cannot receive Web Push alerts.";
    case "sw_failed":
      return `Could not install the alert service worker${detail}. Hard-refresh Chat and try again.`;
    case "subscribe_failed":
      return `Browser refused the push subscription${detail}.`;
    case "auth":
      return "Sign in again, then enable alerts.";
    case "save_failed":
      return `Could not save the alert subscription${detail}.`;
    default:
      return `Could not enable alerts (${res?.reason || "error"})${detail}.`;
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
    else if (isErr && text) window.alert(text);
  };

  const paint = async () => {
    if (!pushSupported()) {
      btn.hidden = false;
      btn.disabled = true;
      btn.textContent =
        isIosSafari() && !isStandaloneDisplay()
          ? "Alerts (add to Home Screen)"
          : "Alerts unavailable";
      btn.title = isIosSafari()
        ? "On iPhone/iPad: Share → Add to Home Screen, open GPSL from that icon, then enable Alerts."
        : "This browser does not support Web Push.";
      return;
    }

    const cfg = await getPushConfig();
    if (cfg?.error && /permission denied|does not exist/i.test(cfg.error)) {
      btn.hidden = false;
      btn.disabled = true;
      btn.textContent = "Alerts (run SQL)";
      btn.title = cfg.error;
      return;
    }
    if (!cfg?.enabled) {
      btn.hidden = true;
      return;
    }

    btn.hidden = false;
    btn.disabled = false;
    const st = await getPushStatus();
    const other =
      Math.max(0, (Number(st?.account_devices) || 0) - (st?.this_device ? 1 : 0));
    if (st?.subscribed) {
      btn.textContent = "Alerts on";
      btn.setAttribute("aria-pressed", "true");
      btn.title =
        other > 0
          ? `Alerts are on for this device (${other} other device${other === 1 ? "" : "s"} also registered). Click to turn off here.`
          : "Alerts are on for this device. Click to turn off on this device only.";
      btn.classList.add("is-on");
    } else {
      btn.textContent = "Enable alerts";
      btn.setAttribute("aria-pressed", "false");
      btn.title =
        other > 0
          ? `Not enabled on this device (${other} other device${other === 1 ? "" : "s"} already on). Tap to enable here.`
          : "Get a browser notification on this device when someone tags you in chat.";
      btn.classList.remove("is-on");
    }
  };

  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      const turningOff = btn.getAttribute("aria-pressed") === "true";

      if (turningOff) {
        await disablePushNotifications();
        hint("Alerts turned off on this device.");
        return;
      }

      // Request permission immediately on the click — before other awaits —
      // or Windows/Chrome often shows no prompt and appears to do nothing.
      const perm = await requestNotificationPermissionNow();
      if (perm !== "granted") {
        hint(explainEnableFailure({ reason: "denied" }), true);
        return;
      }

      const res = await enablePushNotifications({ permission: perm });
      if (res.ok) {
        hint("Alerts on for this device — you will be notified when tagged.");
      } else {
        hint(explainEnableFailure(res), true);
      }
    } catch (err) {
      hint(`Could not enable alerts: ${err?.message || err}`, true);
    } finally {
      await paint();
    }
  });

  await paint();
}
