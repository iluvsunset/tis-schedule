/**
 * Cloudflare Worker: TIS Schedule Auto Sync, Webhook & Live ICS Feed
 *
 * Features:
 * 1. Auto-discovers the newest visible tab in the TIS Google Sheet.
 * 2. Runs Cron check every 15 minutes + Webhook (`POST /api/webhook/sync`).
 * 3. Pushes parsed 11.1-TN & 11.2-XH periods to `env.GCAL_WEBHOOK_URL` (e.g. Google Apps Script Web App)
 *    AND/OR directly syncs to Google Calendar REST API v3 when `env.GOOGLE_SERVICE_ACCOUNT_JSON` is set.
 * 4. Serves dynamic `.ics` feeds at `/api/calendar/11.1-tn.ics` and `/api/calendar/11.2-xh.ics`.
 *
 * All calendar IDs and secrets live exclusively in Cloudflare Secrets / `.dev.vars` (never hardcoded).
 */

const DEFAULT_SHEET_ID = "1H5U71l1QHVPwCBg9c3KPaADG_jjaaRmxfsCNIXpBQJ4";
const DEFAULT_TIMEZONE = "Asia/Ho_Chi_Minh";
const PARSER_VERSION = "v6";
const MANAGED_TAG_RE = /^((?:Tiết \d+(?:-\d+)? \((?:Sáng|Chiều)\))|(?:Cả ngày \((?:Nghỉ lễ|Lễ hội)\)))/m;

const SUBJECT_COLOR_MAP = {
  math: "1",
  cs: "1",
  biology: "2",
  science: "2",
  homeroom: "3",
  literature: "4",
  humanities: "4",
  activity: "5",
  chemistry: "6",
  english: "7",
  physics: "9",
  pe: "10",
  event: "11",
  festival: "11",
  holiday: "2",
  exam: "5",
};

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(checkGoogleSheetForUpdates(env, { forceSync: false }));
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Webhook-Secret",
    };

    if (request.method === "OPTIONS") {
      return new Response(null, { headers: corsHeaders });
    }

    // 1. Authenticated Webhook Trigger: POST /api/webhook/sync
    if ((url.pathname === "/api/webhook/sync" || url.pathname === "/webhook/sync") && request.method === "POST") {
      const provided =
        request.headers.get("X-Webhook-Secret") ||
        (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "") ||
        url.searchParams.get("secret") ||
        "";

      if (env.GCAL_WEBHOOK_SECRET && provided !== env.GCAL_WEBHOOK_SECRET) {
        return jsonResponse({ success: false, error: "Unauthorized" }, 401, corsHeaders);
      }

      const forceSync = url.searchParams.get("force") !== "0";
      const result = await checkGoogleSheetForUpdates(env, { forceSync });
      return jsonResponse(result, result.success ? 200 : 500, corsHeaders);
    }

    // 2. Manual Sync Trigger: GET /api/sync or /sync
    if (url.pathname === "/api/sync" || url.pathname === "/sync") {
      const forceParam = url.searchParams.get("force") === "1";
      const provided =
        request.headers.get("X-Webhook-Secret") ||
        (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "") ||
        url.searchParams.get("secret") ||
        "";
      const authorizedForForce = !env.GCAL_WEBHOOK_SECRET || provided === env.GCAL_WEBHOOK_SECRET;
      const result = await checkGoogleSheetForUpdates(env, {
        forceSync: forceParam && authorizedForForce,
      });
      return jsonResponse(result, result.success ? 200 : 500, corsHeaders);
    }

    // 3. Status Endpoint: GET /api/status or /status
    if (url.pathname === "/api/status" || url.pathname === "/status") {
      const lastHash = env.SCHEDULE_KV ? await env.SCHEDULE_KV.get("last_sheet_hash") : "KV_NOT_BOUND";
      const lastSync = env.SCHEDULE_KV ? await env.SCHEDULE_KV.get("last_sync_time") : "N/A";
      const lastTab = env.SCHEDULE_KV ? await env.SCHEDULE_KV.get("last_active_tab") : "N/A";
      return jsonResponse({ status: "running", lastSync, lastHash, lastTab }, 200, corsHeaders);
    }

    // 4. Live Dynamic ICS Feeds: GET /api/calendar/:classId.ics
    if (url.pathname === "/api/calendar/11.1-tn.ics" || url.pathname === "/api/calendar/11.2-xh.ics") {
      const classId = url.pathname.includes("11.2-xh") ? "11.2-xh" : "11.1-tn";
      const sheetId = env.TIS_SHEET_ID || DEFAULT_SHEET_ID;
      const latestTab = await getLatestSheetGid(sheetId);
      const csvText = await fetchSheetCsv(sheetId, latestTab.gid);
      const parsed = parseSheetCsvForClass(csvText, classId, latestTab.name);
      const icsBody = buildIcsDocument(parsed.events, classId, latestTab.name);
      return new Response(icsBody, {
        status: 200,
        headers: {
          ...corsHeaders,
          "Content-Type": "text/calendar; charset=utf-8",
          "Cache-Control": "public, max-age=300",
        },
      });
    }

    // 5. Serve Frontend Assets (when ASSETS is bound)
    if (env.ASSETS) {
      const response = await env.ASSETS.fetch(request);
      if (response.status === 404 && request.method === "GET") {
        const spaUrl = new URL(request.url);
        spaUrl.pathname = "/index.html";
        return env.ASSETS.fetch(new Request(spaUrl.toString(), request));
      }
      return response;
    }

    return new Response("TIS Schedule Sync Worker Active", { status: 200 });
  },
};

function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...extraHeaders, "Content-Type": "application/json" },
  });
}

async function getLatestSheetGid(sheetId) {
  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`, {
      headers: { "User-Agent": "TIS-Schedule-Sync-Bot/2.0" },
    });
    if (!res.ok) return { gid: "1555268586", name: "Tuần 21" };

    const html = await res.text();
    const regex = /items\.push\(\{[^}]*name:\s*"([^"]+)"[^}]*gid:\s*"([0-9]+)"/g;
    let match;
    const sheets = [];
    while ((match = regex.exec(html)) !== null) {
      sheets.push({ name: match[1].replace(/\\\//g, "/").trim(), gid: match[2] });
    }
    if (sheets.length > 0) {
      return sheets[sheets.length - 1];
    }
  } catch (e) {
    console.warn("Could not auto-detect sheet tab:", e);
  }
  return { gid: "1555268586", name: "Tuần 21" };
}

async function fetchSheetCsv(sheetId, gid) {
  const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${gid}`;
  const response = await fetch(csvUrl, {
    headers: { "User-Agent": "TIS-Schedule-Sync-Bot/2.0" },
  });
  if (!response.ok) {
    throw new Error(`Google Sheets HTTP ${response.status}`);
  }
  return response.text();
}

async function checkGoogleSheetForUpdates(env, options = {}) {
  const forceSync = Boolean(options.forceSync);
  const sheetId = env.TIS_SHEET_ID || DEFAULT_SHEET_ID;
  const timeZone = env.TIS_TIMEZONE || DEFAULT_TIMEZONE;

  try {
    const latestTab = await getLatestSheetGid(sheetId);
    const csvText = await fetchSheetCsv(sheetId, latestTab.gid);

    const msgUint8 = new TextEncoder().encode(`${PARSER_VERSION}:${latestTab.name}:${latestTab.gid}:${csvText}`);
    const hashBuffer = await crypto.subtle.digest("SHA-256", msgUint8);
    const newHash = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const nowIso = new Date().toISOString();
    const previousHash = env.SCHEDULE_KV ? await env.SCHEDULE_KV.get("last_sheet_hash") : null;
    const changed = !previousHash || previousHash !== newHash;

    let calendarSyncResults = null;
    let webhookResult = null;

    if (changed || forceSync) {
      const classesPayload = buildConfiguredClassPayloads(env, csvText, latestTab.name);

      if (env.GCAL_WEBHOOK_URL) {
        webhookResult = await dispatchCalendarWebhook(env, latestTab, timeZone, classesPayload);
      }

      if (env.GOOGLE_SERVICE_ACCOUNT_JSON && classesPayload.length > 0) {
        calendarSyncResults = await syncViaServiceAccount(env, timeZone, classesPayload);
      }

      if (changed && previousHash) {
        await broadcastNotification(env, {
          title: "Có thời khóa biểu mới",
          body: `Lịch học ${latestTab.name} (Khối 11) đã được cập nhật.`,
        });
      }
    }

    // Only write KV when hash changed or forced so 1-minute cron stays well inside Cloudflare KV free write limits
    if (env.SCHEDULE_KV && (changed || forceSync)) {
      await env.SCHEDULE_KV.put("last_sheet_hash", newHash);
      await env.SCHEDULE_KV.put("last_active_tab", latestTab.name);
      await env.SCHEDULE_KV.put("last_sync_time", nowIso);
      if (changed) {
        await env.SCHEDULE_KV.put("last_change_detected", nowIso);
      }
    }

    return {
      success: true,
      changed,
      forced: forceSync,
      hash: newHash,
      tab: latestTab.name,
      gid: latestTab.gid,
      webhookResult,
      calendarSyncResults,
    };
  } catch (error) {
    console.error("Sync error:", error);
    return { success: false, error: error.message };
  }
}

function buildConfiguredClassPayloads(env, csvText, weekName) {
  const targets = [
    { classId: "11.1-tn", calendarId: env.GCAL_CALENDAR_ID_11_1 || env.GCAL_CALENDAR_ID || "" },
    { classId: "11.2-xh", calendarId: env.GCAL_CALENDAR_ID_11_2 || "" },
  ];

  const results = [];
  for (const t of targets) {
    if (!t.calendarId) continue;
    const parsed = parseSheetCsvForClass(csvText, t.classId, weekName);
    results.push({
      classId: t.classId,
      calendarId: t.calendarId,
      windowStart: parsed.windowStart,
      windowEnd: parsed.windowEnd,
      events: parsed.events,
    });
  }
  return results;
}

