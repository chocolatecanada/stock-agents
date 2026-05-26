import { createServer } from "node:http";
import { readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = fileURLToPath(new URL(".", import.meta.url));
const publicDir = resolve(__dirname, "public");
const port = Number(process.env.PORT || 3010);
const host = process.env.HOST || "0.0.0.0";
const localConfigFile = resolve(__dirname, "local-config.json");
const defaultAuthEndpoint = "https://login.example.com/oauth2/token";
let runtimeRefreshToken = process.env.HUNTER_REFRESH_TOKEN || null;

const intervals = [
  ["OneMonth", "Monthly"],
  ["OneWeek", "Weekly"],
  ["OneDay", "Daily"],
  ["OneHour", "Hourly"],
  ["FifteenMinutes", "15 minute"],
];

const daysByInterval = {
  OneMonth: 2200,
  OneWeek: 730,
  OneDay: 200,
  OneHour: 40,
  FifteenMinutes: 5,
};

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
};

function sendJson(response, statusCode, payload) {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(payload));
}

function collectBody(request) {
  return new Promise((resolveBody, reject) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
      if (body.length > 20_000) {
        reject(new Error("Request body is too large."));
        request.destroy();
      }
    });
    request.on("end", () => resolveBody(body));
    request.on("error", reject);
  });
}

async function serveStatic(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  const requestedPath = url.pathname === "/" ? "/index.html" : url.pathname;
  const filePath = resolve(join(publicDir, requestedPath));

  if (!filePath.startsWith(publicDir)) {
    response.writeHead(403);
    response.end("Forbidden");
    return;
  }

  try {
    const body = await readFile(filePath);
    response.writeHead(200, {
      "Content-Type": mimeTypes[extname(filePath)] || "application/octet-stream",
      "Cache-Control": "no-store",
    });
    response.end(body);
  } catch {
    response.writeHead(404);
    response.end("Not found");
  }
}

async function loadLocalConfig() {
  try {
    return JSON.parse(await readFile(localConfigFile, "utf8"));
  } catch {
    return {};
  }
}

async function requireInviteCode(request) {
  const localConfig = await loadLocalConfig();
  const inviteCode = process.env.APP_INVITE_CODE || localConfig.inviteCode;
  if (!inviteCode) return;

  const providedCode = request.headers["x-invite-code"];
  if (providedCode !== inviteCode) {
    const error = new Error("Invite code is required.");
    error.statusCode = 401;
    throw error;
  }
}

async function getSession(tokenFile) {
  let refreshToken = runtimeRefreshToken;
  if (!refreshToken) {
    if (!tokenFile || !existsSync(tokenFile)) {
      throw new Error("Credential source was not found on the server.");
    }
    refreshToken = (await readFile(tokenFile, "utf8")).trim();
  }
  if (!refreshToken) {
    throw new Error("Credential value is empty on the server.");
  }

  const localConfig = await loadLocalConfig();
  const authUrl = new URL(
    process.env.HUNTER_AUTH_ENDPOINT ||
      localConfig.authEndpoint ||
      defaultAuthEndpoint,
  );
  authUrl.searchParams.set("grant_type", "refresh_token");
  authUrl.searchParams.set("refresh_token", refreshToken);

  const authResponse = await fetch(authUrl);
  if (!authResponse.ok) {
    throw new Error(`Market-data authentication failed: HTTP ${authResponse.status}`);
  }

  const data = await authResponse.json();
  runtimeRefreshToken = data.refresh_token;
  if (tokenFile) {
    await writeFile(tokenFile, data.refresh_token, "utf8");
  }
  return { server: data.api_server, token: data.access_token };
}

async function marketDataJson(url, token) {
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    throw new Error(`Market-data request failed: HTTP ${response.status}`);
  }

  return response.json();
}

function ema(values, span) {
  const alpha = 2 / (span + 1);
  const result = [];
  for (const value of values) {
    if (result.length === 0) {
      result.push(value);
    } else {
      result.push(value * alpha + result[result.length - 1] * (1 - alpha));
    }
  }
  return result;
}

