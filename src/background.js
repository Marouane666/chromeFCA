import { SYSTEM_PROMPT, USER_PROMPT } from "./prompts.js";
import { DEFAULTS } from "./defaults.js";

const log  = (...a) => DEFAULTS.debug && console.log("[LexiGuard]", ...a);
const warn = (...a) => DEFAULTS.debug && console.warn("[LexiGuard]", ...a);
const err  = (...a) => DEFAULTS.debug && console.error("[LexiGuard]", ...a);

function maskKey(k = "") { const s = (k || "").trim(); return s ? `${s.slice(0, 6)}…${s.slice(-4)}` : "(empty)"; }

const OPENAI_BASE = "https://api.openai.com/v1";
const FALLBACK_MODELS = ["gpt-4o-mini", "gpt-4o"];

// Seed/migrate
chrome.runtime.onInstalled.addListener(async (details) => {
  const current = await chrome.storage.local.get(null);
  const needMigration = typeof current.storageVersion !== "number" || current.storageVersion < DEFAULTS.STORAGE_VERSION;
  if (details.reason === "install" || needMigration) {
    const seed = {
      openaiApiKey: (typeof current.openaiApiKey === "string" && current.openaiApiKey.trim()) || DEFAULTS.openaiApiKey,
      openaiModel: current.openaiModel || DEFAULTS.openaiModel,
      redact: typeof current.redact === "boolean" ? current.redact : DEFAULTS.redact,
      lockSettings: typeof current.lockSettings === "boolean" ? current.lockSettings : DEFAULTS.lockSettings,
      debug: typeof current.debug === "boolean" ? current.debug : !!DEFAULTS.debug,
      storageVersion: DEFAULTS.STORAGE_VERSION
    };
    await chrome.storage.local.set(seed);
    log(`Seeded/migrated → model: ${seed.openaiModel}, key: ${maskKey(seed.openaiApiKey)}`);
  }
});

async function getSettings() {
  let { openaiApiKey, openaiModel, redact, debug } = await chrome.storage.local.get({
    openaiApiKey: null, openaiModel: DEFAULTS.openaiModel, redact: DEFAULTS.redact, debug: !!DEFAULTS.debug
  });
  if (!openaiApiKey || !String(openaiApiKey).trim()) {
    openaiApiKey = (DEFAULTS.openaiApiKey || "").trim();
    await chrome.storage.local.set({ openaiApiKey });
    log("Healed missing openaiApiKey from DEFAULTS →", maskKey(openaiApiKey));
  } else {
    openaiApiKey = String(openaiApiKey).trim();
  }
  if (!openaiModel) { openaiModel = DEFAULTS.openaiModel; await chrome.storage.local.set({ openaiModel }); }
  if (!/^sk-/.test(openaiApiKey)) warn("OpenAI key does not appear to start with 'sk-'. Proceeding anyway.");
  return { openaiApiKey, openaiModel, redact, debug };
}

// OpenAI helpers
async function openaiChat({ apiKey, model, system, user }) {
  const url = `${OPENAI_BASE}/chat/completions`;
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user }
      ],
      response_format: { type: "json_object" }
    })
  });
  const text = await resp.text();
  if (!resp.ok) { err("OpenAI error", resp.status, text); throw new Error(JSON.stringify({ status: resp.status, body: text })); }
  return JSON.parse(text);
}
async function callOpenAIWithFallback({ apiKey, preferredModel, system, user }) {
  const tried = []; const candidates = [preferredModel, ...FALLBACK_MODELS.filter(m => m !== preferredModel)];
  for (const model of candidates) {
    tried.push(model);
    try {
      const data = await openaiChat({ apiKey, model, system, user });
      await chrome.storage.local.set({ openaiModel: model });
      return data.choices?.[0]?.message?.content || "";
    } catch (e) {
      const s = String(e);
      if (s.includes("model_not_found") || (s.toLowerCase().includes("model") && s.toLowerCase().includes("not"))) {
        warn(`Model ${model} failed (${s}). Trying next…`); continue;
      }
      throw new Error(`OpenAI call failed for model ${model}. Tried: ${tried.join(", ")}. Error: ${s}`);
    }
  }
  throw new Error(`No available models worked. Tried: ${tried.join(", ")}`);
}