async function dispatchCalendarWebhook(env, latestTab, timeZone, classesPayload) {
  const targetUrl = new URL(env.GCAL_WEBHOOK_URL);
  if (env.GCAL_WEBHOOK_SECRET && targetUrl.hostname.includes("script.google.com")) {
    targetUrl.searchParams.set("secret", env.GCAL_WEBHOOK_SECRET);
  }

  const headers = { "Content-Type": "application/json" };
  if (env.GCAL_WEBHOOK_SECRET) {
    headers["X-Webhook-Secret"] = env.GCAL_WEBHOOK_SECRET;
    headers["Authorization"] = `Bearer ${env.GCAL_WEBHOOK_SECRET}`;
  }

  const body = {
    source: "tis-cloudflare-worker",
    weekName: latestTab.name,
    gid: latestTab.gid,
    timeZone,
    classes: classesPayload,
  };
  if (env.GCAL_WEBHOOK_SECRET) {
    body.secret = env.GCAL_WEBHOOK_SECRET;
  }

  const res = await fetch(targetUrl.toString(), {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Calendar webhook failed (${res.status}): ${text}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    return { status: res.status, body: text.slice(0, 300) };
  }
}

// --- Direct Google Calendar REST API v3 via Web Crypto Service Account JWT ---

function base64UrlEncode(data) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function pemToArrayBuffer(pem) {
  const b64 = pem
    .replace(/-----BEGIN PRIVATE KEY-----/, "")
    .replace(/-----END PRIVATE KEY-----/, "")
    .replace(/\s+/g, "");
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function getServiceAccountToken(saJsonRaw) {
  const sa = JSON.parse(saJsonRaw);
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/calendar",
      aud: sa.token_uri || "https://oauth2.googleapis.com/token",
      exp: now + 3600,
      iat: now,
    })
  );
  const unsigned = `${header}.${claim}`;

  const cryptoKey = await crypto.subtle.importKey(
    "pkcs8",
    pemToArrayBuffer(sa.private_key),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    cryptoKey,
    new TextEncoder().encode(unsigned)
  );
  const assertion = `${unsigned}.${base64UrlEncode(sigBuffer)}`;

  const tokenRes = await fetch(sa.token_uri || "https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Service account OAuth failed (${tokenRes.status}): ${await tokenRes.text()}`);
  }
  const tokenJson = await tokenRes.json();
  return tokenJson.access_token;
}

async function syncViaServiceAccount(env, timeZone, classesPayload) {
  const token = await getServiceAccountToken(env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const results = [];

  for (const cls of classesPayload) {
    const baseUrl = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cls.calendarId)}/events`;
    const listParams = new URLSearchParams({
      timeMin: cls.windowStart,
      timeMax: cls.windowEnd,
      singleEvents: "true",
      maxResults: "250",
    });
    const listRes = await fetch(`${baseUrl}?${listParams.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!listRes.ok) {
      throw new Error(`Calendar list failed (${listRes.status}): ${await listRes.text()}`);
    }
    const listJson = await listRes.json();
    const managed = (listJson.items || []).filter(isManagedEvent);

    const matchedIds = new Set();
    const matchedByIdx = new Map();

    // Pass 0: Match by stable private tag / legacy [TIS-SYNC:...] key
    cls.events.forEach((d, idx) => {
      const m = managed.find((ev) => !matchedIds.has(ev.id) && extractSyncKey(ev) === d.syncKey);
      if (m) {
        matchedIds.add(m.id);
        matchedByIdx.set(idx, m);
      }
    });

    // Pass 1: Exact identity match (preserves existing event IDs when stale duplicates coexist)
    cls.events.forEach((d, idx) => {
      if (matchedByIdx.has(idx)) return;
      const dStart = Date.parse(d.start);
      const dEnd = Date.parse(d.end);
      const m = managed.find((ev) => {
        if (matchedIds.has(ev.id)) return false;
        return (
          formatSlotKey(ev.start?.dateTime, timeZone) === d.slotKey &&
          extractPeriodTag(ev.description) === d.periodTag &&
          norm(ev.summary) === norm(d.summary) &&
          Date.parse(ev.start?.dateTime || "") === dStart &&
          Date.parse(ev.end?.dateTime || "") === dEnd
        );
      });
      if (m) {
        matchedIds.add(m.id);
        matchedByIdx.set(idx, m);
      }
    });

    // Pass 2: Same start slotKey preferring matching periodTag / summary / subject stem
    cls.events.forEach((d, idx) => {
      if (matchedByIdx.has(idx)) return;
      const dStem = normalizeSubjectStem(d.summary);
      let best = null;
      let bestScore = -1;
      for (const ev of managed) {
        if (matchedIds.has(ev.id)) continue;
        if (formatSlotKey(ev.start?.dateTime, timeZone) !== d.slotKey) continue;
        let score = 1;
        if (extractPeriodTag(ev.description) === d.periodTag) score += 20;
        if (norm(ev.summary) === norm(d.summary)) score += 15;
        else if (dStem && normalizeSubjectStem(ev.summary) === dStem) score += 8;
        if (Date.parse(ev.end?.dateTime || "") === Date.parse(d.end)) score += 5;
        if (score > bestScore) { bestScore = score; best = ev; }
      }
      if (best) {
        matchedIds.add(best.id);
        matchedByIdx.set(idx, best);
      }
    });

    // Pass 3: Fallback by isoDate + exact periodTag (when start time shifted)
    cls.events.forEach((d, idx) => {
      if (matchedByIdx.has(idx)) return;
      const m = managed.find((ev) => {
        if (matchedIds.has(ev.id)) return false;
        const evDate = formatSlotKey(ev.start?.dateTime, timeZone)?.split("|")[0];
        return evDate === d.isoDate && extractPeriodTag(ev.description) === d.periodTag;
      });
      if (m) {
        matchedIds.add(m.id);
        matchedByIdx.set(idx, m);
      }
    });

    // Pass 4: Same isoDate + overlapping time or period span (when both start time and span changed)
    cls.events.forEach((d, idx) => {
      if (matchedByIdx.has(idx)) return;
      const dStart = Date.parse(d.start);
      const dEnd = Date.parse(d.end);
      const dStem = normalizeSubjectStem(d.summary);
      let best = null;
      let bestScore = -1;
      for (const ev of managed) {
        if (matchedIds.has(ev.id)) continue;
        const evDate = formatSlotKey(ev.start?.dateTime, timeZone)?.split("|")[0];
        if (evDate !== d.isoDate) continue;
        const evStart = Date.parse(ev.start?.dateTime || "");
        const evEnd = Date.parse(ev.end?.dateTime || "");
        const evTag = extractPeriodTag(ev.description);
        const timeHits = !Number.isNaN(evStart) && !Number.isNaN(evEnd) && evStart < dEnd && dStart < evEnd;
        const periodHits = periodRangesOverlap(evTag, d.periodTag);
        if (!timeHits && !periodHits) continue;
        let score = 0;
        if (norm(ev.summary) === norm(d.summary)) score += 100;
        else if (dStem && normalizeSubjectStem(ev.summary) === dStem) score += 50;
        if (periodHits) score += 30;
        if (timeHits) score += 20;
        if (score > bestScore) { bestScore = score; best = ev; }
      }
      if (best) {
        matchedIds.add(best.id);
        matchedByIdx.set(idx, best);
      }
    });

    let created = 0;
    let updated = 0;
    let deleted = 0;
    let unchanged = 0;

    for (let i = 0; i < cls.events.length; i++) {
      const d = cls.events[i];
      const existing = matchedByIdx.get(i);
      const body = JSON.stringify({
        summary: d.summary,
        location: d.location,
        description: d.description,
        colorId: d.colorId,
        start: { dateTime: d.start, timeZone },
        end: { dateTime: d.end, timeZone },
        extendedProperties: {
          private: { tis_managed: "1", tis_key: d.syncKey || `${cls.classId}|${d.isoDate}|${d.periodTag}` },
        },
      });

      if (!existing) {
        const res = await fetch(`${baseUrl}?sendUpdates=none`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body,
        });
        if (!res.ok) throw new Error(`Create failed (${res.status}): ${await res.text()}`);
        created++;
      } else if (needsEventUpdate(existing, d)) {
        const res = await fetch(`${baseUrl}/${encodeURIComponent(existing.id)}?sendUpdates=none`, {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body,
        });
        if (!res.ok) throw new Error(`Update failed (${res.status}): ${await res.text()}`);
        updated++;
      } else {
        unchanged++;
      }
    }

    for (const ev of managed) {
      if (!matchedIds.has(ev.id)) {
        const res = await fetch(`${baseUrl}/${encodeURIComponent(ev.id)}?sendUpdates=none`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok && res.status !== 204) throw new Error(`Delete failed (${res.status}): ${await res.text()}`);
        deleted++;
      }
    }

    results.push({ classId: cls.classId, created, updated, deleted, unchanged });
  }

  return results;
}

// --- Shared CSV Parser & ICS Generator ---------------------------------------

