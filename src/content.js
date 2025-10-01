// src/content.js
(() => {
  const IGNORED = new Set(["SCRIPT","STYLE","NOSCRIPT","IFRAME","SVG","CANVAS","VIDEO","AUDIO","PICTURE"]);
  const SKIP_SECTIONS = ["HEADER","NAV","ASIDE","FOOTER"];

  function isVisible(el) {
    if (!el || el.nodeType !== 1) return false;
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function getCleanText(el, includeHidden) {
    // innerText ignores display:none; textContent includes it
    const raw = includeHidden ? (el.textContent || "") : (el.innerText || "");
    return raw.replace(/\s+/g, " ").trim();
  }

  function collectBlocks(includeHidden) {
    const out = [];
    // Always select candidates, visible or not
    const nodes = Array.from(document.querySelectorAll("h1,h2,h3,h4,h5,h6,p,li"));

    nodes.forEach((el) => {
      if (!el || IGNORED.has(el.tagName) || SKIP_SECTIONS.includes(el.tagName)) return;
      if (!includeHidden && !isVisible(el)) return; // skip hidden unless deep-extract is on

      const text = getCleanText(el, includeHidden);
      if (!text) return;

      if (/^h[1-6]$/i.test(el.tagName)) out.push({ type: "heading", text });
      else out.push({ type: "paragraph", text });
    });

    // Elementor/jKit accordion bodies can be wrapped; as a safety net,
    // also sweep common accordion containers if includeHidden is true:
    if (includeHidden) {
      const accordionBodies = document.querySelectorAll(
        '.elementor-accordion .elementor-tab-content, ' +                  // Elementor
        '.jkit-accordion .card-body, .jkit-accordion .card-expand, ' +     // Jeg/JKIT
        '.wp-block-accordion .wp-block-accordion__content'                 // Gutenberg accordion plugins
      );
      accordionBodies.forEach((el) => {
        const text = getCleanText(el, true);
        if (text) out.push({ type: "paragraph", text });
      });
    }

    return out;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "EXTRACT_PAGE_BLOCKS") {
      try {
        const includeHidden = !!msg.includeHidden;
        const blocks = collectBlocks(includeHidden);
        sendResponse({ ok: true, blocks, url: location.href, title: document.title || "" });
      } catch (e) {
        sendResponse({ ok: false, error: String(e) });
      }
      return true;
    }
  });
})();
