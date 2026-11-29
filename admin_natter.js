import { initAdminPage, primeAdminPageChrome, setStatus, supabase } from "./admin_common.js";

primeAdminPageChrome();

document.addEventListener("DOMContentLoaded", async () => {
  if (!(await initAdminPage({ allowMod: true }))) return;

  document.getElementById("natterAdminRefresh")?.addEventListener("click", () => void loadPosts());
  document.getElementById("natterAdminMonth")?.addEventListener("change", () => void loadPosts());
  document.getElementById("natterAdminList")?.addEventListener("click", (e) => {
    const del = e.target.closest?.("[data-delete-post]");
    if (del) {
      void deletePost(Number(del.getAttribute("data-delete-post")), del);
      return;
    }
    const edit = e.target.closest?.("[data-edit-post]");
    if (edit) {
      beginEdit(Number(edit.getAttribute("data-edit-post")));
      return;
    }
    const save = e.target.closest?.("[data-save-post]");
    if (save) {
      void saveEdit(Number(save.getAttribute("data-save-post")), save);
      return;
    }
    const cancel = e.target.closest?.("[data-cancel-edit]");
    if (cancel) loadPosts();
  });

  await loadPosts();
});

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatWhen(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso);
  }
}

let adminPosts = [];

function beginEdit(postId) {
  const post = adminPosts.find((p) => Number(p.id) === Number(postId));
  const card = document.querySelector(`[data-natter-card="${Number(postId)}"]`);
  const body = card?.querySelector(".admin-natter-body");
  if (!post || !body || body.querySelector("textarea")) return;
  body.innerHTML = `
    <textarea class="natter-admin-editor" data-edit-body="${Number(postId)}" maxlength="1500" style="width:100%;min-height:140px;box-sizing:border-box">${escapeHtml(post.body)}</textarea>`;
  const actions = card.querySelector(".admin-natter-actions");
  if (actions) {
    actions.innerHTML = `
      <button type="button" class="button" data-save-post="${Number(postId)}">Save</button>
      <button type="button" class="button" data-cancel-edit="${Number(postId)}">Cancel</button>`;
  }
  body.querySelector("textarea")?.focus();
}

async function saveEdit(postId, btn) {
  const card = document.querySelector(`[data-natter-card="${Number(postId)}"]`);
  const text = String(card?.querySelector("[data-edit-body]")?.value || "").trim();
  if (!text) {
    setStatus("natterAdminStatus", "❌ Write something before saving.", false);
    return;
  }
  if (btn) btn.disabled = true;
  setStatus("natterAdminStatus", `Saving #${postId}…`);
  const { data, error } = await supabase.rpc("natter_admin_update_post", {
    p_post_id: Number(postId),
    p_body: text,
  });
  if (error) {
    setStatus("natterAdminStatus", "❌ " + error.message, false);
    if (btn) btn.disabled = false;
    return;
  }
  if (!data?.ok) {
    setStatus("natterAdminStatus", `❌ ${data?.reason || "Save failed."}`, false);
    if (btn) btn.disabled = false;
    return;
  }
  setStatus("natterAdminStatus", `✅ Updated post #${postId}.`, true);
  await loadPosts();
}

async function loadPosts() {
  const list = document.getElementById("natterAdminList");
  const month = document.getElementById("natterAdminMonth")?.value || null;
  setStatus("natterAdminStatus", "Loading…");
  if (list) list.innerHTML = "";

  const { data, error } = await supabase.rpc("natter_admin_list_posts", {
    p_season_id: null,
    p_gpsl_month: month || null,
    p_limit: 300,
  });

  if (error) {
    setStatus("natterAdminStatus", "❌ " + error.message, false);
    return;
  }
  if (!data?.ok) {
    setStatus(
      "natterAdminStatus",
      `❌ ${data?.reason === "admin_only" ? "Admin only." : data?.reason || "Failed."}`,
      false
    );
    return;
  }

  const posts = Array.isArray(data.posts) ? data.posts : [];
  adminPosts = posts;
  setStatus(
    "natterAdminStatus",
    posts.length ? `${posts.length} post(s)` : "No posts for this filter.",
    true
  );

  if (!list) return;
  if (!posts.length) {
    list.innerHTML = `<p class="note">Nothing to show.</p>`;
    return;
  }

  list.innerHTML = posts
    .map((p) => {
      const preview = String(p.body || "").slice(0, 180);
      const more = String(p.body || "").length > 180 ? "…" : "";
      return `
        <article class="admin-natter-card" data-natter-card="${Number(p.id)}">
          <div class="admin-natter-card-head">
            <strong>${escapeHtml(p.club_name || p.club_short || "Club")}</strong>
            <span>${escapeHtml([p.owner_tag, p.month_label || p.gpsl_month, formatWhen(p.created_at)].filter(Boolean).join(" · "))}</span>
          </div>
          <p class="admin-natter-body">${escapeHtml(preview)}${escapeHtml(more)}</p>
          <div class="admin-natter-actions">
            ${p.image_path ? `<span class="note">Has image</span>` : ""}
            <button type="button" class="button" data-edit-post="${Number(p.id)}">Edit</button>
            <button type="button" class="button button-danger" data-delete-post="${Number(p.id)}">Delete</button>
          </div>
        </article>`;
    })
    .join("");
}

async function deletePost(postId, btn) {
  if (!postId) return;
  if (!confirm(`Delete Natter post #${postId}? This cannot be undone.`)) return;

  if (btn) btn.disabled = true;
  setStatus("natterAdminStatus", `Deleting #${postId}…`);

  const { data, error } = await supabase.rpc("natter_admin_delete_post", {
    p_post_id: postId,
  });

  if (error) {
    setStatus("natterAdminStatus", "❌ " + error.message, false);
    if (btn) btn.disabled = false;
    return;
  }
  if (!data?.ok) {
    setStatus("natterAdminStatus", `❌ ${data?.reason || "Delete failed."}`, false);
    if (btn) btn.disabled = false;
    return;
  }

  setStatus(
    "natterAdminStatus",
    `✅ Deleted post #${postId} (${data.club_short_name || "club"} / ${data.gpsl_month || "month"}).`,
    true
  );
  await loadPosts();
}
