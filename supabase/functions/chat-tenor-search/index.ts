import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "86400",
};

function json(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

type TenorMedia = {
  url?: string;
  dims?: number[];
};

type TenorResult = {
  id?: string;
  title?: string;
  itemurl?: string;
  media_formats?: Record<string, TenorMedia>;
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL");
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!supabaseUrl || !anonKey || !serviceKey) {
      return json({ ok: false, reason: "env" }, 500);
    }

    const authHeader = req.headers.get("Authorization") || "";
    const userClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: userData, error: userErr } = await userClient.auth.getUser();
    if (userErr || !userData?.user) {
      return json({ ok: false, reason: "auth" }, 401);
    }

    let body: { q?: string; limit?: number; pos?: string } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const q = String(body.q || "").trim();
    const limit = Math.min(Math.max(Number(body.limit) || 24, 1), 40);
    const pos = String(body.pos || "").trim();

    const admin = createClient(supabaseUrl, serviceKey);
    let apiKey = (Deno.env.get("TENOR_API_KEY") || "").trim();
    if (!apiKey) {
      const { data: settings } = await admin
        .from("gpsl_chat_settings")
        .select("tenor_api_key")
        .eq("id", 1)
        .maybeSingle();
      apiKey = String(settings?.tenor_api_key || "").trim();
    }

    if (!apiKey) {
      return json({
        ok: false,
        reason: "no_key",
        message:
          "Tenor API key not set. Staff can paste one in Chat → GIF → Set Tenor key.",
      });
    }

    const params = new URLSearchParams({
      key: apiKey,
      client_key: "gpsl_chat",
      limit: String(limit),
      media_filter: "gif,tinygif,nanogif,mp4",
    });
    if (pos) params.set("pos", pos);

    const endpoint = q
      ? `https://tenor.googleapis.com/v2/search?${params}&q=${encodeURIComponent(q)}`
      : `https://tenor.googleapis.com/v2/featured?${params}`;

    const res = await fetch(endpoint, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const text = await res.text();
      return json(
        {
          ok: false,
          reason: "tenor_http",
          status: res.status,
          message: text.slice(0, 200),
        },
        502,
      );
    }

    const payload = (await res.json()) as {
      results?: TenorResult[];
      next?: string;
    };

    const gifs = (payload.results || [])
      .map((r) => {
        const formats = r.media_formats || {};
        const full =
          formats.gif?.url ||
          formats.mediumgif?.url ||
          formats.tinygif?.url ||
          "";
        const preview =
          formats.tinygif?.url ||
          formats.nanogif?.url ||
          formats.gif?.url ||
          full;
        if (!full || !preview) return null;
        return {
          id: r.id || full,
          title: r.title || "GIF",
          url: full,
          preview,
          page: r.itemurl || null,
        };
      })
      .filter(Boolean);

    return json({
      ok: true,
      gifs,
      next: payload.next || null,
      query: q || null,
    });
  } catch (err) {
    return json(
      {
        ok: false,
        reason: "error",
        message: err instanceof Error ? err.message : String(err),
      },
      500,
    );
  }
});
