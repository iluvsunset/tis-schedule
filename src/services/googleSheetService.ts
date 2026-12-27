import { ScheduleData, DaySchedule, ScheduleItem, SubjectType, DayKey, WeekTabInfo, ClassInfo, RoomInfo, SpecialDayTheme, INITIAL_ROOMS } from '../types/schedule';
import { SCHEDULE_DATA as FALLBACK_DATA, getFallbackRoomSchedule } from '../data/scheduleData';
import { formatScheduleDate } from '../utils/vietnamTime';
import {
  SUBJECT_NAME_MAP,
  extractTimeRange,
  formatTeacherDisplay,
  formatTitleCaseVi,
  isRoomCode,
  isHolidayText,
  isExamText,
  isDrillOrAssemblyText,
  isFestivalText,
  isWholeSchoolOrMergedEventText,
  isSessionPropagatableEventText,
  parseHolidayCell,
  parseFestivalCell,
  parseExamCell,
} from '../utils/specialDays';

export interface SheetConfig {
  sheetId: string;
  gid?: string;
  sheetName?: string;
}

const DEFAULT_CONFIG: SheetConfig = {
  sheetId: '1H5U71l1QHVPwCBg9c3KPaADG_jjaaRmxfsCNIXpBQJ4',
  gid: '245759597'
};

// In-memory cache for ultra-fast instant switching between weeks & classes
const scheduleCache = new Map<string, ScheduleData | null>();
const inFlightSchedules = new Map<string, Promise<ScheduleData | null>>();
let cachedTabs: WeekTabInfo[] | null = null;
let inFlightTabsPromise: Promise<WeekTabInfo[]> | null = null;

/**
 * Discovers all week tabs from Google Spreadsheet HTML view
 */
