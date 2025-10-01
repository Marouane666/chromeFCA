// src/popup.js

const analyzeBtn = document.getElementById("analyzeBtn");
const includeHiddenChk = document.getElementById("includeHiddenChk");
const statusEl = document.getElementById("status");
const resultsEl = document.getElementById("results");
const listEl = document.getElementById("list");
const pageTitleEl = document.getElementById("pageTitle");
const pageUrlEl = document.getElementById("pageUrl");
const exportHtmlBtn = document.getElementById("exportHtmlBtn");
const exportPdfBtn = document.getElementById("exportPdfBtn");

let lastReport = null;

// -------- PDF loader (robust) --------
function isJsPdfLoaded() { return !!(window && window.jspdf && window.jspdf.jsPDF); }
async function ensureJsPdfLoaded() {
  if (isJsPdfLoaded()) return;
  const src = chrome.runtime.getURL("src/vendor/jspdf.umd.min.js");
  await new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = () => reject(new Error("Failed to load jsPDF UMD from " + src));
    document.head.appendChild(s);
  });
  if (!isJsPdfLoaded()) throw new Error("PDF library not loaded.");
}
function getJsPDF() {
  const klass = window?.jspdf?.jsPDF;
  if (!klass) throw new Error("PDF library not loaded.");
  return klass;
}

// -------- general helpers --------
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
function wrapText(doc, text, maxWidth) { return doc.splitTextToSize(text || "", maxWidth); }

// -------- events --------
analyzeBtn.addEventListener("click", async () => {
  statusEl.textContent = "Extracting and analysing…";
  listEl.innerHTML = "";
  resultsEl.classList.add("hidden");
  lastReport = null;

  try {
    const res = await chrome.runtime.sendMessage({
      type: "ANALYZE_PAGE",
      includeHidden: !!includeHiddenChk.checked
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

    lastReport = { url, title, improved, analyzedAt: new Date().toISOString() };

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

exportHtmlBtn.addEventListener("click", () => {
  if (!lastReport) return;
  const html = buildHtmlReport(lastReport);
  const blob = new Blob([html], { type: "text/html" });
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({
    url,
    filename: `LexiGuard_Report_${new Date().toISOString().slice(0,19).replace(/:/g,"-")}.html`,
    saveAs: true
  });
});

exportPdfBtn.addEventListener("click", async () => {
  if (!lastReport) return;
  try {
    await ensureJsPdfLoaded();
    const JsPDF = getJsPDF();
    const doc = new JsPDF({ unit: "pt", format: "a4" });
    const margin = 40;
    const contentWidth = 595 - margin * 2;
    let y = margin;

    doc.setFont("Helvetica", "bold"); doc.setFontSize(14);
    doc.text("LexiGuard Report (UK English)", margin, y); y += 18;

    doc.setFont("Helvetica", "normal"); doc.setFontSize(10);
    ["URL: " + lastReport.url,
     "Title: " + (lastReport.title || "(no title)"),
     "Analysed at: " + lastReport.analyzedAt].forEach(line => {
       wrapText(doc, line, contentWidth).forEach(l => { y += 14; if (y > 812) { doc.addPage(); y = margin; } doc.text(l, margin, y); });
    });

    y += 14; doc.setDrawColor(200); doc.line(margin, y, margin + contentWidth, y); y += 16;

    lastReport.improved.forEach((b, idx) => {
      doc.setFont("Helvetica", "bold"); doc.setFontSize(11);
      if (y > 800) { doc.addPage(); y = margin; }
      doc.text(`${b.type.toUpperCase()} #${b.index}`, margin, y); y += 16;

      doc.setFont("Helvetica", "normal"); doc.setFontSize(10);
      const origLines = wrapText(doc, String(b.original || ""), contentWidth);
      if (y + 14 * (origLines.length + 2) > 812) { doc.addPage(); y = margin; }
      doc.text("Original:", margin, y); y += 14;
      origLines.forEach(l => { if (y > 812) { doc.addPage(); y = margin; } doc.text(l, margin, y); y += 14; });

      y += 6; doc.setFont("Helvetica", "bold"); doc.text("Improved (UK):", margin, y); y += 14;
      doc.setFont("Helvetica", "normal");
      wrapText(doc, String(b.improved || ""), contentWidth).forEach(l => { if (y > 812) { doc.addPage(); y = margin; } doc.text(l, margin, y); y += 14; });

      if (Array.isArray(b.notes) && b.notes.length) {
        y += 8; doc.setFont("Helvetica", "bold"); doc.text("Notes:", margin, y); y += 14;
        doc.setFont("Helvetica", "normal");
        b.notes.forEach(n => { wrapText(doc, "• " + String(n || ""), contentWidth).forEach(l => { if (y > 812) { doc.addPage(); y = margin; } doc.text(l, margin, y); y += 14; }); });
      }

      y += 10; doc.setDrawColor(225); doc.line(margin, y, margin + contentWidth, y); y += 18;
      if (y > 760 && idx < lastReport.improved.length - 1) { doc.addPage(); y = margin; }
    });

    if (y > 780) { doc.addPage(); y = margin; }
    y += 10; doc.setFont("Helvetica", "italic"); doc.setFontSize(9);
    doc.text(wrapText(doc, "Draft suggestions only — not legal advice. FCA/SRA-aware tone rules applied.", contentWidth), margin, y);

    doc.save(`LexiGuard_Report_${new Date().toISOString().slice(0,19).replace(/:/g,"-")}.pdf`);
  } catch (e) {
    alert("Error: " + String(e));
  }
});