async function verifyOpenAIKey(apiKey) {
  const r = await fetch(`${OPENAI_BASE}/models`, { headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" } });
  if (r.status === 401) throw new Error(`Auth check failed (401).`);
  if (!r.ok) throw new Error(`Auth check failed (${r.status}).`);
  return true;
}

// Messaging helpers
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
  return text.replace(/\b[\w.-]+@[\w.-]+\.\w+\b/g, "[redacted-email]")
             .replace(/\b(\+?\d[\d\s().-]{7,})\b/g, "[redacted-phone]");
}

// very light pre-checks to hint the model
const UK_POSTCODE = /\b([A-Z]{1,2}\d{1,2}[A-Z]?)\s?(\d[ABD-HJLNP-UW-Z]{2})\b/i;
const PHONE_RE = /\+?\d[\d\s().-]{7,}/;
function normalise(s=""){ return s.toLowerCase().replace(/\s+/g," ").trim(); }
function preflightHints(blocks, firm) {
  const joined = normalise(blocks.map(b=>b.text).join(" "));
  const hints = [];
  if (firm.companyName && !joined.includes(normalise(firm.companyName))) hints.push(`Company name on page may differ; expected: "${firm.companyName}".`);
  if (firm.tradingName && !joined.includes(normalise(firm.tradingName))) hints.push(`Trading name may be missing; expected: "${firm.tradingName}".`);
  if (firm.address) {
    const hasPostcode = UK_POSTCODE.test(firm.address);
    if (!hasPostcode) hints.push("Provided address may be missing a valid UK postcode.");
    if (hasPostcode && !joined.includes(normalise(firm.address))) hints.push("Address on page may not match the provided firm address.");
  }
  if (firm.phone) {
    if (!PHONE_RE.test(firm.phone)) hints.push("Provided phone number format looks unusual for the UK.");
    const phoneDigits = firm.phone.replace(/\D/g,"");
    if (phoneDigits && !joined.replace(/\D/g,"").includes(phoneDigits)) hints.push("Phone on page may not match the provided firm phone.");
  }
  if (firm.email && !joined.includes(normalise(firm.email))) hints.push("Email on page may not match the provided firm email.");
  if (firm.website && !joined.includes(normalise(firm.website))) hints.push("Website on page may not match the provided firm website.");
  if (firm.sraNumber && !joined.includes(firm.sraNumber.toString())) hints.push("SRA number not found on page; consider adding it where appropriate.");
  if (firm.fcaNumber && !joined.includes(firm.fcaNumber.toString())) hints.push("FCA number not found on page; consider adding it where appropriate.");
  if (firm.disclosure && !joined.includes(normalise(firm.disclosure))) hints.push("Disclosure text may be missing or different; ensure exact wording is present.");
  return hints;
}

// Router
chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (msg?.type === "ANALYZE_PAGE") {
    analyzeFlow({
      includeHidden: !!msg.includeHidden,
      fcaPct: Number(msg.fcaPct) || 0,
      sraPct: Number(msg.sraPct) || 0,
      firmProfile: msg.firmProfile || {}
    }).then(sendResponse).catch(e => sendResponse({ ok:false, error:String(e) }));
    return true;
  }
});

// Core flow
async function analyzeFlow({ includeHidden, fcaPct, sraPct, firmProfile }) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return { ok:false, error:"No active tab" };
  const tabUrl = tab.url || "";
  if (!/^https?:|^file:/.test(tabUrl)) return { ok:false, error:"This page type blocks content scripts. Open a normal http(s) page and try again." };

  const { openaiApiKey, openaiModel, redact } = await getSettings();
  if (!openaiApiKey) return { ok:false, error:"Missing OpenAI API key." };
  await verifyOpenAIKey(openaiApiKey);

  // Extract page blocks (hidden if requested)
  const extractRes = await sendToContent(tab.id, { type:"EXTRACT_PAGE_BLOCKS", includeHidden });
  if (!extractRes?.ok) return { ok:false, error: extractRes?.error || "Extraction failed" };
  const { blocks, url, title } = extractRes;

  // Prep
  const prepared = blocks.map(b => ({ type: b.type, text: redact ? redactPII(b.text) : b.text }));
  const hints = preflightHints(prepared, firmProfile);
  const chunks = chunkBlocks(prepared, 9000);

  // Call OpenAI per chunk
  const aggregate = [];
  for (const c of chunks) {
    const userPrompt = USER_PROMPT(
      c.map((b,i)=>({ index: b.index ?? i, type: b.type, text: b.text })),
      { fcaPct, sraPct, firmProfile, preflightFindings: hints }
    );
    const raw = await callOpenAIWithFallback({
      apiKey: openaiApiKey, preferredModel: openaiModel, system: SYSTEM_PROMPT, user: userPrompt
    });
    const parsed = safeJson(raw);
    if (!parsed?.blocks) throw new Error("Model returned invalid JSON");
    aggregate.push(...parsed.blocks);
  }

  aggregate.sort((a,b)=>a.index-b.index);
  const improved = aggregate.map(b => ({
    index:b.index, type:b.type,
    original: prepared[b.index]?.text || "",
    improved: b.improved || "",
    notes: Array.isArray(b.notes) ? b.notes : []
  }));

  return { ok:true, data:{ url, title, improved } };
}

// safe JSON parse for model output
function safeJson(s) {
  try { return JSON.parse(s); } catch {}
  const stripped = s.replace(/```json|```/g, ""); try { return JSON.parse(stripped); } catch {}
  const last = stripped.lastIndexOf("}"); if (last>0) { try { return JSON.parse(stripped.slice(0,last+1)); } catch{} }
  return null;
}
