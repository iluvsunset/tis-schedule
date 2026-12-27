import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { fetchLiveSchedule, getAllSheetTabs, getLatestSheetTab } from '../src/services/googleSheetService';
import { ScheduleData, ScheduleItem, SubjectType } from '../src/types/schedule';
import { formatRoomLocation, extractTimeRange, isWholeSchoolOrMergedEventText } from '../src/utils/specialDays';

const execFileAsync = promisify(execFile);

const DEFAULT_SHEET_ID = '1H5U71l1QHVPwCBg9c3KPaADG_jjaaRmxfsCNIXpBQJ4';
const DEFAULT_TIMEZONE = 'Asia/Ho_Chi_Minh';

const SUBJECT_COLOR_MAP: Record<SubjectType, string> = {
  math: '1',       // Lavender
  cs: '1',         // Lavender
  biology: '2',    // Sage
  science: '2',    // Sage
  homeroom: '3',   // Grape
  literature: '4', // Flamingo
  humanities: '4', // Flamingo
  activity: '5',   // Banana
  chemistry: '6',  // Tangerine
  english: '7',    // Peacock
  physics: '9',    // Blueberry
  pe: '10',        // Basil
  event: '11',     // Tomato
  festival: '11',  // Tomato
  holiday: '2',    // Sage
  exam: '5',       // Banana
  break: '8',      // Graphite
};

interface DesiredEvent {
  syncKey: string;
  slotKey: string;
  periodTag: string;
  isoDate: string;
  classId: string;
  className: string;
  summary: string;
  location: string;
  description: string;
  start: string;
  end: string;
  colorId: string;
}

interface ExistingEvent {
  id: string;
  summary?: string;
  location?: string;
  description?: string;
  colorId?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: { private?: Record<string, string> };
}

interface SyncTarget {
  classId: string;
  calendarId: string;
}

interface SyncSummary {
  classId: string;
  calendarId: string;
  weekName: string;
  gid: string;
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
}

