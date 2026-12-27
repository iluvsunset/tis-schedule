/**
 * TIS Schedule -> Google Calendar Webhook & 1-Minute Hash-Cached Auto-Sync (Google Apps Script)
 *
 * Setup in the Google account that owns the target calendars (bao.h0146824@gmail.com):
 * 1. Open https://script.google.com -> New Project -> paste this file.
 * 2. Project Settings -> Script Properties -> add:
 *      TIS_SHEET_ID          = 1H5U71l1QHVPwCBg9c3KPaADG_jjaaRmxfsCNIXpBQJ4
 *      GCAL_CALENDAR_ID_11_1 = <your 11.1-TN calendar id>
 *      GCAL_CALENDAR_ID_11_2 = <your 11.2-XH calendar id>
 *      GCAL_WEBHOOK_SECRET   = <optional random secret if using Web App webhook>
 * 3. Select `installOneMinuteTrigger` in the toolbar and click Run once (grants permissions & starts 1-min sync).
 *    (Optional Webhook Mode: Deploy -> New deployment -> Web app -> copy /exec URL into GCAL_WEBHOOK_URL.)
 */

var TZ = 'Asia/Ho_Chi_Minh';
var PROP_LAST_HASH = 'LAST_SYNC_HASH';
var PROP_LAST_SYNC_AT = 'LAST_SYNC_AT';
var PARSER_VERSION = 'v6';
var MANAGED_TAG_RE_ = /^((?:Tiết \d+(?:-\d+)? \((?:Sáng|Chiều)\))|(?:Cả ngày \((?:Nghỉ lễ|Lễ hội)\)))/m;

function getConfig_() {
  var props = PropertiesService.getScriptProperties();
  return {
    sheetId: props.getProperty('TIS_SHEET_ID') || '1H5U71l1QHVPwCBg9c3KPaADG_jjaaRmxfsCNIXpBQJ4',
    cal11_1: props.getProperty('GCAL_CALENDAR_ID_11_1') || '',
    cal11_2: props.getProperty('GCAL_CALENDAR_ID_11_2') || '',
    webhookSecret: props.getProperty('GCAL_WEBHOOK_SECRET') || '',
  };
}

/**
 * One-click installer for the 1-minute cloud auto-sync trigger.
 * Run this once inside the Apps Script editor.
 */
function installOneMinuteTrigger() {
  var existing = ScriptApp.getProjectTriggers();
  for (var i = 0; i < existing.length; i++) {
    if (existing[i].getHandlerFunction() === 'syncFromSheet') {
      ScriptApp.deleteTrigger(existing[i]);
    }
  }
  ScriptApp.newTrigger('syncFromSheet').timeBased().everyMinutes(1).create();
  console.log('Installed 1-minute trigger for syncFromSheet');
  return syncFromSheetForce();
}

/**
 * Webhook receiver (called by Cloudflare Worker, GitHub Actions, or curl)
 */
function doPost(e) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    return jsonResponse_({ ok: false, error: 'Sync already in progress' });
  }

  try {
    var cfg = getConfig_();
    var body = {};
    if (e && e.postData && e.postData.contents) {
      body = JSON.parse(e.postData.contents);
    }

    var providedSecret = (e && e.parameter && e.parameter.secret) || body.secret || '';
    if (cfg.webhookSecret && providedSecret !== cfg.webhookSecret) {
      return jsonResponse_({ ok: false, error: 'Unauthorized webhook secret' });
    }

    if (Array.isArray(body.classes) && body.classes.length > 0) {
      var results = [];
      for (var i = 0; i < body.classes.length; i++) {
        var cls = body.classes[i];
        var targetCalId = cls.calendarId || resolveCalendarId_(cfg, cls.classId);
        if (!targetCalId) continue;
        results.push(
          applyDesiredEvents_(
            targetCalId,
            cls.classId,
            cls.events || [],
            new Date(cls.windowStart),
            new Date(cls.windowEnd)
          )
        );
      }
      return jsonResponse_({ ok: true, mode: 'webhook-push', results: results });
    }

    var force = Boolean((e && e.parameter && e.parameter.force === '1') || body.force);
    var syncResults = runSheetSync_(force);
    return jsonResponse_({ ok: true, mode: 'webhook-pull', result: syncResults });
  } catch (err) {
    return jsonResponse_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    lock.releaseLock();
  }
}

/**
 * Health check endpoint
 */
function doGet() {
  var props = PropertiesService.getScriptProperties();
  return jsonResponse_({
    ok: true,
    service: 'tis-schedule-gcal-sync',
    lastHash: props.getProperty(PROP_LAST_HASH) || null,
    lastSyncAt: props.getProperty(PROP_LAST_SYNC_AT) || null,
  });
}

/**
 * 1-minute time-driven trigger entrypoint: short-circuits in ~200ms if Sheet hash is unchanged
 */
function syncFromSheet() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) {
    return { skipped: true, reason: 'lock_busy' };
  }
  try {
    return runSheetSync_(false);
  } finally {
    lock.releaseLock();
  }
}

/**
 * Force full calendar diff regardless of cached hash (for manual runs / setup)
 */
function syncFromSheetForce() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) {
    return { skipped: true, reason: 'lock_busy' };
  }
  try {
    return runSheetSync_(true);
  } finally {
    lock.releaseLock();
  }
}

function runSheetSync_(force) {
  var cfg = getConfig_();
  var latestTab = getLatestSheetTab_(cfg.sheetId);
  var csvRes = UrlFetchApp.fetch(
    'https://docs.google.com/spreadsheets/d/' + cfg.sheetId + '/gviz/tq?tqx=out:csv&gid=' + latestTab.gid,
    { muteHttpExceptions: true }
  );
  if (csvRes.getResponseCode() !== 200) {
    throw new Error('Failed to fetch Google Sheet CSV: HTTP ' + csvRes.getResponseCode());
  }

  var csvText = csvRes.getContentText();
  var currentHash = sha256Hex_([PARSER_VERSION, latestTab.name, latestTab.gid, cfg.cal11_1, cfg.cal11_2, csvText].join('|'));
  var props = PropertiesService.getScriptProperties();
  var previousHash = props.getProperty(PROP_LAST_HASH);

  if (!force && previousHash === currentHash) {
    console.log('Unchanged (' + latestTab.name + ', hash=' + currentHash.substring(0, 8) + ') -> skipped');
    return { changed: false, hash: currentHash, tab: latestTab.name, results: [] };
  }

  var rows = Utilities.parseCsv(csvText);
  var targets = [
    { classId: '11.1-tn', calendarId: cfg.cal11_1 },
    { classId: '11.2-xh', calendarId: cfg.cal11_2 },
  ];

  var results = [];
  for (var i = 0; i < targets.length; i++) {
    var t = targets[i];
    if (!t.calendarId) {
      console.warn('Skipping ' + t.classId + ': Script Property not set');
      continue;
    }
    var parsed = parseSheetRows_(rows, t.classId, latestTab.name);
    var res = applyDesiredEvents_(
      t.calendarId,
      t.classId,
      parsed.events,
      new Date(parsed.windowStart),
      new Date(parsed.windowEnd)
    );
    console.log(
      'Synced ' + t.classId + ' (' + latestTab.name + '): +' + res.created + ' ~' + res.updated + ' -' + res.deleted + ' (' + res.unchanged + ' unchanged)'
    );
    results.push(res);
  }

  props.setProperty(PROP_LAST_HASH, currentHash);
  props.setProperty(PROP_LAST_SYNC_AT, new Date().toISOString());

  return { changed: true, hash: currentHash, tab: latestTab.name, results: results };
}

function resolveCalendarId_(cfg, classId) {
  var norm = String(classId || '').toLowerCase();
  if (norm.indexOf('11.2') !== -1 || norm.indexOf('xh') !== -1) {
    return cfg.cal11_2;
  }
  return cfg.cal11_1;
}

function isManagedEvent_(ev) {
  try {
    if (ev.getTag && ev.getTag('tis_managed') === '1') return true;
  } catch (e) {}
  var desc = ev.getDescription() || '';
  return MANAGED_TAG_RE_.test(desc) || desc.indexOf('[TIS-SYNC:') !== -1;
}

function extractSyncKey_(ev) {
  try {
    if (ev.getTag) {
      var tk = ev.getTag('tis_key');
      if (tk) return tk;
    }
  } catch (e) {}
  var desc = ev.getDescription() || '';
  var idx = desc.indexOf('[TIS-SYNC:');
  if (idx === -1) return null;
  var end = desc.indexOf(']', idx + 10);
  return end === -1 ? null : desc.substring(idx + 10, end).trim();
}

function extractPeriodTag_(desc) {
  var m = String(desc || '').match(MANAGED_TAG_RE_);
  return m ? m[1] : null;
}

function parsePeriodRange_(tag) {
  if (!tag) return null;
  if (tag.indexOf('Cả ngày') === 0) return { session: 'ALL', start: 1, end: 99 };
  var m = String(tag).match(/^Tiết (\d+)(?:-(\d+))? \((Sáng|Chiều)\)$/);
  if (!m) return null;
  return { session: m[3] === 'Sáng' ? 'M' : 'A', start: parseInt(m[1], 10), end: parseInt(m[2] || m[1], 10) };
}

function periodRangesOverlap_(tagA, tagB) {
  var a = parsePeriodRange_(tagA);
  var b = parsePeriodRange_(tagB);
  if (!a || !b) return false;
  if (a.session === 'ALL' || b.session === 'ALL') return true;
  if (a.session !== b.session) return false;
  return a.start <= b.end && b.start <= a.end;
}

function normalizeSubjectStem_(summary) {
  return String(summary || '').toLowerCase().replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
}

function formatSlotKey_(dateObj) {
  return Utilities.formatDate(dateObj, TZ, 'yyyy-MM-dd|HH:mm');
}

function formatIsoDate_(dateObj) {
  return Utilities.formatDate(dateObj, TZ, 'yyyy-MM-dd');
}

