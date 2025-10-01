// src/background.js
import { SYSTEM_PROMPT, USER_PROMPT_TEMPLATE } from "./prompts.js";
import { DEFAULTS } from "./defaults.js";

function maskKey(k = "") { const s = (k || "").trim(); return s ? `${s.slice(0, 6)}…${s.slice(-4)}` : "(empty)"; }
const log  = (...a) => DEFAULTS.debug && console.log("[LexiGuard]", ...a);
const warn = (...a) => DEFAULTS.debug && console.warn("[LexiGuard]", ...a);
const err  = (...a) => DEFAULTS.debug && console.error("[LexiGuard]", ...a);

const FALLBACK_MODELS = ["llama-3.1-70b-versatile","meta-llama/llama-4-scout-17b-16e-instruct"];

chrome.runtime.onInstalled.addListener(async (details) => {
  const current = await chrome.storage.local.get(["groqApiKey","groqModel","redact","lockSettings","debug","storageVersion"]);
  const needMigration = typeof current.storageVersion !== "number" || current.storageVersion < DEFAULTS.STORAGE_VERSION;
  if (details.reason === "install" || needMigration) {
    await chrome.storage.local.set({
      groqApiKey: DEFAULTS.groqApiKey,
      groqModel: DEFAULTS.groqModel,
      redact: DEFAULTS.redact,
      lockSettings: DEFAULTS.lockSettings,
      debug: !!DEFAULTS.debug,
      storageVersion: DEFAULTS.STORAGE_VERSION
    });
    log(`Seeded/migrated → model: ${DEFAULTS.groqModel}, key: ${maskKey(DEFAULTS.groqApiKey)}`);
  }
});

async function getSettings() {
  let { groqApiKey, groqModel, redact, debug } = await chrome.storage.local.get({
    groqApiKey: DEFAULTS.groqApiKey, groqModel: DEFAULTS.groqModel, redact: DEFAULTS.redact, debug: !!DEFAULTS.debug
  });
  groqApiKey = (groqApiKey || "").trim();
  if (!/^gsk_[A-Za-z0-9_]+$/.test(groqApiKey)) { warn("Stored key invalid. Overwriting with DEFAULTS."); groqApiKey = (DEFAULTS.groqApiKey || "").trim(); await chrome.storage.local.set({ groqApiKey }); }
  if (!groqModel) { groqModel = DEFAULTS.groqModel; await chrome.storage.local.set({ groqModel }); }
  log("Settings → model:", groqModel, "redact:", redact, "debug:", debug, "key:", maskKey(groqApiKey));
  return { groqApiKey, groqModel, redact, debug };
}

const GROQ_BASE = "https://api.groq.com/openai/v1";
async function groqChat({ apiKey, model, system, user }) {
  const resp = await fetch(`${GROQ_BASE}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({ model, temperature: 0.2, messages: [{ role:"system", content:system }, { role:"user", content:user }], response_format: { type:"json_object" } })
  });
  const text = await resp.text();
  if (!resp.ok) { err("Groq error", resp.status, text); throw new Error(JSON.stringify({ status: resp.status, body: text })); }
  return JSON.parse(text);
}
async function callGroqWithFallback({ apiKey, preferredModel, system, user }) {
  const tried = []; const candidates = [preferredModel, ...FALLBACK_MODELS.filter(m => m !== preferredModel)];
  for (const model of candidates) {
    tried.push(model);
    try {
      const data = await groqChat({ apiKey, model, system, user });
      await chrome.storage.local.set({ groqModel: model });
      return data.choices?.[0]?.message?.content || "";
    } catch (e) {
      const s = String(e);
      if (s.includes("decommissioned") || s.includes("not found") || s.includes("model ")) continue;
      throw new Error(`Groq call failed for model ${model}. Tried: ${tried.join(", ")}. Error: ${s}`);
    }
  }
  throw new Error(`No available models worked. Tried: ${tried.join(", ")}`);
}
async function verifyGroqKey(apiKey) {
  const r = await fetch(`${GROQ_BASE}/models`, { headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" } });
  const body = await r.text();
  if (r.status === 401) throw new Error(`Auth check failed (401). ${body}`);
  if (!r.ok) throw new Error(`Auth check failed (${r.status}). ${body}`);
  return true;
}
async function sendToContent(tabId, msg) {
  try { return await chrome.tabs.sendMessage(tabId, msg); }
  catch {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["src/content.js"] });
    await new Promise(r => setTimeout(r, 50));
    return await chrome.tabs.sendMessage(tabId, msg);
  }
}
function chunkBlocks(blocks, maxChars = 9000) {
  const chunks = []; let buf = []; let size = 0;
  blocks.forEach((b, index) => {
    const s = (b.text || "").length + 80; const withIndex = { ...b, index };
    if (size + s > maxChars && buf.length) { chunks.push(buf); buf = [withIndex]; size = s; }
    else { buf.push(withIndex); size += s; }
  });
  if (buf.length) chunks.push(buf);
  return chunks;
}
function redactPII(text) {
  return text.replace(/\b[\w.-]+@[\w.-]+\.\w+\b/g, "[redacted-email]").replace(/\b(\+?\d[\d\s().-]{7,})\b/g, "[redacted-phone]");
}
function safeJsonParse(s) {
  try { return JSON.parse(s); } catch {}
  const stripped = s.replace(/```json|```/g, ""); try { return JSON.parse(stripped); } catch {}
  const lastObj = stripped.lastIndexOf("}"); if (lastObj > 0) { try { return JSON.parse(stripped.slice(0, lastObj + 1)); } catch {} }
  return null;
}

// ── message router: now accepts includeHidden from popup ──
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "ANALYZE_PAGE") {
    analyzeFlow({ includeHidden: !!msg.includeHidden })
      .then(sendResponse)
      .catch(e => sendResponse({ ok:false, error:String(e) }));
    return true;
  }
});

async function analyzeFlow({ includeHidden }) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { ok:false, error:"No active tab" };
  const tabUrl = tab.url || "";
  if (!/^https?:|^file:/.test(tabUrl)) return { ok:false, error:"This page type blocks content scripts. Open a normal http(s) page and try again." };

  const { groqApiKey, groqModel, redact } = await getSettings();
  await verifyGroqKey(groqApiKey);

  // *** pass includeHidden to content script ***
  const extractRes = await sendToContent(tab.id, { type:"EXTRACT_PAGE_BLOCKS", includeHidden });
  if (!extractRes?.ok) return { ok:false, error: extractRes?.error || "Extraction failed" };
  const { blocks, url, title } = extractRes;

  const prepared = blocks.map(b => ({ type: b.type, text: redact ? redactPII(b.text) : b.text }));
  const chunks = chunkBlocks(prepared, 9000);
  const aggregate = [];

  for (const c of chunks) {
    const userPrompt = USER_PROMPT_TEMPLATE(c.map((b,i)=>({ index:b.index ?? i, type:b.type, text:b.text })));
    const raw = await callGroqWithFallback({ apiKey: groqApiKey, preferredModel: groqModel, system: SYSTEM_PROMPT, user: userPrompt });
    const parsed = safeJsonParse(raw);
    if (!parsed?.blocks) throw new Error("Model returned invalid JSON");
    aggregate.push(...parsed.blocks);
  }

  aggregate.sort((a,b)=>a.index-b.index);
  const improved = aggregate.map(b=>({ index:b.index, type:b.type, original: prepared[b.index]?.text || "", improved: b.improved || "", notes: Array.isArray(b.notes)? b.notes: [] }));
  return { ok:true, data:{ url, title, improved } };
}
