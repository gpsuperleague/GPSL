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

  let startX = 0;
  let startY = 0;
  let scroller = null;

  document.addEventListener(
    "touchstart",
    function (e) {
      if (e.touches.length !== 1) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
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
})();