function applyDesiredEvents_(calendarId, classId, desiredEvents, windowStart, windowEnd) {
  var cal = CalendarApp.getCalendarById(calendarId);
  if (!cal) {
    throw new Error('Calendar not found or no write permission: ' + calendarId);
  }

  var existingEvents = cal.getEvents(windowStart, windowEnd);
  var managed = [];
  for (var i = 0; i < existingEvents.length; i++) {
    if (isManagedEvent_(existingEvents[i])) managed.push(existingEvents[i]);
  }

  var matchedIds = {};
  var matchedByIdx = {};

  // Pass 0: Match by stable private tag / legacy [TIS-SYNC:...] key
  for (var j0 = 0; j0 < desiredEvents.length; j0++) {
    var d0 = desiredEvents[j0];
    var desiredKey0 = d0.syncKey || (classId + '|' + d0.isoDate + '|' + d0.periodTag);
    for (var m0 = 0; m0 < managed.length; m0++) {
      var ev0 = managed[m0];
      if (matchedIds[ev0.getId()]) continue;
      if (extractSyncKey_(ev0) === desiredKey0) {
        matchedIds[ev0.getId()] = true;
        matchedByIdx[j0] = ev0;
        break;
      }
    }
  }

  // Pass 1: Exact identity match (preserves existing event IDs when stale duplicates coexist)
  for (var j1 = 0; j1 < desiredEvents.length; j1++) {
    if (matchedByIdx[j1]) continue;
    var d1 = desiredEvents[j1];
    var d1Start = new Date(d1.start).getTime();
    var d1End = new Date(d1.end).getTime();
    for (var m1 = 0; m1 < managed.length; m1++) {
      var ev1 = managed[m1];
      if (matchedIds[ev1.getId()]) continue;
      if (
        formatSlotKey_(ev1.getStartTime()) === d1.slotKey &&
        extractPeriodTag_(ev1.getDescription()) === d1.periodTag &&
        norm_(ev1.getTitle()) === norm_(d1.summary) &&
        ev1.getStartTime().getTime() === d1Start &&
        ev1.getEndTime().getTime() === d1End
      ) {
        matchedIds[ev1.getId()] = true;
        matchedByIdx[j1] = ev1;
        break;
      }
    }
  }

  // Pass 2: Same start slotKey preferring matching periodTag / summary / subject stem
  for (var j = 0; j < desiredEvents.length; j++) {
    if (matchedByIdx[j]) continue;
    var d = desiredEvents[j];
    var dStem = normalizeSubjectStem_(d.summary);
    var dEndMs = new Date(d.end).getTime();
    var best = null;
    var bestScore = -1;
    for (var m = 0; m < managed.length; m++) {
      var ev = managed[m];
      if (matchedIds[ev.getId()]) continue;
      if (formatSlotKey_(ev.getStartTime()) !== d.slotKey) continue;
      var score = 1;
      if (extractPeriodTag_(ev.getDescription()) === d.periodTag) score += 20;
      if (norm_(ev.getTitle()) === norm_(d.summary)) score += 15;
      else if (dStem && normalizeSubjectStem_(ev.getTitle()) === dStem) score += 8;
      if (ev.getEndTime().getTime() === dEndMs) score += 5;
      if (score > bestScore) { bestScore = score; best = ev; }
    }
    if (best) {
      matchedIds[best.getId()] = true;
      matchedByIdx[j] = best;
    }
  }

  // Pass 3: Fallback match by date + exact period tag when a period shifts start time
  for (var j2 = 0; j2 < desiredEvents.length; j2++) {
    if (matchedByIdx[j2]) continue;
    var d2 = desiredEvents[j2];
    for (var m2 = 0; m2 < managed.length; m2++) {
      var ev2 = managed[m2];
      if (matchedIds[ev2.getId()]) continue;
      if (formatIsoDate_(ev2.getStartTime()) === d2.isoDate && extractPeriodTag_(ev2.getDescription()) === d2.periodTag) {
        matchedIds[ev2.getId()] = true;
        matchedByIdx[j2] = ev2;
        break;
      }
    }
  }

  // Pass 4: Fallback match by same date + overlapping time or period span (when both start time and span changed)
  for (var j3 = 0; j3 < desiredEvents.length; j3++) {
    if (matchedByIdx[j3]) continue;
    var d3 = desiredEvents[j3];
    var d3Start = new Date(d3.start).getTime();
    var d3End = new Date(d3.end).getTime();
    var d3Stem = normalizeSubjectStem_(d3.summary);
    var best3 = null;
    var bestScore3 = -1;
    for (var m3 = 0; m3 < managed.length; m3++) {
      var ev3 = managed[m3];
      if (matchedIds[ev3.getId()]) continue;
      if (formatIsoDate_(ev3.getStartTime()) !== d3.isoDate) continue;
      var ev3Start = ev3.getStartTime().getTime();
      var ev3End = ev3.getEndTime().getTime();
      var ev3Tag = extractPeriodTag_(ev3.getDescription());
      var timeHits = ev3Start < d3End && d3Start < ev3End;
      var periodHits = periodRangesOverlap_(ev3Tag, d3.periodTag);
      if (!timeHits && !periodHits) continue;
      var score3 = 0;
      if (norm_(ev3.getTitle()) === norm_(d3.summary)) score3 += 100;
      else if (d3Stem && normalizeSubjectStem_(ev3.getTitle()) === d3Stem) score3 += 50;
      if (periodHits) score3 += 30;
      if (timeHits) score3 += 20;
      if (score3 > bestScore3) { bestScore3 = score3; best3 = ev3; }
    }
    if (best3) {
      matchedIds[best3.getId()] = true;
      matchedByIdx[j3] = best3;
    }
  }

  var created = 0;
  var updated = 0;
  var deleted = 0;
  var unchanged = 0;

  for (var idx = 0; idx < desiredEvents.length; idx++) {
    var item = desiredEvents[idx];
    var syncKey = item.syncKey || (classId + '|' + item.isoDate + '|' + item.periodTag);
    var startDt = new Date(item.start);
    var endDt = new Date(item.end);
    var existing = matchedByIdx[idx];

    if (!existing) {
      var newEv = cal.createEvent(item.summary, startDt, endDt, {
        location: item.location,
        description: item.description,
      });
      if (item.colorId) newEv.setColor(String(item.colorId));
      try {
        if (newEv.setTag) {
          newEv.setTag('tis_managed', '1');
          newEv.setTag('tis_key', syncKey);
        }
      } catch (e) {}
      created++;
    } else if (needsEventUpdate_(existing, item, startDt, endDt)) {
      existing.setTitle(item.summary);
      existing.setTime(startDt, endDt);
      existing.setLocation(item.location);
      existing.setDescription(item.description);
      if (item.colorId) existing.setColor(String(item.colorId));
      try {
        if (existing.setTag) {
          existing.setTag('tis_managed', '1');
          existing.setTag('tis_key', syncKey);
        }
      } catch (e) {}
      updated++;
    } else {
      unchanged++;
    }
  }

  for (var del = 0; del < managed.length; del++) {
    if (!matchedIds[managed[del].getId()]) {
      managed[del].deleteEvent();
      deleted++;
    }
  }

  return {
    classId: classId,
    calendarId: calendarId,
    created: created,
    updated: updated,
    deleted: deleted,
    unchanged: unchanged,
  };
}

function norm_(s) {
  return String(s || '').replace(/\r\n/g, '\n').trim();
}

function needsEventUpdate_(existing, desired, startDt, endDt) {
  if (norm_(existing.getTitle()) !== norm_(desired.summary)) return true;
  if (norm_(existing.getLocation()) !== norm_(desired.location)) return true;
  if (norm_(existing.getDescription()) !== norm_(desired.description)) return true;
  if (existing.getStartTime().getTime() !== startDt.getTime()) return true;
  if (existing.getEndTime().getTime() !== endDt.getTime()) return true;
  if (desired.colorId && String(existing.getColor() || '') !== String(desired.colorId)) return true;
  return false;
}