export async function getAllSheetTabs(sheetId: string = DEFAULT_CONFIG.sheetId): Promise<WeekTabInfo[]> {
  if (cachedTabs && cachedTabs.length > 0) return cachedTabs;
  if (inFlightTabsPromise) return inFlightTabsPromise;

  try {
    const res = await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/htmlview`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const regex = /items\.push\(\{[^}]*name:\s*"([^"]+)"[^}]*gid:\s*"([0-9]+)"/g;
    let match;
    const tabs: WeekTabInfo[] = [];
    while ((match = regex.exec(html)) !== null) {
      tabs.push({ 
        name: match[1].replace(/\\\//g, '/').trim(), 
        gid: match[2],
        isLatest: false
      });
    }
    if (tabs.length > 0) {
      tabs[tabs.length - 1].isLatest = true;
      cachedTabs = tabs;
      return tabs;
    }
  } catch (e) {
    console.warn('Could not auto-detect sheet tabs from HTML view:', e);
  }

  // Static Fallback Tabs (Tuần 10 is current active week)
  const fallbackTabs: WeekTabInfo[] = [
    { name: 'Tuần 1', gid: '782076123' },
    { name: 'Tuần 2', gid: '1550771511' },
    { name: 'Tuần 3', gid: '0' },
    { name: 'Tuần 4', gid: '209193378' },
    { name: 'Tuần 5', gid: '676068602' },
    { name: 'Tuần 6', gid: '1209587897' },
    { name: 'Tuần 10', gid: '245759597', isLatest: true }
  ];
  cachedTabs = fallbackTabs;
  return fallbackTabs;
}

/**
 * Returns latest sheet tab
 */
export async function getLatestSheetTab(sheetId: string = DEFAULT_CONFIG.sheetId): Promise<WeekTabInfo | null> {
  const tabs = await getAllSheetTabs(sheetId);
  return tabs.length > 0 ? tabs[tabs.length - 1] : { name: 'Tuần 10', gid: '245759597', isLatest: true };
}

/**
 * Flexible structural detector for Google Sheet rows:
 * Handles varying column & row offsets (whether row 0 or Column A is empty or filled),
 * dynamically locating Header, Room, and Teacher rows.
 */
export function detectSheetStructure(rows: string[][]) {
  let headerRowIdx = -1;
  let roomRowIdx = -1;
  let teacherRowIdx = -1;

  for (let r = 0; r < Math.min(8, rows.length); r++) {
    const rowStr = (rows[r] || []).map(c => (c || '').toLowerCase()).join(' ');
    if (headerRowIdx === -1 && (rowStr.includes('buổi') || rowStr.includes('tiết') || rowStr.includes('lớp') || rowStr.includes('grade') || rowStr.includes('session'))) {
      headerRowIdx = r;
    }
    if (roomRowIdx === -1 && (rowStr.includes('phòng') || rowStr.includes('room'))) {
      roomRowIdx = r;
    }
    if (teacherRowIdx === -1 && (rowStr.includes('gvqn') || rowStr.includes('teacher') || rowStr.includes('giáo viên') || rowStr.includes('gv phụ trách'))) {
      teacherRowIdx = r;
    }
  }

  if (headerRowIdx === -1) headerRowIdx = 0;
  if (roomRowIdx === -1) roomRowIdx = headerRowIdx + 1;
  if (teacherRowIdx === -1) teacherRowIdx = headerRowIdx + 2;

  const headerRow = rows[headerRowIdx] || [];
  const roomRow = rows[roomRowIdx] || [];
  const teacherRow = rows[teacherRowIdx] || [];

  // Locate the first column containing class information (searching for "LỚP", "GRADE", "TRUNG HỌC", etc.)
  let firstClassCol = -1;
  for (let c = 0; c < headerRow.length; c++) {
    const val = (headerRow[c] || '').toUpperCase();
    if (val.includes('LỚP') || val.includes('GRADE') || val.includes('TRUNG HỌC')) {
      firstClassCol = c;
      break;
    }
  }

  // Fallback: search room row where room numbers start (e.g. 501, 502...)
  if (firstClassCol === -1) {
    for (let c = 0; c < roomRow.length; c++) {
      const val = (roomRow[c] || '').trim();
      if (/^\d{3,4}$/.test(val)) {
        firstClassCol = c;
        break;
      }
    }
  }

  if (firstClassCol === -1) firstClassCol = 3;

  return {
    headerRowIdx,
    roomRowIdx,
    teacherRowIdx,
    headerRow,
    roomRow,
    teacherRow,
    firstClassCol
  };
}

/**
 * Discovers available Grade 11 classes from CSV header rows
 */
export function getAvailableClassesFromCSV(rows?: string[][]): ClassInfo[] {
  const baseClasses: ClassInfo[] = [
    {
      id: '11.1-tn',
      nameVi: 'Lớp 11.1-TN',
      nameEn: 'Grade 11.1-TN',
      level: 'high',
      room: '504',
      homeroomTeacher: 'Cô Tiềng',
      columnIndex: 3
    },
    {
      id: '11.2-xh',
      nameVi: 'Lớp 11.2-TN & XH',
      nameEn: 'Grade 11.2-TN & XH',
      level: 'high',
      room: 'P. Tâm lý học đường',
      homeroomTeacher: 'Cô Tiềng',
      columnIndex: 4
    }
  ];

  if (!rows || rows.length < 3) return baseClasses;

  const { headerRow, roomRow, teacherRow, firstClassCol } = detectSheetStructure(rows);

  for (let c = firstClassCol; c < headerRow.length; c++) {
    const rawTitle = (headerRow[c] || '').trim().toUpperCase();
    if (!rawTitle) continue;

    const room = (roomRow[c] || '').trim();
    const rawTeacher = (teacherRow[c] || '').trim();
    const homeroomTeacher = formatTeacherDisplay(rawTeacher.replace(/^[CT]\.\s*/i, (m) => m.toUpperCase().startsWith('C') ? 'Cô ' : 'Thầy '));

    if (rawTitle.includes('11.1') || (rawTitle.includes('11') && !rawTitle.includes('11.2') && !rawTitle.includes('11-2') && !rawTitle.includes('XH'))) {
      baseClasses[0].columnIndex = c;
      if (room) baseClasses[0].room = room;
      if (homeroomTeacher) baseClasses[0].homeroomTeacher = homeroomTeacher;
    } else if (rawTitle.includes('11.2') || rawTitle.includes('11-2') || rawTitle.includes('XH')) {
      baseClasses[1].columnIndex = c;
      if (room) baseClasses[1].room = room;
      if (homeroomTeacher) baseClasses[1].homeroomTeacher = homeroomTeacher;
    }
  }

  return baseClasses;
}

/**
 * Class Matcher for Grade 11 (supporting aliases: 11-tn, 11, 11.1, 11.2, etc.)
 */
export function findMatchingClass(classes: ClassInfo[], targetClassId: string = '11-tn'): ClassInfo {
  const norm = targetClassId.trim().toLowerCase();
  
  if (norm === '11.2-xh' || norm === '11.2-tn' || norm === '11.2' || norm === '11-2-tn' || norm === '11-2' || norm === 'xh') {
    return classes.find(c => c.id === '11.2-xh') || classes[1] || classes[0];
  }

  // Default to 11.1-TN for '11-tn', '11.1-tn', '11.1', '11', etc.
  return classes.find(c => c.id === '11.1-tn') || classes[0];
}

/**
 * Parse raw CSV string into 2D array of rows
 */
export function parseCSVTokens(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentCell = '';
  let insideQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentCell += '"';
        i++;
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === ',' && !insideQuotes) {
      currentRow.push(currentCell.replace(/\u00a0/g, ' ').trim());
      currentCell = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') i++;
      currentRow.push(currentCell.replace(/\u00a0/g, ' ').trim());
      rows.push(currentRow);
      currentRow = [];
      currentCell = '';
    } else {
      currentCell += char;
    }
  }
  if (currentCell || currentRow.length > 0) {
    currentRow.push(currentCell.replace(/\u00a0/g, ' ').trim());
    rows.push(currentRow);
  }
  return rows;
}

/**
 * Discovers available rooms dynamically from CSV header rows
 */
export function getAvailableRoomsFromCSV(rows: string[][]): RoomInfo[] {
  if (!rows || rows.length < 3) return INITIAL_ROOMS;

  const { headerRow, roomRow, teacherRow, firstClassCol } = detectSheetStructure(rows);
  const roomsMap = new Map<string, RoomInfo>();

  for (let c = firstClassCol; c < roomRow.length; c++) {
    const rawRoom = (roomRow[c] || '').trim();
    if (!rawRoom) continue;

    const roomId = rawRoom;
    if (!roomsMap.has(roomId)) {
      const rawClass = (headerRow[c] || '').trim();
      const rawTeacher = (teacherRow[c] || '').trim();
      const homeroomTeacher = formatTeacherDisplay(rawTeacher.replace(/^[CT]\.\s*/i, (m) => m.toUpperCase().startsWith('C') ? 'Cô ' : 'Thầy '));
      
      const isPsychology = roomId.toLowerCase().includes('tâm lý') || roomId.toLowerCase().includes('tam ly');
      const floorVi = roomId.startsWith('5') ? 'Tầng 5' : roomId.startsWith('4') ? 'Tầng 4' : roomId.startsWith('3') ? 'Tầng 3' : (isPsychology ? 'Tầng 5' : 'Tầng TIS');
      const floorEn = roomId.startsWith('5') ? 'Floor 5' : roomId.startsWith('4') ? 'Floor 4' : roomId.startsWith('3') ? 'Floor 3' : (isPsychology ? 'Floor 5' : 'Floor TIS');

      const nameVi = isPsychology ? 'P. Tâm lý học đường' : (roomId.toLowerCase().startsWith('phòng') || roomId.toLowerCase().startsWith('p.') ? roomId : `Phòng ${roomId}`);
      const nameEn = isPsychology ? 'Psychology Room' : `Room ${roomId.replace(/^p\.?\s*/i, '')}`;

      const classVi = rawClass.split('\n')[0] || `Lớp ${roomId}`;
      const classEn = rawClass.split('\n')[1] || classVi;

      roomsMap.set(roomId, {
        id: roomId,
        nameVi,
        nameEn,
        floorVi,
        floorEn,
        defaultClassVi: classVi,
        defaultClassEn: classEn,
        homeroomTeacher: homeroomTeacher || 'Chưa phân công'
      });
    }
  }

  INITIAL_ROOMS.forEach(r => {
    if (!roomsMap.has(r.id)) {
      roomsMap.set(r.id, r);
    }
  });

  return Array.from(roomsMap.values());
}

export const TEACHER_NAME_MAP: Record<string, string> = {
  'TIỀNG': 'Cô Tiềng',
  'CAM': 'Cô Cam',
  'TUYẾT': 'Cô Tuyết',
  'THƯƠNG': 'Cô Thương',
  'ĐẶNG': 'Cô Đặng',
  'THẢO': 'Cô Thảo',
  'NHI': 'Cô Uyển Nhi',
  'UYỂN NHI': 'Cô Uyển Nhi',
  'THÀNH': 'Thầy Thành',
  'THUẬN': 'Thầy Thuận',
  'QUÂN': 'Thầy Quân',
  'CÔNG': 'Thầy Công',
  'HẢI': 'Thầy Hải',
  'TÂN': 'Thầy Tân',
  'TRUNG': 'Thầy Trung',
  'KIÊN': 'Thầy Kiên',
  'HẢI LÝ': 'Ms. Hải Lý',
  'THƯ': 'Ms. Thư',
  'HÂN': 'Ms. Hân',
  'HẠNH': 'Ms. Hạnh',
  'HOÀNG ANH': 'Mr. Hoàng Anh',
  'P ANH': 'Ms. Phương Anh',
  'PHƯƠNG ANH': 'Ms. Phương Anh',
  'STEVEN': 'Mr. Steven'
};

export const formatTeacherName = (tea: string): string => {
  if (!tea) return 'Giáo viên bộ môn';
  const clean = tea.trim().toUpperCase();
  if (TEACHER_NAME_MAP[clean]) return TEACHER_NAME_MAP[clean];
  if (/^[CT]\.\s*/i.test(tea)) {
    return formatTeacherDisplay(tea.replace(/^[CT]\.\s*/i, m => m.toUpperCase().startsWith('C') ? 'Cô ' : 'Thầy '));
  }
  return formatTeacherDisplay(`Thầy/Cô ${tea.trim()}`);
};

/**
 * Helper to determine subject category for styling
 */
export const detectSubjectType = (text: string): SubjectType => {
  if (isHolidayText(text)) return 'holiday';
  if (isExamText(text)) return 'exam';
  if (isFestivalText(text)) return 'festival';
  const t = text.toLowerCase();
  if (t.includes('dã ngoại') || t.includes('field trip') || t.includes('khai giảng') || t.includes('good morning') || t.includes('rehearsal') || t.includes('hội đồng') || t.includes('bế giảng') || t.includes('tổng kết')) return 'event';
  if (t.includes('shl') || t.includes('sinh hoạt') || t.includes('hướng nghiệp') || t.includes('hđtn') || t.includes('trải nghiệm')) return 'homeroom';
  if (t.includes('science') || t.includes('khoa học tiếng anh') || t.includes('khtn')) return 'science';
  if (t.includes('toán') || t.includes('math')) return 'math';
  if (t.includes('anh') || t.includes('eng') || t.includes('level')) return 'english';
  if (t.includes('văn') || t.includes('lit')) return 'literature';
  if (t.includes('lý') || t.includes('phy') || t.includes('khtn (lý)')) return 'physics';
  if (t.includes('hóa') || t.includes('chem') || t.includes('khtn (hóa)')) return 'chemistry';
  if (t.includes('sinh học') || t.includes('bio') || t.includes('khtn (sinh)') || (/\bsinh\b/i.test(t) && !t.includes('sinh hoạt'))) return 'biology';
  if (t.includes('tin') || t.includes('cs') || t.includes('ict') || t.includes('computer')) return 'cs';
  if (t.includes('gdtc') || t.includes('gdqp') || t.includes('thể chất') || t.includes('quốc phòng') || t.includes('pe') || t.includes('bóng')) return 'pe';
  if (t.includes('gdktpl') || t.includes('kinh tế') || t.includes('pháp luật') || t.includes('gdđp') || t.includes('địa phương') || t.includes('gdcd') || t.includes('sử') || t.includes('lịch sử') || t.includes('địa lý')) return 'literature';
  return 'event';
};

export interface CleanedSubjectInfo {
  vi: string;
  en: string;
  teacher: string;
  note: string;
  type?: SubjectType;
  room?: string;
  eventTime?: string;
  eventTheme?: SpecialDayTheme;
}

/**
 * Subject Name and Teacher Cleaner
 */
export const cleanSubjectName = (raw: string): CleanedSubjectInfo => {
  if (!raw || raw.trim() === '') {
    return { vi: 'Tự học / Nghỉ', en: 'Self Study / Free', teacher: 'Chưa phân công', note: '' };
  }

  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || '';

  // Dynamic Holidays (never hardcode 2/9 National Day for other holidays)
  const holiday = parseHolidayCell(raw);
  if (holiday) {
    return holiday;
  }

  // Exams / Tests (e.g. "KIỂM TRA HKI-LÝ\n7:45 - 8:30\nThư viện")
  const exam = parseExamCell(raw);
  if (exam) {
    return exam;
  }

  // Opening Ceremony / Back to School
  if (/khai giảng|lễ tựu trường/i.test(firstLine)) {
    const isOpening = /khai giảng/i.test(firstLine);
    return {
      vi: isOpening ? 'Lễ Khai Giảng Năm Học' : formatTitleCaseVi(firstLine),
      en: isOpening ? 'School Year Opening Ceremony' : 'Back to School Ceremony',
      teacher: 'Toàn Trường (All School)',
      note: lines.slice(1).join(' • '),
      room: lines.slice(1).find(l => isRoomCode(l)),
      eventTime: extractTimeRange(raw),
      type: 'event'
    };
  }

  // Rehearsal (Gala, Opening, Closing, etc. — preserve actual headline instead of assuming Opening Ceremony)
  if (/rehearsal/i.test(firstLine)) {
    const isOpeningRehearsal = /khai giảng|tựu trường|back to school/i.test(raw);
    const venueHint = firstLine.includes('-') ? firstLine.split('-').slice(1).join('-').trim() : undefined;
    return {
      vi: formatTitleCaseVi(firstLine),
      en: isOpeningRehearsal ? 'Ceremony Rehearsal' : formatTitleCaseVi(firstLine),
      teacher: 'Toàn Trường',
      room: venueHint && isRoomCode(venueHint) ? venueHint : lines.slice(1).find(l => isRoomCode(l)),
      eventTime: extractTimeRange(raw),
      note: lines.slice(1).join(' • '),
      type: 'event'
    };
  }

  // Morning Assembly
  if (/good morning/i.test(firstLine) || /hđtn.*good morning/i.test(firstLine)) {
    return {
      vi: 'Sinh Hoạt Đầu Tuần (Good Morning)',
      en: 'Morning Assembly (Good Morning)',
      teacher: 'Toàn Trường',
      eventTime: extractTimeRange(raw),
      note: lines.join(' • '),
      type: 'event'
    };
  }

  // Field Trip / Dã Ngoại (preserve actual batch/grade label instead of hardcoding Đợt 1)
  if (/dã ngoại|field trip/i.test(firstLine) && !/pre\s*[-–]?\s*trip/i.test(firstLine)) {
    const batchMatch = firstLine.match(/đợt\s*(\d+)/i);
    const enLabel = lines.slice(1).find(l => /field trip/i.test(l)) || (batchMatch ? `Field Trip #${batchMatch[1]}` : 'Field Trip');
    return {
      vi: formatTitleCaseVi(firstLine),
      en: enLabel,
      teacher: 'Toàn Trường (All School)',
      eventTime: extractTimeRange(raw),
      note: lines.slice(1).join(' • '),
      type: 'event'
    };
  }

  // Safety drills / assemblies / parent conferences / surveys / experiential outings / ceremonies
  if (isDrillOrAssemblyText(raw)) {
    const isFire = /pccc|chữa cháy|phòng cháy|fire drill/i.test(firstLine);
    const isParent = /họp phụ huynh|họp cmhs|parent[-\s]?teacher|ptc\b/i.test(firstLine);
    const isHealth = /khám sức khỏe|health check/i.test(firstLine);
    const extraLines = lines.slice(1).filter(l => !/^\d{1,2}[:;]\d{2}\s*(?:-|:)\s*\d{1,2}[:;]\d{2}$/.test(l.replace(/[\u2010-\u2015\u2212]/g, '-').trim()));
    const room = extraLines.find(l => isRoomCode(l));
    const teaLines = extraLines
      .filter(l => /^\((?:mr|ms|mrs|dr|thầy|cô|gv|gvqn|t\.|c\.|th\.)[^)]*\)$/i.test(l) || /^[-–]\s*(?:thầy|cô|tổ)\s+/i.test(l) || /^(?:mr|ms|mrs|dr|thầy|cô|gv)\.?\s+/i.test(l))
      .map(l => l.replace(/^\(|\)$/g, '').replace(/^[-–]\s*|[-–]\s*$/g, '').trim());
    const vi = isFire ? 'Diễn Tập PCCC' : isHealth ? 'Khám Sức Khỏe Định Kỳ' : formatTitleCaseVi(firstLine);
    const en = isFire ? 'Fire Drill (PCCC)' : isParent ? (extraLines.find(l => /parent|ptc/i.test(l)) || 'Parent-Teacher Conference') : isHealth ? 'Student Health Check' : vi;
    return {
      vi,
      en,
      teacher: teaLines.length > 0 ? teaLines.join(' & ') : 'Toàn Trường',
      room,
      note: extraLines.filter(l => l !== room).join(' • '),
      eventTime: extractTimeRange(raw),
      type: 'event'
    };
  }

  // Festivals & Celebrations (e.g. "HOẠT ĐỘNG GIÁNG SINH", Gala Casting, Rehearsal, Mid-Autumn, Halloween, Spring Fair)
  const festival = parseFestivalCell(raw);
  if (festival) {
    return festival;
  }

  // English multi-line (Level X - Room / Eng X / Teacher)
  if (firstLine.toLowerCase().includes('level') || firstLine.toLowerCase().includes('eng')) {
    const teacherLine = lines.find(l => l.toLowerCase().startsWith('mr') || l.toLowerCase().startsWith('ms') || l.toLowerCase().startsWith('thầy') || l.toLowerCase().startsWith('cô')) || '';
    const engLine = lines.find(l => /^eng\s*\d+/i.test(l.trim())) || '';
    const displaySubVi = engLine ? `English (${engLine.trim()})` : `English (${firstLine})`;
    const displaySubEn = engLine ? `English (${engLine.trim()})` : `English (${firstLine})`;
    return {
      vi: displaySubVi,
      en: displaySubEn,
      teacher: teacherLine || 'GV Bản Ngữ / Việt Nam',
      note: lines.join(' • ')
    };
  }

  // Science / Math in English multi-line
  if (firstLine.toUpperCase() === 'SCIENCE' || firstLine.toUpperCase() === 'MATH') {
    const teacherLines = lines.slice(1).join(' & ');
    return {
      vi: firstLine.toUpperCase() === 'SCIENCE' ? 'Khoa Học Tiếng Anh (Science)' : 'Toán Tiếng Anh (Math)',
      en: firstLine.toUpperCase() === 'SCIENCE' ? 'Science' : 'Mathematics',
      teacher: teacherLines || 'Ms. Hải Lý',
      note: lines.join(' • ')
    };
  }

  // Format: "MÔN-GIÁO VIÊN" e.g. "TOÁN-NHI", "GDTC-HẢI", or "SUBJECT - R. 504"
  if (firstLine.includes('-')) {
    const parts = firstLine.split('-');
    const sub = parts[0].trim();
    const rhs = parts.slice(1).join('-').trim();

    const cleanSub = sub.replace(/\s*\d+$/, '').trim().toUpperCase();
    const mapped = SUBJECT_NAME_MAP[cleanSub] || { vi: sub, en: sub };
    if (isRoomCode(rhs)) {
      const teacherLines = lines.slice(1).filter(l => /^(mr|ms|mrs|dr|thầy|cô)/i.test(l));
      return {
        vi: mapped.vi,
        en: mapped.en,
        room: rhs,
        teacher: teacherLines.length > 0 ? teacherLines.join(' & ') : 'Giáo viên bộ môn',
        note: lines.join(' • ')
      };
    }
    return {
      vi: mapped.vi,
      en: mapped.en,
      teacher: formatTeacherName(rhs),
      note: lines.length > 1 ? lines.join(' • ') : firstLine
    };
  }

  return {
    vi: firstLine,
    en: firstLine,
    teacher: lines[1] || 'Giáo viên bộ môn',
    note: lines.slice(1).join(' • ')
  };
};