function calculateMacdGap(closes) {
  const ema12 = ema(closes, 12);
  const ema26 = ema(closes, 26);
  const difSeries = closes.map((_, index) => ema12[index] - ema26[index]);
  const deaSeries = ema(difSeries, 9);
  const dif = difSeries[difSeries.length - 1];
  const dea = deaSeries[deaSeries.length - 1];
  const previousDif = difSeries[difSeries.length - 2];
  const previousDea = deaSeries[deaSeries.length - 2];
  const previousGap = previousDif - previousDea;
  const gap = dif - dea;
  return { dif, dea, gap, previousGap, crossedUp: previousGap <= 0 && gap > 0 };
}

function calculateVwap(candles) {
  let totalValue = 0;
  let totalVolume = 0;
  for (const candle of candles) {
    const close = Number(candle.close);
    const volume = Number(candle.volume || 0);
    if (Number.isFinite(close) && Number.isFinite(volume) && volume > 0) {
      totalValue += close * volume;
      totalVolume += volume;
    }
  }
  return totalVolume > 0 ? totalValue / totalVolume : null;
}

function classifyGap(gap, strongGapThreshold) {
  if (gap > strongGapThreshold) return "strong_golden_cross";
  if (gap > 0) return "golden_cross";
  return "death_cross";
}

async function getSymbolId(server, token, symbol) {
  const url = new URL("v1/symbols", server);
  url.searchParams.set("names", symbol);
  const data = await marketDataJson(url, token);
  if (!data.symbols?.length) {
    throw new Error(`No market symbol found for ${symbol}.`);
  }
  return data.symbols[0].symbolId;
}

async function getLastTradePrice(server, token, symbolId) {
  const data = await marketDataJson(new URL(`v1/markets/quotes/${symbolId}`, server), token);
  return data.quotes?.[0]?.lastTradePrice ?? null;
}

async function scanInterval(server, token, symbolId, interval, label, strongGapThreshold) {
  const now = new Date();
  const start = new Date(now);
  start.setUTCDate(start.getUTCDate() - (daysByInterval[interval] || 5));
  start.setUTCHours(5, 0, 0, 0);

  const url = new URL(`v1/markets/candles/${symbolId}`, server);
  url.searchParams.set("startTime", start.toISOString());
  url.searchParams.set("endTime", now.toISOString());
  url.searchParams.set("interval", interval);

  const data = await marketDataJson(url, token);
  const candles = data.candles || [];

  if (candles.length < (interval === "OneMonth" ? 10 : 35)) {
    return {
      interval,
      label,
      status: "insufficient_data",
      dif: null,
      dea: null,
      gap: null,
      vwap: null,
      candleCount: candles.length,
      reason: "MACD needs at least 35 candles for this scan.",
    };
  }

  const closes = candles.map((candle) => Number(candle.close));
  const macd = calculateMacdGap(closes);
  const vwap = calculateVwap(candles);
  return {
    interval,
    label,
    status: classifyGap(macd.gap, strongGapThreshold),
    dif: macd.dif,
    dea: macd.dea,
    gap: macd.gap,
    vwap,
    previousGap: macd.previousGap,
    crossedUp: macd.crossedUp,
    candleCount: candles.length,
  };
}

