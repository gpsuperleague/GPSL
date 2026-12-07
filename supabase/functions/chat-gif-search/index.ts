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

type GiphyImage = { url?: string; width?: string; height?: string };
type GiphyItem = {
  id?: string;
  title?: string;
  url?: string;
  images?: {
    original?: GiphyImage;
    downsized?: GiphyImage;
    downsized_medium?: GiphyImage;
    fixed_width?: GiphyImage;
    fixed_width_small?: GiphyImage;
    preview_gif?: GiphyImage;
  };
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

    let body: { q?: string; limit?: number; offset?: number } = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const q = String(body.q || "").trim();
    const limit = Math.min(Math.max(Number(body.limit) || 24, 1), 40);
    const offset = Math.max(Number(body.offset) || 0, 0);

    const admin = createClient(supabaseUrl, serviceKey);
    let apiKey = (Deno.env.get("GIPHY_API_KEY") || "").trim();
    if (!apiKey) {
      const { data: settings } = await admin
        .from("gpsl_chat_settings")
        .select("giphy_api_key, tenor_api_key")
        .eq("id", 1)
        .maybeSingle();
      apiKey = String(settings?.giphy_api_key || settings?.tenor_api_key || "").trim();
    }

    if (!apiKey) {
      return json({
        ok: false,
        reason: "no_key",
        provider: "giphy",
        message:
          "Giphy API key not set. Staff: Chat → GIF → paste a Giphy key → Save key.",
      });
    }

    const params = new URLSearchParams({
      api_key: apiKey,
      limit: String(limit),
      offset: String(offset),
      rating: "pg-13",
      lang: "en",
    });
    if (q) params.set("q", q);

    const endpoint = q
      ? `https://api.giphy.com/v1/gifs/search?${params}`
      : `https://api.giphy.com/v1/gifs/trending?${params}`;

    const res = await fetch(endpoint, {
      headers: { Accept: "application/json" },
    });
    if (!res.ok) {
      const text = await res.text();
      return json(
        {
          ok: false,
          reason: "giphy_http",
          status: res.status,
          message: text.slice(0, 200),
        },
        502,
      );
    }

    const payload = (await res.json()) as {
      data?: GiphyItem[];
      pagination?: { total_count?: number; count?: number; offset?: number };
    };

    const gifs = (payload.data || [])
      .map((r) => {
        const images = r.images || {};
        const full =
          images.original?.url ||
          images.downsized_medium?.url ||
          images.downsized?.url ||
          images.fixed_width?.url ||
          "";
        const preview =
          images.fixed_width_small?.url ||
          images.preview_gif?.url ||
          images.fixed_width?.url ||
          images.downsized?.url ||
          full;
        if (!full || !preview) return null;
        return {
          id: r.id || full,
          title: r.title || "GIF",
          url: full,
          preview,
          page: r.url || null,
        };
      })
      .filter(Boolean);

    const count = Number(payload.pagination?.count) || gifs.length;
    const nextOffset = offset + count;
    const total = Number(payload.pagination?.total_count) || nextOffset;
    const hasMore = nextOffset < total && gifs.length > 0;

    return json({
      ok: true,
      provider: "giphy",
      gifs,
      next: hasMore ? String(nextOffset) : null,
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
