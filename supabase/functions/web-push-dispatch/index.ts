import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-gpsl-push-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type ClaimRow = {
  outbox_id: number;
  recipient_user_id: string;
  title: string;
  body: string;
  url: string | null;
  collapse_tag: string | null;
  endpoint: string | null;
  p256dh: string | null;
  auth: string | null;
  subscription_id: number | null;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const vapidPublic =
      Deno.env.get("VAPID_PUBLIC_KEY") ||
      "BBQnoXn3IMz3YF09NAdUkQoqk1XfegO_iIyradMeShahI-4dgmLkh9u2l7FB5JH4eSH_7Oa2yk2CDS3JI_mkrf8";
    const vapidPrivate = Deno.env.get("VAPID_PRIVATE_KEY") || "";
    const vapidSubject =
      Deno.env.get("VAPID_SUBJECT") || "mailto:gp.superleague@gmail.com";

    if (!supabaseUrl || !serviceKey) {
      return json({ ok: false, reason: "env" }, 500);
    }
    if (!vapidPrivate) {
      return json({ ok: false, reason: "vapid_private_missing" }, 500);
    }

    const invokeKey = (
      req.headers.get("x-gpsl-push-key") ||
      req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "") ||
      ""
    ).trim();
    // Accept service role (pg_net / dashboard) or a logged-in user JWT kick.
    if (!invokeKey) {
      return json({ ok: false, reason: "auth" }, 401);
    }

    const admin = createClient(supabaseUrl, serviceKey);

    if (invokeKey !== serviceKey) {
      const userClient = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY") || serviceKey, {
        global: { headers: { Authorization: `Bearer ${invokeKey}` } },
      });
      const { data: userData, error: userErr } = await userClient.auth.getUser();
      if (userErr || !userData?.user) {
        return json({ ok: false, reason: "auth" }, 401);
      }
    }

    webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);

    const { data: rows, error: claimErr } = await admin.rpc("gpsl_push_claim_outbox", {
      p_limit: 50,
    });
    if (claimErr) {
      return json({ ok: false, reason: "claim", detail: claimErr.message }, 500);
    }

    const claimed = (Array.isArray(rows) ? rows : []) as ClaimRow[];
    if (!claimed.length) {
      return json({ ok: true, sent: 0, skipped: 0, failed: 0 });
    }

    const byOutbox = new Map<number, ClaimRow[]>();
    for (const row of claimed) {
      const id = Number(row.outbox_id);
      if (!byOutbox.has(id)) byOutbox.set(id, []);
      byOutbox.get(id)!.push(row);
    }

    let sent = 0;
    let skipped = 0;
    let failed = 0;
    const sentIds: number[] = [];
    const skippedIds: number[] = [];
    const failedIds: number[] = [];

    for (const [outboxId, group] of byOutbox) {
      const sample = group[0];
      const subs = group.filter((g) => g.endpoint && g.p256dh && g.auth);

      if (!subs.length) {
        skipped += 1;
        skippedIds.push(outboxId);
        continue;
      }

      const payload = JSON.stringify({
        title: sample.title || "GPSL",
        body: sample.body || "",
        url: sample.url || "chat.html?mentions=1",
        tag: sample.collapse_tag || `gpsl-outbox-${outboxId}`,
      });

      let anyOk = false;
      let lastErr = "";

      for (const sub of subs) {
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint!,
              keys: { p256dh: sub.p256dh!, auth: sub.auth! },
            },
            payload,
            { TTL: 60 * 60 * 12, urgency: "high" }
          );
          anyOk = true;
        } catch (err) {
          const statusCode = Number((err as { statusCode?: number })?.statusCode || 0);
          lastErr = String((err as Error)?.message || err).slice(0, 300);
          if (statusCode === 404 || statusCode === 410) {
            try {
              await admin.rpc("gpsl_push_drop_subscription", {
                p_endpoint: sub.endpoint,
              });
            } catch {
              /* ignore */
            }
          }
        }
      }

      if (anyOk) {
        sent += 1;
        sentIds.push(outboxId);
      } else {
        failed += 1;
        failedIds.push(outboxId);
        await admin.rpc("gpsl_push_mark_outbox", {
          p_ids: [outboxId],
          p_status: "failed",
          p_error: lastErr || "send_failed",
        });
      }
    }

    if (sentIds.length) {
      await admin.rpc("gpsl_push_mark_outbox", {
        p_ids: sentIds,
        p_status: "sent",
        p_error: null,
      });
    }
    if (skippedIds.length) {
      await admin.rpc("gpsl_push_mark_outbox", {
        p_ids: skippedIds,
        p_status: "skipped",
        p_error: "no_subscription",
      });
    }

    return json({ ok: true, sent, skipped, failed });
  } catch (err) {
    return json(
      { ok: false, reason: "exception", detail: String((err as Error)?.message || err) },
      500
    );
  }
});
