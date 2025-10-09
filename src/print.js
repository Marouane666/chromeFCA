(function () {
  const app = document.getElementById("app");

  function showError(msg, err) {
    console.error("[LexiGuard][print]", msg, err || "");
    if (app) {
      app.innerHTML = `
        <h2>Print error</h2>
        <pre style="white-space:pre-wrap;background:#fee;border:1px solid #f99;padding:8px;border-radius:6px;">
${(msg || "Unknown error") + (err ? "\n" + String(err) : "")}
        </pre>
        <p>Go back to the popup and click <b>Export PDF</b> again after running an analysis.</p>
      `;
    }
  }

  function esc(s = "") {
    return String(s).replace(/[&<>"']/g, (m) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;"
    }[m]));
  }

  function buildFirmSummary(firm = {}, weights = {}) {
    const rows = [
      ["Company", firm.companyName],
      ["Trading name", firm.tradingName],
      ["Regulatory body", firm.regBody],
      ["Regulator website", firm.regLink],
      ["Company no.", firm.companyNumber],
      ["SRA no.", firm.sraNumber],
      ["FCA no.", firm.fcaNumber],
      ["VAT no.", firm.vatNumber],
      ["Address", firm.address],
      ["Phone", firm.phone],
      ["Email", firm.email],
      ["Website", firm.website],
      ["Disclosure", firm.disclosure],
      ["Strict mode", firm.strictMode ? "ON" : "OFF"],
      ["Weights", `FCA ${weights.fcaPct ?? 0}% / SRA ${weights.sraPct ?? 0}%`]
    ].filter(([, v]) => v != null && String(v).trim() !== "");

    return `
      <h2>Firm profile</h2>
      <table>
        <tbody>
          ${rows.map(([k, v]) =>
            `<tr><th style="width:180px;text-align:left;">${esc(k)}</th><td>${esc(v)}</td></tr>`
          ).join("")}
        </tbody>
      </table>
    `;
  }

  function buildBlocksTable(improved = []) {
    const body = improved.map((b) => `
      <tr>
        <td style="width:90px;"><small>${esc(b.type)} #${b.index}</small></td>
        <td style="white-space:pre-wrap;">${esc(b.original || "")}</td>
        <td style="white-space:pre-wrap;">${esc(b.improved || "")}</td>
        <td>${Array.isArray(b.notes) ? b.notes.map((n) => `• ${esc(n)}`).join("<br/>") : ""}</td>
      </tr>
    `).join("");

    return `
      <h2 class="page-break">Improvement details</h2>
      <table>
        <thead>
          <tr><th>Block</th><th>Original</th><th>Improved (UK)</th><th>Notes</th></tr>
        </thead>
        <tbody>${body}</tbody>
      </table>
      <p class="note">Draft suggestions only — not legal advice. FCA/SRA emphasis applied as configured.</p>
    `;
  }

  function renderAndPrint(payload) {
    if (!app) return;

    const { report, firm } = payload || {};
    if (!report || !Array.isArray(report.improved)) {
      showError("No report data found to print.");
      return;
    }

    const header = `
      <h1>LexiGuard Compliance Report</h1>
      <div class="meta">
        <div><b>Analysed at:</b> ${esc(report.analyzedAt || "")}</div>
        <div><b>URL:</b> <a href="${esc(report.url || "")}" target="_blank" rel="noreferrer">${esc(report.url || "")}</a></div>
        <div><b>Title:</b> ${esc(report.title || "(no title)")}</div>
      </div>
    `;

    app.innerHTML =
      header +
      buildFirmSummary(firm || {}, { fcaPct: report.fcaPct, sraPct: report.sraPct }) +
      buildBlocksTable(report.improved);

    // Clear stored payload to avoid stale prints later
    chrome.storage.local.remove("printReport", () => {
      // Allow layout, then invoke print
      setTimeout(() => {
        try {
          window.print();
          // Optional: close after printing
          setTimeout(() => window.close(), 500);
        } catch (e) {
          showError("Could not open the print dialog.", e);
        }
      }, 200);
    });
  }

  function bootstrap() {
    try {
      // Use callback style for maximum compatibility
      chrome.storage.local.get(["printReport"], (res) => {
        if (chrome.runtime.lastError) {
          showError("Could not read print data from storage.", chrome.runtime.lastError.message);
          return;
        }
        const payload = res && res.printReport;
        if (!payload) {
          showError("Nothing to print. Did you click Export PDF after analyzing?");
          return;
        }
        renderAndPrint(payload);
      });
    } catch (e) {
      showError("Unexpected error while bootstrapping print view.", e);
    }
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