function loadEnvFile(envPath: string): void {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

function toIsoDate(dStr: string): string {
  const parts = (dStr || '').split(/[/-]/).map((s) => parseInt(s.trim(), 10));
  if (parts.length < 3 || parts.some(Number.isNaN)) {
    throw new Error(`Invalid schedule date "${dStr}"`);
  }
  const day = parts[0];
  const month = parts[1];
  const year = parts[2] < 100 ? 2000 + parts[2] : parts[2];
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function formatLocation(room?: string): string {
  return formatRoomLocation(room);
}

function normalizeIsoTimestamp(ts?: string): number | null {
  if (!ts) return null;
  const ms = Date.parse(ts);
  return Number.isNaN(ms) ? null : ms;
}

function formatDateTimeSlotKey(ts: string | undefined, timeZone: string): string | null {
  if (!ts) return null;
  const dt = new Date(ts);
  if (Number.isNaN(dt.getTime())) return null;
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(dt);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '';
  const hour = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}|${hour}:${get('minute')}`;
}

const MANAGED_TAG_RE = /^((?:Tiết \d+(?:-\d+)? \((?:Sáng|Chiều)\))|(?:Cả ngày \((?:Nghỉ lễ|Lễ hội)\)))/m;

function isManagedSyncEvent(ev: ExistingEvent): boolean {
  if (ev.extendedProperties?.private?.tis_managed === '1') return true;
  const desc = ev.description || '';
  return MANAGED_TAG_RE.test(desc) || desc.includes('[TIS-SYNC:');
}

function extractLegacySyncKey(ev: ExistingEvent): string | null {
  const privKey = ev.extendedProperties?.private?.tis_key;
  if (privKey) return privKey;
  const desc = ev.description || '';
  const start = desc.indexOf('[TIS-SYNC:');
  if (start === -1) return null;
  const end = desc.indexOf(']', start + 10);
  return end === -1 ? null : desc.slice(start + 10, end).trim();
}

function extractPeriodTagFromDesc(desc?: string): string | null {
  if (!desc) return null;
  const m = desc.match(MANAGED_TAG_RE);
  return m ? m[1] : null;
}

function parsePeriodRange(tag?: string | null): { session: string; start: number; end: number } | null {
  if (!tag) return null;
  if (tag.startsWith('Cả ngày')) return { session: 'ALL', start: 1, end: 99 };
  const m = tag.match(/^Tiết (\d+)(?:-(\d+))? \((Sáng|Chiều)\)$/);
  if (!m) return null;
  return {
    session: m[3] === 'Sáng' ? 'M' : 'A',
    start: parseInt(m[1], 10),
    end: parseInt(m[2] || m[1], 10),
  };
}

function normalizeSubjectStem(summary?: string): string {
  return (summary || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function rangesOverlap(aStart: number | null, aEnd: number | null, bStart: number | null, bEnd: number | null): boolean {
  if (aStart === null || aEnd === null || bStart === null || bEnd === null) return false;
  return aStart < bEnd && bStart < aEnd;
}

function periodRangesOverlap(tagA?: string | null, tagB?: string | null): boolean {
  const a = parsePeriodRange(tagA);
  const b = parsePeriodRange(tagB);
  if (!a || !b) return false;
  if (a.session === 'ALL' || b.session === 'ALL') return true;
  if (a.session !== b.session) return false;
  return a.start <= b.end && b.start <= a.end;
}

function parseEventTimeBounds(eventTime?: string): { start: string; end: string } | null {
  if (!eventTime) return null;
  const range = extractTimeRange(eventTime);
  if (!range) return null;
  const [start, end] = range.split('-').map((s) => s.trim());
  return start && end ? { start, end } : null;
}

function normalizeText(text?: string): string {
  return (text || '').replace(/\r\n/g, '\n').trim();
}

function toMinutes(hhmm: string): number {
  const [h, m] = (hhmm || '0:0').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function parseEngNum(subject: string): number | null {
  const m = (subject || '').match(/^English \(Eng\s*(\d+)\)$/i);
  return m ? parseInt(m[1], 10) : null;
}

function canMergeRegularPair(a: ScheduleItem, b: ScheduleItem): boolean {
  if (a.type !== b.type) return false;
  if ((a.room || '') !== (b.room || '')) return false;
  if ((a.teacher || '') !== (b.teacher || '')) return false;
  const gap = toMinutes(b.startTime) - toMinutes(a.endTime);
  if (gap < 0 || gap > 5) return false;
  if (a.subjectVi === b.subjectVi) return true;
  if (a.type === 'english' && parseEngNum(a.subjectVi) !== null && parseEngNum(b.subjectVi) !== null) {
    return true;
  }
  return false;
}

function mergeGroupItem(first: ScheduleItem, last: ScheduleItem): ScheduleItem {
  const firstEng = parseEngNum(first.subjectVi);
  const lastEng = parseEngNum(last.subjectVi);
  if (firstEng !== null && lastEng !== null && firstEng !== lastEng) {
    const mergedTitle = `English (Eng ${firstEng}–${lastEng})`;
    const mergedNote = first.note && last.note && first.note !== last.note
      ? `${first.note} | ${last.note}`
      : first.note;
    return { ...first, subjectVi: mergedTitle, subjectEn: mergedTitle, note: mergedNote };
  }
  return first;
}

function buildDesiredEvents(
  schedule: ScheduleData,
  classId: string,
  weekName: string
): { events: DesiredEvent[]; windowStart: string; windowEnd: string } {
  const events: DesiredEvent[] = [];
  const dates: string[] = [];
  const cleanWeekName = (weekName || '').trim();
  const classLabel = schedule.gradeTitleVi || classId;

  const pushEvent = (
    isoDate: string,
    sessionKey: string,
    periodTag: string,
    startTime: string,
    endTime: string,
    item: ScheduleItem,
    locationOverride?: string
  ) => {
    const syncKey = `${classId}|${isoDate}|${periodTag}`;
    const slotKey = `${isoDate}|${startTime}`;
    const summary = item.subjectVi;
    const isDefaultRoom = !item.room || item.room.trim().toLowerCase() === (schedule.room || '').trim().toLowerCase();
    const isCampusWide = item.type === 'holiday'
      || ((item.type === 'festival' || item.type === 'event') && isDefaultRoom && (item.teacher === 'Toàn Trường' || isWholeSchoolOrMergedEventText(item.subjectVi)));
    const location = locationOverride ?? (isCampusWide ? 'TIS' : formatLocation(item.room || schedule.room));
    const start = `${isoDate}T${startTime}:00+07:00`;
    const end = `${isoDate}T${endTime}:00+07:00`;
    const colorId = SUBJECT_COLOR_MAP[item.type] || '1';
    const teacher = item.teacher || 'Giáo viên bộ môn';

    const descLines = [
      `${item.subjectEn} (${classLabel})`,
      `${periodTag} · ${startTime} - ${endTime}`,
      `Giáo viên: ${teacher}`,
      item.note ? `Ghi chú: ${item.note}` : '',
      cleanWeekName,
    ].filter(Boolean);

    events.push({
      syncKey,
      slotKey,
      periodTag,
      isoDate,
      classId,
      className: classLabel,
      summary,
      location,
      description: descLines.join('\n'),
      start,
      end,
      colorId,
    });
  };

  const pushSession = (isoDate: string, session: 'M' | 'A', rawItems: ScheduleItem[]) => {
    const items = rawItems.filter(
      (item) =>
        item.type !== 'break' &&
        item.startTime &&
        item.endTime &&
        !/^(?:tự học \/ nghỉ|self study)/i.test(item.subjectVi || '')
    );
    const sessionLabel = session === 'M' ? 'Sáng' : 'Chiều';
    let i = 0;

    while (i < items.length) {
      const first = items[i];
      const isSpecialSpan = first.type === 'exam' || first.type === 'festival' || first.type === 'holiday' || first.type === 'event';

      if (isSpecialSpan) {
        let j = i;
        while (
          j + 1 < items.length
          && items[j + 1].type === first.type
          && items[j + 1].subjectVi === first.subjectVi
          && (items[j + 1].room || '') === (first.room || '')
          && (items[j + 1].eventTime || '') === (first.eventTime || '')
        ) {
          j++;
        }
        const last = items[j];
        const explicitBounds = parseEventTimeBounds(first.eventTime);
        const startTime = explicitBounds?.start || first.startTime;
        const endTime = explicitBounds?.end || last.endTime;
        const periodTag = first.period === last.period
          ? `Tiết ${first.period} (${sessionLabel})`
          : `Tiết ${first.period}-${last.period} (${sessionLabel})`;
        pushEvent(isoDate, session, periodTag, startTime, endTime, first);
        i = j + 1;
        continue;
      }

      // Merge consecutive same-subject regular periods separated only by the 5-minute transition break
      let j = i;
      while (j + 1 < items.length && canMergeRegularPair(items[j], items[j + 1])) {
        j++;
      }
      const last = items[j];
      const merged = j > i ? mergeGroupItem(first, last) : first;
      const periodTag = first.period === last.period
        ? `Tiết ${first.period} (${sessionLabel})`
        : `Tiết ${first.period}-${last.period} (${sessionLabel})`;
      pushEvent(isoDate, session, periodTag, first.startTime, last.endTime, merged);
      i = j + 1;
    }
  };

  for (const day of schedule.weekSchedule) {
    if (!day.date) continue;
    let isoDate: string;
    try {
      isoDate = toIsoDate(day.date);
    } catch {
      console.warn(`⚠️ Skipping day with invalid date "${day.date}" (${day.dayKey})`);
      continue;
    }
    dates.push(isoDate);

    const allNonBreak = [...day.morning, ...day.afternoon].filter(
      (item) => item.type !== 'break' && item.startTime && item.endTime
    );
    const firstAll = allNonBreak[0];
    const isAllDaySpecial = allNonBreak.length > 0
      && (firstAll.type === 'holiday' || firstAll.type === 'festival')
      && allNonBreak.every((it) => it.type === firstAll.type && it.subjectVi === firstAll.subjectVi);

    if (isAllDaySpecial) {
      const explicitBounds = parseEventTimeBounds(firstAll.eventTime);
      const startTime = explicitBounds?.start || allNonBreak[0].startTime;
      const endTime = explicitBounds?.end || allNonBreak[allNonBreak.length - 1].endTime;
      const periodTag = firstAll.type === 'holiday' ? 'Cả ngày (Nghỉ lễ)' : 'Cả ngày (Lễ hội)';
      const loc = firstAll.type === 'holiday' ? 'TIS' : formatLocation(firstAll.room || 'TIS');
      pushEvent(isoDate, 'ALL', periodTag, startTime, endTime, firstAll, loc);
      continue;
    }

    pushSession(isoDate, 'M', day.morning);
    pushSession(isoDate, 'A', day.afternoon);
  }

  if (dates.length === 0) {
    const todayIso = new Date().toISOString().slice(0, 10);
    return {
      events,
      windowStart: `${todayIso}T00:00:00+07:00`,
      windowEnd: `${addDaysIso(todayIso, 6)}T23:59:59+07:00`,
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

function needsUpdate(existing: ExistingEvent, desired: DesiredEvent): boolean {
  if (normalizeText(existing.summary) !== normalizeText(desired.summary)) return true;
  if (normalizeText(existing.location) !== normalizeText(desired.location)) return true;
  if (normalizeText(existing.description) !== normalizeText(desired.description)) return true;
  if ((existing.colorId || '') !== desired.colorId) return true;

  if (normalizeIsoTimestamp(existing.start?.dateTime) !== normalizeIsoTimestamp(desired.start)) return true;
  if (normalizeIsoTimestamp(existing.end?.dateTime) !== normalizeIsoTimestamp(desired.end)) return true;

  return false;
}

// --- Backend 1: Local gcalendar CLI -------------------------------------------

async function runGCalendar(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('gcalendar', args, { maxBuffer: 10 * 1024 * 1024 });
  return stdout;
}

const gcalCliBackend = {
  async listEvents(calendarId: string, windowStart: string, windowEnd: string): Promise<ExistingEvent[]> {
    const raw = await runGCalendar([
      'readonly',
      'events',
      '--cal',
      calendarId,
      '--start',
      windowStart,
      '--end',
      windowEnd,
      '--max',
      '250',
      '--json',
    ]);
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  },

  async createEvent(calendarId: string, event: DesiredEvent): Promise<void> {
    await runGCalendar([
      'mutate',
      'create',
      '--cal',
      calendarId,
      '--summary',
      event.summary,
      '--start',
      event.start,
      '--end',
      event.end,
      '--location',
      event.location,
      '--description',
      event.description,
      '--color',
      event.colorId,
      '--send-updates',
      'none',
    ]);
  },

  async updateEvent(calendarId: string, eventId: string, event: DesiredEvent): Promise<void> {
    await runGCalendar([
      'mutate',
      'update',
      eventId,
      '--cal',
      calendarId,
      '--summary',
      event.summary,
      '--start',
      event.start,
      '--end',
      event.end,
      '--location',
      event.location,
      '--description',
      event.description,
      '--color',
      event.colorId,
      '--send-updates',
      'none',
    ]);
  },

  async deleteEvent(calendarId: string, eventId: string): Promise<void> {
    await runGCalendar([
      'mutate',
      'delete',
      eventId,
      '--cal',
      calendarId,
      '--send-updates',
      'none',
    ]);
  },
};

// --- Backend 2: Google Service Account REST API (Unattended CI / Cloud) -----

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function getServiceAccountAccessToken(saJsonRaw: string): Promise<string> {
  const sa = JSON.parse(saJsonRaw) as { client_email: string; private_key: string; token_uri?: string };
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/calendar',
      aud: sa.token_uri || 'https://oauth2.googleapis.com/token',
      exp: now + 3600,
      iat: now,
    })
  );
  const unsigned = `${header}.${claim}`;
  const { createSign } = await import('node:crypto');
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64Url(signer.sign(sa.private_key));
  const assertion = `${unsigned}.${signature}`;

  const tokenRes = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!tokenRes.ok) {
    throw new Error(`Service account token exchange failed (${tokenRes.status}): ${await tokenRes.text()}`);
  }
  const tokenData = (await tokenRes.json()) as { access_token: string };
  return tokenData.access_token;
}

function createServiceAccountBackend(accessToken: string, timeZone: string) {
  const baseUrl = (calId: string) =>
    `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`;

  const req = async (url: string, init?: RequestInit) => {
    const res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...(init?.headers || {}),
      },
    });
    if (!res.ok && res.status !== 204) {
      throw new Error(`Google Calendar API error (${res.status}): ${await res.text()}`);
    }
    return res.status === 204 ? null : res.json();
  };

  return {
    async listEvents(calendarId: string, windowStart: string, windowEnd: string): Promise<ExistingEvent[]> {
      const items: ExistingEvent[] = [];
      let pageToken: string | undefined;
      do {
        const params = new URLSearchParams({
          timeMin: windowStart,
          timeMax: windowEnd,
          singleEvents: 'true',
          maxResults: '250',
        });
        if (pageToken) params.set('pageToken', pageToken);
        const data = (await req(`${baseUrl(calendarId)}?${params.toString()}`)) as {
          items?: ExistingEvent[];
          nextPageToken?: string;
        };
        if (data?.items) items.push(...data.items);
        pageToken = data?.nextPageToken;
      } while (pageToken);
      return items;
    },

    async createEvent(calendarId: string, event: DesiredEvent): Promise<void> {
      await req(`${baseUrl(calendarId)}?sendUpdates=none`, {
        method: 'POST',
        body: JSON.stringify({
          summary: event.summary,
          location: event.location,
          description: event.description,
          colorId: event.colorId,
          start: { dateTime: event.start, timeZone },
          end: { dateTime: event.end, timeZone },
          extendedProperties: {
            private: { tis_managed: '1', tis_key: event.syncKey },
          },
        }),
      });
    },

    async updateEvent(calendarId: string, eventId: string, event: DesiredEvent): Promise<void> {
      await req(`${baseUrl(calendarId)}/${encodeURIComponent(eventId)}?sendUpdates=none`, {
        method: 'PATCH',
        body: JSON.stringify({
          summary: event.summary,
          location: event.location,
          description: event.description,
          colorId: event.colorId,
          start: { dateTime: event.start, timeZone },
          end: { dateTime: event.end, timeZone },
          extendedProperties: {
            private: { tis_managed: '1', tis_key: event.syncKey },
          },
        }),
      });
    },

    async deleteEvent(calendarId: string, eventId: string): Promise<void> {
      await req(`${baseUrl(calendarId)}/${encodeURIComponent(eventId)}?sendUpdates=none`, {
        method: 'DELETE',
      });
    },
  };
}

function resolveTargets(classFilter?: string): SyncTarget[] {
  const configuredClasses = (process.env.TIS_SYNC_CLASSES || '11.1-tn,11.2-xh')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const mapCalendar = (cid: string): string | undefined => {
    const norm = cid.toLowerCase();
    if (norm.includes('11.2') || norm.includes('xh')) {
      return process.env.GCAL_CALENDAR_ID_11_2;
    }
    return process.env.GCAL_CALENDAR_ID_11_1 || process.env.GCAL_CALENDAR_ID;
  };

  const list = classFilter ? [classFilter] : configuredClasses;
  const targets: SyncTarget[] = [];

  for (const cid of list) {
    const calId = mapCalendar(cid);
    if (!calId) {
      console.warn(`⚠️ Skipping ${cid}: no calendar ID configured in .env`);
      continue;
    }
    targets.push({ classId: cid, calendarId: calId });
  }
  return targets;
}

async function runPool<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
  let idx = 0;
  const runners = Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, async () => {
    while (idx < items.length) {
      const current = items[idx++];
      await worker(current);
    }
  });
  await Promise.all(runners);
}

async function syncTarget(
  target: SyncTarget,
  gid: string,
  weekName: string,
  sheetId: string,
  timeZone: string,
  backend: typeof gcalCliBackend,
  dryRun: boolean
): Promise<{ summary: SyncSummary; events: DesiredEvent[]; windowStart: string; windowEnd: string }> {
  const schedule = await fetchLiveSchedule(gid, target.classId, sheetId);
  const { events: desiredEvents, windowStart, windowEnd } = buildDesiredEvents(
    schedule,
    target.classId,
    weekName
  );

  const existingEvents = await backend.listEvents(target.calendarId, windowStart, windowEnd);
  const managedExisting = existingEvents.filter(isManagedSyncEvent);

  const matchedExistingIds = new Set<string>();
  const matchedDesiredByIdx = new Map<number, ExistingEvent>();

  // Pass 0: Match by stable private tag / legacy [TIS-SYNC:...] key
  for (let i = 0; i < desiredEvents.length; i++) {
    const d = desiredEvents[i];
    const match = managedExisting.find(
      (ev) => !matchedExistingIds.has(ev.id) && extractLegacySyncKey(ev) === d.syncKey
    );
    if (match) {
      matchedExistingIds.add(match.id);
      matchedDesiredByIdx.set(i, match);
    }
  }

  // Pass 1: Exact identity match (date + periodTag + summary + start + end) to preserve existing IDs when duplicates exist
  for (let i = 0; i < desiredEvents.length; i++) {
    if (matchedDesiredByIdx.has(i)) continue;
    const d = desiredEvents[i];
    const dStart = normalizeIsoTimestamp(d.start);
    const dEnd = normalizeIsoTimestamp(d.end);
    const match = managedExisting.find((ev) => {
      if (matchedExistingIds.has(ev.id)) return false;
      const evSlot = formatDateTimeSlotKey(ev.start?.dateTime, timeZone);
      return (
        evSlot === d.slotKey &&
        extractPeriodTagFromDesc(ev.description) === d.periodTag &&
        normalizeText(ev.summary) === normalizeText(d.summary) &&
        normalizeIsoTimestamp(ev.start?.dateTime) === dStart &&
        normalizeIsoTimestamp(ev.end?.dateTime) === dEnd
      );
    });
    if (match) {
      matchedExistingIds.add(match.id);
      matchedDesiredByIdx.set(i, match);
    }
  }

  // Pass 2: Same start slotKey preferring matching periodTag or summary/stem
  for (let i = 0; i < desiredEvents.length; i++) {
    if (matchedDesiredByIdx.has(i)) continue;
    const d = desiredEvents[i];
    const dStem = normalizeSubjectStem(d.summary);
    let best: ExistingEvent | undefined;
    let bestScore = -1;
    for (const ev of managedExisting) {
      if (matchedExistingIds.has(ev.id)) continue;
      if (formatDateTimeSlotKey(ev.start?.dateTime, timeZone) !== d.slotKey) continue;
      let score = 1;
      if (extractPeriodTagFromDesc(ev.description) === d.periodTag) score += 20;
      if (normalizeText(ev.summary) === normalizeText(d.summary)) score += 15;
      else if (dStem && normalizeSubjectStem(ev.summary) === dStem) score += 8;
      if (normalizeIsoTimestamp(ev.end?.dateTime) === normalizeIsoTimestamp(d.end)) score += 5;
      if (score > bestScore) {
        bestScore = score;
        best = ev;
      }
    }
    if (best) {
      matchedExistingIds.add(best.id);
      matchedDesiredByIdx.set(i, best);
    }
  }

  // Pass 3: Same isoDate + exact periodTag (when start time shifted)
  for (let i = 0; i < desiredEvents.length; i++) {
    if (matchedDesiredByIdx.has(i)) continue;
    const d = desiredEvents[i];
    const match = managedExisting.find((ev) => {
      if (matchedExistingIds.has(ev.id)) return false;
      const evDate = formatDateTimeSlotKey(ev.start?.dateTime, timeZone)?.split('|')[0];
      return evDate === d.isoDate && extractPeriodTagFromDesc(ev.description) === d.periodTag;
    });
    if (match) {
      matchedExistingIds.add(match.id);
      matchedDesiredByIdx.set(i, match);
    }
  }

  // Pass 4: Same isoDate + overlapping time or overlapping period range (when both start time and span changed)
  for (let i = 0; i < desiredEvents.length; i++) {
    if (matchedDesiredByIdx.has(i)) continue;
    const d = desiredEvents[i];
    const dStart = normalizeIsoTimestamp(d.start);
    const dEnd = normalizeIsoTimestamp(d.end);
    const dStem = normalizeSubjectStem(d.summary);
    let best: ExistingEvent | undefined;
    let bestScore = -1;
    for (const ev of managedExisting) {
      if (matchedExistingIds.has(ev.id)) continue;
      const evDate = formatDateTimeSlotKey(ev.start?.dateTime, timeZone)?.split('|')[0];
      if (evDate !== d.isoDate) continue;
      const evStart = normalizeIsoTimestamp(ev.start?.dateTime);
      const evEnd = normalizeIsoTimestamp(ev.end?.dateTime);
      const evTag = extractPeriodTagFromDesc(ev.description);
      const timeHits = rangesOverlap(evStart, evEnd, dStart, dEnd);
      const periodHits = periodRangesOverlap(evTag, d.periodTag);
      if (!timeHits && !periodHits) continue;
      let score = 0;
      if (normalizeText(ev.summary) === normalizeText(d.summary)) score += 100;
      else if (dStem && normalizeSubjectStem(ev.summary) === dStem) score += 50;
      if (periodHits) score += 30;
      if (timeHits) score += 20;
      if (score > bestScore) {
        bestScore = score;
        best = ev;
      }
    }
    if (best) {
      matchedExistingIds.add(best.id);
      matchedDesiredByIdx.set(i, best);
    }
  }

  const toCreate: DesiredEvent[] = [];
  const toUpdate: { existing: ExistingEvent; desired: DesiredEvent }[] = [];
  let unchanged = 0;

  for (let i = 0; i < desiredEvents.length; i++) {
    const desired = desiredEvents[i];
    const existing = matchedDesiredByIdx.get(i);
    if (!existing) {
      toCreate.push(desired);
    } else if (needsUpdate(existing, desired)) {
      toUpdate.push({ existing, desired });
    } else {
      unchanged++;
    }
  }

  const toDelete = managedExisting.filter((ev) => !matchedExistingIds.has(ev.id));

  for (const desired of toCreate) {
    console.log(`  [+] CREATE ${desired.start} ${desired.summary} (${desired.location})`);
  }
  for (const { desired } of toUpdate) {
    console.log(`  [~] UPDATE ${desired.start} ${desired.summary} (${desired.location})`);
  }
  for (const ev of toDelete) {
    console.log(`  [-] DELETE ${ev.start?.dateTime || ''} ${ev.summary || ev.id}`);
  }

  if (!dryRun) {
    await runPool(toCreate, 4, (d) => backend.createEvent(target.calendarId, d));
    await runPool(toUpdate, 4, ({ existing, desired }) =>
      backend.updateEvent(target.calendarId, existing.id, desired)
    );
    await runPool(toDelete, 4, (ev) => backend.deleteEvent(target.calendarId, ev.id));
  }

  return {
    summary: {
      classId: target.classId,
      calendarId: target.calendarId,
      weekName,
      gid,
      created: toCreate.length,
      updated: toUpdate.length,
      deleted: toDelete.length,
      unchanged,
    },
    events: desiredEvents,
    windowStart,
    windowEnd,
  };
}

async function dispatchWebhook(
  webhookUrl: string,
  webhookSecret: string | undefined,
  payload: Record<string, unknown>
): Promise<void> {
  const targetUrl = new URL(webhookUrl);
  if (webhookSecret && targetUrl.hostname.includes('script.google.com')) {
    targetUrl.searchParams.set('secret', webhookSecret);
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (webhookSecret) {
    headers['X-Webhook-Secret'] = webhookSecret;
    headers['Authorization'] = `Bearer ${webhookSecret}`;
  }
  const res = await fetch(targetUrl.toString(), {
    method: 'POST',
    headers,
    body: JSON.stringify(webhookSecret ? { ...payload, secret: webhookSecret } : payload),
  });
  const body = await res.text();
  if (!res.ok) {
    throw new Error(`Webhook POST failed (${res.status}): ${body}`);
  }
  console.log(`✓ Webhook notified (${res.status}): ${body.slice(0, 200)}`);
}

async function main() {
  const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  loadEnvFile(path.join(rootDir, '.env'));

  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const webhookOnly = args.includes('--webhook-only');
  const forceCli = args.includes('--cli');
  const classArg = args.find((a) => a.startsWith('--class='))?.split('=')[1];
  const gidArg = args.find((a) => a.startsWith('--gid='))?.split('=')[1];

  const sheetId = process.env.TIS_SHEET_ID || DEFAULT_SHEET_ID;
  const timeZone = process.env.TIS_TIMEZONE || DEFAULT_TIMEZONE;
  const targets = resolveTargets(classArg);

  if (targets.length === 0) {
    throw new Error('No calendar targets found. Set GCAL_CALENDAR_ID_11_1 / GCAL_CALENDAR_ID_11_2 in .env');
  }

  const allTabs = await getAllSheetTabs(sheetId);
  const latestTab = allTabs[allTabs.length - 1] || (await getLatestSheetTab(sheetId));
  const activeGid = gidArg || latestTab?.gid || '1555268586';
  const matchedTab = allTabs.find((t) => t.gid === activeGid);
  const weekName = (matchedTab?.name || latestTab?.name || 'Latest Week').trim();

  console.log(`📅 TIS Schedule Sync | Week: ${weekName} (gid=${activeGid}) | DryRun=${dryRun}`);

  if (webhookOnly) {
    const webhookUrl = process.env.GCAL_WEBHOOK_URL;
    if (!webhookUrl) {
      throw new Error('GCAL_WEBHOOK_URL is not configured in .env');
    }
    const classesPayload = [];
    for (const target of targets) {
      const schedule = await fetchLiveSchedule(activeGid, target.classId, sheetId);
      const { events, windowStart, windowEnd } = buildDesiredEvents(schedule, target.classId, weekName);
      classesPayload.push({
        classId: target.classId,
        calendarId: target.calendarId,
        windowStart,
        windowEnd,
        events,
      });
    }
    if (!dryRun) {
      await dispatchWebhook(webhookUrl, process.env.GCAL_WEBHOOK_SECRET, {
        source: 'tis-schedule-cli',
        weekName,
        gid: activeGid,
        timeZone,
        classes: classesPayload,
      });
    } else {
      console.log(`Dry run: would POST ${classesPayload.length} class schedules to GCAL_WEBHOOK_URL.`);
    }
    return;
  }

  let backend = gcalCliBackend;
  const saJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim();
  if (saJson && !forceCli) {
    console.log('🔐 Using Google Service Account Calendar API backend');
    const token = await getServiceAccountAccessToken(saJson);
    backend = createServiceAccountBackend(token, timeZone);
  } else {
    console.log('🔑 Using authenticated gcalendar CLI backend');
  }

  const summaries: SyncSummary[] = [];
  for (const target of targets) {
    console.log(`\n→ Syncing ${target.classId} -> ${target.calendarId}`);
    const result = await syncTarget(target, activeGid, weekName, sheetId, timeZone, backend, dryRun);
    summaries.push(result.summary);
    console.log(
      `  Summary [${target.classId}]: +${result.summary.created} created, ~${result.summary.updated} updated, -${result.summary.deleted} deleted, ${result.summary.unchanged} unchanged`
    );
  }

  const webhookUrl = process.env.GCAL_WEBHOOK_URL?.trim();
  if (webhookUrl && !dryRun && args.includes('--notify-webhook')) {
    await dispatchWebhook(webhookUrl, process.env.GCAL_WEBHOOK_SECRET, {
      source: 'tis-schedule-cli',
      weekName,
      gid: activeGid,
      summaries,
    });
  }
}

main().catch((err) => {
  console.error('❌ Sync failed:', err);
  process.exit(1);
});
