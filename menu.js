/**
 * Full-page menu for phone portrait.
 * Scoped to menu.html — builds from #nav groups (same buildNav data).
 */
import { initGlobal } from "./global.js";

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function linkLabel(a) {
  const body = a.querySelector(".nav-link-label");
  if (body) return (body.textContent || "").replace(/\s+/g, " ").trim();
  const clone = a.cloneNode(true);
  clone
    .querySelectorAll(
      ".nav-link-leading, .nav-badge, .nav-group-staff-badge, .nav-auction-badge, .nav-menu-icon, img, svg"
    )
    .forEach((n) => n.remove());
  return (clone.textContent || "").replace(/\s+/g, " ").trim() || a.getAttribute("href") || "Page";
}

/** Mobile menu titles only — desktop nav labels stay unchanged. */
function mobileMenuSectionTitleFromRaw(raw) {
  const t = String(raw || "")
    .replace(/\bActive\b/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!t) return "";
  if (/^my\s+club$/i.test(t)) return "Club";
  if (/^my\s+nation$/i.test(t)) return "Nation";
  if (/^transfers/i.test(t)) return "Transfers";
  return t;
}

function mobileMenuSectionTitle(summaryBtn, fallback) {
  const clone = summaryBtn.cloneNode(true);
  clone
    .querySelectorAll(
      ".nav-group-auction-active, .nav-auction-active, .nav-group-staff-badge, .nav-group-active-page, .nav-group-subline"
    )
    .forEach((n) => n.remove());

  // Desktop stacks "My Club" as two .nav-group-label-line nodes — join them all.
  const lines = [...clone.querySelectorAll(".nav-group-label-line")]
    .map((el) => (el.textContent || "").replace(/\s+/g, " ").trim())
    .filter(Boolean);
  let title = lines.length
    ? lines.join(" ")
    : (clone.textContent || "").replace(/\s+/g, " ").trim();

  title = mobileMenuSectionTitleFromRaw(title);
  if (title && title.toLowerCase() !== "my") return title;

  const fromModel = mobileMenuSectionTitleFromRaw(fallback || "");
  return fromModel || title || "Section";
}

function linkIconHtml(a) {
  const leading = a.querySelector(".nav-link-leading");
  if (leading) {
    const inner = leading.innerHTML.trim();
    if (inner) {
      const trophy = leading.querySelector(".nav-menu-icon--trophy") ? " is-trophy" : "";
      return { html: inner, trophyClass: trophy };
    }
  }
  const img = a.querySelector("img");
  if (img?.getAttribute("src")) {
    return {
      html: `<img src="${escapeHtml(img.getAttribute("src"))}" alt="" width="24" height="24" loading="lazy" />`,
      trophyClass: "",
    };
  }
  return {
    html: `<span class="nav-link-marker" aria-hidden="true"></span>`,
    trophyClass: "",
  };
}

function buildFromNavDom(nav) {
  const sections = [];
  nav.querySelectorAll(".nav-group").forEach((group, index) => {
    const summaryBtn = group.querySelector(".nav-group-summary");
    if (!summaryBtn) return;
    const modelLabel = window.GPSL_MOBILE_MENU?.sections?.[index]?.label;
    const title = mobileMenuSectionTitle(summaryBtn, modelLabel);
    const links = [];
    const seen = new Set();

    const pushLink = (a) => {
      const href = a.getAttribute("href");
      if (!href || href === "#" || seen.has(href)) return;
      seen.add(href);
      const icon = linkIconHtml(a);
      links.push({
        href,
        label: linkLabel(a),
        active: a.classList.contains("active") || a.getAttribute("aria-current") === "page",
        iconHtml: icon.html,
        trophyClass: icon.trophyClass,
        heading: null,
      });
    };

    group.querySelectorAll(".nav-dropdown a[href]").forEach(pushLink);
    if (!links.length) {
      group.querySelectorAll("a[href]").forEach(pushLink);
    }
    if (!links.length) return;
    sections.push({
      title,
      open: group.classList.contains("nav-group-active") || links.some((l) => l.active),
      links,
    });
  });
  return sections;
}

function buildFromModel(model) {
  if (!model?.sections?.length) return [];
  return model.sections
    .map((s) => ({
      title: mobileMenuSectionTitleFromRaw(s.label || s.id || "Section") || "Section",
      open: Boolean(s.open || s.hasActive),
      links: (s.items || [])
        .filter((it) => it?.href && !it.heading)
        .map((it) => ({
          href: it.href,
          label: it.label || it.href,
          active: Boolean(it.active),
          iconHtml: `<span class="nav-link-marker" aria-hidden="true"></span>`,
          trophyClass: "",
          heading: null,
        })),
    }))
    .filter((s) => s.links.length);
}

function renderMenu(sections) {
  const root = document.getElementById("mobileMenuRoot");
  if (!root) return;
  if (!sections.length) {
    root.innerHTML =
      `<p class="mm-empty">No menu items for this account. ` +
      `<a href="dashboard.html">Dashboard</a> · <a href="progress.html">Tables</a> · ` +
      `<a href="chat.html">Chat</a></p>`;
    return;
  }

  root.innerHTML = sections
    .map((sec) => {
      const linksHtml = sec.links
        .map((l) => {
          const head = l.heading
            ? `<div class="mm-heading">${escapeHtml(l.heading)}</div>`
            : "";
          return (
            head +
            `<a class="mm-link${l.active ? " active" : ""}" href="${escapeHtml(l.href)}">` +
            `<span class="mm-link-icon${l.trophyClass || ""}" aria-hidden="true">${l.iconHtml}</span>` +
            `<span class="mm-link-label">${escapeHtml(l.label)}</span>` +
            `</a>`
          );
        })
        .join("");
      return (
        `<details class="mm-section${sec.open ? " has-active" : ""}"${sec.open ? " open" : ""}>` +
        `<summary class="mm-section-summary">${escapeHtml(sec.title)}</summary>` +
        `<div class="mm-links">${linksHtml}</div>` +
        `</details>`
      );
    })
    .join("");
}

async function main() {
  await initGlobal();
  const nav = document.getElementById("nav");
  let sections = buildFromNavDom(nav);
  if (!sections.length) {
    sections = buildFromModel(window.GPSL_MOBILE_MENU);
  }
  renderMenu(sections);
}

main().catch((err) => {
  console.error(err);
  const root = document.getElementById("mobileMenuRoot");
  if (root) {
    root.innerHTML = `<p class="mm-empty">Could not load menu (${escapeHtml(
      err?.message || "error"
    )}).</p>`;
  }
});
