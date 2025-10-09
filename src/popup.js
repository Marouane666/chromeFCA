const analyzeBtn = document.getElementById("analyzeBtn");
const includeHiddenChk = document.getElementById("includeHiddenChk");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const listEl = document.getElementById("list");
const pageTitleEl = document.getElementById("pageTitle");
const pageUrlEl = document.getElementById("pageUrl");
const exportHtmlBtn = document.getElementById("exportHtmlBtn");
const exportPdfBtn = document.getElementById("exportPdfBtn");

const fcaRange = document.getElementById("fcaRange");
const sraRange = document.getElementById("sraRange");
const fcaPctLabel = document.getElementById("fcaPctLabel");
const sraPctLabel = document.getElementById("sraPctLabel");

const firmFields = [
  "companyName","tradingName","regBody","regLink","companyNumber","sraNumber","fcaNumber",
  "vatNumber","address","phone","email","website","disclosure","strictMode"
];

[fcaRange, sraRange].forEach(inp => {
  inp.addEventListener("input", () => {
    fcaPctLabel.textContent = `${fcaRange.value}%`;
    sraPctLabel.textContent = `${sraRange.value}%`;
  });
});

let lastReport = null;

// load/save firm profile
async function loadFirmProfile() {
  const stored = await chrome.storage.local.get(firmFields);
  firmFields.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.type === "checkbox") el.checked = !!stored[id];
    else if (stored[id] != null) el.value = stored[id];
  });
}
async function saveFirmProfile() {
  const toSave = {};
  firmFields.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    toSave[id] = (el.type === "checkbox") ? el.checked : (el.value || "");
  });
  await chrome.storage.local.set(toSave);
}
document.addEventListener("change", (e) => {
  if (firmFields.includes(e.target.id)) saveFirmProfile();
});
document.addEventListener("DOMContentLoaded", loadFirmProfile);

function escapeHtml(s) {
  return (s || "").replace(/[&<>"']/g, (m) => ({ "&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;" }[m]));
}
function buildHtmlReport(report) {
  const rows = report.improved.map(b => `
    <tr>
      <td style="vertical-align:top;"><small>${b.type} #${b.index}</small></td>
      <td style="white-space:pre-wrap;">${escapeHtml(b.original)}</td>
      <td style="white-space:pre-wrap;">${escapeHtml(b.improved)}</td>
      <td>${(b.notes||[]).map(n=>`<div>• ${escapeHtml(n)}</div>`).join("")}</td>
    </tr>`).join("");
  return `<!doctype html>
<html>
<head><meta charset="utf-8"><title>LexiGuard Report</title>
<style>
body{font:14px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif; padding:16px;}
table{width:100%; border-collapse:collapse;}
th,td{border:1px solid #ddd; padding:8px;}
th{background:#f8f8f8;}
</style></head>
<body>
<h1>LexiGuard Report (UK English)</h1>
<p><b>URL:</b> ${escapeHtml(report.url)}<br/>
<b>Title:</b> ${escapeHtml(report.title)}<br/>
<b>Analysed at:</b> ${escapeHtml(report.analyzedAt)}</p>
<table>
<thead><tr><th>Block</th><th>Original</th><th>Improved (UK)</th><th>Notes</th></tr></thead>
<tbody>${rows}</tbody>
</table>
<p><small>Draft suggestions only — not legal advice. FCA/SRA-aware tone rules applied.</small></p>
</body></html>`;
}

// ANALYZE
analyzeBtn.addEventListener("click", async () => {
  statusEl.textContent = "Extracting and analysing…";
  listEl.innerHTML = "";
  resultsEl.classList.add("hidden");
  lastReport = null;

  const fcaPct = Number(fcaRange.value);
  const sraPct = Number(sraRange.value);

  const firmProfile = {};
  firmFields.forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    firmProfile[id] = (el.type === "checkbox") ? el.checked : (el.value || "");
  });

  try {
    const res = await chrome.runtime.sendMessage({
      type: "ANALYZE_PAGE",
      includeHidden: !!includeHiddenChk.checked,
      fcaPct, sraPct,
      firmProfile
    });
    if (!res?.ok) {
      statusEl.textContent = `Error: ${res?.error || "Failed"}`;
      return;
    }
    statusEl.textContent = "Done.";
    resultsEl.classList.remove("hidden");

    const { url, title, improved } = res.data;
    pageTitleEl.textContent = title || "(no title)";
    pageUrlEl.textContent = url;

    lastReport = { url, title, improved, analyzedAt: new Date().toISOString(), fcaPct, sraPct, firmProfile };

    improved.forEach((b) => {
      const card = document.createElement("div");
      card.className = "block";
      card.innerHTML = `
        <div class="type">${b.type} • #${b.index}</div>
        <div class="original"><b>Original:</b> ${escapeHtml(b.original)}</div>
        <div class="improved"><b>Improved (UK):</b> ${escapeHtml(b.improved)}</div>
        ${b.notes?.length ? `<div class="notes"><b>Notes:</b> ${b.notes.map(n=>escapeHtml(n)).join("; ")}</div>` : ""}
      `;
      listEl.appendChild(card);
    });
  } catch (e) {
    statusEl.textContent = `Error: ${String(e)}`;
  }
});

// EXPORT HTML
exportHtmlBtn.addEventListener("click", () => {
  if (!lastReport) return;
  const html = buildHtmlReport(lastReport);
  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({
    url,
    filename: `LexiGuard_Report_${new Date().toISOString().slice(0,19).replace(/:/g,"-")}.html`,
    saveAs: true
  }, () => setTimeout(() => URL.revokeObjectURL(url), 4000));
});

// EXPORT PDF via PRINT VIEW
exportPdfBtn.addEventListener("click", async () => {
  if (!lastReport) { alert("Run Analyze first."); return; }
  // Stash the report for the print page to read
  const payload = {
    report: lastReport,
    firm: lastReport.firmProfile
  };
  await chrome.storage.local.set({ printReport: payload });
  const url = chrome.runtime.getURL("src/print.html");
  chrome.tabs.create({ url });
});
