(function () {
  function nearestScroller(node) {
    let el = node instanceof Element ? node : node && node.parentElement;
    while (el && el !== document.documentElement) {
      const style = getComputedStyle(el);
      const oy = style.overflowY;
      if ((oy === "auto" || oy === "scroll" || oy === "overlay") && el.scrollHeight > el.clientHeight + 2) {
        return el;
      }
      el = el.parentElement;
    }
    return document.body && document.body.scrollHeight > document.body.clientHeight + 2
      ? document.body
      : null;
  }

  function isTapControl(node) {
    const el = node instanceof Element ? node : node && node.parentElement;
    return Boolean(
      el &&
        el.closest &&
        el.closest(
          "button, a, input, select, textarea, label, [role='button'], [role='menuitem'], [role='menu'], .sq-action-menu, .play-pitch-pop, .md-role-menu"
        )
    );
  }

  let startX = 0;
  let startY = 0;
  let scroller = null;
  let startTarget = null;

  document.addEventListener(
    "touchstart",
    function (e) {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTarget = e.target;
      scroller = nearestScroller(e.target);
    },
    { passive: true }
  );

  document.addEventListener(
    "touchmove",
    function (e) {
      if (e.touches.length !== 1) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.abs(dx) > Math.abs(dy)) return;
      // Keep a small finger move as a tap so Check in and other buttons still fire.
      if (dy < 12) return;
      if (isTapControl(startTarget) || isTapControl(e.target)) return;
      if (scroller && scroller.scrollTop > 0) return;
      e.preventDefault();
    },
    { passive: false }
  );

  if (!document.body?.hasAttribute("data-gpsl-app-copy")) return;

  const CARD_SEL =
    ".md-walk-card, .sq-walk-card, .fs-walk-card, .pd-walk-card, .qual-walk-card";
  const TARGET_SEL =
    ".md-walk-target, .sq-walk-target, .fs-walk-target, .pd-walk-target, .qual-walk-target";
  const BANNER_SEL =
    ".md-walk-banner, .sq-walk-banner, .fs-walk-banner, .pd-walk-banner, .qual-walk-banner";
  let placing = false;

  function visible(el) {
    return el && !el.hidden && getComputedStyle(el).display !== "none";
  }

  function overlaps(a, b) {
    return !(a.bottom <= b.top + 8 || a.top >= b.bottom - 8 || a.right <= b.left || a.left >= b.right);
  }

  function placeWalkCard() {
    if (placing) return;
    const card = [...document.querySelectorAll(CARD_SEL)].find(visible);
    if (!card) return;
    placing = true;
    const banner = [...document.querySelectorAll(BANNER_SEL)].find(visible);
    const topGap = banner ? Math.round(banner.getBoundingClientRect().bottom + 8) : 12;
    card.style.top = "auto";
    card.style.bottom = "12px";

    const target = document.querySelector(TARGET_SEL);
    if (target) {
      const cardBox = card.getBoundingClientRect();
      const targetBox = target.getBoundingClientRect();
      const targetLow = targetBox.top + targetBox.height / 2 > window.innerHeight * 0.48;
      if (overlaps(cardBox, targetBox) || targetLow) {
        card.style.top = `${topGap}px`;
        card.style.bottom = "auto";
      }

      const moved = card.getBoundingClientRect();
      const now = target.getBoundingClientRect();
      if (overlaps(moved, now)) {
        const cardAtTop = moved.top < window.innerHeight / 2;
        const freeTop = cardAtTop ? moved.bottom + 10 : 10;
        const freeBottom = cardAtTop ? window.innerHeight - 10 : moved.top - 10;
        const room = Math.max(40, freeBottom - freeTop);
        const aim = now.height > room ? now.top - freeTop : (now.top + now.bottom) / 2 - (freeTop + freeBottom) / 2;
        const scroller = nearestScroller(target) || document.body;
        if (scroller) scroller.scrollTop += aim;
      }
    }
    placing = false;
  }

  const walkObserver = new MutationObserver(() => {
    window.requestAnimationFrame(placeWalkCard);
  });
  walkObserver.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["class", "hidden"],
  });
  window.addEventListener("resize", placeWalkCard);
  window.setTimeout(placeWalkCard, 400);

  const WALK_LEAVE_IDS = new Set([
    "mdWalkExit",
    "mdWalkNext",
    "mdProcExit",
    "mdProcNext",
    "sqWalkExit",
    "sqWalkNext",
    "fsWalkExit",
    "fsWalkNext",
    "pdWalkExit",
    "pdWalkNext",
    "qualWalkExit",
    "qualWalkNext",
  ]);
  const WALK_STORE_KEYS = [
    "gpslSquadListWalk",
    "gpslQualifyingWalk",
    "gpslPlayerDraftWalk",
    "gpslPlayerDraftWalkStart",
    "gpslMatchProcessWalk",
  ];
  const DRAFT_DEMO_IDS = new Set(["91001001", "91001002"]);

  function walkLeaveButton(target) {
    const btn = target?.closest?.("button");
    if (!btn || !WALK_LEAVE_IDS.has(btn.id)) return null;
    if (btn.id.endsWith("Exit")) return btn;
    return String(btn.textContent || "").trim() === "Finish" ? btn : null;
  }

  function clearWalkStores() {
    WALK_STORE_KEYS.forEach((key) => {
      try {
        sessionStorage.removeItem(key);
      } catch {
        /* ignore */
      }
    });
  }

  function properPageAfterWalk() {
    const file = String(location.pathname.split("/").pop() || "");
    const lower = file.toLowerCase();
    const params = new URLSearchParams(location.search);
    const walk = params.get("walk") || "";
    if (lower === "all_listings.html" && (walk === "list" || walk === "preview")) {
      return "squad.html";
    }
    if (lower === "draftauction_player.html" && DRAFT_DEMO_IDS.has(params.get("player") || "")) {
      return "draftauction.html";
    }
    params.delete("walk");
    const query = params.toString();
    return file + (query ? `?${query}` : "") + (location.hash || "");
  }

  function refreshAfterWalk() {
    clearWalkStores();
    const dest = properPageAfterWalk();
    try {
      if (window.parent && window.parent !== window) {
        const next = `#page/${dest}`;
        if (window.parent.location.hash !== next) {
          window.parent.location.hash = next;
          return;
        }
      }
    } catch {
      /* iframe may be cross-origin in a preview shell */
    }
    location.replace(dest);
  }

  document.addEventListener(
    "click",
    function (e) {
      if (!walkLeaveButton(e.target)) return;
      window.setTimeout(refreshAfterWalk, 0);
    },
    true
  );

  const NATIVE_SCREENS = {
    "dashboard.html": "home",
    "index.html": "home",
    "squad.html": "squad",
    "finances.html": "finances",
    "GPDB.html": "gpdb",
    "clubs.html": "clubs",
    "owner_details.html": "owner",
    "club_details.html": "club",
    "medical_room.html": "medical",
    "natter.html": "natter",
    "chat.html": "chat",
    "inbox.html": "inbox",
    "national_team.html": "nation",
    "draftauction.html": "draft",
    "all_listings.html": "transfers",
    "learning_gpsl.html": "handbook",
    "owner_calendar.html": "calendar",
  };

  function pageFileFromUrl(url) {
    return String(url.pathname.split("/").pop() || "");
  }

  function appHashForUrl(url) {
    const file = pageFileFromUrl(url);
    if (!/\.html$/i.test(file)) return "";
    const native = NATIVE_SCREENS[file];
    if (native && !url.search && !url.hash) return `#${native}`;
    return `#page/${file}${url.search || ""}${url.hash || ""}`;
  }

  function openInAppShell(url) {
    const hash = appHashForUrl(url);
    if (!hash) return false;
    try {
      if (window.parent && window.parent !== window) {
        if (window.parent.location.hash !== hash) window.parent.location.hash = hash;
        return true;
      }
    } catch {
      /* iframe may be blocked in a preview shell */
    }
    const shell = new URL("../index.html", location.href);
    shell.hash = hash;
    location.replace(shell.href);
    return true;
  }

  if (window.parent === window) {
    const here = new URL(location.href);
    openInAppShell(here);
    return;
  }

  document.addEventListener(
    "click",
    function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target?.closest?.("a[href]");
      if (!link) return;
      const target = String(link.getAttribute("target") || "").trim();
      if (target && target !== "_self") return;
      const raw = String(link.getAttribute("href") || "").trim();
      if (!raw || raw.startsWith("#") || raw.startsWith("mailto:") || raw.startsWith("tel:") || raw.startsWith("javascript:")) {
        return;
      }
      let url;
      try {
        url = new URL(link.href, location.href);
      } catch {
        return;
      }
      if (url.origin !== location.origin) return;
      if (!/\.html$/i.test(pageFileFromUrl(url))) return;
      e.preventDefault();
      openInAppShell(url);
    },
    true
  );
})();