function parseCSVTokens(csvText) {
  const rows = [];
  let currentRow = [];
  let currentCell = "";
  let insideQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i];
    const next = csvText[i + 1];
    if (ch === '"') {
      if (insideQuotes && next === '"') {
        currentCell += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (ch === "," && !insideQuotes) {
      currentRow.push(currentCell.trim());
      currentCell = "";
    } else if ((ch === "\r" || ch === "\n") && !insideQuotes) {
      if (ch === "\r" && next === "\n") i++;
      currentRow.push(currentCell.trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = "";
    } else {
      currentCell += ch;
    }
  }
  if (currentCell || currentRow.length > 0) {
    currentRow.push(currentCell.trim());
    rows.push(currentRow);
  }
  return rows;
}

function parseSheetCsvForClass(csvText, classId, weekName) {
  const rows = parseCSVTokens(csvText);
  const is11_2 = classId.toLowerCase().includes("11.2") || classId.toLowerCase().includes("xh");

  let headerRowIdx = 0;
  let roomRowIdx = 1;
  for (let r = 0; r < Math.min(8, rows.length); r++) {
    const s = (rows[r] || []).join(" ").toLowerCase();
    if (s.includes("buổi") || s.includes("tiết") || s.includes("lớp")) headerRowIdx = r;
    if (s.includes("phòng") || s.includes("room")) roomRowIdx = r;
  }

  const headerRow = rows[headerRowIdx] || [];
  const roomRow = rows[roomRowIdx] || [];
  let firstClassCol = 3;
  let targetCol = is11_2 ? 4 : 3;

  for (let c = 0; c < headerRow.length; c++) {
    const h = (headerRow[c] || "").toUpperCase();
    if (h.includes("LỚP") || h.includes("GRADE")) {
      firstClassCol = c;
      break;
    }
  }

  for (let col = firstClassCol; col < headerRow.length; col++) {
    const t = (headerRow[col] || "").toUpperCase();
    if (is11_2 && (t.includes("11.2") || t.includes("XH"))) {
      targetCol = col;
      break;
    }
    if (!is11_2 && (t.includes("11.1") || (t.includes("11") && !t.includes("11.2") && !t.includes("XH")))) {
      targetCol = col;
      break;
    }
  }

  const rawRoom = (roomRow[targetCol] || (is11_2 ? "P. Tâm lý học đường" : "504")).trim();
  const classLabel = is11_2 ? "Lớp 11.2-TN & XH" : "Lớp 11.1-TN";
  const cleanWeekName = String(weekName || "").trim();

  const dayRegexes = [
    /THỨ\s*HAI|MONDAY/i,
    /THỨ\s*BA|TUESDAY/i,
    /THỨ\s*TƯ|WEDNESDAY/i,
    /THỨ\s*NĂM|THURSDAY/i,
    /THỨ\s*SÁU|FRIDAY/i,
    /THỨ\s*BẢY|SATURDAY/i,
    /CHỦ\s*NHẬT|SUNDAY/i,
  ];

  const dayStarts = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] || [];
    for (let c = 0; c < Math.min(Math.max(firstClassCol, 4), row.length); c++) {
      const cell = (row[c] || "").trim();
      if (dayRegexes.some((rx) => rx.test(cell))) {
        let dateStr = "";
        for (let dc = 0; dc < row.length; dc++) {
          const dm = (row[dc] || "").match(/\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/);
          if (dm) {
            dateStr = dm[1];
            break;
          }
        }
        if (dateStr) {
          dayStarts.push({ row: r, isoDate: toIsoDate(dateStr) });
        }
        break;
      }
    }
  }

  const events = [];
  const dates = [];

  for (let d = 0; d < dayStarts.length; d++) {
    const ds = dayStarts[d];
    dates.push(ds.isoDate);
    const nextRow = d < dayStarts.length - 1 ? dayStarts[d + 1].row : rows.length;

    const parsedRows = [];
    let scanSession = "M";
    for (let rr = ds.row + 1; rr < nextRow; rr++) {
      const rData = rows[rr] || [];
      const prefix = rData.slice(0, firstClassCol).join(" ").toUpperCase();
      if (prefix.includes("CHIỀU") || prefix.includes("AFTERNOON") || prefix.includes("LUNCH") || prefix.includes("NGHỈ TRƯA")) {
        scanSession = "A";
      } else if (prefix.includes("SÁNG") || prefix.includes("MORNING")) {
        scanSession = "M";
      }

      let timeMatch = null;
      let periodNum = null;
      for (let pc = 0; pc < firstClassCol; pc++) {
        const rawCell = (rData[pc] || "").replace(/[\u2010-\u2015\u2212]/g, "-").trim();
        const tm = rawCell.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
        if (tm) timeMatch = tm;
        else if (/^[1-5]$/.test(rawCell)) periodNum = parseInt(rawCell, 10);
      }
      if (!timeMatch) continue;
      const sT = padTime(timeMatch[1]);
      const eT = padTime(timeMatch[2]);
      if (toMinutes(eT) <= toMinutes(sT) && rData.slice(firstClassCol).every((c) => !(c || "").trim())) continue;
      parsedRows.push({
        session: scanSession,
        startTime: sT,
        endTime: eT,
        periodNum,
        row: rData,
      });
    }

    const detectWholeSessionEvent = (sessionRows) => {
      const relevant = sessionRows.filter(
        (pr) => !(pr.session === "A" && pr.startTime >= "16:05" && pr.row.slice(firstClassCol).every((c) => !(c || "").trim()))
      );
      if (relevant.length === 0) return "";
      const ownValues = relevant.map((pr) => (pr.row[targetCol] || "").trim()).filter(Boolean);
      const sourceValues = ownValues.length > 0
        ? ownValues
        : relevant.flatMap((pr) => pr.row.slice(firstClassCol).map((c) => (c || "").trim()).filter(Boolean));
      if (sourceValues.length === 0) return "";
      if (!sourceValues.every((v) => isSessionPropagatableEvent(v))) return "";
      const uniq = new Set(sourceValues.map((v) => v.replace(/\s+/g, " ").trim().toUpperCase()));
      return uniq.size === 1 ? sourceValues[0] : "";
    };

    const hasAnyCell = (sessionRows) => sessionRows.some((pr) => pr.row.slice(firstClassCol).some((c) => !!(c || "").trim()));

    const morningRows = parsedRows.filter((pr) => pr.session === "M");
    const afternoonRows = parsedRows.filter((pr) => pr.session === "A");
    let morningWholeEvent = detectWholeSessionEvent(morningRows);
    let afternoonWholeEvent = detectWholeSessionEvent(afternoonRows);

    if (morningWholeEvent && !afternoonWholeEvent && !hasAnyCell(afternoonRows)) {
      afternoonWholeEvent = morningWholeEvent;
    } else if (afternoonWholeEvent && !morningWholeEvent && !hasAnyCell(morningRows)) {
      morningWholeEvent = afternoonWholeEvent;
    }

    let activeSpanningEvent = null;
    let spanningEndTime = null;
    let lastSession = null;
    const mItems = [];
    const aItems = [];

    for (const pr of parsedRows) {
      if (lastSession && lastSession !== pr.session) {
        activeSpanningEvent = null;
        spanningEndTime = null;
      }
      lastSession = pr.session;

      const wholeSessionEvent = pr.session === "M" ? morningWholeEvent : afternoonWholeEvent;
      let val = (pr.row[targetCol] || "").trim();
      if (pr.session === "A" && pr.startTime >= "16:05" && !val && !wholeSessionEvent) continue;

      if (wholeSessionEvent) {
        val = wholeSessionEvent;
      } else if (!val) {
        const whole = pr.row.slice(firstClassCol).find((c) => isWholeSchoolOrMergedEvent((c || "").trim()));
        if (whole) val = whole.trim();
        else if (activeSpanningEvent && spanningEndTime && pr.startTime < spanningEndTime) val = activeSpanningEvent;
      }

      if (val && !wholeSessionEvent) {
        const spanBounds = parseEventTimeBounds(val);
        if (spanBounds) {
          activeSpanningEvent = val;
          spanningEndTime = spanBounds.end;
        } else if (!val.toUpperCase().includes("GOOD MORNING")) {
          activeSpanningEvent = null;
          spanningEndTime = null;
        }
      }

      if (!val || /ra chơi|recess/i.test(val)) continue;

      const list = pr.session === "M" ? mItems : aItems;
      const period = pr.periodNum || list.length + 1;
      const cleaned = cleanCell(val);
      const eventType = cleaned.type || detectType(`${cleaned.vi} ${cleaned.note}`);
      list.push({
        period,
        startTime: pr.startTime,
        endTime: pr.endTime,
        type: eventType,
        subjectVi: cleaned.vi,
        subjectEn: cleaned.en,
        teacher: cleaned.teacher,
        room: cleaned.room || rawRoom,
        note: cleaned.note,
        eventTime: cleaned.eventTime || "",
      });
    }

    const pushOut = (periodTag, startTime, endTime, item, locOverride) => {
      const slotKey = `${ds.isoDate}|${startTime}`;
      const start = `${ds.isoDate}T${startTime}:00+07:00`;
      const end = `${ds.isoDate}T${endTime}:00+07:00`;
      const colorId = SUBJECT_COLOR_MAP[item.type] || "1";
      const isDefaultRoom = !item.room || item.room.trim().toLowerCase() === String(rawRoom || "").trim().toLowerCase();
      const isCampusWide = item.type === "holiday"
        || ((item.type === "festival" || item.type === "event") && isDefaultRoom && (item.teacher === "Toàn Trường" || isWholeSchoolOrMergedEvent(item.summary || item.subjectVi)));
      const location = locOverride || (isCampusWide ? "TIS" : formatVenue(item.room || rawRoom));
      const descLines = [
        `${item.subjectEn} (${classLabel})`,
        `${periodTag} · ${startTime} - ${endTime}`,
        `Giáo viên: ${item.teacher}`,
        item.note ? `Ghi chú: ${item.note}` : "",
        cleanWeekName,
      ].filter(Boolean);
      events.push({
        syncKey: `${classId}|${ds.isoDate}|${periodTag}`,
        slotKey,
        periodTag,
        isoDate: ds.isoDate,
        summary: item.subjectVi,
        location,
        description: descLines.join("\n"),
        start,
        end,
        colorId,
      });
    };

    const allDayItems = [...mItems, ...aItems];
    const firstAll = allDayItems[0];
    const isAllDaySpecial = allDayItems.length > 0
      && (firstAll.type === "holiday" || firstAll.type === "festival")
      && allDayItems.every((it) => it.type === firstAll.type && it.subjectVi === firstAll.subjectVi);

    if (isAllDaySpecial) {
      const bounds = parseEventTimeBounds(firstAll.eventTime);
      const startTime = bounds ? bounds.start : allDayItems[0].startTime;
      const endTime = bounds ? bounds.end : allDayItems[allDayItems.length - 1].endTime;
      const tag = firstAll.type === "holiday" ? "Cả ngày (Nghỉ lễ)" : "Cả ngày (Lễ hội)";
      const loc = firstAll.type === "holiday" ? "TIS" : formatVenue(firstAll.room === rawRoom ? "TIS" : firstAll.room);
      pushOut(tag, startTime, endTime, firstAll, loc);
      continue;
    }

    for (const [sessionKey, list] of [["M", mItems], ["A", aItems]]) {
      const sessionLabel = sessionKey === "M" ? "Sáng" : "Chiều";
      let i = 0;
      while (i < list.length) {
        const first = list[i];
        if (first.type === "exam" || first.type === "festival" || first.type === "holiday" || first.type === "event") {
          let j = i;
          while (
            j + 1 < list.length
            && list[j + 1].type === first.type
            && list[j + 1].subjectVi === first.subjectVi
            && (list[j + 1].room || "") === (first.room || "")
            && (list[j + 1].eventTime || "") === (first.eventTime || "")
          ) {
            j++;
          }
          const last = list[j];
          const bounds = parseEventTimeBounds(first.eventTime);
          const startTime = bounds ? bounds.start : first.startTime;
          const endTime = bounds ? bounds.end : last.endTime;
          const tag = first.period === last.period
            ? `Tiết ${first.period} (${sessionLabel})`
            : `Tiết ${first.period}-${last.period} (${sessionLabel})`;
          pushOut(tag, startTime, endTime, first);
          i = j + 1;
        } else {
          let j = i;
          while (j + 1 < list.length && canMergeRegularPair(list[j], list[j + 1])) {
            j++;
          }
          const last = list[j];
          const merged = j > i ? mergeRegularItem(first, last) : first;
          const tag = first.period === last.period
            ? `Tiết ${first.period} (${sessionLabel})`
            : `Tiết ${first.period}-${last.period} (${sessionLabel})`;
          pushOut(tag, first.startTime, last.endTime, merged);
          i = j + 1;
        }
      }
    }
  }

  if (dates.length === 0) {
    const fallbackStart = new Date().toISOString().slice(0, 10);
    return {
      events,
      windowStart: `${fallbackStart}T00:00:00+07:00`,
      windowEnd: `${addDaysIso(fallbackStart, 6)}T23:59:59+07:00`,
    };
  }

  dates.sort();
  const minDate = dates[0];
  const minEnd = addDaysIso(minDate, 6);
  const actualMax = dates[dates.length - 1];
  const maxDate = actualMax > minEnd ? actualMax : minEnd;
  return {
    events,
    windowStart: `${minDate}T00:00:00+07:00`,
    windowEnd: `${maxDate}T23:59:59+07:00`,
  };
}

