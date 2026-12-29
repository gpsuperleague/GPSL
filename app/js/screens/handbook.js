import { LEARNING_GPSL_SECTIONS } from "../../../learning_gpsl_content/index.js?v=20261229-checkin-waive";
import { escapeHtml, setStatus } from "../util.js";

function rewriteHref(href) {
  const h = String(href || "");
  if (!h || h.startsWith("#") || h.startsWith("http") || h.startsWith("mailto:")) {
    return h;
  }
  if (h.endsWith(".html") || h.includes(".html#")) {
    return h.startsWith("../") ? h : `../${h.replace(/^\.\//, "")}`;
  }
  return h;
}

function renderListItems(items) {
  return (items || [])
    .map((item) => {
      if (item && typeof item === "object") {
        const nested = item.children?.length
          ? `<ul>${renderListItems(item.children)}</ul>`
          : "";
        return `<li>${item.html || ""}${nested}</li>`;
      }
      return `<li>${item}</li>`;
    })
    .join("");
}

function renderBlock(block) {
  switch (block?.type) {
    case "p":
      return `<p>${block.html || ""}</p>`;
    case "h3":
      return `<h3>${block.html || ""}</h3>`;
    case "ul":
      return `<ul>${renderListItems(block.items)}</ul>`;
    case "tip":
      return `<p class="hb-tip">${block.html || ""}</p>`;
    case "warn":
      return `<p class="hb-warn">${block.html || ""}</p>`;
    case "links":
      return `<div class="hb-links">${(block.items || [])
        .map(
          (link) =>
            `<a href="${escapeHtml(rewriteHref(link.href))}" target="_blank" rel="noopener">${escapeHtml(
              link.label
            )}</a>`
        )
        .join("")}</div>`;
    default:
      return "";
  }
}

function fixAnchors(html) {
  return String(html || "").replace(
    /href="([^"]+\.html(?:#[^"]*)?)"/gi,
    (_, href) => `href="${rewriteHref(href)}" target="_blank" rel="noopener"`
  );
}

export async function renderHandbook(root) {
  const sections = Array.isArray(LEARNING_GPSL_SECTIONS) ? LEARNING_GPSL_SECTIONS : [];

  root.innerHTML = `
    <section class="screen screen-list screen-handbook">
      <header class="screen-head">
        <h1>Handbook</h1>
        <p class="screen-sub" id="hbSub">League guide</p>
      </header>
      <div class="search-row">
        <input id="hbSearch" type="search" placeholder="Filter chapters…" autocomplete="off" />
      </div>
      <p class="status" id="hbStatus" hidden></p>
      <div id="hbBody"></div>
    </section>
  `;

  const body = root.querySelector("#hbBody");
  const sub = root.querySelector("#hbSub");
  const status = root.querySelector("#hbStatus");
  const search = root.querySelector("#hbSearch");
  let q = "";
  let openId = null;

  function visible() {
    const needle = q.trim().toLowerCase();
    if (!needle) return sections;
    return sections.filter((s) => String(s.title || "").toLowerCase().includes(needle));
  }

  function renderToc() {
    openId = null;
    sub.textContent = `${sections.length} chapters`;
    search.hidden = false;
    const rows = visible();
    if (!rows.length) {
      body.innerHTML = `<p class="empty">No chapters match.</p>`;
      return;
    }
    body.innerHTML = `<ul class="list hb-toc">${rows
      .map(
        (s) =>
          `<li class="list-row card hb-toc-row" data-id="${escapeHtml(s.id)}">` +
          `<div class="list-main"><div class="list-title">${s.title || ""}</div></div>` +
          `<div class="list-meta">›</div>` +
          `</li>`
      )
      .join("")}</ul>`;
  }

  function renderSection(id) {
    const section = sections.find((s) => s.id === id);
    if (!section) {
      renderToc();
      return;
    }
    openId = id;
    search.hidden = true;
    sub.textContent = "Chapter";
    const blocks = (section.blocks || []).map(renderBlock).join("");
    body.innerHTML = `
      <button type="button" class="hb-back" id="hbBack">← All chapters</button>
      <article class="hb-article">
        <h2>${section.title || ""}</h2>
        ${fixAnchors(blocks)}
      </article>
    `;
  }

  body.addEventListener("click", (e) => {
    const back = e.target.closest("#hbBack");
    if (back) {
      renderToc();
      return;
    }
    const row = e.target.closest("[data-id]");
    if (row && !openId) {
      renderSection(row.dataset.id);
    }
  });

  search.addEventListener("input", () => {
    q = search.value || "";
    if (!openId) renderToc();
  });

  if (!sections.length) {
    setStatus(status, "Handbook content unavailable.", true);
    body.innerHTML = "";
    return;
  }
  renderToc();
}