function getLatestSheetTab_(sheetId) {
  var res = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + sheetId + '/htmlview', {
    muteHttpExceptions: true,
  });
  var html = res.getContentText();
  var regex = /items\.push\(\{[^}]*name:\s*"([^"]+)"[^}]*gid:\s*"([0-9]+)"/g;
  var match;
  var last = { name: 'Tuần 21', gid: '1555268586' };
  while ((match = regex.exec(html)) !== null) {
    last = { name: match[1].replace(/\\\//g, '/').trim(), gid: match[2] };
  }
  return last;
}

function parseSheetRows_(rows, classId, weekName) {
  var is11_2 = String(classId).toLowerCase().indexOf('11.2') !== -1 || String(classId).toLowerCase().indexOf('xh') !== -1;
  var headerRowIdx = 0;
  var roomRowIdx = 1;

  for (var r = 0; r < Math.min(8, rows.length); r++) {
    var rowStr = (rows[r] || []).join(' ').toLowerCase();
    if (rowStr.indexOf('buổi') !== -1 || rowStr.indexOf('tiết') !== -1 || rowStr.indexOf('lớp') !== -1) headerRowIdx = r;
    if (rowStr.indexOf('phòng') !== -1 || rowStr.indexOf('room') !== -1) roomRowIdx = r;
  }

  var headerRow = rows[headerRowIdx] || [];
  var roomRow = rows[roomRowIdx] || [];
  var firstClassCol = 3;
  var targetCol = is11_2 ? 4 : 3;

  for (var c = 0; c < headerRow.length; c++) {
    var h = String(headerRow[c] || '').toUpperCase();
    if (h.indexOf('LỚP') !== -1 || h.indexOf('GRADE') !== -1) {
      firstClassCol = c;
      break;
    }
  }

  for (var col = firstClassCol; col < headerRow.length; col++) {
    var title = String(headerRow[col] || '').toUpperCase();
    if (is11_2 && (title.indexOf('11.2') !== -1 || title.indexOf('XH') !== -1)) {
      targetCol = col;
      break;
    }
    if (!is11_2 && (title.indexOf('11.1') !== -1 || (title.indexOf('11') !== -1 && title.indexOf('11.2') === -1 && title.indexOf('XH') === -1))) {
      targetCol = col;
      break;
    }
  }

  var rawRoom = String(roomRow[targetCol] || (is11_2 ? 'P. Tâm lý học đường' : '504')).trim();
  var classLabel = is11_2 ? 'Lớp 11.2-TN & XH' : 'Lớp 11.1-TN';
  var cleanWeekName = String(weekName || '').trim();

  var dayRegexes = [
    /THỨ\s*HAI|MONDAY/i,
    /THỨ\s*BA|TUESDAY/i,
    /THỨ\s*TƯ|WEDNESDAY/i,
    /THỨ\s*NĂM|THURSDAY/i,
    /THỨ\s*SÁU|FRIDAY/i,
    /THỨ\s*BẢY|SATURDAY/i,
    /CHỦ\s*NHẬT|SUNDAY/i,
  ];

  var dayStarts = [];
  for (var rIdx = 0; rIdx < rows.length; rIdx++) {
    var row = rows[rIdx] || [];
    for (var cc = 0; cc < Math.min(Math.max(firstClassCol, 4), row.length); cc++) {
      var cell = String(row[cc] || '').trim();
      var matched = dayRegexes.some(function (rx) { return rx.test(cell); });
      if (matched) {
        var dateStr = '';
        for (var dc = 0; dc < row.length; dc++) {
          var dm = String(row[dc] || '').match(/\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/);
          if (dm) { dateStr = dm[1]; break; }
        }
        if (dateStr) {
          dayStarts.push({ row: rIdx, isoDate: toIsoDate_(dateStr) });
        }
        break;
      }
    }
  }

  var events = [];
  var dates = [];

  for (var d = 0; d < dayStarts.length; d++) {
    var ds = dayStarts[d];
    dates.push(ds.isoDate);
    var nextRow = d < dayStarts.length - 1 ? dayStarts[d + 1].row : rows.length;

    var parsedRows = [];
    var scanSession = 'M';
    for (var rr = ds.row + 1; rr < nextRow; rr++) {
      var rData = rows[rr] || [];
      var prefix = rData.slice(0, firstClassCol).join(' ').toUpperCase();
      if (prefix.indexOf('CHIỀU') !== -1 || prefix.indexOf('AFTERNOON') !== -1 || prefix.indexOf('LUNCH') !== -1 || prefix.indexOf('NGHỈ TRƯA') !== -1) {
        scanSession = 'A';
      } else if (prefix.indexOf('SÁNG') !== -1 || prefix.indexOf('MORNING') !== -1) {
        scanSession = 'M';
      }

      var timeMatch = null;
      var periodNum = null;
      for (var pc = 0; pc < firstClassCol; pc++) {
        var rawCell = String(rData[pc] || '').replace(/[\u2010-\u2015\u2212]/g, '-').trim();
        var tm = rawCell.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
        if (tm) timeMatch = tm;
        else if (/^[1-5]$/.test(rawCell)) periodNum = parseInt(rawCell, 10);
      }
      if (!timeMatch) continue;
      var sT = padTime_(timeMatch[1]);
      var eT = padTime_(timeMatch[2]);
      if (toMinutes_(eT) <= toMinutes_(sT) && !rData.slice(firstClassCol).some(function (c) { return !!String(c || '').trim(); })) continue;
      parsedRows.push({
        session: scanSession,
        startTime: sT,
        endTime: eT,
        periodNum: periodNum,
        row: rData,
      });
    }

    var morningRows = parsedRows.filter(function (pr) { return pr.session === 'M'; });
    var afternoonRows = parsedRows.filter(function (pr) { return pr.session === 'A'; });
    var morningWhole = detectWholeSessionEvent_(morningRows, firstClassCol, targetCol);
    var afternoonWhole = detectWholeSessionEvent_(afternoonRows, firstClassCol, targetCol);

    if (morningWhole && !afternoonWhole && !sessionHasAnyCell_(afternoonRows, firstClassCol)) {
      afternoonWhole = morningWhole;
    } else if (afternoonWhole && !morningWhole && !sessionHasAnyCell_(morningRows, firstClassCol)) {
      morningWhole = afternoonWhole;
    }

    var activeSpan = null;
    var spanEnd = null;
    var lastSession = null;
    var mItems = [];
    var aItems = [];

    for (var pi = 0; pi < parsedRows.length; pi++) {
      var pr = parsedRows[pi];
      if (lastSession && lastSession !== pr.session) {
        activeSpan = null;
        spanEnd = null;
      }
      lastSession = pr.session;

      var wholeEvent = pr.session === 'M' ? morningWhole : afternoonWhole;
      var val = String(pr.row[targetCol] || '').trim();
      if (pr.session === 'A' && pr.startTime >= '16:05' && !val && !wholeEvent) continue;

      if (wholeEvent) {
        val = wholeEvent;
      } else if (!val) {
        for (var wc = firstClassCol; wc < pr.row.length; wc++) {
          var cand = String(pr.row[wc] || '').trim();
          if (cand && isWholeSchoolOrMergedEvent_(cand)) { val = cand; break; }
        }
        if (!val && activeSpan && spanEnd && pr.startTime < spanEnd) {
          val = activeSpan;
        }
      }

      if (val && !wholeEvent) {
        var sm = parseEventTimeBounds_(val);
        if (sm) {
          activeSpan = val;
          spanEnd = sm.end;
        } else if (val.toUpperCase().indexOf('GOOD MORNING') === -1) {
          activeSpan = null;
          spanEnd = null;
        }
      }

      if (!val || /ra chơi|recess/i.test(val)) continue;

      var list = pr.session === 'M' ? mItems : aItems;
      var pNum = pr.periodNum || (list.length + 1);
      var cleaned = cleanCell_(val);
      var evType = cleaned.type || detectType_(cleaned.vi + ' ' + cleaned.note);
      list.push({
        period: pNum,
        startTime: pr.startTime,
        endTime: pr.endTime,
        type: evType,
        subjectVi: cleaned.vi,
        subjectEn: cleaned.en,
        teacher: cleaned.teacher,
        room: cleaned.room || rawRoom,
        note: cleaned.note,
        eventTime: cleaned.eventTime || '',
        colorId: cleaned.colorId || detectColor_(cleaned.vi + ' ' + cleaned.note),
      });
    }

    var pushOut = function (periodTag, sTime, eTime, item, locOverride) {
      var isDefaultRoom = !item.room || String(item.room).trim().toLowerCase() === String(rawRoom || '').trim().toLowerCase();
      var isCampusWide = item.type === 'holiday' ||
        ((item.type === 'festival' || item.type === 'event') && isDefaultRoom && (item.teacher === 'Toàn Trường' || isWholeSchoolOrMergedEvent_(item.subjectVi)));
      var loc = locOverride || (isCampusWide ? 'TIS' : formatVenue_(item.room || rawRoom));
      var descLines = [
        item.subjectEn + ' (' + classLabel + ')',
        periodTag + ' · ' + sTime + ' - ' + eTime,
        'Giáo viên: ' + item.teacher,
        item.note ? ('Ghi chú: ' + item.note) : '',
        cleanWeekName,
      ].filter(Boolean);
      events.push({
        syncKey: classId + '|' + ds.isoDate + '|' + periodTag,
        slotKey: ds.isoDate + '|' + sTime,
        periodTag: periodTag,
        isoDate: ds.isoDate,
        summary: item.subjectVi,
        location: loc,
        description: descLines.join('\n'),
        start: ds.isoDate + 'T' + sTime + ':00+07:00',
        end: ds.isoDate + 'T' + eTime + ':00+07:00',
        colorId: item.colorId,
      });
    };

    var allDay = mItems.concat(aItems);
    var firstAll = allDay[0];
    var isAllDaySpecial = allDay.length > 0 &&
      (firstAll.type === 'holiday' || firstAll.type === 'festival') &&
      allDay.every(function (it) { return it.type === firstAll.type && it.subjectVi === firstAll.subjectVi; });

    if (isAllDaySpecial) {
      var ab = parseEventTimeBounds_(firstAll.eventTime);
      var aStart = ab ? ab.start : allDay[0].startTime;
      var aEnd = ab ? ab.end : allDay[allDay.length - 1].endTime;
      var aTag = firstAll.type === 'holiday' ? 'Cả ngày (Nghỉ lễ)' : 'Cả ngày (Lễ hội)';
      var aLoc = firstAll.type === 'holiday' ? 'TIS' : formatVenue_(firstAll.room === rawRoom ? 'TIS' : firstAll.room);
      pushOut(aTag, aStart, aEnd, firstAll, aLoc);
      continue;
    }

    var sessions = [{ label: 'Sáng', items: mItems }, { label: 'Chiều', items: aItems }];
    for (var si = 0; si < sessions.length; si++) {
      var sLabel = sessions[si].label;
      var sItems = sessions[si].items;
      var idx = 0;
      while (idx < sItems.length) {
        var first = sItems[idx];
        if (first.type === 'exam' || first.type === 'festival' || first.type === 'holiday' || first.type === 'event') {
          var endIdx = idx;
          while (
            endIdx + 1 < sItems.length &&
            sItems[endIdx + 1].type === first.type &&
            sItems[endIdx + 1].subjectVi === first.subjectVi &&
            (sItems[endIdx + 1].room || '') === (first.room || '') &&
            (sItems[endIdx + 1].eventTime || '') === (first.eventTime || '')
          ) {
            endIdx++;
          }
          var lastIt = sItems[endIdx];
          var eb = parseEventTimeBounds_(first.eventTime);
          var eStart = eb ? eb.start : first.startTime;
          var eEnd = eb ? eb.end : lastIt.endTime;
          var eTag = first.period === lastIt.period
            ? ('Tiết ' + first.period + ' (' + sLabel + ')')
            : ('Tiết ' + first.period + '-' + lastIt.period + ' (' + sLabel + ')');
          pushOut(eTag, eStart, eEnd, first);
          idx = endIdx + 1;
        } else {
          var rEnd = idx;
          while (rEnd + 1 < sItems.length && canMergeRegularPair_(sItems[rEnd], sItems[rEnd + 1])) {
            rEnd++;
          }
          var lastReg = sItems[rEnd];
          var mergedReg = rEnd > idx ? mergeRegularItem_(first, lastReg) : first;
          var rTag = first.period === lastReg.period
            ? ('Tiết ' + first.period + ' (' + sLabel + ')')
            : ('Tiết ' + first.period + '-' + lastReg.period + ' (' + sLabel + ')');
          pushOut(rTag, first.startTime, lastReg.endTime, mergedReg);
          idx = rEnd + 1;
        }
      }
    }
  }

  if (dates.length === 0) {
    var todayIso = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    return {
      events: events,
      windowStart: todayIso + 'T00:00:00+07:00',
      windowEnd: addDaysIso_(todayIso, 6) + 'T23:59:59+07:00',
    };
  }

  dates.sort();
  var minDate = dates[0];
  var minEnd = addDaysIso_(minDate, 6);
  var actualMax = dates[dates.length - 1];
  var maxDate = actualMax > minEnd ? actualMax : minEnd;
  return {
    events: events,
    windowStart: minDate + 'T00:00:00+07:00',
    windowEnd: maxDate + 'T23:59:59+07:00',
  };
}

function detectWholeSessionEvent_(sessionRows, firstClassCol, targetCol) {
  var relevant = sessionRows.filter(function (pr) {
    if (pr.session === 'A' && pr.startTime >= '16:05') {
      return pr.row.slice(firstClassCol).some(function (c) { return !!String(c || '').trim(); });
    }
    return true;
  });
  if (relevant.length === 0) return '';
  var ownVals = relevant.map(function (pr) { return String(pr.row[targetCol] || '').trim(); }).filter(Boolean);
  var srcVals = ownVals.length > 0 ? ownVals : [];
  if (srcVals.length === 0) {
    for (var i = 0; i < relevant.length; i++) {
      for (var c = firstClassCol; c < relevant[i].row.length; c++) {
        var v = String(relevant[i].row[c] || '').trim();
        if (v) srcVals.push(v);
      }
    }
  }
  if (srcVals.length === 0) return '';
  for (var j = 0; j < srcVals.length; j++) {
    if (!isSessionPropagatableEvent_(srcVals[j])) return '';
  }
  var firstNorm = srcVals[0].replace(/\s+/g, ' ').trim().toUpperCase();
  for (var k = 1; k < srcVals.length; k++) {
    if (srcVals[k].replace(/\s+/g, ' ').trim().toUpperCase() !== firstNorm) return '';
  }
  return srcVals[0];
}

function sessionHasAnyCell_(sessionRows, firstClassCol) {
  for (var i = 0; i < sessionRows.length; i++) {
    for (var c = firstClassCol; c < sessionRows[i].row.length; c++) {
      if (String(sessionRows[i].row[c] || '').trim()) return true;
    }
  }
  return false;
}

function formatVenue_(room) {
  var clean = String(room || '').trim();
  if (!clean) return 'TIS';
  if (/^(phòng|room|p\.)/i.test(clean)) return clean;
  if (/^r\.?\s*\d+[a-z]?$/i.test(clean)) return 'Phòng ' + clean.replace(/^r\.?\s*/i, '');
  if (/^\d+[a-z]?$/i.test(clean)) return 'Phòng ' + clean;
  return clean;
}

function isRoomCode_(text) {
  var clean = String(text || '').trim();
  if (!clean) return false;
  return /^(?:(?:r|p)\.?\s*\d+[a-z]?|phòng\s*(?:\d+[a-z]?|máy|lab|nhạc|tin|thí nghiệm|họp|tâm lý.*)|room\s*\d+[a-z]?|thư viện|hội trường|sân trường|sân|tầng\s*\d+|lầu\s*\d+|\d+(?:st|nd|rd|th)\s*floor|library|auditorium|hall|lab|computer lab|science lab|gym|stage|diamond place|nhà văn hóa thanh niên|youth cultural house|\d{3,4}[a-z]?)$/i.test(clean);
}

function toMinutes_(hhmm) {
  var p = String(hhmm || '0:0').split(':').map(Number);
  return (p[0] || 0) * 60 + (p[1] || 0);
}

function parseEngNum_(subject) {
  var m = String(subject || '').match(/^English \(Eng\s*(\d+)\)$/i);
  return m ? parseInt(m[1], 10) : null;
}

function canMergeRegularPair_(a, b) {
  if (a.type !== b.type) return false;
  if ((a.room || '') !== (b.room || '')) return false;
  if ((a.teacher || '') !== (b.teacher || '')) return false;
  var gap = toMinutes_(b.startTime) - toMinutes_(a.endTime);
  if (gap < 0 || gap > 5) return false;
  if (a.subjectVi === b.subjectVi) return true;
  if (a.type === 'english' && parseEngNum_(a.subjectVi) !== null && parseEngNum_(b.subjectVi) !== null) return true;
  return false;
}

function mergeRegularItem_(first, last) {
  var n1 = parseEngNum_(first.subjectVi);
  var n2 = parseEngNum_(last.subjectVi);
  if (n1 !== null && n2 !== null && n1 !== n2) {
    var title = 'English (Eng ' + n1 + '–' + n2 + ')';
    var note = first.note && last.note && first.note !== last.note ? (first.note + ' | ' + last.note) : first.note;
    return {
      period: first.period, startTime: first.startTime, endTime: last.endTime, type: first.type,
      subjectVi: title, subjectEn: title, teacher: first.teacher, room: first.room,
      note: note, eventTime: first.eventTime, colorId: first.colorId,
    };
  }
  return first;
}

function parseEventTimeBounds_(text) {
  if (!text) return null;
  var lines = String(text).split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  var studentLine = '';
  for (var si = 0; si < lines.length; si++) {
    if (/^học\s*sinh\s*:/i.test(lines[si]) && /\d{1,2}[:;]\d{2}/.test(lines[si])) { studentLine = lines[si]; break; }
  }
  var normText = String(studentLine || text).replace(/[\u2010-\u2015\u2212]/g, '-').replace(/(\d{1,2});(\d{2})/g, '$1:$2');
  var rx = /(\d{1,2}:\d{2})\s*(?:-|:)\s*(\d{1,2}:\d{2})/g;
  var m;
  var minS = Infinity, maxE = -1, sStr = '', eStr = '';
  while ((m = rx.exec(normText)) !== null) {
    var s = padTime_(m[1]);
    var e = padTime_(m[2]);
    var sm = toMinutes_(s), em = toMinutes_(e);
    if (em <= sm) continue;
    if (sm < minS) { minS = sm; sStr = s; }
    if (em > maxE) { maxE = em; eStr = e; }
  }
  return sStr && eStr ? { start: sStr, end: eStr } : null;
}

var PRESERVE_UPPER_ = {
  'TIS': 1, 'LMS': 1, 'HKI': 1, 'HKII': 1, 'HK1': 1, 'HK2': 1, 'GKI': 1, 'GKII': 1, 'GK1': 1, 'GK2': 1,
  'GK': 1, 'CK': 1, 'SEM': 1, 'I': 1, 'II': 1, 'III': 1, 'IV': 1, 'V': 1, 'STEM': 1, 'STEAM': 1, 'PE': 1,
  'IT': 1, 'ICT': 1, 'CS': 1, 'TN': 1, 'XH': 1, 'GDKTPL': 1, 'GDTC': 1, 'GDQP': 1, 'GDCD': 1, 'GDĐP': 1,
  'KHTN': 1, 'LSĐL': 1, 'HĐTN': 1, 'AI': 1, 'UN': 1, 'QĐND': 1, 'AL': 1,
  'PCCC': 1, 'MUN': 1, 'IELTS': 1, 'SAT': 1, 'AP': 1, 'IB': 1, 'VEX': 1, 'BBQ': 1, 'DJ': 1, 'MC': 1, 'VIP': 1, 'PTC': 1,
  'CMHS': 1, 'HS': 1, 'THPT': 1, 'THCS': 1, 'CV': 1, 'SC': 1, 'BCH': 1, 'SVHS': 1, 'ĐKDT': 1, 'GV': 1, 'GVCN': 1, 'GVQN': 1, 'BTC': 1, 'CTB': 1, 'DIY': 1,
};

function toTitleVi_(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim().split(' ').map(function (w) {
    var bare = w.replace(/^[^A-Za-zÀ-ỹ0-9Đđ]+|[^A-Za-zÀ-ỹ0-9Đđ]+$/g, '');
    if (!bare) return w;
    if (PRESERVE_UPPER_[bare.toUpperCase()]) return w.replace(bare, bare.toUpperCase());
    if (/^\d+[/-]\d+$/.test(bare) || /^\d+(?:st|nd|rd|th)$/i.test(bare)) return w;
    var lower = w.toLocaleLowerCase('vi');
    return lower.replace(/[A-Za-zÀ-ỹĐđ]/, function (ch) { return ch.toLocaleUpperCase('vi'); });
  }).join(' ');
}

function stripAccents_(input) {
  return String(input || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase();
}

function isHolidayCell_(raw) {
  var norm = stripAccents_(raw);
  return /(?:^|\s)(?:nghi le|nghi tet|nghi ngay|nghi he|nghi dong|nghi xuan|nghi thu|nghi giua ky|nghi cuoi ky|nghi bu|nghi hoc|nghi chuyen mon|nghi giao vien|nghi bao|ngay nghi|m[uo]ng\s*[1-9]\s*tet|(?:2[3-9]|30)\s*tet\b|tet nguyen dan|tet am lich|tet am\b|tet ta\b|tet co truyen|lunar new year|tet holiday|tet break|school holiday|public holiday|national holiday|day off|no school|holiday|mid[-\s]?term break|mid[-\s]?semester break|half[-\s]?term|winter break|summer break|spring break|autumn break|fall break|semester break|pd day|in[-\s]?service)(?:\b|$)/.test(norm) ||
    /^(?:nghi\s+(?:van hoa|quoc khanh|gio to|giai phong|lao dong|giang sinh|noel|christmas|phuc sinh|ta on|nha giao))(?:\b|$)/.test(norm);
}

function isExamCell_(raw) {
  var lines = String(raw || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  if (lines.length === 0) return false;
  var firstNorm = stripAccents_(lines[0]);
  var fullNorm = stripAccents_(lines.join(' '));
  return /^(?:kiem\s*tra|kt\s*hk\s*[12i]|kt\s+(?:gk|ck|\d|15|45|mon)|kthk\s*[12i]|ktgk|ktck|bai\s*thi|bai\s*kiem\s*tra|thi\s+(?:hk|gk|ck|cuoi|giua|thu|hoc\s*k[iy]|tot\s*nghiep|tn\s*thpt)|exam\b|midterm\b|final\s*exam|semester\s*exam|test\b|quiz\b|danh\s*gia\s*(?:giua|cuoi|dinh\s*k[iy])|van\s*dap\b)/.test(firstNorm) ||
    /\b(?:kiem tra hki|kiem tra hkii|kiem tra gk|kiem tra ck|kiem tra giua|kiem tra cuoi|kiem tra 15|kiem tra 45|kiem tra 1 tiet|kthk\s*[12i]|kt\s*hk\s*[12i]|thi hki|thi hkii|thi thu|thi tot nghiep|thi tn thpt|thi cuoi|thi giua|midterm exam|final exam|sem(?:ester)?\s*(?:1|2|i|ii)\s*(?:exam|test)|term\s*[1-3]\s*(?:exam|test)|(?:midterm|final|mock|unit|chapter|oral|speaking|listening|writing|reading|progress|placement|diagnostic|ap|ib|sat|ielts)\s*(?:\d+\s*)?(?:exam|test|quiz)|bai\s*(?:thi|kiem\s*tra)|danh gia dinh k[iy]|danh gia cuoi|danh gia giua)\b/.test(fullNorm);
}

function isDrillOrAssemblyCell_(raw) {
  var norm = stripAccents_(raw);
  if (/tong ket tuan/.test(norm)) return false;
  return /\b(?:dien tap|pccc|phong chay|chua chay|fire drill|evacuation drill|earthquake drill|emergency drill|tap huan|chao co|le chao co|hop phu huynh|hop cmhs|parent[-\s]?teacher|ptc\b|kham suc khoe|health check|medical check|tiem chung|khao sat|dkdt|diem thi|lam thu tuc du thi|so ket|le tong ket|tong ket nam hoc|le tuu truong|le ket nap doan|pre\s*[-–]?\s*trip|thao giang|duyet thao giang|duyet van nghe|tap doi hinh|tap bai hat|tis song|van hoa xanh|san khau dien dan|chay san khau|hoc tap trai nghiem|trai nghiem hoc tap|hoc tap vui choi|tham quan|team building|immersion trip|tistalks|onlife safety|anti[-\s]?bullying|dinovember|blooming theater|bau cu|trinh dien trang phuc|san khau hoa)\b/.test(norm);
}

function isFestivalCell_(raw) {
  if (!raw || isHolidayCell_(raw) || isExamCell_(raw) || isDrillOrAssemblyCell_(raw)) return false;
  var norm = stripAccents_(raw);
  if (/tong ket tuan/.test(norm)) return false;
  var hasExplicitHolidayOrFest = /(?:gio to|hung vuong|trung thu|giang sinh|noel|halloween|nha giao|20\/11|0?8\/0?3|20\/10|30\/0?4|0?1\/0?5|0?2\/0?9|hoi xuan|le tri an)/.test(norm);
  if (!hasExplicitHolidayOrFest && /(?:good morning|khai giang|rehearsal|da ngoai|field trip|hdtn|hoat dong\s*(?:trai nghiem|huong nghiep))/.test(norm)) return false;
  if (/^(?:toan|van|ngu van|lich su|dia ly|kinh te|giao duc|vat ly|hoa hoc|sinh hoc|tin hoc|cong nghe|chuyen de)\b/.test(norm)) return false;
  return /\b(?:giang sinh|noel|christmas|xmas|trung thu|mid[-\s]?autumn|ram thang tam|ram thang gieng|ram thang bay|nguyen tieu|vu lan|han thuc|doan ngo|phat dan|vesak|ong cong ong tao|tat nien|banh chung|banh tet|vui xuan|don xuan|khai xuan|chao xuan|du xuan|li xi|mung tuoi|thanh minh|than tai|trung cuu|trung nguyen|ha nguyen|com moi|chol chnam thmay|ok om bok|sene dolta|le hoi kate|kate festival|chua huong|hoi lim|yen tu|den hung|halloween|valentine|easter|phuc sinh|thanksgiving|ta on|earth day|countdown|new year'?s?\s*eve|le hoi|festival|ngay hoi|hoi xuan|hoi cho|spring fair|tet fair|cho tet|carnival|gala|casting|tong duyet|tap van nghe|hoi dien|dem nhac|prom|talent show|sports day|field day|hoi thao|hoi khoe phu dong|rung chuong vang|van nghe|nha giao|20\/11|0?8\/0?3|20\/10|0?1\/0?6|26\/0?3|28\/0?6|13\/10|21\/0?4|22\/0?4|14\/0?2|19\/0?8|27\/0?7|22\/12|31\/12|0?9\/0?1|0?3\/0?2|27\/0?2|20\/0?3|22\/0?3|0?7\/0?5|31\/0?5|0?5\/0?6|21\/0?6|10\/10|0?9\/11|18\/11|23\/11|dien bien phu|ngay thay thuoc|ngay quoc te hanh phuc|ngay moi truong|ngay bao chi|ngay chuyen doi so|ngay phap luat|ngay dai doan ket|ngay di san van hoa|giai phong thu do|thanh lap dang|hoc sinh\s*[-–]?\s*sinh vien|quoc khanh|national day|gio to|hung vuong|giai phong mien nam|thong nhat dat nuoc|30\/0?4|ky niem|cultural day|international day|un day|book day|book swap|english day|club fair|club day|science fair|steam day|stem day|career day|open house|charity|color run|spelling bee|robotics|hackathon|debate|model un|mun|olympiad|showcase|exhibition|trien lam|concert|photo day|yearbook|ky yeu|cam trai|hoi trai|camping|summer camp|winter camp|be giang|tong ket|tot nghiep|graduation|award ceremony|trao giai|tri an|truong thanh|tet)\b/.test(norm) ||
    /^hoat dong\b/.test(norm);
}

function isRegularSingleClassPattern_(raw) {
  var first = String(raw || '').split('\n').map(function (l) { return l.trim(); }).filter(Boolean)[0] || '';
  if (!first) return true;
  if (/^(?:eng(?:\s*\d+)?|level\s*\d+|science|math)\b/i.test(first)) return true;
  if (/^(?:toán|văn|ngữ văn|anh|tiếng anh|lý|vật lý|hóa|hóa học|sinh|sinh học|tin|tin học|sử|lịch sử|địa|địa lý|gdktpl|gdcd|gdđp|gdtc|gdqp|shl|hđtn|cn|cđ\s+\S+)\s*[-–]/i.test(first)) return true;
  if (/ra chơi|recess/i.test(first)) return true;
  return false;
}

function isWholeSchoolOrMergedEvent_(raw) {
  var clean = String(raw || '').trim();
  if (!clean) return false;
  if (isHolidayCell_(clean) || isFestivalCell_(clean) || isExamCell_(clean) || isDrillOrAssemblyCell_(clean)) return true;
  var norm = stripAccents_(clean);
  if (/(?:nghi le|khai giang|rehearsal|tong duyet|tap van nghe|casting|gala|good morning|da ngoai|field trip|hoi dong|dien tap|pccc|chua chay|fire drill|evacuation|chao co|workshop|seminar|talkshow|orientation|conference|assembly|ceremony|open house|hop phu huynh|kham suc khoe|tiem chung|ky yeu|yearbook|photo day|cuoc thi|competition|contest|tournament|olympiad|spelling bee|debate|hackathon|robotics|showcase|trien lam|exhibition|charity|cam trai|camping|picnic|tham quan|giao luu|exchange|trao giai|award|chung ket|ban ket|hoi dien|dem nhac|career|alumni|blood drive|hien mau|khao sat|dinh huong)/.test(norm)) {
    return true;
  }
  if (!isRegularSingleClassPattern_(clean)) {
    var firstLine = clean.split('\n')[0].trim();
    if (parseEventTimeBounds_(clean)) return true;
    if (firstLine.length >= 6 && firstLine.indexOf('-') === -1 && firstLine === firstLine.toLocaleUpperCase('vi') && /\s/.test(firstLine)) return true;
  }
  return false;
}

function isSessionPropagatableEvent_(raw) {
  if (!raw) return false;
  if (isHolidayCell_(raw) || isFestivalCell_(raw)) return true;
  var norm = stripAccents_(raw);
  return /da ngoai|field trip|khai giang|be giang|tong ket|le tot nghiep/.test(norm);
}

var HOLIDAY_RULES_ = [
  [/((giai phong|thong nhat|30\/0?4|reunification).*(lao dong|\b0?1\/0?5\b|labor day|labour day))|((lao dong|\b0?1\/0?5\b|labor day|labour day).*(giai phong|thong nhat|30\/0?4|reunification))/, 'Nghỉ Lễ 30/4 – 1/5', 'Reunification & Labor Day Holiday'],
  [/giang sinh|noel|christmas|xmas|christmas eve/, 'Nghỉ Lễ Giáng Sinh', 'Christmas Holiday'],
  [/tet duong lich|tet tay|duong lich|new year'?s?\s*day|\b0?1\/0?1\b/, 'Nghỉ Tết Dương Lịch', "New Year's Day Holiday"],
  [/tet nguyen dan|tet am lich|tet am\b|tet co truyen|tet ta\b|nghi tet|m[uo]ng\s*[1-9]\s*tet|(?:2[3-9]|30)\s*tet\b|giao thua|tat nien|lunar new year|tet holiday|tet break|\btet\b/, null, 'Lunar New Year Holiday (Tết)'],
  [/quoc khanh|national day|\b0?2\/0?9\b/, 'Nghỉ Lễ Quốc Khánh 2/9', 'Vietnam National Day Holiday'],
  [/gio to|hung vuong|10\/0?3\s*(al|am lich|am)?/, 'Nghỉ Lễ Giỗ Tổ Hùng Vương', "Hung Kings' Commemoration Day"],
  [/giai phong|thong nhat|30\/0?4|reunification/, 'Nghỉ Lễ Giải Phóng 30/4', 'Reunification Day Holiday'],
  [/quoc te lao dong|lao dong|\b0?1\/0?5\b|labor day|labour day|may day/, 'Nghỉ Lễ Quốc Tế Lao Động 1/5', 'International Labor Day'],
  [/nha giao|20\/11|teacher'?s?\s*day/, 'Nghỉ Lễ Nhà Giáo Việt Nam 20/11', "Vietnamese Teachers' Day (Off)"],
  [/phuc sinh|easter/, 'Nghỉ Lễ Phục Sinh', 'Easter Holiday'],
  [/ta on|thanksgiving/, 'Nghỉ Lễ Tạ Ơn', 'Thanksgiving Holiday'],
  [/van hoa viet nam|ngay van hoa|culture day/, 'Nghỉ Ngày Văn Hóa Việt Nam', 'Vietnam Culture Day Holiday'],
  [/nghi he|summer break|summer holiday/, 'Nghỉ Hè', 'Summer Break'],
  [/nghi dong|winter break|winter holiday/, 'Nghỉ Đông', 'Winter Break'],
  [/nghi xuan|spring break|spring holiday/, 'Nghỉ Xuân', 'Spring Break'],
  [/nghi thu|autumn break|fall break/, 'Nghỉ Thu', 'Autumn Break'],
  [/nghi giua ky|mid[-\s]?semester break|mid[-\s]?term break|half[-\s]?term/, 'Nghỉ Giữa Kỳ', 'Mid-Term Break'],
  [/nghi cuoi ky|end[-\s]?of[-\s]?term break|semester break/, 'Nghỉ Cuối Học Kỳ', 'Semester Break'],
  [/nghi bu|compensatory|make[-\s]?up day off/, 'Ngày Nghỉ Bù', 'Compensatory Day Off'],
  [/nghi chuyen mon|nghi giao vien|teacher planning|in[-\s]?service|pd day/, 'Ngày Bồi Dưỡng Giáo Viên (Nghỉ Học)', 'Staff Development Day (No School)'],
  [/nghi bao|thoi tiet|storm|typhoon|weather/, null, 'Weather Closure (No School)'],
];

var FESTIVAL_RULES_ = [
  [/thanh minh|tomb[-\s]?sweeping/, 'Tết Thanh Minh', 'Thanh Minh (Tomb-Sweeping Day)'],
  [/via than tai|than tai|10\/0?1\s*(?:al|am)/, 'Ngày Vía Thần Tài', 'God of Wealth Day'],
  [/trung cuu|0?9\/0?9\s*(?:al|am)|double ninth/, 'Tết Trùng Cửu', 'Double Ninth Festival'],
  [/ha nguyen|com moi|15\/10\s*(?:al|am)/, 'Tết Hạ Nguyên (Tết Cơm Mới)', 'New Rice Festival (Tết Cơm Mới)'],
  [/trung nguyen/, 'Lễ Trung Nguyên', 'Trung Nguyên Festival'],
  [/chol chnam thmay/, 'Lễ Hội Chôl Chnăm Thmây', 'Chol Chnam Thmay (Khmer New Year)'],
  [/ok om bok/, 'Lễ Hội Ok Om Bok', 'Ok Om Bok Festival'],
  [/sene dolta/, 'Lễ Sene Dolta', 'Sene Dolta Festival'],
  [/le hoi kate|kate festival|\bkate\b/, 'Lễ Hội Katê', 'Kate Festival (Cham Heritage)'],
  [/chua huong|hoi lim|yen tu|den hung/, null, 'Traditional Vietnamese Festival'],
  [/hoc sinh.*sinh vien|0?9\/0?1\b/, 'Ngày Truyền Thống Học Sinh – Sinh Viên 9/1', "Vietnamese Students' Day (9/1)"],
  [/thanh lap dang|0?3\/0?2\b/, 'Ngày Thành Lập Đảng 3/2', 'Party Founding Day (3/2)'],
  [/thay thuoc viet nam|27\/0?2\b/, 'Ngày Thầy Thuốc Việt Nam 27/2', "Vietnamese Doctors' Day (27/2)"],
  [/quoc te hanh phuc|20\/0?3\b|day of happiness/, 'Ngày Quốc Tế Hạnh Phúc 20/3', 'International Day of Happiness'],
  [/ngay nuoc the gioi|22\/0?3\b|world water day/, 'Ngày Nước Thế Giới 22/3', 'World Water Day'],
  [/dien bien phu|0?7\/0?5\b/, 'Chiến Thắng Điện Biên Phủ 7/5', 'Dien Bien Phu Victory Day (7/5)'],
  [/khong thuoc la|31\/0?5\b|no tobacco/, 'Ngày Thế Giới Không Thuốc Lá 31/5', 'World No Tobacco Day'],
  [/moi truong the gioi|0?5\/0?6\b|world environment/, 'Ngày Môi Trường Thế Giới 5/6', 'World Environment Day'],
  [/bao chi cach mang|21\/0?6\b/, 'Ngày Báo Chí Cách Mạng Việt Nam 21/6', 'Vietnam Revolutionary Press Day'],
  [/chuyen doi so/, 'Ngày Chuyển Đổi Số Quốc Gia 10/10', 'National Digital Transformation Day'],
  [/giai phong thu do|10\/10\b/, 'Ngày Giải Phóng Thủ Đô 10/10', 'Capital Liberation Day (10/10)'],
  [/phap luat viet nam|0?9\/11\b|law day/, 'Ngày Pháp Luật Việt Nam 9/11', 'Vietnam Law Day'],
  [/dai doan ket|18\/11\b/, 'Ngày Đại Đoàn Kết Toàn Dân Tộc 18/11', 'National Great Unity Day'],
  [/di san van hoa|23\/11\b|heritage day/, 'Ngày Di Sản Văn Hóa Việt Nam 23/11', 'Vietnam Cultural Heritage Day'],
  [/rung chuong vang|golden bell/, 'Hội Thi Rung Chuông Vàng', 'Ring the Golden Bell Quiz'],
  [/hoi khoe phu dong/, 'Hội Khỏe Phù Đổng', 'Phù Đổng School Sports Games'],
  [/tri an.*truong thanh|le truong thanh/, null, 'Gratitude & Coming-of-Age Ceremony'],
  [/english day|ngay hoi tieng anh/, null, 'English Day'],
  [/club fair|club day|ngay hoi cau lac bo|ngay hoi clb/, null, 'Club Fair'],
  [/hop phu huynh|parent[-\s]?teacher|ptc\b/, 'Họp Phụ Huynh', 'Parent-Teacher Conference'],
  [/kham suc khoe|health check|medical check/, 'Khám Sức Khỏe Định Kỳ', 'Student Health Check'],
  [/chup hinh|chup anh|ky yeu|photo day|yearbook/, null, 'Photo / Yearbook Day'],
  [/open house|ngay hoi tuyen sinh/, 'Ngày Hội Open House', 'Open House'],
  [/career day|ngay hoi nghe nghiep|dinh huong nghe nghiep/, null, 'Career Day'],
  [/cam trai|hoi trai|camping/, null, 'School Camp'],
  [/khai giang|opening ceremony/, 'Lễ Khai Giảng Năm Học', 'School Year Opening Ceremony'],
  [/dien tap\s*pccc|phong chay chua chay|\bpccc\b|fire drill|evacuation drill|emergency drill/, 'Diễn Tập PCCC', 'Fire Drill (PCCC)'],
  [/casting.*gala.*trung hoc|gala.*kh[oô]i trung hoc/, null, 'High School Gala Casting'],
  [/\bcasting\b/, null, 'Gala / Performance Casting'],
  [/\btap van nghe\b|van nghe rehearsal|music rehearsal|performance rehearsal/, null, 'Performing Arts Rehearsal'],
  [/\btong duyet\b|dress rehearsal|full rehearsal|chay san khau/, null, 'Full Dress Rehearsal'],
  [/hoat dong giang sinh|christmas activit/, 'Hoạt Động Giáng Sinh', 'Christmas Activity'],
  [/le hoi giang sinh|christmas festival|xmas festival|christmas party|tiec giang sinh/, 'Lễ Hội Giáng Sinh', 'Christmas Festival'],
  [/giang sinh|noel|christmas|xmas/, null, 'Christmas Celebration'],
  [/hoi xuan|spring fair|spring festival|tet fair|cho tet|hoi cho tet|hoi cho xuan/, null, 'Spring Festival (Hội Xuân)'],
  [/banh chung|banh tet|goi banh/, null, 'Tết Bánh Chưng Wrapping Activity'],
  [/vui xuan|don xuan|khai xuan|chao xuan|li xi|mung tuoi/, null, 'Lunar New Year Spring Celebration'],
  [/tat nien|year[-\s]?end party|year[-\s]?end celebration/, null, 'Year-End Celebration'],
  [/ong cong ong tao|kitchen gods|23\/12\s*(al|am)/, 'Tết Ông Công Ông Táo', 'Kitchen Gods Day'],
  [/nguyen tieu|ram thang gieng|lantern festival/, 'Tết Nguyên Tiêu (Rằm Tháng Giêng)', 'Lantern Festival'],
  [/han thuc|banh troi|cold food festival/, 'Tết Hàn Thực', 'Cold Food Festival (Tết Hàn Thực)'],
  [/doan ngo|giet sau bo|0?5\/0?5\s*(al|am)|dragon boat/, 'Tết Đoan Ngọ', 'Mid-Year Festival (Tết Đoan Ngọ)'],
  [/\btet\b|mung xuan|du xuan|lunar new year/, null, 'Lunar New Year Celebration'],
  [/trung thu|ram thang tam|mid[-\s]?autumn|mooncake|moon festival/, null, 'Mid-Autumn Festival'],
  [/vu lan|ram thang bay|15\/0?7\s*(al|am)/, 'Lễ Vu Lan', 'Vu Lan Festival'],
  [/phat dan|vesak|buddha'?s?\s*birthday/, 'Đại Lễ Phật Đản', "Vesak (Buddha's Birthday)"],
  [/quoc khanh|national day|\b0?2\/0?9\b/, null, 'Vietnam National Day'],
  [/gio to|hung vuong/, null, "Hung Kings' Commemoration Day"],
  [/giai phong|thong nhat|30\/0?4|reunification/, null, 'Reunification Day (30/4)'],
  [/quoc te lao dong|\b0?1\/0?5\b|labor day|labour day/, 'Ngày Quốc Tế Lao Động 1/5', 'International Labor Day'],
  [/cach mang thang tam|19\/0?8|august revolution/, 'Kỷ Niệm Cách Mạng Tháng Tám 19/8', 'August Revolution Day'],
  [/thuong binh liet si|27\/0?7|war invalids/, 'Ngày Thương Binh – Liệt Sĩ 27/7', 'War Invalids & Martyrs Day'],
  [/qdnd|quan doi nhan dan|22\/12|army day/, 'Ngày Thành Lập QĐND Việt Nam 22/12', "Vietnam People's Army Day"],
  [/nha giao|20\/11|teacher'?s?\s*day/, null, "Vietnamese Teachers' Day (20/11)"],
  [/phu nu viet nam|20\/10/, 'Ngày Phụ Nữ Việt Nam 20/10', "Vietnamese Women's Day (20/10)"],
  [/quoc te phu nu|0?8\/0?3|international women|women'?s?\s*day/, 'Ngày Quốc Tế Phụ Nữ 8/3', "International Women's Day (8/3)"],
  [/thieu nhi|0?1\/0?6|children'?s?\s*day/, 'Ngày Quốc Tế Thiếu Nhi 1/6', "International Children's Day (1/6)"],
  [/thanh lap doan|ngay doan|26\/0?3|youth day/, 'Ngày Thành Lập Đoàn 26/3', 'Youth Union Day (26/3)'],
  [/gia dinh viet nam|28\/0?6|family day/, 'Ngày Gia Đình Việt Nam 28/6', 'Vietnamese Family Day'],
  [/doanh nhan viet nam|13\/10|entrepreneurs'? day/, 'Ngày Doanh Nhân Việt Nam 13/10', "Vietnamese Entrepreneurs' Day"],
  [/ngay sach|van hoa doc|21\/0?4|book day|world book/, 'Ngày Sách & Văn Hóa Đọc', 'Book & Reading Day'],
  [/halloween/, null, 'Halloween Festival'],
  [/valentine|tinh nhan|14\/0?2/, 'Lễ Tình Nhân (Valentine)', "Valentine's Day"],
  [/phuc sinh|easter/, 'Lễ Phục Sinh', 'Easter Celebration'],
  [/ta on|thanksgiving/, 'Lễ Tạ Ơn', 'Thanksgiving Celebration'],
  [/countdown|new year'?s?\s*eve|dem giao thua|31\/12/, null, "New Year's Eve Celebration"],
  [/earth day|ngay trai dat|22\/0?4/, 'Ngày Trái Đất (Earth Day)', 'Earth Day'],
  [/sports day|hoi thao|field day|dai hoi the thao/, null, 'Sports Day'],
  [/science fair|hoi cho khoa hoc/, null, 'Science Fair'],
  [/steam day|stem day|ngay hoi stem|ngay hoi steam/, null, 'STEM / STEAM Day'],
  [/cultural day|international day|un day|ngay hoi van hoa|ngay quoc te/, null, 'International / Cultural Day'],
  [/be giang|tong ket|le tot nghiep|graduation|award ceremony/, null, 'Closing & Graduation Ceremony'],
];

function cleanCell_(raw) {
  var lines = String(raw).split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
  var first = lines[0] || '';
  var norm = stripAccents_(lines.join(' '));
  if (/good morning/i.test(first)) {
    return { vi: 'Sinh Hoạt Đầu Tuần (Good Morning)', en: 'Morning Assembly (Good Morning)', teacher: 'Toàn Trường', note: lines.join(' • '), type: 'event', colorId: '11' };
  }
  if (/rehearsal/i.test(first)) {
    var rHint = first.indexOf('-') !== -1 ? first.split('-').slice(1).join('-').trim() : '';
    var rRoom = (rHint && isRoomCode_(rHint)) ? rHint : '';
    if (!rRoom) { for (var rri = 1; rri < lines.length; rri++) { if (isRoomCode_(lines[rri])) { rRoom = lines[rri]; break; } } }
    var rB = parseEventTimeBounds_(lines.join('\n'));
    return { vi: toTitleVi_(first), en: /khai giang|tuu truong|back to school/i.test(norm) ? 'Ceremony Rehearsal' : toTitleVi_(first), teacher: 'Toàn Trường', room: rRoom, eventTime: rB ? (rB.start + ' - ' + rB.end) : '', note: lines.slice(1).join(' • '), type: 'event', colorId: '11' };
  }
  if (/dã ngoại|field trip/i.test(first) && !/pre\s*[-–]?\s*trip/i.test(first)) {
    var bm = first.match(/đợt\s*(\d+)/i);
    var ftEn = bm ? ('Field Trip #' + bm[1]) : 'Field Trip';
    for (var fti = 1; fti < lines.length; fti++) { if (/field trip/i.test(lines[fti])) { ftEn = lines[fti]; break; } }
    var ftB = parseEventTimeBounds_(lines.join('\n'));
    return { vi: toTitleVi_(first), en: ftEn, teacher: 'Toàn Trường (All School)', eventTime: ftB ? (ftB.start + ' - ' + ftB.end) : '', note: lines.slice(1).join(' • '), type: 'event', colorId: '11' };
  }
  if (isHolidayCell_(first)) {
    var hVi = toTitleVi_(first);
    var hEn = '';
    for (var hi = 0; hi < HOLIDAY_RULES_.length; hi++) {
      if (HOLIDAY_RULES_[hi][0].test(norm)) {
        hVi = HOLIDAY_RULES_[hi][1] || hVi;
        hEn = HOLIDAY_RULES_[hi][2];
        if (/\bnghi bu\b/.test(norm) && /^Nghỉ Lễ\s+/i.test(hVi)) {
          hVi = hVi.replace(/^Nghỉ Lễ\s+/i, 'Nghỉ Bù Lễ ');
          if (!/in lieu|compensatory/i.test(hEn)) hEn = hEn + ' (Day Off in Lieu)';
        }
        break;
      }
    }
    if (!hEn) {
      var stripped = hVi.replace(/^(?:Nghỉ Lễ|Nghỉ Học|Ngày Nghỉ|Nghỉ)\s*[:\-–]?\s*/i, '').trim();
      hEn = (!stripped || /^nghỉ(?:\s*lễ)?$/i.test(first)) ? 'School Holiday' : (/holiday|day off|no school/i.test(stripped) ? stripped : (stripped + ' (Holiday)'));
    }
    return { vi: hVi || 'Nghỉ Lễ', en: hEn, teacher: 'Nghỉ toàn trường', note: lines.join(' • '), type: 'holiday', colorId: '2' };
  }
  if (isExamCell_(raw)) {
    var eventTime = '';
    var room = '';
    var teachers = [];
    var extra = [];
    var termLine = first;
    var subRaw = '';
    if (/thi\s*(?:thu\s*)?(?:tot\s*nghiep|tn\s*thpt)/i.test(stripAccents_(first))) {
      var natSubs = [];
      for (var ni = 1; ni < lines.length; ni++) {
        var nLine = lines[ni].replace(/[\u2010-\u2015\u2212]/g, '-').replace(/(\d{1,2});(\d{2})/g, '$1:$2');
        var nB = parseEventTimeBounds_(nLine);
        if (nB && /^\d{1,2}:\d{2}\s*(?:-|:)\s*\d{1,2}:\d{2}$/.test(nLine.trim())) { if (!eventTime) eventTime = nB.start + ' - ' + nB.end; continue; }
        if (/^(?:mr|ms|mrs|dr|thầy|cô|gv|giám thị)\b/i.test(lines[ni])) { teachers.push(lines[ni]); continue; }
        if (!room && isRoomCode_(lines[ni])) { room = lines[ni]; continue; }
        if (nB) { var sOnly = lines[ni].split(':')[0].trim(); if (sOnly) natSubs.push(toTitleVi_(sOnly)); extra.push(lines[ni]); }
        else natSubs.push(toTitleVi_(lines[ni]));
      }
      var allNB = parseEventTimeBounds_(lines.slice(1).join('\n'));
      var fullNR = allNB ? (allNB.start + ' - ' + allNB.end) : eventTime;
      var yrM = first.match(/\b20\d{2}\b/);
      var yr = yrM ? (' ' + yrM[0]) : '';
      var hNatVi = toTitleVi_(first);
      var hNatEn = (/thu/.test(stripAccents_(first)) ? 'Mock National HS Exam' : 'National HS Graduation Exam') + yr;
      var subNatLbl = natSubs.join(' & ');
      return {
        vi: subNatLbl ? (hNatVi + ' · ' + subNatLbl) : hNatVi,
        en: subNatLbl ? (hNatEn + ' · ' + subNatLbl) : hNatEn,
        teacher: teachers.length > 0 ? teachers.join(' & ') : 'Giám thị',
        note: [fullNR, room ? formatVenue_(room) : ''].concat(extra).filter(Boolean).join(' • '),
        room: room,
        eventTime: fullNR,
        type: 'exam',
        colorId: '5',
      };
    }
    var eParts = first.split(/[-–—:]/).map(function (p) { return p.trim(); }).filter(Boolean);
    var firstIsExam = isExamCell_(first);
    if (firstIsExam) {
      termLine = eParts[0] || first;
      subRaw = eParts.slice(1).join(' - ').trim();
      if (isRoomCode_(subRaw)) { room = subRaw; subRaw = ''; }
    } else {
      subRaw = eParts[0] || first;
      var rhs = eParts.slice(1).join(' - ').trim();
      if (rhs && isRoomCode_(rhs)) room = rhs;
      else if (rhs) subRaw = first;
      termLine = '';
      for (var ti = 1; ti < lines.length; ti++) {
        if (isExamCell_(lines[ti])) { termLine = lines[ti]; break; }
      }
    }
    for (var li = 1; li < lines.length; li++) {
      var nlExam = lines[li].replace(/[\u2010-\u2015\u2212]/g, '-').replace(/(\d{1,2});(\d{2})/g, '$1:$2');
      var bounds = parseEventTimeBounds_(nlExam);
      if (bounds && /^\d{1,2}:\d{2}\s*(?:-|:)\s*\d{1,2}:\d{2}$/.test(nlExam.trim())) {
        if (!eventTime) eventTime = bounds.start + ' - ' + bounds.end;
        continue;
      }
      if (bounds && !eventTime) eventTime = bounds.start + ' - ' + bounds.end;
      if (/^(mr|ms|mrs|dr|thầy|cô|gv|giám thị)\b/i.test(lines[li])) { teachers.push(lines[li]); continue; }
      if (/^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(lines[li])) { teachers.push(lines[li].replace(/^\(|\)$/g, '').trim()); continue; }
      if (!room && (isRoomCode_(lines[li]) || /(thư viện|hội trường|phòng|room|hall|library|lab|sân|tầng|lầu|auditorium|^p\.?\s*\d|^r\.?\s*\d|\b\d{3,4}[a-z]?\b)/i.test(lines[li]))) { room = lines[li]; continue; }
      if (lines[li] !== termLine || !firstIsExam) extra.push(lines[li]);
    }
    var normPre = stripAccents_(termLine || first);
    var termVi = '', termEn = '';
    if (/kthk\s*(?:ii|2)|\bhk\s*ii\b|\bhk\s*2\b|\bsem(?:ester)?\s*(?:2|ii)\b/.test(normPre)) { termVi = 'HKII'; termEn = 'Semester 2'; }
    else if (/kthk\s*(?:i|1)|\bhk\s*i\b|\bhk\s*1\b|\bsem(?:ester)?\s*(?:1|i)\b/.test(normPre)) { termVi = 'HKI'; termEn = 'Semester 1'; }
    else if (/ktgk\s*(?:ii|2)|\bgk\s*ii\b|\bgk\s*2\b|giua\s*ky\s*(?:ii|2)/.test(normPre)) { termVi = 'GKII'; termEn = 'Midterm 2'; }
    else if (/ktgk\s*(?:i|1)|\bgk\s*i\b|\bgk\s*1\b|giua\s*ky\s*(?:i|1)/.test(normPre)) { termVi = 'GKI'; termEn = 'Midterm 1'; }
    else if (/\bgk\b|giua\s*ky|midterm/.test(normPre)) { termVi = 'Giữa Kỳ'; termEn = 'Midterm'; }
    else if (/\bck\b|cuoi\s*ky|final/.test(normPre)) { termVi = 'Cuối Kỳ'; termEn = 'Final'; }
    else if (/15\s*'?|15\s*phut/.test(normPre)) { termVi = '15 Phút'; termEn = '15-Min'; }
    else if (/45\s*'?|1\s*tiet/.test(normPre)) { termVi = '1 Tiết'; termEn = '45-Min'; }

    var eSubMap = {
      'TOÁN': { vi: 'Toán Học', en: 'Mathematics' }, 'VĂN': { vi: 'Ngữ Văn', en: 'Literature' }, 'NGỮ VĂN': { vi: 'Ngữ Văn', en: 'Literature' },
      'ANH': { vi: 'Tiếng Anh', en: 'English' }, 'TIẾNG ANH': { vi: 'Tiếng Anh', en: 'English' }, 'ENG': { vi: 'Tiếng Anh', en: 'English' }, 'ENGLISH': { vi: 'Tiếng Anh', en: 'English' },
      'LÝ': { vi: 'Vật Lý', en: 'Physics' }, 'VẬT LÝ': { vi: 'Vật Lý', en: 'Physics' },
      'HÓA': { vi: 'Hóa Học', en: 'Chemistry' }, 'HÓA HỌC': { vi: 'Hóa Học', en: 'Chemistry' },
      'SINH': { vi: 'Sinh Học', en: 'Biology' }, 'SINH HỌC': { vi: 'Sinh Học', en: 'Biology' },
      'TIN': { vi: 'Tin Học', en: 'Computer Science' }, 'TIN HỌC': { vi: 'Tin Học', en: 'Computer Science' },
      'SỬ': { vi: 'Lịch Sử', en: 'History' }, 'LỊCH SỬ': { vi: 'Lịch Sử', en: 'History' },
      'ĐỊA': { vi: 'Địa Lý', en: 'Geography' }, 'ĐỊA LÝ': { vi: 'Địa Lý', en: 'Geography' },
      'GDKTPL': { vi: 'Kinh Tế & Pháp Luật', en: 'Economic & Legal Education' }, 'GDCD': { vi: 'Giáo Dục Công Dân', en: 'Civic Education' },
      'GDĐP': { vi: 'Giáo Dục Địa Phương', en: 'Local Education' }, 'GDTC': { vi: 'Giáo Dục Thể Chất', en: 'Physical Education' },
      'GDQP': { vi: 'Giáo Dục Quốc Phòng', en: 'National Defense Education' },
      'KHTN': { vi: 'Khoa Học Tự Nhiên', en: 'Natural Science' }, 'LSĐL': { vi: 'Lịch Sử & Địa Lý', en: 'History & Geography' },
      'MATH': { vi: 'Toán Tiếng Anh (Math)', en: 'English Mathematics' }, 'SCIENCE': { vi: 'Khoa Học Tiếng Anh (Science)', en: 'English Science' },
    };
    var mappedSub = subRaw ? eSubMap[subRaw.replace(/\s*\d+$/, '').trim().toUpperCase()] : null;
    var subVi = subRaw ? (mappedSub ? mappedSub.vi : toTitleVi_(subRaw)) : '';
    var subEn = subRaw ? (mappedSub ? mappedSub.en : subVi) : '';
    var isQuiz = /\bquiz\b|15\s*'?/i.test(termLine || first);
    var isTest = /\btest\b/i.test(termLine || first);
    var labelVi = termVi ? ('Kiểm Tra ' + termVi) : (isQuiz ? 'Kiểm Tra Nhanh' : 'Kiểm Tra');
    var labelEn = termEn ? (termEn + (isTest ? ' Test' : ' Exam')) : (isQuiz ? 'Quiz' : (isTest ? 'Test' : 'Exam / Test'));
    return {
      vi: subVi ? (labelVi + ' · ' + subVi) : labelVi,
      en: subEn ? (labelEn + ' · ' + subEn) : labelEn,
      teacher: teachers.length > 0 ? teachers.join(' & ') : 'Giám thị',
      note: [eventTime, room ? formatVenue_(room) : ''].concat(extra).filter(Boolean).join(' • '),
      room: room,
      eventTime: eventTime,
      type: 'exam',
      colorId: '5',
    };
  }
  if (isDrillOrAssemblyCell_(raw)) {
    var isFire = /pccc|chữa cháy|phòng cháy|fire drill/i.test(first);
    var isParent = /họp phụ huynh|họp cmhs|parent[-\s]?teacher|ptc\b/i.test(first);
    var isHealth = /khám sức khỏe|health check/i.test(first);
    var dBounds = parseEventTimeBounds_(lines.join('\n'));
    var dExtra = lines.slice(1).filter(function (l) { return !/^\d{1,2}[:;]\d{2}\s*(?:-|:)\s*\d{1,2}[:;]\d{2}$/.test(l.replace(/[\u2010-\u2015\u2212]/g, '-').trim()); });
    var dRoom = '';
    var dTeas = [];
    for (var di = 0; di < dExtra.length; di++) {
      if (!dRoom && isRoomCode_(dExtra[di])) dRoom = dExtra[di];
      else if (/^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(dExtra[di]) || /^[-–]\s*(?:thầy|cô|tổ)\s+/i.test(dExtra[di]) || /^(?:mr|ms|mrs|dr|thầy|cô|gv)\.?\s+/i.test(dExtra[di])) {
        dTeas.push(dExtra[di].replace(/^\(|\)$/g, '').replace(/^[-–]\s*|[-–]\s*$/g, '').trim());
      }
    }
    var dVi = isFire ? 'Diễn Tập PCCC' : (isHealth ? 'Khám Sức Khỏe Định Kỳ' : toTitleVi_(first));
    var dEn = isFire ? 'Fire Drill (PCCC)' : (isParent ? 'Parent-Teacher Conference' : (isHealth ? 'Student Health Check' : dVi));
    if (isParent) {
      for (var pi = 0; pi < dExtra.length; pi++) {
        if (/parent|ptc/i.test(dExtra[pi])) { dEn = dExtra[pi]; break; }
      }
    }
    return {
      vi: dVi,
      en: dEn,
      teacher: dTeas.length > 0 ? dTeas.join(' & ') : 'Toàn Trường',
      room: dRoom,
      note: dExtra.filter(function (l) { return l !== dRoom; }).join(' • '),
      eventTime: dBounds ? (dBounds.start + ' - ' + dBounds.end) : '',
      type: 'event',
      colorId: '11',
    };
  }
  if (isFestivalCell_(raw)) {
    var extraLines = lines.slice(1).filter(function (l) { return !/^\d{1,2}[:;]\d{2}\s*(?:-|:)\s*\d{1,2}[:;]\d{2}$/.test(l.replace(/[\u2010-\u2015\u2212]/g, '-').trim()); });
    var fRoom = '';
    var fTeacher = 'Toàn Trường';
    for (var ri = 0; ri < extraLines.length; ri++) {
      var eLine = extraLines[ri];
      if (!fRoom && isRoomCode_(eLine)) fRoom = eLine;
      else if (/^[-–]\s*[A-Za-zÀ-ỹ.\s]{2,}$/.test(eLine) && !isRoomCode_(eLine.replace(/^[-–]\s*/, ''))) {
        var rTea = eLine.replace(/^[-–]\s*/, '').replace(/[-–]\s*$/, '').trim();
        if (rTea) {
          var fFmt = /^(?:mr|ms|mrs|dr|thầy|cô|gv|t\.|c\.|th\.)/i.test(rTea) ? rTea : ('Thầy/Cô ' + toTitleVi_(rTea));
          fTeacher = fTeacher === 'Toàn Trường' ? fFmt : (fTeacher + ' & ' + fFmt);
        }
      } else if (/^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(eLine)) {
        var pFTea = eLine.replace(/^\(|\)$/g, '').trim();
        fTeacher = fTeacher === 'Toàn Trường' ? pFTea : (fTeacher + ' & ' + pFTea);
      } else if (/^(?:mr|ms|mrs|dr|thầy|cô|gv)\.?\s+/i.test(eLine)) {
        fTeacher = fTeacher === 'Toàn Trường' ? eLine : (fTeacher + ' & ' + eLine);
      }
    }
    var headline = first;
    var teaMatch = first.match(/^(.+?)\s*[-–]\s*([A-ZÀ-Ỹa-zà-ỹ.\s]{2,})$/);
    if (teaMatch && /(?:tập\s*văn\s*nghệ|tổng\s*duyệt|rehearsal|luyện\s*tập|hội\s*thao)/i.test(teaMatch[1])) {
      headline = teaMatch[1].trim();
      var rhsF = teaMatch[2].trim();
      if (isRoomCode_(rhsF)) fRoom = fRoom || rhsF;
      else if (rhsF) fTeacher = 'Thầy/Cô ' + toTitleVi_(rhsF);
    }
    var fVi = toTitleVi_(headline);
    var fEn = fVi;
    for (var fi = 0; fi < FESTIVAL_RULES_.length; fi++) {
      if (FESTIVAL_RULES_[fi][0].test(norm)) {
        fVi = FESTIVAL_RULES_[fi][1] || fVi;
        fEn = FESTIVAL_RULES_[fi][2];
        break;
      }
    }
    var fBounds = parseEventTimeBounds_(lines.join('\n'));
    var fTime = fBounds ? (fBounds.start + ' - ' + fBounds.end) : '';
    var fNoteExtras = extraLines.filter(function (l) { return l !== fRoom && fTeacher.indexOf(l) === -1; });
    return {
      vi: fVi,
      en: fEn,
      teacher: fTeacher,
      note: (fNoteExtras.length > 0 ? fNoteExtras : (fTime ? [fTime] : [])).join(' • '),
      room: fRoom,
      eventTime: fTime,
      type: 'festival',
      colorId: '11',
    };
  }
  if (first.toLowerCase().indexOf('level') !== -1 || first.toLowerCase().indexOf('eng') !== -1) {
    var teacherLine = '';
    var engLine = '';
    for (var i = 0; i < lines.length; i++) {
      if (/^(mr|ms|thầy|cô)/i.test(lines[i])) teacherLine = lines[i];
      if (/^eng\s*\d+/i.test(lines[i])) engLine = lines[i];
    }
    var sub = engLine ? 'English (' + engLine + ')' : 'English (' + first + ')';
    return { vi: sub, en: sub, teacher: teacherLine || 'GV Bản Ngữ / Việt Nam', note: lines.join(' • ') };
  }
  if (first.toUpperCase() === 'SCIENCE' || first.toUpperCase() === 'MATH') {
    var isSci = first.toUpperCase() === 'SCIENCE';
    return {
      vi: isSci ? 'Khoa Học Tiếng Anh (Science)' : 'Toán Tiếng Anh (Math)',
      en: isSci ? 'Science' : 'Mathematics',
      teacher: lines.slice(1).join(' & ') || 'Ms. Hải Lý',
      note: lines.join(' • '),
    };
  }
  if (first.indexOf('-') !== -1) {
    var parts = first.split('-');
    var subKey = parts[0].replace(/\s*\d+$/, '').trim().toUpperCase();
    var teaKey = parts.slice(1).join('-').trim().toUpperCase();
    var map = {
      'TOÁN': { vi: 'Toán Học', en: 'Mathematics' },
      'VĂN': { vi: 'Ngữ Văn', en: 'Literature' },
      'LÝ': { vi: 'Vật Lý', en: 'Physics' },
      'HÓA': { vi: 'Hóa Học', en: 'Chemistry' },
      'SINH': { vi: 'Sinh Học', en: 'Biology' },
      'TIN': { vi: 'Tin Học', en: 'Computer Science' },
      'GDTC': { vi: 'Giáo Dục Thể Chất', en: 'Physical Education' },
      'GDQP': { vi: 'Giáo Dục Quốc Phòng', en: 'National Defense Education' },
      'SHL': { vi: 'Sinh Hoạt Lớp', en: 'Homeroom Period' },
      'GDKTPL': { vi: 'Kinh Tế & Pháp Luật', en: 'Economic & Legal Education' },
      'CĐ HÓA': { vi: 'Chuyên Đề Hóa Học', en: 'Advanced Chemistry' },
      'CĐ TOÁN': { vi: 'Chuyên Đề Toán', en: 'Advanced Mathematics' },
      'CĐ LÝ': { vi: 'Chuyên Đề Vật Lý', en: 'Advanced Physics' },
      'CĐ VĂN': { vi: 'Chuyên Đề Ngữ Văn', en: 'Advanced Literature' },
      'CĐ TIN': { vi: 'Chuyên Đề Tin Học', en: 'Applied Computer Science' },
      'GDĐP': { vi: 'Giáo Dục Địa Phương', en: 'Local Education' },
      'HĐTN': { vi: 'Hoạt Động Trải Nghiệm', en: 'Experiential Activity' },
      'SỬ': { vi: 'Lịch Sử', en: 'History' },
      'ĐỊA': { vi: 'Địa Lý', en: 'Geography' },
    };
    var mapped = map[subKey] || { vi: parts[0].trim(), en: parts[0].trim() };
    var rhsRaw = parts.slice(1).join('-').trim();
    if (isRoomCode_(rhsRaw)) {
      var tLines = lines.slice(1).filter(function (l) { return /^(mr|ms|mrs|dr|thầy|cô)/i.test(l); });
      return { vi: mapped.vi, en: mapped.en, room: rhsRaw, teacher: tLines.length > 0 ? tLines.join(' & ') : 'Giáo viên bộ môn', note: lines.join(' • ') };
    }
    var tMap = {
      'TIỀNG': 'Cô Tiềng', 'CAM': 'Cô Cam', 'TUYẾT': 'Cô Tuyết', 'THƯƠNG': 'Cô Thương',
      'THÀNH': 'Thầy Thành', 'THUẬN': 'Thầy Thuận', 'QUÂN': 'Thầy Quân', 'CÔNG': 'Thầy Công',
      'HẢI': 'Thầy Hải', 'TÂN': 'Thầy Tân', 'HẢI LÝ': 'Ms. Hải Lý', 'HÂN': 'Ms. Hân',
      'THƯ': 'Ms. Thư', 'HOÀNG ANH': 'Mr. Hoàng Anh', 'STEVEN': 'Mr. Steven',
    };
    return {
      vi: mapped.vi,
      en: mapped.en,
      teacher: tMap[teaKey] || ('Thầy/Cô ' + toTitleVi_(rhsRaw)),
      note: lines.join(' • '),
    };
  }
  return { vi: first, en: first, teacher: lines[1] || 'Giáo viên bộ môn', note: lines.slice(1).join(' • ') };
}

function detectType_(text) {
  if (isHolidayCell_(text)) return 'holiday';
  if (isExamCell_(text)) return 'exam';
  if (isFestivalCell_(text)) return 'festival';
  var t = String(text || '').toLowerCase();
  if (t.indexOf('good morning') !== -1) return 'event';
  if (t.indexOf('hđtn') !== -1 || t.indexOf('trải nghiệm') !== -1 || t.indexOf('shl') !== -1) return 'homeroom';
  if (t.indexOf('science') !== -1 || t.indexOf('sinh học') !== -1) return 'science';
  if (t.indexOf('toán') !== -1 || t.indexOf('tin học') !== -1) return 'math';
  if (t.indexOf('english') !== -1) return 'english';
  if (t.indexOf('vật lý') !== -1) return 'physics';
  if (t.indexOf('hóa') !== -1) return 'chemistry';
  if (t.indexOf('thể chất') !== -1 || t.indexOf('quốc phòng') !== -1) return 'pe';
  return 'literature';
}

function detectColor_(text) {
  var t = detectType_(text);
  if (t === 'holiday') return '2';
  if (t === 'exam') return '5';
  if (t === 'festival' || t === 'event') return '11';
  if (t === 'homeroom') return '3';
  if (t === 'science') return '2';
  if (t === 'math') return '1';
  if (t === 'english') return '7';
  if (t === 'physics') return '9';
  if (t === 'chemistry') return '6';
  if (t === 'pe') return '10';
  return '4';
}

function toIsoDate_(dStr) {
  var p = dStr.split(/[/-]/).map(Number);
  var y = p[2] < 100 ? 2000 + p[2] : p[2];
  return y + '-' + ('0' + p[1]).slice(-2) + '-' + ('0' + p[0]).slice(-2);
}

function addDaysIso_(isoDate, days) {
  var p = isoDate.split('-').map(Number);
  var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] + days));
  return d.getUTCFullYear() + '-' + ('0' + (d.getUTCMonth() + 1)).slice(-2) + '-' + ('0' + d.getUTCDate()).slice(-2);
}

function padTime_(t) {
  var p = t.split(':').map(Number);
  return ('0' + (p[0] || 0)).slice(-2) + ':' + ('0' + (p[1] || 0)).slice(-2);
}

function sha256Hex_(input) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, input, Utilities.Charset.UTF_8);
  var out = '';
  for (var i = 0; i < bytes.length; i++) {
    var b = (bytes[i] + 256) % 256;
    out += ('0' + b.toString(16)).slice(-2);
  }
  return out;
}

function jsonResponse_(payload) {
  return ContentService.createTextOutput(JSON.stringify(payload)).setMimeType(ContentService.MimeType.JSON);
}
