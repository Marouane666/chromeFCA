const apiKeyEl = document.getElementById("apiKey");
const modelEl = document.getElementById("model");
const redactEl = document.getElementById("redact");
const statusEl = document.getElementById("status");
const saveBtn = document.getElementById("saveBtn");

async function load() {
  const { groqApiKey, groqModel, redact } = await chrome.storage.local.get({
    groqApiKey: "", groqModel: "llama-3.1-70b-versatile", redact: true
  });
  apiKeyEl.value = groqApiKey || "";
  modelEl.value = groqModel || "llama-3.1-70b-versatile";
  redactEl.value = String(!!redact);
}

saveBtn.addEventListener("click", async () => {
  await chrome.storage.local.set({
    groqApiKey: apiKeyEl.value.trim(),
    groqModel: modelEl.value,
    redact: redactEl.value === "true"
  });
  statusEl.textContent = "Saved.";
  setTimeout(() => statusEl.textContent = "", 1500);
});

load();