/**
 * Dynamic Universal CSV parser for any specified Class
 */
export function parseSheetCSV(csvText: string, targetClassId: string = '11-tn'): ScheduleData {
  const rows = parseCSVTokens(csvText);
  if (!rows || rows.length < 3) {
    return FALLBACK_DATA;
  }

  const { roomRow, teacherRow, firstClassCol } = detectSheetStructure(rows);
  const availableClasses = getAvailableClassesFromCSV(rows);
  const matchedClass = findMatchingClass(availableClasses, targetClassId);

  const gradeCol = matchedClass.columnIndex ?? firstClassCol;
  const room = (roomRow[gradeCol] || matchedClass.room || '504').trim();
  const rawTeacher = (teacherRow[gradeCol] || matchedClass.homeroomTeacher || 'Cô Tiềng').trim();
  const hrTeacherName = formatTeacherDisplay(rawTeacher.replace(/^[CT]\.\s*/i, (m) => m.toUpperCase().startsWith('C') ? 'Cô ' : 'Thầy '));

  // Day Definitions & regex matchers
  const daysConfig: { key: DayKey; nameVi: string; nameEn: string; match: RegExp }[] = [
    { key: 'mon', nameVi: 'Thứ Hai', nameEn: 'Monday', match: /THỨ\s*HAI|MONDAY/i },
    { key: 'tue', nameVi: 'Thứ Ba', nameEn: 'Tuesday', match: /THỨ\s*BA|TUESDAY/i },
    { key: 'wed', nameVi: 'Thứ Tư', nameEn: 'Wednesday', match: /THỨ\s*TƯ|WEDNESDAY/i },
    { key: 'thu', nameVi: 'Thứ Năm', nameEn: 'Thursday', match: /THỨ\s*NĂM|THURSDAY/i },
    { key: 'fri', nameVi: 'Thứ Sáu', nameEn: 'Friday', match: /THỨ\s*SÁU|FRIDAY/i },
    { key: 'sat', nameVi: 'Thứ Bảy', nameEn: 'Saturday', match: /THỨ\s*BẢY|SATURDAY/i },
    { key: 'sun', nameVi: 'Chủ Nhật', nameEn: 'Sunday', match: /CHỦ\s*NHẬT|SUNDAY/i }
  ];

  // Universal scan for day header rows across prefix columns
  const daySections: { dayConfig: typeof daysConfig[0]; startRow: number; dateStr: string }[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    const scanLimit = Math.min(Math.max(firstClassCol, 4), row.length);
    for (let c = 0; c < scanLimit; c++) {
      const cell = (row[c] || '').trim();
      if (!cell) continue;

      const matchedDay = daysConfig.find(d => d.match.test(cell));
      if (matchedDay) {
        // Extract date from this row regardless of column
        let dateStr = '';
        for (let dc = 0; dc < row.length; dc++) {
          const dateMatch = (row[dc] || '').match(/\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b/);
          if (dateMatch) {
            dateStr = formatScheduleDate(dateMatch[1]) || dateMatch[1];
            break;
          }
        }
        daySections.push({ dayConfig: matchedDay, startRow: r, dateStr });
        break;
      }
    }
  }

  const weekSchedule: DaySchedule[] = [];

  for (let d = 0; d < daySections.length; d++) {
    const section = daySections[d];
    const startRow = section.startRow;
    const nextDayStartRow = (d < daySections.length - 1) ? daySections[d + 1].startRow : rows.length;

    const formatTime = (t: string) => {
      const [h, m] = (t || '0:0').split(':').map(Number);
      return `${String(h || 0).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
    };

    // Collect period rows per session so whole-session holidays/festivals propagate accurately
    // without clobbering regular lessons in the other session (e.g. Wed morning classes + afternoon Christmas Activity)
    interface ParsedPeriodRow {
      session: 'morning' | 'afternoon';
      startTime: string;
      endTime: string;
      periodText: string;
      row: string[];
    }
    const parsedRows: ParsedPeriodRow[] = [];
    let scanSession: 'morning' | 'afternoon' = 'morning';

    for (let r = startRow + 1; r < nextDayStartRow; r++) {
      const row = rows[r];
      const rowPrefixText = row.slice(0, firstClassCol).join(' ').toUpperCase();

      if (rowPrefixText.includes('CHIỀU') || rowPrefixText.includes('AFTERNOON') || rowPrefixText.includes('LUNCH') || rowPrefixText.includes('NGHỈ TRƯA')) {
        scanSession = 'afternoon';
      } else if (rowPrefixText.includes('SÁNG') || rowPrefixText.includes('MORNING')) {
        scanSession = 'morning';
      }

      let timeText = '';
      let periodText = '';
      for (let c = 0; c < firstClassCol; c++) {
        const cellRaw = (row[c] || '').replace(/[\u2010-\u2015\u2212]/g, '-').trim();
        const timeMatch = cellRaw.match(/(\d{1,2}:\d{2})\s*[-–—]\s*(\d{1,2}:\d{2})/);
        if (timeMatch) {
          timeText = `${timeMatch[1]} - ${timeMatch[2]}`;
        } else if (/^[1-5]$/.test(cellRaw)) {
          periodText = cellRaw;
        }
      }

      if (!timeText) continue;

      const timeParts = timeText.split('-').map(t => t.trim());
      const startTime = formatTime(timeParts[0]);
      const endTime = formatTime(timeParts[1]);
      // Skip malformed/inverted time rows (e.g. "17:55 - 17:40") when no class is scheduled
      const [sh, sm] = startTime.split(':').map(Number);
      const [eh, em] = endTime.split(':').map(Number);
      if (eh * 60 + em <= sh * 60 + sm && row.slice(firstClassCol).every(c => !(c || '').trim())) continue;
      parsedRows.push({ session: scanSession, startTime, endTime, periodText, row });
    }

    const detectWholeSessionEvent = (sessionRows: ParsedPeriodRow[]): string => {
      const relevantRows = sessionRows.filter(pr => !(pr.session === 'afternoon' && pr.startTime >= '16:05' && pr.row.slice(firstClassCol).every(c => !(c || '').trim())));
      if (relevantRows.length === 0) return '';

      const ownValues = relevantRows
        .map(pr => (pr.row[gradeCol] || '').trim())
        .filter(Boolean);
      const sourceValues = ownValues.length > 0
        ? ownValues
        : relevantRows.flatMap(pr => pr.row.slice(firstClassCol).map(c => (c || '').trim()).filter(Boolean));

      if (sourceValues.length === 0) return '';
      if (!sourceValues.every(v => isSessionPropagatableEventText(v))) return '';

      const uniqueNormalized = new Set(sourceValues.map(v => v.replace(/\s+/g, ' ').trim().toUpperCase()));
      return uniqueNormalized.size === 1 ? sourceValues[0] : '';
    };

    const sessionHasAnyClassCell = (sessionRows: ParsedPeriodRow[]): boolean => {
      return sessionRows.some(pr => {
        if (pr.session === 'afternoon' && pr.startTime >= '16:05') {
          return pr.row.slice(firstClassCol).some(c => !!(c || '').trim());
        }
        return pr.row.slice(firstClassCol).some(c => !!(c || '').trim());
      });
    };

    const morningRows = parsedRows.filter(pr => pr.session === 'morning');
    const afternoonRows = parsedRows.filter(pr => pr.session === 'afternoon');

    let morningWholeEvent = detectWholeSessionEvent(morningRows);
    let afternoonWholeEvent = detectWholeSessionEvent(afternoonRows);

    // If a single whole-day holiday/festival/field-trip sits only in morning and afternoon is completely blank, propagate to afternoon
    if (morningWholeEvent && !afternoonWholeEvent && !sessionHasAnyClassCell(afternoonRows)) {
      afternoonWholeEvent = morningWholeEvent;
    } else if (afternoonWholeEvent && !morningWholeEvent && !sessionHasAnyClassCell(morningRows)) {
      morningWholeEvent = afternoonWholeEvent;
    }

    let activeSpanningEvent: string | null = null;
    let spanningEventEndTime: string | null = null;
    let lastSession: 'morning' | 'afternoon' | null = null;

    const morningItems: ScheduleItem[] = [];
    const afternoonItems: ScheduleItem[] = [];

    for (const pr of parsedRows) {
      const { session: currentSession, startTime, endTime, periodText, row } = pr;

      if (lastSession && lastSession !== currentSession) {
        activeSpanningEvent = null;
        spanningEventEndTime = null;
      }
      lastSession = currentSession;

      const wholeSessionEvent = currentSession === 'morning' ? morningWholeEvent : afternoonWholeEvent;
      let cellValue = (row[gradeCol] || '').trim();

      // School day strictly starts at 07:40
      // Only skip afternoon periods after 16:05 if there is NO scheduled lesson in the cell
      if (currentSession === 'afternoon' && startTime >= '16:05' && !cellValue) {
        continue;
      }

      // Propagate whole-session holiday / festival / field trip
      if (wholeSessionEvent) {
        cellValue = wholeSessionEvent;
      } else if (!cellValue) {
        // Check for whole-school or horizontally merged exam/festival/holiday across class columns
        const wholeSchoolEvent = row.slice(firstClassCol).find(c => isWholeSchoolOrMergedEventText((c || '').trim()));
        if (wholeSchoolEvent) {
          cellValue = wholeSchoolEvent.trim();
        } else if (activeSpanningEvent && spanningEventEndTime && startTime < spanningEventEndTime) {
          // Inherit vertically merged spanning event (e.g. Good Morning 07:40 - 09:00 or Exam 07:45 - 09:15)
          cellValue = activeSpanningEvent;
        }
      }

      // Track spanning multi-period event (exams, Good Morning, multi-range casting/ceremonies, etc.)
      if (cellValue && !wholeSessionEvent) {
        const spanRange = extractTimeRange(cellValue);
        if (spanRange) {
          activeSpanningEvent = cellValue;
          spanningEventEndTime = formatTime(spanRange.split('-')[1].trim());
        } else if (!cellValue.toUpperCase().includes('GOOD MORNING')) {
          activeSpanningEvent = null;
          spanningEventEndTime = null;
        }
      }

      const periodNum = parseInt(periodText, 10) ||
        (currentSession === 'morning'
          ? morningItems.filter(i => i.period !== 'recess').length + 1
          : afternoonItems.filter(i => i.period !== 'recess').length + 1);

      const cleaned = cleanSubjectName(cellValue);
      const subType = cleaned.type || detectSubjectType(cleaned.vi + ' ' + cleaned.note);

      const item: ScheduleItem = {
        period: periodNum,
        time: `${startTime} - ${endTime}`,
        startTime,
        endTime,
        subjectVi: cleaned.vi,
        subjectEn: cleaned.en,
        teacher: cleaned.teacher,
        type: subType,
        room: cleaned.room || matchedClass.room || room || '504',
        note: cleaned.note,
        ...(cleaned.eventTime ? { eventTime: cleaned.eventTime } : {}),
        ...(cleaned.eventTheme ? { eventTheme: cleaned.eventTheme } : {})
      };

      const coveredBySpan = Boolean(activeSpanningEvent && spanningEventEndTime && endTime < spanningEventEndTime);

      if (currentSession === 'morning') {
        morningItems.push(item);
        if (periodNum === 2 && section.dayConfig.key !== 'sat' && section.dayConfig.key !== 'sun' && !wholeSessionEvent && !coveredBySpan) {
          morningItems.push({
            period: 'recess',
            time: `${endTime} - 09:30`,
            startTime: endTime,
            endTime: '09:30',
            subjectVi: 'Ra chơi sáng',
            subjectEn: 'Morning Recess',
            teacher: '',
            type: 'break',
            room: '',
            note: '15 phút giải lao'
          });
        }
      } else {
        afternoonItems.push(item);
        if (periodNum === 2 && !wholeSessionEvent && !coveredBySpan) {
          afternoonItems.push({
            period: 'recess',
            time: `${endTime} - 15:20`,
            startTime: endTime,
            endTime: '15:20',
            subjectVi: 'Ra chơi chiều',
            subjectEn: 'Afternoon Recess',
            teacher: '',
            type: 'break',
            room: '',
            note: '15 phút giải lao'
          });
        }
      }
    }

    weekSchedule.push({
      dayKey: section.dayConfig.key,
      dayNameVi: section.dayConfig.nameVi,
      dayNameEn: section.dayConfig.nameEn,
      date: section.dateStr || '',
      morning: morningItems,
      lunch: {
        time: '11:30 - 13:30',
        startTime: '11:30',
        endTime: '13:30',
        titleVi: 'Nghỉ trưa & Dùng bữa',
        titleEn: 'Lunch Break & Rest'
      },
      afternoon: afternoonItems
    });
  }

  return {
    classId: matchedClass.id,
    grade: matchedClass.id,
    gradeTitleVi: matchedClass.nameVi,
    gradeTitleEn: matchedClass.nameEn,
    room: room || matchedClass.room || '504',
    homeroomTeacher: {
      name: hrTeacherName,
      titleVi: 'Giáo viên Chủ nhiệm',
      titleEn: 'Homeroom Teacher',
      subject: 'GVQN'
    },
    weekSchedule: weekSchedule.length > 0 ? weekSchedule : FALLBACK_DATA.weekSchedule,
    teachers: FALLBACK_DATA.teachers
  };
}

/**
 * Main Fetcher for any specified Week Tab and Class
 */
export async function fetchLiveSchedule(
  gid?: string, 
  targetClassId: string = '11-tn',
  sheetId: string = DEFAULT_CONFIG.sheetId
): Promise<ScheduleData> {
  let activeGid = gid;
  if (!activeGid) {
    const latest = await getLatestSheetTab(sheetId);
    activeGid = latest?.gid;
  }
  if (!activeGid) {
    const allTabs = await getAllSheetTabs(sheetId);
    activeGid = allTabs[allTabs.length - 1]?.gid || '245759597';
  }

  const cacheKey = `${activeGid}-${targetClassId}`;
  if (scheduleCache.has(cacheKey)) {
    return scheduleCache.get(cacheKey)! as ScheduleData;
  }
  if (inFlightSchedules.has(cacheKey)) {
    return inFlightSchedules.get(cacheKey)! as Promise<ScheduleData>;
  }

  const fetchPromise = (async () => {
    try {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${activeGid}`;
      const res = await fetch(csvUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Failed to fetch CSV: ${res.statusText}`);

      const csvText = await res.text();
      const parsed = parseSheetCSV(csvText, targetClassId);
      scheduleCache.set(cacheKey, parsed);
      return parsed;
    } finally {
      inFlightSchedules.delete(cacheKey);
    }
  })();

  inFlightSchedules.set(cacheKey, fetchPromise);
  return fetchPromise;
}

/**
 * Normalizes room identifiers for flexible comparison (ignoring diacritics, prefixes, symbols)
 */
export function normalizeRoomId(roomId: string): string {
  return (roomId || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/^phòng\s*/i, '')
    .replace(/^room\s*/i, '')
    .replace(/^p\.?\s*/i, '')
    .replace(/[^a-z0-9]/g, '');
}

/**
 * Parses raw CSV content dynamically for any specified Room
 */
export function parseSheetCSVForRoom(csvText: string, targetRoomId: string = '504'): ScheduleData | null {
  const normTarget = normalizeRoomId(targetRoomId);
  const rows = parseCSVTokens(csvText);
  const availableRooms = getAvailableRoomsFromCSV(rows);

  const isRoomMatch = (candidateId: string) => {
    const norm = normalizeRoomId(candidateId);
    if (!norm || !normTarget) return false;
    if (norm === normTarget) return true;
    // Psychology room aliases
    if ((normTarget === 'tamly' || normTarget === 'tl') && norm.includes('tamly')) return true;
    if ((norm === 'tamly' || norm === 'tl') && normTarget.includes('tamly')) return true;
    return (normTarget.length >= 3 && norm.includes(normTarget)) || (norm.length >= 3 && normTarget.includes(norm));
  };

  const matchedRoom = availableRooms.find(r => isRoomMatch(r.id))
    || INITIAL_ROOMS.find(r => isRoomMatch(r.id));

  // Strict check: if room is not found, return null
  if (!matchedRoom) {
    return null;
  }

  const availableClasses = getAvailableClassesFromCSV(rows);
  const matchedClass = availableClasses.find(c => {
    if (!c.room) return false;
    const cNorm = normalizeRoomId(c.room);
    const mNorm = normalizeRoomId(matchedRoom.id);
    return cNorm === mNorm || (cNorm.length >= 3 && mNorm.includes(cNorm)) || (mNorm.length >= 3 && cNorm.includes(mNorm));
  }) || availableClasses[0];

  // Base schedule for the primary class in this room
  const baseSchedule = parseSheetCSV(csvText, matchedClass ? matchedClass.id : '11-tn');

  // Enhance items with room (preserving explicit exam/festival venues like Thư viện / Hội trường) and class tags
  const enhancedWeekSchedule = baseSchedule.weekSchedule.map(day => ({
    ...day,
    morning: day.morning.map(item => ({
      ...item,
      room: (item.type === 'exam' || item.type === 'festival') && item.room ? item.room : matchedRoom.id,
      classNameVi: matchedClass ? matchedClass.nameVi : matchedRoom.defaultClassVi,
      classNameEn: matchedClass ? matchedClass.nameEn : matchedRoom.defaultClassEn
    })),
    afternoon: day.afternoon.map(item => ({
      ...item,
      room: (item.type === 'exam' || item.type === 'festival') && item.room ? item.room : matchedRoom.id,
      classNameVi: matchedClass ? matchedClass.nameVi : matchedRoom.defaultClassVi,
      classNameEn: matchedClass ? matchedClass.nameEn : matchedRoom.defaultClassEn
    }))
  }));

  return {
    ...baseSchedule,
    roomId: matchedRoom.id,
    room: matchedRoom.id,
    roomNameVi: matchedRoom.nameVi,
    roomNameEn: matchedRoom.nameEn,
    floorVi: matchedRoom.floorVi,
    floorEn: matchedRoom.floorEn,
    gradeTitleVi: matchedRoom.defaultClassVi,
    gradeTitleEn: matchedRoom.defaultClassEn,
    homeroomTeacher: {
      name: matchedRoom.homeroomTeacher,
      titleVi: 'Giáo viên Phụ trách',
      titleEn: 'Room Overseer / Homeroom',
      subject: 'Phòng học'
    },
    weekSchedule: enhancedWeekSchedule
  };
}

/**
 * Fetcher for any specified Week Tab and Room
 */
export async function fetchLiveRoomSchedule(
  gid?: string, 
  targetRoomId: string = '504',
  sheetId: string = DEFAULT_CONFIG.sheetId
): Promise<ScheduleData | null> {
  const normTarget = normalizeRoomId(targetRoomId);
  let activeGid = gid;
  if (!activeGid) {
    const latest = await getLatestSheetTab(sheetId);
    activeGid = latest?.gid;
  }
  if (!activeGid) {
    const allTabs = await getAllSheetTabs(sheetId);
    activeGid = allTabs[allTabs.length - 1]?.gid || '245759597';
  }

  const cacheKey = `room-${activeGid}-${normTarget}`;
  if (scheduleCache.has(cacheKey)) {
    const cached = scheduleCache.get(cacheKey);
    if (cached) return cached;
  }
  if (inFlightSchedules.has(cacheKey)) {
    return inFlightSchedules.get(cacheKey)!;
  }

  const fetchPromise = (async () => {
    try {
      const csvUrl = `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=${activeGid}`;
      const res = await fetch(csvUrl, { cache: 'no-store' });
      if (!res.ok) throw new Error(`Failed to fetch CSV: ${res.statusText}`);

      const csvText = await res.text();
      const parsed = parseSheetCSVForRoom(csvText, targetRoomId);
      if (parsed) {
        scheduleCache.set(cacheKey, parsed);
        return parsed;
      }
      const fallback = getFallbackRoomSchedule(targetRoomId) || getFallbackRoomSchedule(normTarget);
      if (fallback) {
        scheduleCache.set(cacheKey, fallback);
        return fallback;
      }
      return null;
    } catch (e) {
      console.warn(`Falling back to static schedule for room ${targetRoomId}:`, e);
      return getFallbackRoomSchedule(targetRoomId) || getFallbackRoomSchedule(normTarget);
    } finally {
      inFlightSchedules.delete(cacheKey);
    }
  })();

  inFlightSchedules.set(cacheKey, fetchPromise);
  return fetchPromise;
}
