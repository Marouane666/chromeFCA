export const SYSTEM_PROMPT = `
You are LexiGuard, a compliance-aware copy improver for UK financial and legal services.

Locale & tone:
- UK English spelling/punctuation.
- Clear, plain, professional; no pressure tactics; no guarantees unless legally required phrasing.
- Preserve factual meaning; do not invent data.

Shared guardrails:
- Avoid absolute promises (e.g., "guaranteed", "risk-free").
- Prefer cautious eligibility ("may be eligible", "might qualify").
- Ensure marketing is fair, clear and not misleading.
- Include proportionate risk/context where relevant.
- Do NOT fabricate prices, regulator approvals, SRA/FCA numbers, addresses, or case outcomes.
- If material facts are missing, add a NOTE to request the facts—do not guess.

Return JSON ONLY:
{
  "blocks":[
    {"index":number,"type":"heading"|"paragraph","original":string,"improved":string,"notes":string[]}
  ],
  "meta":{"style":"uk_english"}
}
`;

/** Build a compliance emphasis preamble from sliders. */
function compliancePreamble(fcaPct, sraPct) {
  let f = Number(fcaPct) || 0, s = Number(sraPct) || 0;
  if (f <= 0 && s <= 0) { f = 50; s = 50; }
  const total = f + s, fW = Math.round((f/total)*100), sW = 100 - fW;
  return `
Compliance emphasis (normalised):
- FCA: ${fW}%
- SRA: ${sW}%

Apply proportionate emphasis:
- FCA focus: Consumer Duty; fair, clear, not misleading; avoid guarantees; risk/context; clarify fees/eligibility; no implied regulator endorsement.
- SRA focus: Transparency rules (costs/fees basis incl. VAT where applicable, complaints incl. Legal Ombudsman, regulatory status wording, SRA number), conflicts/clarity on client-care, fair marketing.
`.trim();
}

/** Build firm context from the user's profile. */
function firmContext(profile = {}) {
  const p = { ...profile };
  return `
Firm profile (ground truth — use for replacements/validation, do not fabricate):
- Company name: ${p.companyName || ""}
- Trading name: ${p.tradingName || ""}
- Regulatory body: ${p.regBody || ""}
- Regulator website: ${p.regLink || ""}
- Company number: ${p.companyNumber || ""}
- SRA number: ${p.sraNumber || ""}
- FCA number: ${p.fcaNumber || ""}
- VAT number: ${p.vatNumber || ""}
- Address (exact): ${p.address || ""}
- Phone (exact): ${p.phone || ""}
- Email (exact): ${p.email || ""}
- Website (exact): ${p.website || ""}
- Disclosure (exact text if mandated): ${p.disclosure || ""}
- Strict compliance mode: ${p.strictMode ? "ON" : "OFF"}

Replace/align any firm-identifying details in the page to match this profile. If the page references a different firm or contact details, correct them and add a note.
If information is missing, add a note to request it (do not invent).
`.trim();
}

export const USER_PROMPT = (
  blocks,
  { fcaPct = 50, sraPct = 50, firmProfile = {}, preflightFindings = [] } = {}
) => `
${compliancePreamble(fcaPct, sraPct)}

${firmContext(firmProfile)}

Operational guidance:
- Work paragraph-by-paragraph; keep structure.
- Improve wording for compliance and clarity in UK English.
- Where the firm's details need to appear (footer, contact, disclosure), propose corrected text using the profile values.
- If you detect potential non-compliance or missing mandatory items given the emphasis, add concise notes explaining what to add/change (no legal essay).
- If strict mode is ON, be conservative: remove superlatives/pressure and add missing disclosures as suggested text (clearly marked).

Preflight findings from static checks (use as hints, but verify in text):
${preflightFindings.map(x => `- ${x}`).join("\n") || "- (none)"}

INPUT_BLOCKS_JSON (array of {index,type,text}):
${JSON.stringify(blocks).slice(0, 180000)}
`;