const HOLIDAY_RULES = [
  [/((giai phong|thong nhat|30\/0?4|reunification).*(lao dong|\b0?1\/0?5\b|labor day|labour day))|((lao dong|\b0?1\/0?5\b|labor day|labour day).*(giai phong|thong nhat|30\/0?4|reunification))/, "Nghỉ Lễ 30/4 – 1/5", "Reunification & Labor Day Holiday"],
  [/giang sinh|noel|christmas|xmas|christmas eve/, "Nghỉ Lễ Giáng Sinh", "Christmas Holiday"],
  [/tet duong lich|tet tay|duong lich|new year'?s?\s*day|\b0?1\/0?1\b/, "Nghỉ Tết Dương Lịch", "New Year's Day Holiday"],
  [/tet nguyen dan|tet am lich|tet am\b|tet co truyen|tet ta\b|nghi tet|m[uo]ng\s*[1-9]\s*tet|(?:2[3-9]|30)\s*tet\b|giao thua|tat nien|lunar new year|tet holiday|tet break|\btet\b/, null, "Lunar New Year Holiday (Tết)"],
  [/quoc khanh|national day|\b0?2\/0?9\b/, "Nghỉ Lễ Quốc Khánh 2/9", "Vietnam National Day Holiday"],
  [/gio to|hung vuong|10\/0?3\s*(al|am lich|am)?/, "Nghỉ Lễ Giỗ Tổ Hùng Vương", "Hung Kings' Commemoration Day"],
  [/giai phong|thong nhat|30\/0?4|reunification/, "Nghỉ Lễ Giải Phóng 30/4", "Reunification Day Holiday"],
  [/quoc te lao dong|lao dong|\b0?1\/0?5\b|labor day|labour day|may day/, "Nghỉ Lễ Quốc Tế Lao Động 1/5", "International Labor Day"],
  [/nha giao|20\/11|teacher'?s?\s*day/, "Nghỉ Lễ Nhà Giáo Việt Nam 20/11", "Vietnamese Teachers' Day (Off)"],
  [/phuc sinh|easter/, "Nghỉ Lễ Phục Sinh", "Easter Holiday"],
  [/ta on|thanksgiving/, "Nghỉ Lễ Tạ Ơn", "Thanksgiving Holiday"],
  [/van hoa viet nam|ngay van hoa|culture day/, "Nghỉ Ngày Văn Hóa Việt Nam", "Vietnam Culture Day Holiday"],
  [/nghi he|summer break|summer holiday/, "Nghỉ Hè", "Summer Break"],
  [/nghi dong|winter break|winter holiday/, "Nghỉ Đông", "Winter Break"],
  [/nghi xuan|spring break|spring holiday/, "Nghỉ Xuân", "Spring Break"],
  [/nghi thu|autumn break|fall break/, "Nghỉ Thu", "Autumn Break"],
  [/nghi giua ky|mid[-\s]?semester break|mid[-\s]?term break|half[-\s]?term/, "Nghỉ Giữa Kỳ", "Mid-Term Break"],
  [/nghi cuoi ky|end[-\s]?of[-\s]?term break|semester break/, "Nghỉ Cuối Học Kỳ", "Semester Break"],
  [/nghi bu|compensatory|make[-\s]?up day off/, "Ngày Nghỉ Bù", "Compensatory Day Off"],
  [/nghi chuyen mon|nghi giao vien|teacher planning|in[-\s]?service|pd day/, "Ngày Bồi Dưỡng Giáo Viên (Nghỉ Học)", "Staff Development Day (No School)"],
  [/nghi bao|thoi tiet|storm|typhoon|weather/, null, "Weather Closure (No School)"],
];

const FESTIVAL_RULES = [
  [/thanh minh|tomb[-\s]?sweeping/, "Tết Thanh Minh", "Thanh Minh (Tomb-Sweeping Day)"],
  [/via than tai|than tai|10\/0?1\s*(?:al|am)/, "Ngày Vía Thần Tài", "God of Wealth Day"],
  [/trung cuu|0?9\/0?9\s*(?:al|am)|double ninth/, "Tết Trùng Cửu", "Double Ninth Festival"],
  [/ha nguyen|com moi|15\/10\s*(?:al|am)/, "Tết Hạ Nguyên (Tết Cơm Mới)", "New Rice Festival (Tết Cơm Mới)"],
  [/trung nguyen/, "Lễ Trung Nguyên", "Trung Nguyên Festival"],
  [/chol chnam thmay/, "Lễ Hội Chôl Chnăm Thmây", "Chol Chnam Thmay (Khmer New Year)"],
  [/ok om bok/, "Lễ Hội Ok Om Bok", "Ok Om Bok Festival"],
  [/sene dolta/, "Lễ Sene Dolta", "Sene Dolta Festival"],
  [/le hoi kate|kate festival|\bkate\b/, "Lễ Hội Katê", "Kate Festival (Cham Heritage)"],
  [/chua huong|hoi lim|yen tu|den hung/, null, "Traditional Vietnamese Festival"],
  [/hoc sinh.*sinh vien|0?9\/0?1\b/, "Ngày Truyền Thống Học Sinh – Sinh Viên 9/1", "Vietnamese Students' Day (9/1)"],
  [/thanh lap dang|0?3\/0?2\b/, "Ngày Thành Lập Đảng 3/2", "Party Founding Day (3/2)"],
  [/thay thuoc viet nam|27\/0?2\b/, "Ngày Thầy Thuốc Việt Nam 27/2", "Vietnamese Doctors' Day (27/2)"],
  [/quoc te hanh phuc|20\/0?3\b|day of happiness/, "Ngày Quốc Tế Hạnh Phúc 20/3", "International Day of Happiness"],
  [/ngay nuoc the gioi|22\/0?3\b|world water day/, "Ngày Nước Thế Giới 22/3", "World Water Day"],
  [/dien bien phu|0?7\/0?5\b/, "Chiến Thắng Điện Biên Phủ 7/5", "Dien Bien Phu Victory Day (7/5)"],
  [/khong thuoc la|31\/0?5\b|no tobacco/, "Ngày Thế Giới Không Thuốc Lá 31/5", "World No Tobacco Day"],
  [/moi truong the gioi|0?5\/0?6\b|world environment/, "Ngày Môi Trường Thế Giới 5/6", "World Environment Day"],
  [/bao chi cach mang|21\/0?6\b/, "Ngày Báo Chí Cách Mạng Việt Nam 21/6", "Vietnam Revolutionary Press Day"],
  [/chuyen doi so/, "Ngày Chuyển Đổi Số Quốc Gia 10/10", "National Digital Transformation Day"],
  [/giai phong thu do|10\/10\b/, "Ngày Giải Phóng Thủ Đô 10/10", "Capital Liberation Day (10/10)"],
  [/phap luat viet nam|0?9\/11\b|law day/, "Ngày Pháp Luật Việt Nam 9/11", "Vietnam Law Day"],
  [/dai doan ket|18\/11\b/, "Ngày Đại Đoàn Kết Toàn Dân Tộc 18/11", "National Great Unity Day"],
  [/di san van hoa|23\/11\b|heritage day/, "Ngày Di Sản Văn Hóa Việt Nam 23/11", "Vietnam Cultural Heritage Day"],
  [/rung chuong vang|golden bell/, "Hội Thi Rung Chuông Vàng", "Ring the Golden Bell Quiz"],
  [/hoi khoe phu dong/, "Hội Khỏe Phù Đổng", "Phù Đổng School Sports Games"],
  [/tri an.*truong thanh|le truong thanh/, null, "Gratitude & Coming-of-Age Ceremony"],
  [/english day|ngay hoi tieng anh/, null, "English Day"],
  [/club fair|club day|ngay hoi cau lac bo|ngay hoi clb/, null, "Club Fair"],
  [/hop phu huynh|parent[-\s]?teacher|ptc\b/, "Họp Phụ Huynh", "Parent-Teacher Conference"],
  [/kham suc khoe|health check|medical check/, "Khám Sức Khỏe Định Kỳ", "Student Health Check"],
  [/chup hinh|chup anh|ky yeu|photo day|yearbook/, null, "Photo / Yearbook Day"],
  [/open house|ngay hoi tuyen sinh/, "Ngày Hội Open House", "Open House"],
  [/career day|ngay hoi nghe nghiep|dinh huong nghe nghiep/, null, "Career Day"],
  [/cam trai|hoi trai|camping/, null, "School Camp"],
  [/khai giang|opening ceremony/, "Lễ Khai Giảng Năm Học", "School Year Opening Ceremony"],
  [/dien tap\s*pccc|phong chay chua chay|\bpccc\b|fire drill|evacuation drill|emergency drill/, "Diễn Tập PCCC", "Fire Drill (PCCC)"],
  [/casting.*gala.*trung hoc|gala.*kh[oô]i trung hoc/, null, "High School Gala Casting"],
  [/\bcasting\b/, null, "Gala / Performance Casting"],
  [/\btap van nghe\b|van nghe rehearsal|music rehearsal|performance rehearsal/, null, "Performing Arts Rehearsal"],
  [/\btong duyet\b|dress rehearsal|full rehearsal|chay san khau/, null, "Full Dress Rehearsal"],
  [/hoat dong giang sinh|christmas activit/, "Hoạt Động Giáng Sinh", "Christmas Activity"],
  [/le hoi giang sinh|christmas festival|xmas festival|christmas party|tiec giang sinh/, "Lễ Hội Giáng Sinh", "Christmas Festival"],
  [/giang sinh|noel|christmas|xmas/, null, "Christmas Celebration"],
  [/hoi xuan|spring fair|spring festival|tet fair|cho tet|hoi cho tet|hoi cho xuan/, null, "Spring Festival (Hội Xuân)"],
  [/banh chung|banh tet|goi banh/, null, "Tết Bánh Chưng Wrapping Activity"],
  [/vui xuan|don xuan|khai xuan|chao xuan|li xi|mung tuoi/, null, "Lunar New Year Spring Celebration"],
  [/tat nien|year[-\s]?end party|year[-\s]?end celebration/, null, "Year-End Celebration"],
  [/ong cong ong tao|kitchen gods|23\/12\s*(al|am)/, "Tết Ông Công Ông Táo", "Kitchen Gods Day"],
  [/nguyen tieu|ram thang gieng|lantern festival/, "Tết Nguyên Tiêu (Rằm Tháng Giêng)", "Lantern Festival"],
  [/han thuc|banh troi|cold food festival/, "Tết Hàn Thực", "Cold Food Festival (Tết Hàn Thực)"],
  [/doan ngo|giet sau bo|0?5\/0?5\s*(al|am)|dragon boat/, "Tết Đoan Ngọ", "Mid-Year Festival (Tết Đoan Ngọ)"],
  [/\btet\b|mung xuan|du xuan|lunar new year/, null, "Lunar New Year Celebration"],
  [/trung thu|ram thang tam|mid[-\s]?autumn|mooncake|moon festival/, null, "Mid-Autumn Festival"],
  [/vu lan|ram thang bay|15\/0?7\s*(al|am)/, "Lễ Vu Lan", "Vu Lan Festival"],
  [/phat dan|vesak|buddha'?s?\s*birthday/, "Đại Lễ Phật Đản", "Vesak (Buddha's Birthday)"],
  [/quoc khanh|national day|\b0?2\/0?9\b/, null, "Vietnam National Day"],
  [/gio to|hung vuong/, null, "Hung Kings' Commemoration Day"],
  [/giai phong|thong nhat|30\/0?4|reunification/, null, "Reunification Day (30/4)"],
  [/quoc te lao dong|\b0?1\/0?5\b|labor day|labour day/, "Ngày Quốc Tế Lao Động 1/5", "International Labor Day"],
  [/cach mang thang tam|19\/0?8|august revolution/, "Kỷ Niệm Cách Mạng Tháng Tám 19/8", "August Revolution Day"],
  [/thuong binh liet si|27\/0?7|war invalids/, "Ngày Thương Binh – Liệt Sĩ 27/7", "War Invalids & Martyrs Day"],
  [/qdnd|quan doi nhan dan|22\/12|army day/, "Ngày Thành Lập QĐND Việt Nam 22/12", "Vietnam People's Army Day"],
  [/nha giao|20\/11|teacher'?s?\s*day/, null, "Vietnamese Teachers' Day (20/11)"],
  [/phu nu viet nam|20\/10/, "Ngày Phụ Nữ Việt Nam 20/10", "Vietnamese Women's Day (20/10)"],
  [/quoc te phu nu|0?8\/0?3|international women|women'?s?\s*day/, "Ngày Quốc Tế Phụ Nữ 8/3", "International Women's Day (8/3)"],
  [/thieu nhi|0?1\/0?6|children'?s?\s*day/, "Ngày Quốc Tế Thiếu Nhi 1/6", "International Children's Day (1/6)"],
  [/thanh lap doan|ngay doan|26\/0?3|youth day/, "Ngày Thành Lập Đoàn 26/3", "Youth Union Day (26/3)"],
  [/gia dinh viet nam|28\/0?6|family day/, "Ngày Gia Đình Việt Nam 28/6", "Vietnamese Family Day"],
  [/doanh nhan viet nam|13\/10|entrepreneurs'? day/, "Ngày Doanh Nhân Việt Nam 13/10", "Vietnamese Entrepreneurs' Day"],
  [/ngay sach|van hoa doc|21\/0?4|book day|world book/, "Ngày Sách & Văn Hóa Đọc", "Book & Reading Day"],
  [/halloween/, null, "Halloween Festival"],
  [/valentine|tinh nhan|14\/0?2/, "Lễ Tình Nhân (Valentine)", "Valentine's Day"],
  [/phuc sinh|easter/, "Lễ Phục Sinh", "Easter Celebration"],
  [/ta on|thanksgiving/, "Lễ Tạ Ơn", "Thanksgiving Celebration"],
  [/countdown|new year'?s?\s*eve|dem giao thua|31\/12/, null, "New Year's Eve Celebration"],
  [/earth day|ngay trai dat|22\/0?4/, "Ngày Trái Đất (Earth Day)", "Earth Day"],
  [/sports day|hoi thao|field day|dai hoi the thao/, null, "Sports Day"],
  [/science fair|hoi cho khoa hoc/, null, "Science Fair"],
  [/steam day|stem day|ngay hoi stem|ngay hoi steam/, null, "STEM / STEAM Day"],
  [/cultural day|international day|un day|ngay hoi van hoa|ngay quoc te/, null, "International / Cultural Day"],
  [/be giang|tong ket|le tot nghiep|graduation|award ceremony/, null, "Closing & Graduation Ceremony"],
];

const EXAM_SUBJECT_MAP = {
  TOÁN: { vi: "Toán Học", en: "Mathematics" },
  VĂN: { vi: "Ngữ Văn", en: "Literature" },
  "NGỮ VĂN": { vi: "Ngữ Văn", en: "Literature" },
  ANH: { vi: "Tiếng Anh", en: "English" },
  "TIẾNG ANH": { vi: "Tiếng Anh", en: "English" },
  ENG: { vi: "Tiếng Anh", en: "English" },
  ENGLISH: { vi: "Tiếng Anh", en: "English" },
  LÝ: { vi: "Vật Lý", en: "Physics" },
  "VẬT LÝ": { vi: "Vật Lý", en: "Physics" },
  HÓA: { vi: "Hóa Học", en: "Chemistry" },
  "HÓA HỌC": { vi: "Hóa Học", en: "Chemistry" },
  SINH: { vi: "Sinh Học", en: "Biology" },
  "SINH HỌC": { vi: "Sinh Học", en: "Biology" },
  TIN: { vi: "Tin Học", en: "Computer Science" },
  "TIN HỌC": { vi: "Tin Học", en: "Computer Science" },
  SỬ: { vi: "Lịch Sử", en: "History" },
  "LỊCH SỬ": { vi: "Lịch Sử", en: "History" },
  ĐỊA: { vi: "Địa Lý", en: "Geography" },
  "ĐỊA LÝ": { vi: "Địa Lý", en: "Geography" },
  GDKTPL: { vi: "Kinh Tế & Pháp Luật", en: "Economic & Legal Education" },
  GDCD: { vi: "Giáo Dục Công Dân", en: "Civic Education" },
  GDĐP: { vi: "Giáo Dục Địa Phương", en: "Local Education" },
  GDTC: { vi: "Giáo Dục Thể Chất", en: "Physical Education" },
  GDQP: { vi: "Giáo Dục Quốc Phòng", en: "National Defense Education" },
  KHTN: { vi: "Khoa Học Tự Nhiên", en: "Natural Science" },
  LSĐL: { vi: "Lịch Sử & Địa Lý", en: "History & Geography" },
  MATH: { vi: "Toán Tiếng Anh (Math)", en: "English Mathematics" },
  SCIENCE: { vi: "Khoa Học Tiếng Anh (Science)", en: "English Science" },
};

const PRESERVE_UPPER = new Set(["TIS", "LMS", "HKI", "HKII", "HK1", "HK2", "GKI", "GKII", "GK1", "GK2", "GK", "CK", "SEM", "I", "II", "III", "IV", "V", "STEM", "STEAM", "PE", "IT", "ICT", "CS", "TN", "XH", "GDKTPL", "GDTC", "GDQP", "GDCD", "GDĐP", "KHTN", "LSĐL", "HĐTN", "AI", "UN", "QĐND", "AL", "PCCC", "MUN", "IELTS", "SAT", "AP", "IB", "VEX", "BBQ", "DJ", "MC", "VIP", "PTC", "CMHS", "HS", "THPT", "THCS", "CV", "SC", "BCH", "SVHS", "ĐKDT", "GV", "GVCN", "GVQN", "BTC", "CTB", "DIY"]);

function toTitleVi(raw) {
  return String(raw || "").replace(/\s+/g, " ").trim().split(" ").map((w) => {
    const bare = w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    if (!bare) return w;
    if (PRESERVE_UPPER.has(bare.toUpperCase())) return w.replace(bare, bare.toUpperCase());
    if (/^\d+[/-]\d+$/.test(bare) || /^\d+(?:st|nd|rd|th)$/i.test(bare)) return w;
    const lower = w.toLocaleLowerCase("vi");
    return lower.replace(/\p{L}/u, (ch) => ch.toLocaleUpperCase("vi"));
  }).join(" ");
}

function toMinutes(hhmm) {
  const [h, m] = String(hhmm || "0:0").split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
}

function parseEngNum(subject) {
  const m = String(subject || "").match(/^English \(Eng\s*(\d+)\)$/i);
  return m ? parseInt(m[1], 10) : null;
}

function canMergeRegularPair(a, b) {
  if (a.type !== b.type) return false;
  if ((a.room || "") !== (b.room || "")) return false;
  if ((a.teacher || "") !== (b.teacher || "")) return false;
  const gap = toMinutes(b.startTime) - toMinutes(a.endTime);
  if (gap < 0 || gap > 5) return false;
  if (a.subjectVi === b.subjectVi) return true;
  if (a.type === "english" && parseEngNum(a.subjectVi) !== null && parseEngNum(b.subjectVi) !== null) return true;
  return false;
}

function mergeRegularItem(first, last) {
  const n1 = parseEngNum(first.subjectVi);
  const n2 = parseEngNum(last.subjectVi);
  if (n1 !== null && n2 !== null && n1 !== n2) {
    const title = `English (Eng ${n1}–${n2})`;
    const note = first.note && last.note && first.note !== last.note ? `${first.note} | ${last.note}` : first.note;
    return { ...first, subjectVi: title, subjectEn: title, note };
  }
  return first;
}

function isRoomCode(text) {
  const clean = String(text || "").trim();
  if (!clean) return false;
  return /^(?:(?:r|p)\.?\s*\d+[a-z]?|phòng\s*(?:\d+[a-z]?|máy|lab|nhạc|tin|thí nghiệm|họp|tâm lý.*)|room\s*\d+[a-z]?|thư viện|hội trường|sân trường|sân|tầng\s*\d+|lầu\s*\d+|\d+(?:st|nd|rd|th)\s*floor|library|auditorium|hall|lab|computer lab|science lab|gym|stage|diamond place|nhà văn hóa thanh niên|youth cultural house|\d{3,4}[a-z]?)$/i.test(clean);
}

function parseEventTimeBounds(eventTime) {
  if (!eventTime) return null;
  const lines = String(eventTime).split("\n").map((l) => l.trim()).filter(Boolean);
  const studentLine = lines.find((l) => /^học\s*sinh\s*:/i.test(l) && /\d{1,2}[:;]\d{2}/.test(l));
  const normText = String(studentLine || eventTime).replace(/[\u2010-\u2015\u2212]/g, "-").replace(/(\d{1,2});(\d{2})/g, "$1:$2");
  const rx = /(\d{1,2}:\d{2})\s*(?:-|:)\s*(\d{1,2}:\d{2})/g;
  let match;
  let minS = Infinity, maxE = -1, sStr = "", eStr = "";
  while ((match = rx.exec(normText)) !== null) {
    const s = padTime(match[1]);
    const e = padTime(match[2]);
    const sm = toMinutes(s), em = toMinutes(e);
    if (em <= sm) continue;
    if (sm < minS) { minS = sm; sStr = s; }
    if (em > maxE) { maxE = em; eStr = e; }
  }
  return sStr && eStr ? { start: sStr, end: eStr } : null;
}

function stripAccents(input) {
  return String(input || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .toLowerCase();
}

function formatVenue(room) {
  const clean = String(room || "").trim();
  if (!clean) return "TIS";
  if (/^(phòng|room|p\.)/i.test(clean)) return clean;
  if (/^r\.?\s*\d+[a-z]?$/i.test(clean)) return `Phòng ${clean.replace(/^r\.?\s*/i, "")}`;
  if (/^\d+[a-z]?$/i.test(clean)) return `Phòng ${clean}`;
  return clean;
}

function isHolidayCell(raw) {
  const norm = stripAccents(raw);
  return /(?:^|\s)(?:nghi le|nghi tet|nghi ngay|nghi he|nghi dong|nghi xuan|nghi thu|nghi giua ky|nghi cuoi ky|nghi bu|nghi hoc|nghi chuyen mon|nghi giao vien|nghi bao|ngay nghi|m[uo]ng\s*[1-9]\s*tet|(?:2[3-9]|30)\s*tet\b|tet nguyen dan|tet am lich|tet am\b|tet ta\b|tet co truyen|lunar new year|tet holiday|tet break|school holiday|public holiday|national holiday|day off|no school|holiday|mid[-\s]?term break|mid[-\s]?semester break|half[-\s]?term|winter break|summer break|spring break|autumn break|fall break|semester break|pd day|in[-\s]?service)(?:\b|$)/.test(norm)
    || /^(?:nghi\s+(?:van hoa|quoc khanh|gio to|giai phong|lao dong|giang sinh|noel|christmas|phuc sinh|ta on|nha giao))(?:\b|$)/.test(norm);
}

function isExamCell(raw) {
  const lines = String(raw || "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return false;
  const firstNorm = stripAccents(lines[0]);
  const fullNorm = stripAccents(lines.join(" "));
  return /^(?:kiem\s*tra|kt\s*hk\s*[12i]|kt\s+(?:gk|ck|\d|15|45|mon)|kthk\s*[12i]|ktgk|ktck|bai\s*thi|bai\s*kiem\s*tra|thi\s+(?:hk|gk|ck|cuoi|giua|thu|hoc\s*k[iy]|tot\s*nghiep|tn\s*thpt)|exam\b|midterm\b|final\s*exam|semester\s*exam|test\b|quiz\b|danh\s*gia\s*(?:giua|cuoi|dinh\s*k[iy])|van\s*dap\b)/.test(firstNorm)
    || /\b(?:kiem tra hki|kiem tra hkii|kiem tra gk|kiem tra ck|kiem tra giua|kiem tra cuoi|kiem tra 15|kiem tra 45|kiem tra 1 tiet|kthk\s*[12i]|kt\s*hk\s*[12i]|thi hki|thi hkii|thi thu|thi tot nghiep|thi tn thpt|thi cuoi|thi giua|midterm exam|final exam|sem(?:ester)?\s*(?:1|2|i|ii)\s*(?:exam|test)|term\s*[1-3]\s*(?:exam|test)|(?:midterm|final|mock|unit|chapter|oral|speaking|listening|writing|reading|progress|placement|diagnostic|ap|ib|sat|ielts)\s*(?:\d+\s*)?(?:exam|test|quiz)|bai\s*(?:thi|kiem\s*tra)|danh gia dinh k[iy]|danh gia cuoi|danh gia giua)\b/.test(fullNorm);
}

function isDrillOrAssemblyCell(raw) {
  const norm = stripAccents(raw);
  if (/tong ket tuan/.test(norm)) return false;
  return /\b(?:dien tap|pccc|phong chay|chua chay|fire drill|evacuation drill|earthquake drill|emergency drill|tap huan|chao co|le chao co|hop phu huynh|hop cmhs|parent[-\s]?teacher|ptc\b|kham suc khoe|health check|medical check|tiem chung|khao sat|dkdt|diem thi|lam thu tuc du thi|so ket|le tong ket|tong ket nam hoc|le tuu truong|le ket nap doan|pre\s*[-–]?\s*trip|thao giang|duyet thao giang|duyet van nghe|tap doi hinh|tap bai hat|tis song|van hoa xanh|san khau dien dan|chay san khau|hoc tap trai nghiem|trai nghiem hoc tap|hoc tap vui choi|tham quan|team building|immersion trip|tistalks|onlife safety|anti[-\s]?bullying|dinovember|blooming theater|bau cu|trinh dien trang phuc|san khau hoa)\b/.test(norm);
}

function isFestivalCell(raw) {
  if (!raw || isHolidayCell(raw) || isExamCell(raw) || isDrillOrAssemblyCell(raw)) return false;
  const norm = stripAccents(raw);
  if (/tong ket tuan/.test(norm)) return false;
  const hasExplicitHolidayOrFest = /(?:gio to|hung vuong|trung thu|giang sinh|noel|halloween|nha giao|20\/11|0?8\/0?3|20\/10|30\/0?4|0?1\/0?5|0?2\/0?9|hoi xuan|le tri an)/.test(norm);
  if (!hasExplicitHolidayOrFest && /(?:good morning|khai giang|rehearsal|da ngoai|field trip|hdtn|hoat dong\s*(?:trai nghiem|huong nghiep))/.test(norm)) return false;
  if (/^(?:toan|van|ngu van|lich su|dia ly|kinh te|giao duc|vat ly|hoa hoc|sinh hoc|tin hoc|cong nghe|chuyen de)\b/.test(norm)) return false;
  return /\b(?:giang sinh|noel|christmas|xmas|trung thu|mid[-\s]?autumn|ram thang tam|ram thang gieng|ram thang bay|nguyen tieu|vu lan|han thuc|doan ngo|phat dan|vesak|ong cong ong tao|tat nien|banh chung|banh tet|vui xuan|don xuan|khai xuan|chao xuan|du xuan|li xi|mung tuoi|thanh minh|than tai|trung cuu|trung nguyen|ha nguyen|com moi|chol chnam thmay|ok om bok|sene dolta|le hoi kate|kate festival|chua huong|hoi lim|yen tu|den hung|halloween|valentine|easter|phuc sinh|thanksgiving|ta on|earth day|countdown|new year'?s?\s*eve|le hoi|festival|ngay hoi|hoi xuan|hoi cho|spring fair|tet fair|cho tet|carnival|gala|casting|tong duyet|tap van nghe|hoi dien|dem nhac|prom|talent show|sports day|field day|hoi thao|hoi khoe phu dong|rung chuong vang|van nghe|nha giao|20\/11|0?8\/0?3|20\/10|0?1\/0?6|26\/0?3|28\/0?6|13\/10|21\/0?4|22\/0?4|14\/0?2|19\/0?8|27\/0?7|22\/12|31\/12|0?9\/0?1|0?3\/0?2|27\/0?2|20\/0?3|22\/0?3|0?7\/0?5|31\/0?5|0?5\/0?6|21\/0?6|10\/10|0?9\/11|18\/11|23\/11|dien bien phu|ngay thay thuoc|ngay quoc te hanh phuc|ngay moi truong|ngay bao chi|ngay chuyen doi so|ngay phap luat|ngay dai doan ket|ngay di san van hoa|giai phong thu do|thanh lap dang|hoc sinh\s*[-–]?\s*sinh vien|quoc khanh|national day|gio to|hung vuong|giai phong mien nam|thong nhat dat nuoc|30\/0?4|ky niem|cultural day|international day|un day|book day|book swap|english day|club fair|club day|science fair|steam day|stem day|career day|open house|charity|color run|spelling bee|robotics|hackathon|debate|model un|mun|olympiad|showcase|exhibition|trien lam|concert|photo day|yearbook|ky yeu|cam trai|hoi trai|camping|summer camp|winter camp|be giang|tong ket|tot nghiep|graduation|award ceremony|trao giai|tri an|truong thanh|tet)\b/.test(norm)
    || /^hoat dong\b/.test(norm);
}

function isRegularSingleClassPattern(raw) {
  const first = (String(raw || "").split("\n").map((l) => l.trim()).filter(Boolean)[0] || "");
  if (!first) return true;
  if (/^(?:eng(?:\s*\d+)?|level\s*\d+|science|math)\b/i.test(first)) return true;
  if (/^(?:toán|văn|ngữ văn|anh|tiếng anh|lý|vật lý|hóa|hóa học|sinh|sinh học|tin|tin học|sử|lịch sử|địa|địa lý|gdktpl|gdcd|gdđp|gdtc|gdqp|shl|hđtn|cn|cđ\s+\S+)\s*[-–]/i.test(first)) return true;
  if (/ra chơi|recess/i.test(first)) return true;
  return false;
}

function isWholeSchoolOrMergedEvent(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return false;
  if (isHolidayCell(clean) || isFestivalCell(clean) || isExamCell(clean) || isDrillOrAssemblyCell(clean)) return true;
  const norm = stripAccents(clean);
  if (/(?:nghi le|khai giang|rehearsal|tong duyet|tap van nghe|casting|gala|good morning|da ngoai|field trip|hoi dong|dien tap|pccc|chua chay|fire drill|evacuation|chao co|workshop|seminar|talkshow|orientation|conference|assembly|ceremony|open house|hop phu huynh|kham suc khoe|tiem chung|ky yeu|yearbook|photo day|cuoc thi|competition|contest|tournament|olympiad|spelling bee|debate|hackathon|robotics|showcase|trien lam|exhibition|charity|cam trai|camping|picnic|tham quan|giao luu|exchange|trao giai|award|chung ket|ban ket|hoi dien|dem nhac|career|alumni|blood drive|hien mau|khao sat|dinh huong)/.test(norm)) {
    return true;
  }
  if (!isRegularSingleClassPattern(clean)) {
    const firstLine = clean.split("\n")[0].trim();
    if (parseEventTimeBounds(clean)) return true;
    if (firstLine.length >= 6 && !firstLine.includes("-") && firstLine === firstLine.toLocaleUpperCase("vi") && /\s/.test(firstLine)) return true;
  }
  return false;
}

function isSessionPropagatableEvent(raw) {
  if (!raw) return false;
  if (isHolidayCell(raw) || isFestivalCell(raw)) return true;
  const norm = stripAccents(raw);
  return /da ngoai|field trip|khai giang|be giang|tong ket|le tot nghiep/.test(norm);
}

function cleanCell(raw) {
  const lines = String(raw).split("\n").map((l) => l.trim()).filter(Boolean);
  const first = lines[0] || "";
  const norm = stripAccents(lines.join(" "));
  if (/good morning/i.test(first)) {
    return { vi: "Sinh Hoạt Đầu Tuần (Good Morning)", en: "Morning Assembly (Good Morning)", teacher: "Toàn Trường", note: lines.join(" • "), type: "event" };
  }
  if (/rehearsal/i.test(first)) {
    const venueHint = first.includes("-") ? first.split("-").slice(1).join("-").trim() : "";
    const room = (venueHint && isRoomCode(venueHint)) ? venueHint : (lines.slice(1).find((l) => isRoomCode(l)) || "");
    const b = parseEventTimeBounds(lines.join("\n"));
    return { vi: toTitleVi(first), en: /khai giang|tuu truong|back to school/i.test(norm) ? "Ceremony Rehearsal" : toTitleVi(first), teacher: "Toàn Trường", room, eventTime: b ? `${b.start} - ${b.end}` : "", note: lines.slice(1).join(" • "), type: "event" };
  }
  if (/dã ngoại|field trip/i.test(first) && !/pre\s*[-–]?\s*trip/i.test(first)) {
    const batchMatch = first.match(/đợt\s*(\d+)/i);
    const enLabel = lines.slice(1).find((l) => /field trip/i.test(l)) || (batchMatch ? `Field Trip #${batchMatch[1]}` : "Field Trip");
    const b = parseEventTimeBounds(lines.join("\n"));
    return { vi: toTitleVi(first), en: enLabel, teacher: "Toàn Trường (All School)", eventTime: b ? `${b.start} - ${b.end}` : "", note: lines.slice(1).join(" • "), type: "event" };
  }
  if (isHolidayCell(first)) {
    let vi = toTitleVi(first);
    let en = "";
    for (const [rx, ruleVi, ruleEn] of HOLIDAY_RULES) {
      if (rx.test(norm)) {
        vi = ruleVi || vi;
        en = ruleEn;
        if (/\bnghi bu\b/.test(norm) && /^Nghỉ Lễ\s+/i.test(vi)) {
          vi = vi.replace(/^Nghỉ Lễ\s+/i, "Nghỉ Bù Lễ ");
          if (!/in lieu|compensatory/i.test(en)) en = `${en} (Day Off in Lieu)`;
        }
        break;
      }
    }
    if (!en) {
      const stripped = vi.replace(/^(?:Nghỉ Lễ|Nghỉ Học|Ngày Nghỉ|Nghỉ)\s*[:\-–]?\s*/i, "").trim();
      en = !stripped || /^nghỉ(?:\s*lễ)?$/i.test(first) ? "School Holiday" : (/holiday|day off|no school/i.test(stripped) ? stripped : `${stripped} (Holiday)`);
    }
    return { vi: vi || "Nghỉ Lễ", en, teacher: "Nghỉ toàn trường", note: lines.join(" • "), type: "holiday" };
  }
  if (isExamCell(raw)) {
    let eventTime = "";
    let room = "";
    const teachers = [];
    const extra = [];
    let termLine = first;
    let subRaw = "";
    if (/thi\s*(?:thu\s*)?(?:tot\s*nghiep|tn\s*thpt)/i.test(stripAccents(first))) {
      const subParts = [];
      for (const line of lines.slice(1)) {
        const nl = line.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/(\d{1,2});(\d{2})/g, "$1:$2");
        const bounds = parseEventTimeBounds(nl);
        if (bounds && /^\d{1,2}:\d{2}\s*(?:-|:)\s*\d{1,2}:\d{2}$/.test(nl.trim())) { if (!eventTime) eventTime = `${bounds.start} - ${bounds.end}`; continue; }
        if (/^(?:mr|ms|mrs|dr|thầy|cô|gv|giám thị)\b/i.test(line)) { teachers.push(line); continue; }
        if (!room && isRoomCode(line)) { room = line; continue; }
        if (bounds) { const subOnly = line.split(":")[0].trim(); if (subOnly) subParts.push(toTitleVi(subOnly)); extra.push(line); }
        else subParts.push(toTitleVi(line));
      }
      const allB = parseEventTimeBounds(lines.slice(1).join("\n"));
      const fullRange = allB ? `${allB.start} - ${allB.end}` : eventTime;
      const yr = first.match(/\b20\d{2}\b/) ? ` ${first.match(/\b20\d{2}\b/)[0]}` : "";
      const headVi = toTitleVi(first);
      const headEn = (/thu/.test(stripAccents(first)) ? "Mock National HS Exam" : "National HS Graduation Exam") + yr;
      const subLabel = subParts.join(" & ");
      return {
        vi: subLabel ? `${headVi} · ${subLabel}` : headVi,
        en: subLabel ? `${headEn} · ${subLabel}` : headEn,
        teacher: teachers.length > 0 ? teachers.join(" & ") : "Giám thị",
        note: [fullRange, room ? formatVenue(room) : "", ...extra].filter(Boolean).join(" • "),
        room,
        eventTime: fullRange,
        type: "exam",
      };
    }
    const firstParts = first.split(/[-–—:]/).map((p) => p.trim()).filter(Boolean);
    const firstIsExam = isExamCell(first);
    if (firstIsExam) {
      termLine = firstParts[0] || first;
      subRaw = firstParts.slice(1).join(" - ").trim();
      if (isRoomCode(subRaw)) { room = subRaw; subRaw = ""; }
    } else {
      subRaw = firstParts[0] || first;
      const rhs = firstParts.slice(1).join(" - ").trim();
      if (rhs && isRoomCode(rhs)) room = rhs;
      else if (rhs) subRaw = first;
      termLine = lines.slice(1).find((l) => isExamCell(l)) || "";
    }
    for (const line of lines.slice(1)) {
      const nl = line.replace(/[\u2010-\u2015\u2212]/g, "-").replace(/(\d{1,2});(\d{2})/g, "$1:$2");
      const bounds = parseEventTimeBounds(nl);
      if (bounds && /^\d{1,2}:\d{2}\s*(?:-|:)\s*\d{1,2}:\d{2}$/.test(nl.trim())) {
        if (!eventTime) eventTime = `${bounds.start} - ${bounds.end}`;
        continue;
      }
      if (bounds && !eventTime) eventTime = `${bounds.start} - ${bounds.end}`;
      if (/^(mr|ms|mrs|dr|thầy|cô|gv|giám thị)\b/i.test(line)) { teachers.push(line); continue; }
      if (/^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(line)) { teachers.push(line.replace(/^\(|\)$/g, "").trim()); continue; }
      if (!room && (isRoomCode(line) || /(thư viện|hội trường|phòng|room|hall|library|lab|sân|tầng|lầu|auditorium|^p\.?\s*\d|^r\.?\s*\d|\b\d{3,4}[a-z]?\b)/i.test(line))) { room = line; continue; }
      if (line !== termLine || !firstIsExam) extra.push(line);
    }
    const normPre = stripAccents(termLine || first);
    let termVi = "", termEn = "";
    if (/kthk\s*(?:ii|2)|\bhk\s*ii\b|\bhk\s*2\b|\bsem(?:ester)?\s*(?:2|ii)\b/.test(normPre)) { termVi = "HKII"; termEn = "Semester 2"; }
    else if (/kthk\s*(?:i|1)|\bhk\s*i\b|\bhk\s*1\b|\bsem(?:ester)?\s*(?:1|i)\b/.test(normPre)) { termVi = "HKI"; termEn = "Semester 1"; }
    else if (/ktgk\s*(?:ii|2)|\bgk\s*ii\b|\bgk\s*2\b|giua\s*ky\s*(?:ii|2)/.test(normPre)) { termVi = "GKII"; termEn = "Midterm 2"; }
    else if (/ktgk\s*(?:i|1)|\bgk\s*i\b|\bgk\s*1\b|giua\s*ky\s*(?:i|1)/.test(normPre)) { termVi = "GKI"; termEn = "Midterm 1"; }
    else if (/\bgk\b|giua\s*ky|midterm/.test(normPre)) { termVi = "Giữa Kỳ"; termEn = "Midterm"; }
    else if (/\bck\b|cuoi\s*ky|final/.test(normPre)) { termVi = "Cuối Kỳ"; termEn = "Final"; }
    else if (/15\s*'?|15\s*phut/.test(normPre)) { termVi = "15 Phút"; termEn = "15-Min"; }
    else if (/45\s*'?|1\s*tiet/.test(normPre)) { termVi = "1 Tiết"; termEn = "45-Min"; }

    const mapped = subRaw ? EXAM_SUBJECT_MAP[subRaw.replace(/\s*\d+$/, "").trim().toUpperCase()] : null;
    const subVi = subRaw ? (mapped ? mapped.vi : toTitleVi(subRaw)) : "";
    const subEn = subRaw ? (mapped ? mapped.en : subVi) : "";
    const isQuiz = /\bquiz\b|15\s*'?/i.test(termLine || first);
    const isTest = /\btest\b/i.test(termLine || first);
    const labelVi = termVi ? `Kiểm Tra ${termVi}` : isQuiz ? "Kiểm Tra Nhanh" : "Kiểm Tra";
    const labelEn = termEn ? `${termEn} ${isTest ? "Test" : "Exam"}` : isQuiz ? "Quiz" : isTest ? "Test" : "Exam / Test";
    return {
      vi: subVi ? `${labelVi} · ${subVi}` : labelVi,
      en: subEn ? `${labelEn} · ${subEn}` : labelEn,
      teacher: teachers.length > 0 ? teachers.join(" & ") : "Giám thị",
      note: [eventTime, room ? formatVenue(room) : "", ...extra].filter(Boolean).join(" • "),
      room,
      eventTime,
      type: "exam",
    };
  }
  if (isDrillOrAssemblyCell(raw)) {
    const isFire = /pccc|chữa cháy|phòng cháy|fire drill/i.test(first);
    const isParent = /họp phụ huynh|họp cmhs|parent[-\s]?teacher|ptc\b/i.test(first);
    const isHealth = /khám sức khỏe|health check/i.test(first);
    const bounds = parseEventTimeBounds(lines.join("\n"));
    const extraLines = lines.slice(1).filter((l) => !/^\d{1,2}[:;]\d{2}\s*(?:-|:)\s*\d{1,2}[:;]\d{2}$/.test(l.replace(/[\u2010-\u2015\u2212]/g, "-").trim()));
    const room = extraLines.find((l) => isRoomCode(l)) || "";
    const teaLines = extraLines
      .filter((l) => /^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(l) || /^[-–]\s*(?:thầy|cô|tổ)\s+/i.test(l) || /^(?:mr|ms|mrs|dr|thầy|cô|gv)\.?\s+/i.test(l))
      .map((l) => l.replace(/^\(|\)$/g, "").replace(/^[-–]\s*|[-–]\s*$/g, "").trim());
    const vi = isFire ? "Diễn Tập PCCC" : isHealth ? "Khám Sức Khỏe Định Kỳ" : toTitleVi(first);
    const en = isFire ? "Fire Drill (PCCC)" : isParent ? (extraLines.find((l) => /parent|ptc/i.test(l)) || "Parent-Teacher Conference") : isHealth ? "Student Health Check" : vi;
    return {
      vi,
      en,
      teacher: teaLines.length > 0 ? teaLines.join(" & ") : "Toàn Trường",
      room,
      note: extraLines.filter((l) => l !== room).join(" • "),
      eventTime: bounds ? `${bounds.start} - ${bounds.end}` : "",
      type: "event",
    };
  }
  if (isFestivalCell(raw)) {
    const extraLines = lines.slice(1).filter((l) => !/^\d{1,2}[:;]\d{2}\s*(?:-|:)\s*\d{1,2}[:;]\d{2}$/.test(l.replace(/[\u2010-\u2015\u2212]/g, "-").trim()));
    let room = extraLines.find((l) => isRoomCode(l)) || "";
    let teacher = "Toàn Trường";
    for (const l of extraLines) {
      if (/^[-–]\s*[\p{L}\s.]{2,}$/u.test(l) && !isRoomCode(l.replace(/^[-–]\s*/, ""))) {
        const rhsTea = l.replace(/^[-–]\s*/, "").replace(/[-–]\s*$/, "").trim();
        if (rhsTea) {
          const fmt = /^(?:mr|ms|mrs|dr|thầy|cô|gv|t\.|c\.|th\.)/i.test(rhsTea) ? rhsTea : `Thầy/Cô ${toTitleVi(rhsTea)}`;
          teacher = teacher === "Toàn Trường" ? fmt : `${teacher} & ${fmt}`;
        }
      } else if (/^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(l)) {
        const pTea = l.replace(/^\(|\)$/g, "").trim();
        teacher = teacher === "Toàn Trường" ? pTea : `${teacher} & ${pTea}`;
      } else if (/^(?:mr|ms|mrs|dr|thầy|cô|gv)\.?\s+/i.test(l)) {
        teacher = teacher === "Toàn Trường" ? l : `${teacher} & ${l}`;
      }
    }
    let headline = first;
    const teaMatch = first.match(/^(.+?)\s*[-–]\s*([A-ZÀ-Ỹa-zà-ỹ.\s]{2,})$/);
    if (teaMatch && /(?:tập\s*văn\s*nghệ|tổng\s*duyệt|rehearsal|luyện\s*tập|hội\s*thao)/i.test(teaMatch[1])) {
      headline = teaMatch[1].trim();
      const rhs = teaMatch[2].trim();
      if (isRoomCode(rhs)) room = room || rhs;
      else if (rhs) teacher = `Thầy/Cô ${toTitleVi(rhs)}`;
    }
    let vi = toTitleVi(headline);
    let en = vi;
    for (const [rx, ruleVi, ruleEn] of FESTIVAL_RULES) {
      if (rx.test(norm)) {
        vi = ruleVi || vi;
        en = ruleEn;
        break;
      }
    }
    const bounds = parseEventTimeBounds(lines.join("\n"));
    const eventTime = bounds ? `${bounds.start} - ${bounds.end}` : "";
    const noteExtras = extraLines.filter((l) => l !== room && !teacher.includes(l));
    return {
      vi,
      en,
      teacher,
      note: (noteExtras.length > 0 ? noteExtras : (eventTime ? [eventTime] : [])).join(" • "),
      room,
      eventTime,
      type: "festival",
    };
  }
  if (first.toLowerCase().includes("level") || first.toLowerCase().includes("eng")) {
    const teacherLine = lines.find((l) => /^(mr|ms|thầy|cô)/i.test(l)) || "";
    const engLine = lines.find((l) => /^eng\s*\d+/i.test(l)) || "";
    const sub = engLine ? `English (${engLine})` : `English (${first})`;
    return { vi: sub, en: sub, teacher: teacherLine || "GV Bản Ngữ / Việt Nam", note: lines.join(" • ") };
  }
  if (first.toUpperCase() === "SCIENCE" || first.toUpperCase() === "MATH") {
    const isSci = first.toUpperCase() === "SCIENCE";
    return {
      vi: isSci ? "Khoa Học Tiếng Anh (Science)" : "Toán Tiếng Anh (Math)",
      en: isSci ? "Science" : "Mathematics",
      teacher: lines.slice(1).join(" & ") || "Ms. Hải Lý",
      note: lines.join(" • "),
    };
  }
  if (first.includes("-")) {
    const parts = first.split("-");
    const subKey = parts[0].replace(/\s*\d+$/, "").trim().toUpperCase();
    const teaKey = parts.slice(1).join("-").trim().toUpperCase();
    const map = {
      TOÁN: { vi: "Toán Học", en: "Mathematics" },
      VĂN: { vi: "Ngữ Văn", en: "Literature" },
      LÝ: { vi: "Vật Lý", en: "Physics" },
      HÓA: { vi: "Hóa Học", en: "Chemistry" },
      SINH: { vi: "Sinh Học", en: "Biology" },
      TIN: { vi: "Tin Học", en: "Computer Science" },
      GDTC: { vi: "Giáo Dục Thể Chất", en: "Physical Education" },
      GDQP: { vi: "Giáo Dục Quốc Phòng", en: "National Defense Education" },
      SHL: { vi: "Sinh Hoạt Lớp", en: "Homeroom Period" },
      GDKTPL: { vi: "Kinh Tế & Pháp Luật", en: "Economic & Legal Education" },
      "CĐ HÓA": { vi: "Chuyên Đề Hóa Học", en: "Advanced Chemistry" },
      "CĐ TOÁN": { vi: "Chuyên Đề Toán", en: "Advanced Mathematics" },
      "CĐ LÝ": { vi: "Chuyên Đề Vật Lý", en: "Advanced Physics" },
      "CĐ VĂN": { vi: "Chuyên Đề Ngữ Văn", en: "Advanced Literature" },
      "CĐ TIN": { vi: "Chuyên Đề Tin Học", en: "Applied Computer Science" },
      GDĐP: { vi: "Giáo Dục Địa Phương", en: "Local Education" },
      HĐTN: { vi: "Hoạt Động Trải Nghiệm", en: "Experiential Activity" },
      SỬ: { vi: "Lịch Sử", en: "History" },
      ĐỊA: { vi: "Địa Lý", en: "Geography" },
    };
    const tMap = {
      TIỀNG: "Cô Tiềng",
      CAM: "Cô Cam",
      TUYẾT: "Cô Tuyết",
      THƯƠNG: "Cô Thương",
      THÀNH: "Thầy Thành",
      THUẬN: "Thầy Thuận",
      QUÂN: "Thầy Quân",
      CÔNG: "Thầy Công",
      HẢI: "Thầy Hải",
      TÂN: "Thầy Tân",
      "HẢI LÝ": "Ms. Hải Lý",
      HÂN: "Ms. Hân",
      THƯ: "Ms. Thư",
      "HOÀNG ANH": "Mr. Hoàng Anh",
      STEVEN: "Mr. Steven",
    };
    const mapped = map[subKey] || { vi: parts[0].trim(), en: parts[0].trim() };
    const rhsRaw = parts.slice(1).join("-").trim();
    if (isRoomCode(rhsRaw)) {
      const tLines = lines.slice(1).filter((l) => /^(mr|ms|mrs|dr|thầy|cô)/i.test(l));
      return { vi: mapped.vi, en: mapped.en, room: rhsRaw, teacher: tLines.length > 0 ? tLines.join(" & ") : "Giáo viên bộ môn", note: lines.join(" • ") };
    }
    return {
      vi: mapped.vi,
      en: mapped.en,
      teacher: tMap[teaKey] || `Thầy/Cô ${toTitleVi(rhsRaw)}`,
      note: lines.join(" • "),
    };
  }
  return { vi: first, en: first, teacher: lines[1] || "Giáo viên bộ môn", note: lines.slice(1).join(" • ") };
}

function detectType(text) {
  if (isHolidayCell(text)) return "holiday";
  if (isExamCell(text)) return "exam";
  if (isFestivalCell(text)) return "festival";
  const t = text.toLowerCase();
  if (t.includes("good morning")) return "event";
  if (t.includes("hđtn") || t.includes("trải nghiệm") || t.includes("shl")) return "homeroom";
  if (t.includes("science")) return "science";
  if (t.includes("sinh học")) return "biology";
  if (t.includes("toán")) return "math";
  if (t.includes("tin học")) return "cs";
  if (t.includes("english")) return "english";
  if (t.includes("vật lý")) return "physics";
  if (t.includes("hóa")) return "chemistry";
  if (t.includes("thể chất") || t.includes("quốc phòng")) return "pe";
  return "literature";
}

function isManagedEvent(ev) {
  if (ev.extendedProperties?.private?.tis_managed === "1") return true;
  const desc = ev.description || "";
  return MANAGED_TAG_RE.test(desc) || desc.includes("[TIS-SYNC:");
}

function extractSyncKey(ev) {
  const privKey = ev.extendedProperties?.private?.tis_key;
  if (privKey) return privKey;
  const desc = ev.description || "";
  const idx = desc.indexOf("[TIS-SYNC:");
  if (idx === -1) return null;
  const end = desc.indexOf("]", idx + 10);
  return end === -1 ? null : desc.slice(idx + 10, end).trim();
}

function extractPeriodTag(desc) {
  const m = String(desc || "").match(MANAGED_TAG_RE);
  return m ? m[1] : null;
}

function parsePeriodRange(tag) {
  if (!tag) return null;
  if (tag.startsWith("Cả ngày")) return { session: "ALL", start: 1, end: 99 };
  const m = tag.match(/^Tiết (\d+)(?:-(\d+))? \((Sáng|Chiều)\)$/);
  if (!m) return null;
  return { session: m[3] === "Sáng" ? "M" : "A", start: parseInt(m[1], 10), end: parseInt(m[2] || m[1], 10) };
}

function periodRangesOverlap(tagA, tagB) {
  const a = parsePeriodRange(tagA);
  const b = parsePeriodRange(tagB);
  if (!a || !b) return false;
  if (a.session === "ALL" || b.session === "ALL") return true;
  if (a.session !== b.session) return false;
  return a.start <= b.end && b.start <= a.end;
}

function normalizeSubjectStem(summary) {
  return String(summary || "").toLowerCase().replace(/\([^)]*\)/g, "").replace(/\s+/g, " ").trim();
}

function formatSlotKey(ts, timeZone) {
  if (!ts) return null;
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(dt);
  const get = (type) => parts.find((p) => p.type === type)?.value || "";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}|${hour}:${get("minute")}`;
}

function norm(s) {
  return String(s || "").replace(/\r\n/g, "\n").trim();
}

function needsEventUpdate(existing, desired) {
  if (norm(existing.summary) !== norm(desired.summary)) return true;
  if (norm(existing.location) !== norm(desired.location)) return true;
  if (norm(existing.description) !== norm(desired.description)) return true;
  if ((existing.colorId || "") !== desired.colorId) return true;
  if (Date.parse(existing.start?.dateTime || "") !== Date.parse(desired.start)) return true;
  if (Date.parse(existing.end?.dateTime || "") !== Date.parse(desired.end)) return true;
  return false;
}

function toIsoDate(dStr) {
  const p = dStr.split(/[/-]/).map(Number);
  const y = p[2] < 100 ? 2000 + p[2] : p[2];
  return `${y}-${String(p[1]).padStart(2, "0")}-${String(p[0]).padStart(2, "0")}`;
}

function addDaysIso(isoDate, days) {
  const p = isoDate.split("-").map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
}

function padTime(t) {
  const p = t.split(":").map(Number);
  return `${String(p[0] || 0).padStart(2, "0")}:${String(p[1] || 0).padStart(2, "0")}`;
}

function escapeIcsText(s) {
  return String(s || "")
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r?\n/g, "\\n");
}

function buildIcsDocument(events, classId, weekName) {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    `PRODID:-//TIS Schedule//${classId}//VI`,
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:TIS Schedule (${classId})`,
    "X-WR-TIMEZONE:Asia/Ho_Chi_Minh",
  ];

  for (const ev of events) {
    const startCompact = ev.start.slice(0, 19).replace(/[-:]/g, "");
    const endCompact = ev.end.slice(0, 19).replace(/[-:]/g, "");
    const uid = `${classId}-${ev.slotKey.replace("|", "-").replace(":", "")}@tis.edu.vn`;
    lines.push(
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTART;TZID=Asia/Ho_Chi_Minh:${startCompact}`,
      `DTEND;TZID=Asia/Ho_Chi_Minh:${endCompact}`,
      `SUMMARY:${escapeIcsText(ev.summary)}`,
      `LOCATION:${escapeIcsText(ev.location)}`,
      `DESCRIPTION:${escapeIcsText(ev.description)}`,
      `CATEGORIES:${escapeIcsText(String(weekName || "").trim())}`,
      "END:VEVENT"
    );
  }
  lines.push("END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

async function broadcastNotification(env, payload) {
  if (env.DISCORD_WEBHOOK_URL) {
    try {
      await fetch(env.DISCORD_WEBHOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: `🔔 **${payload.title}**\n${payload.body}` }),
      });
    } catch (err) {
      console.error("Discord webhook dispatch failed:", err);
    }
  }

  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    try {
      await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: `🔔 *${payload.title}*\n${payload.body}`,
          parse_mode: "Markdown",
        }),
      });
    } catch (err) {
      console.error("Telegram webhook dispatch failed:", err);
    }
  }
}
