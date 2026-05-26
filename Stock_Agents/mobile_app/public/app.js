const form = document.querySelector("#scanForm");
const inviteInput = document.querySelector("#inviteInput");
const symbolInput = document.querySelector("#symbolInput");
const thresholdInput = document.querySelector("#thresholdInput");
const scanButton = document.querySelector("#scanButton");
const installButton = document.querySelector("#installButton");
const statusBadge = document.querySelector("#statusBadge");
const summary = document.querySelector("#summary");
const priceValue = document.querySelector("#priceValue");
const verdictValue = document.querySelector("#verdictValue");
const resultsBody = document.querySelector("#resultsBody");

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/service-worker.js").catch(() => {});
  });
}

let installPrompt = null;
window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  installPrompt = event;
  installButton.hidden = false;
});

installButton.addEventListener("click", async () => {
  if (!installPrompt) return;
  installPrompt.prompt();
  await installPrompt.userChoice;
  installPrompt = null;
  installButton.hidden = true;
});

inviteInput.value = localStorage.getItem("diagnosisInviteCode") || "";

const timeframeNames = {
  OneMonth: "long term",
  OneWeek: "medium term",
  OneDay: "daily trend",
  OneHour: "short term",
  FifteenMinutes: "near term",
};

function describeSignal(row) {
  if (row.status === "insufficient_data") {
    return row.reason || "Not enough candles to judge this timeframe.";
  }

  if (row.interval === "OneMonth") {
    if (row.status === "death_cross") return "Long term trend not bullish.";
    if (row.crossedUp) return "Long term trend just turned bullish.";
    if (row.status === "golden_cross") return "Long term trend changing bullish.";
    if (row.status === "strong_golden_cross") return "Long term trend is bullish.";
  }

  const timeframe = timeframeNames[row.interval] || "trend";
  if (row.status === "death_cross") return `${timeframe} momentum not bullish.`;
  if (row.status === "golden_cross") return `${timeframe} trend changing bullish.`;
  if (row.status === "strong_golden_cross") return `${timeframe} trend is bullish.`;
  return "Signal is mixed.";
}

function setStatus(text, mode = "") {
  statusBadge.textContent = text;
  statusBadge.className = `badge ${mode}`.trim();
}

function formatNumber(value, digits = 3) {
  return Number.isFinite(value) ? value.toFixed(digits) : "-";
}

function formatPrice(value) {
  return Number.isFinite(value) ? `$${value.toFixed(2)}` : "Unavailable";
}

function renderError(message) {
  summary.hidden = true;
  resultsBody.innerHTML = `
    <tr>
      <td colspan="3" class="empty">${message}</td>
    </tr>
  `;
}

function renderResult(result) {
  summary.hidden = false;
  priceValue.textContent = formatPrice(result.lastTradePrice);
  verdictValue.textContent = result.verdict;
  resultsBody.innerHTML = result.intervals
    .map(
      (row) => `
        <tr>
          <td>${row.label}</td>
          <td class="description">${describeSignal(row)}</td>
          <td>${formatPrice(row.vwap)}</td>
        </tr>
      `,
    )
    .join("");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const symbol = symbolInput.value.trim().toUpperCase();
  if (!symbol) return;

  scanButton.disabled = true;
  setStatus("Scanning", "loading");
  resultsBody.innerHTML = `
    <tr>
      <td colspan="3" class="empty">Fetching market candles...</td>
    </tr>
  `;

  try {
    const inviteCode = inviteInput.value.trim();
    if (inviteCode) {
      localStorage.setItem("diagnosisInviteCode", inviteCode);
    }

    const response = await fetch("/api/scan", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Invite-Code": inviteCode,
      },
      body: JSON.stringify({
        symbol,
        strongGapThreshold: Number(thresholdInput.value || 0.1),
      }),
    });
    const payload = await response.json();
    if (!response.ok || payload.error) {
      throw new Error(payload.error || `Scan failed: HTTP ${response.status}`);
    }
    renderResult(payload);
    setStatus("Complete");
  } catch (error) {
    renderError(error.message || "Scan failed.");
    setStatus("Error", "error");
  } finally {
    scanButton.disabled = false;
  }
});