function buildVerdict(results) {
  const isBullish = (result) =>
    ["golden_cross", "strong_golden_cross"].includes(result?.status);
  const isDead = (result) => result?.status === "death_cross";
  const monthly = results.find((result) => result.interval === "OneMonth");
  const weekly = results.find((result) => result.interval === "OneWeek");
  const daily = results.find((result) => result.interval === "OneDay");
  const hourly = results.find((result) => result.interval === "OneHour");
  const fifteenMinute = results.find((result) => result.interval === "FifteenMinutes");
  const orderedResults = [monthly, weekly, daily, hourly, fifteenMinute];
  const risk = "⚠️ DISCLAIMER\nThis is not for real stock trading. Trade at your own risk.";
  const withDiscipline = (message) => `${risk}\n\n${message}`;

  if (orderedResults.some((result) => !result)) {
    return "⚠️ 错误：数据获取不全，无法进行完整的多维判定。";
  }

  if (orderedResults.every(isBullish)) {
    return withDiscipline(
      "👑 Judgement: Five-dimensional resonance, all timeframes are golden crosses! This is a true decisive strike.\n" +
      "🎯 Execution: Strong Buy! Once price is confirmed above intraday VWAP, act decisively.\n\n" +
      "👑 判定：五维共振，全线金叉！这是真正的‘一剑封喉’。\n" +
      "🎯 执行：强烈买入 (Strong Buy)！确认价格在日内 VWAP 之上即可果断出击。"
    );
  }

  if (orderedResults.slice(0, 4).every(isBullish)) {
    return withDiscipline(
      "📈 Judgement: The four core timeframes are aligned bullish, and the trend is upward.\n" +
      "🎯 Execution: Buy! Enter with the trend using intraday VWAP support.\n\n" +
      "📈 判定：四大核心周期多头排列，趋势向上。\n" +
      "🎯 执行：买入 (Buy)！依托日内 VWAP 支撑顺势入场。"
    );
  }

  if (
    orderedResults.slice(0, 3).every(isBullish) &&
    !isBullish(hourly) &&
    !isBullish(fifteenMinute)
  ) {
    return withDiscipline(
      "📉 Judgement: Major timeframes remain bullish, while short cycles (hourly and 15-minute) are in a death-cross washout. This may be a high-quality intraday entry point.\n" +
      "🎯 Execution: Build positions in batches. Look for stabilization near VWAP and scale in gradually.\n\n" +
      "📉 判定：大级别多头完好，短周期(小时和15分)正在死叉洗盘。潜在的日内优质买点。\n" +
      "🎯 执行：分批建仓 (Build positions in batches)。在 VWAP 附近寻找企稳机会，分级买入。"
    );
  }

  if (isDead(monthly)) {
    return withDiscipline(
      "⚠️ Caution: The monthly long-term trend has not turned bullish yet. The current rise is still a long-term rebound. Do not chase high with a heavy position.\n\n" +
      "⚠️ 警惕：月线大趋势尚未翻转，目前的上涨仍属长线反弹。切勿重仓追高。"
    );
  }

  return withDiscipline(
    "📊 Judgement: The current pattern is in a transition phase with mixed bullish and bearish signals. Stay disciplined and wait patiently for a clear signal.\n\n" +
    "📊 判定：当前形态处于多空交织的过渡期。严格管住手，耐心等待清晰信号。"
  );
}

async function scanSymbol({ symbol, strongGapThreshold }) {
  const target = String(symbol || "").trim().toUpperCase();
  if (!/^[A-Z0-9. -]{1,20}$/.test(target)) {
    throw new Error("Enter a valid stock symbol.");
  }

  const localConfig = await loadLocalConfig();
  const tokenFile = process.env.HUNTER_TOKEN_FILE || localConfig.tokenFile || null;
  if (!runtimeRefreshToken && !tokenFile) {
    throw new Error(
      "Configure HUNTER_REFRESH_TOKEN or HUNTER_TOKEN_FILE on the server.",
    );
  }

  const session = await getSession(tokenFile);
  const symbolId = await getSymbolId(session.server, session.token, target);
  const lastTradePrice = await getLastTradePrice(session.server, session.token, symbolId);
  const results = [];

  for (const [interval, label] of intervals) {
    results.push(
      await scanInterval(
        session.server,
        session.token,
        symbolId,
        interval,
        label,
        strongGapThreshold,
      ),
    );
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 500));
  }

  return {
    symbol: target,
    symbolId,
    lastTradePrice,
    intervals: results,
    verdict: buildVerdict(results),
    scannedAt: new Date().toISOString(),
  };
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "POST" && request.url.startsWith("/api/scan")) {
      await requireInviteCode(request);
      const body = await collectBody(request);
      const payload = body ? JSON.parse(body) : {};
      const result = await scanSymbol({
        symbol: payload.symbol,
        strongGapThreshold: Number(payload.strongGapThreshold || 0.1),
      });
      sendJson(response, 200, result);
      return;
    }

    if (request.method === "GET") {
      await serveStatic(request, response);
      return;
    }

    response.writeHead(405);
    response.end("Method not allowed");
  } catch (error) {
    sendJson(response, error.statusCode || 500, {
      error: error instanceof Error ? error.message : "Unknown server error.",
    });
  }
});

server.listen(port, host, () => {
  console.log(`Diagnosis_My_Stock mobile app running at http://${host}:${port}`);
  console.log(`On this computer, open http://127.0.0.1:${port}`);
  console.log("On your phone, use this computer's local network IP address with the same port.");
});
