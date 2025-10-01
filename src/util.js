// simple visibility check (skip hidden text)
export function isVisible(el) {
  if (!el || el.nodeType !== 1) return false;
  const style = window.getComputedStyle(el);
  if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity) === 0) return false;
  // skip zero-size / off-screen
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

// naive PII redaction (client-side privacy)
export function redactPII(text) {
  return text
    .replace(/\b[\w.-]+@[\w.-]+\.\w+\b/g, "[redacted-email]")
    .replace(/\b(\+?\d[\d\s().-]{7,})\b/g, "[redacted-phone]");
}

// char-based chunking (safe default ~10k chars/chunk)
export function chunkBlocks(blocks, maxChars = 10000) {
  const chunks = [];
  let buf = [];
  let size = 0;
  blocks.forEach(b => {
    const s = (b.text || "").length + 80; // overhead
    if (size + s > maxChars && buf.length) {
      chunks.push(buf);
      buf = [b];
      size = s;
    } else {
      buf.push(b);
      size += s;
    }
  });
  if (buf.length) chunks.push(buf);
  return chunks;
}

// try to parse JSON, attempt minor repairs
export function safeJsonParse(s) {
  try { return JSON.parse(s); } catch (e) {}
  // strip code fences
  const stripped = s.replace(/```json|```/g, "");
  try { return JSON.parse(stripped); } catch (e) {}
  // last-resort: bracket balancing
  const lastObj = stripped.lastIndexOf("}");
  if (lastObj > 0) {
    try { return JSON.parse(stripped.slice(0, lastObj + 1)); } catch (e) {}
  }
  return null;
}
