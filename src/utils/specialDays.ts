import { SpecialDayTheme } from '../types/schedule';

export interface ParsedSpecialCell {
  vi: string;
  en: string;
  teacher: string;
  note: string;
  type: 'holiday' | 'festival' | 'exam';
  room?: string;
  eventTime?: string;
  eventTheme?: SpecialDayTheme;
}

export interface SpecialDayVisual {
  /** Solid matte paper surface (no rainbow gradient wash) */
  surfaceBg: string;
  /** Subtle hairline border matching the theme ink */
  borderColor: string;
  /** Primary deep high-contrast ink (>= 6.9:1 on surfaceBg) */
  inkColor: string;
  /** Readable muted body copy ink (>= 5.5:1 on surfaceBg) */
  mutedColor: string;
  /** Secondary hairline / divider tint inside the card */
  ruleColor: string;
  /** Subtle solid tint for the date stub / button hover */
  stubBg: string;
  /** Crisp button fill / border accent */
  accentBg: string;
  /** Text color on accentBg */
  accentFg: string;
  /** Confetti palette triggered only on explicit user click */
  confettiColors: string[];
  /** Custom geometric line-art watermark motif key */
  motif: 'christmas' | 'tet' | 'midautumn' | 'halloween' | 'national' | 'newyear' | 'celebration' | 'generic';
  /** Optional static editorial WebP illustration path and intrinsic size */
  illustrationSrc?: string;
  illustrationWidth?: number;
  illustrationHeight?: number;
  /** Legacy Tailwind utility fallbacks kept minimal for matrix cells */
  containerClass: string;
  iconBoxClass: string;
  badgeClass: string;
  titleClass: string;
  subtitleClass: string;
  iconName: 'pine' | 'gift' | 'fireworks' | 'lantern' | 'sparkles' | 'flag' | 'party' | 'calendar';
}

export const SUBJECT_NAME_MAP: Record<string, { vi: string; en: string }> = {
  'TOÁN': { vi: 'Toán Học', en: 'Mathematics' },
  'VĂN': { vi: 'Ngữ Văn', en: 'Literature' },
  'NGỮ VĂN': { vi: 'Ngữ Văn', en: 'Literature' },
  'ANH': { vi: 'Tiếng Anh', en: 'English' },
  'TIẾNG ANH': { vi: 'Tiếng Anh', en: 'English' },
  'ENG': { vi: 'Tiếng Anh', en: 'English' },
  'ENGLISH': { vi: 'Tiếng Anh', en: 'English' },
  'LÝ': { vi: 'Vật Lý', en: 'Physics' },
  'VẬT LÝ': { vi: 'Vật Lý', en: 'Physics' },
  'HÓA': { vi: 'Hóa Học', en: 'Chemistry' },
  'HÓA HỌC': { vi: 'Hóa Học', en: 'Chemistry' },
  'SINH': { vi: 'Sinh Học', en: 'Biology' },
  'SINH HỌC': { vi: 'Sinh Học', en: 'Biology' },
  'TIN': { vi: 'Tin Học', en: 'Computer Science' },
  'TIN HỌC': { vi: 'Tin Học', en: 'Computer Science' },
  'GDTC': { vi: 'Giáo Dục Thể Chất', en: 'Physical Education' },
  'GDQP': { vi: 'Giáo Dục Quốc Phòng', en: 'National Defense Education' },
  'SHL': { vi: 'Sinh Hoạt Lớp', en: 'Homeroom Period' },
  'KHTN': { vi: 'Khoa Học Tự Nhiên', en: 'Natural Science' },
  'KHTN (LÝ)': { vi: 'KHTN (Vật Lý)', en: 'Natural Science (Physics)' },
  'KHTN (HÓA)': { vi: 'KHTN (Hóa Học)', en: 'Natural Science (Chemistry)' },
  'KHTN (SINH)': { vi: 'KHTN (Sinh Học)', en: 'Natural Science (Biology)' },
  'NT (NHẠC)': { vi: 'Nghệ Thuật (Âm Nhạc)', en: 'Art & Music' },
  'NT (MĨ THUẬT)': { vi: 'Nghệ Thuật (Mĩ Thuật)', en: 'Fine Arts' },
  'MĨ THUẬT': { vi: 'Mĩ Thuật', en: 'Fine Arts' },
  'NHẠC': { vi: 'Âm Nhạc', en: 'Music' },
  'GDKTPL': { vi: 'Kinh Tế & Pháp Luật', en: 'Economic & Legal Education' },
  'CĐ TIN': { vi: 'Chuyên Đề Tin Học', en: 'Applied Computer Science' },
  'CĐ LÝ': { vi: 'Chuyên Đề Vật Lý', en: 'Advanced Physics' },
  'CĐ HÓA': { vi: 'Chuyên Đề Hóa Học', en: 'Advanced Chemistry' },
  'CĐ VĂN': { vi: 'Chuyên Đề Ngữ Văn', en: 'Advanced Literature' },
  'CĐ TOÁN': { vi: 'Chuyên Đề Toán', en: 'Advanced Mathematics' },
  'LSĐL': { vi: 'Lịch Sử & Địa Lý', en: 'History & Geography' },
  'LSĐL (ĐỊA)': { vi: 'Lịch Sử & Địa Lý (Địa)', en: 'History & Geography (Geo)' },
  'LSĐL (SỬ)': { vi: 'Lịch Sử & Địa Lý (Sử)', en: 'History & Geography (Hist)' },
  'GDĐP': { vi: 'Giáo Dục Địa Phương', en: 'Local Education' },
  'GDCD': { vi: 'Giáo Dục Công Dân', en: 'Civic Education' },
  'HĐTN': { vi: 'Hoạt Động Trải Nghiệm', en: 'Experiential Activity' },
  'CN': { vi: 'Công Nghệ', en: 'Technology' },
  'SỬ': { vi: 'Lịch Sử', en: 'History' },
  'LỊCH SỬ': { vi: 'Lịch Sử', en: 'History' },
  'ĐỊA': { vi: 'Địa Lý', en: 'Geography' },
  'ĐỊA LÝ': { vi: 'Địa Lý', en: 'Geography' },
  'MATH': { vi: 'Toán Tiếng Anh (Math)', en: 'English Mathematics' },
  'SCIENCE': { vi: 'Khoa Học Tiếng Anh (Science)', en: 'English Science' }
};

interface SpecialCatalogEntry {
  pattern: RegExp;
  vi: string | ((firstLine: string, norm: string) => string);
  en: string;
  theme: SpecialDayTheme;
}

/**
 * Complete catalog of Vietnamese public holidays, breaks, and days off.
 * Ordered from most specific (combined / named) to more general.
 */
const HOLIDAY_CATALOG: SpecialCatalogEntry[] = [
  // Combined Reunification + International Labor Day (30/4 - 1/5)
  {
    pattern: /(?:giai phong|thong nhat|30\/0?4|reunification).*(?:lao dong|\b0?1\/0?5\b|labor day|labour day)|(?:lao dong|\b0?1\/0?5\b|labor day|labour day).*(?:giai phong|thong nhat|30\/0?4|reunification)/,
    vi: 'Nghỉ Lễ 30/4 – 1/5',
    en: 'Reunification & Labor Day Holiday',
    theme: 'national'
  },
  // Christmas / Winter Holiday
  {
    pattern: /giang sinh|noel|christmas|xmas|christmas eve/,
    vi: 'Nghỉ Lễ Giáng Sinh',
    en: 'Christmas Holiday',
    theme: 'christmas'
  },
  // New Year's Day (Solar) — check before generic Tết
  {
    pattern: /tet duong lich|tet tay|duong lich|new year'?s?\s*day|\b0?1\/0?1\b/,
    vi: 'Nghỉ Tết Dương Lịch',
    en: "New Year's Day Holiday",
    theme: 'newyear'
  },
  // Lunar New Year (Tết Nguyên Đán)
  {
    pattern: /tet nguyen dan|tet am lich|tet am|tet co truyen|nghi tet|mung\s*[1-9]\s*tet|giao thua|tat nien|lunar new year|\btet\b/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Nghỉ Tết Nguyên Đán',
    en: 'Lunar New Year Holiday (Tết)',
    theme: 'tet'
  },
  // Vietnam National Day (2/9)
  {
    pattern: /quoc khanh|national day|\b0?2\/0?9\b/,
    vi: 'Nghỉ Lễ Quốc Khánh 2/9',
    en: 'Vietnam National Day Holiday',
    theme: 'national'
  },
  // Hung Kings' Commemoration Day (10/3 Lunar)
  {
    pattern: /gio to|hung vuong|10\/0?3\s*(?:al|am lich|am)?/,
    vi: 'Nghỉ Lễ Giỗ Tổ Hùng Vương',
    en: "Hung Kings' Commemoration Day",
    theme: 'national'
  },
  // Reunification Day (30/4)
  {
    pattern: /giai phong|thong nhat|30\/0?4|reunification/,
    vi: 'Nghỉ Lễ Giải Phóng 30/4',
    en: 'Reunification Day Holiday',
    theme: 'national'
  },
  // International Labor Day (1/5)
  {
    pattern: /quoc te lao dong|lao dong|\b0?1\/0?5\b|labor day|labour day|may day/,
    vi: 'Nghỉ Lễ Quốc Tế Lao Động 1/5',
    en: 'International Labor Day',
    theme: 'national'
  },
  // Vietnamese Teachers' Day (20/11) if given as a day off
  {
    pattern: /nha giao|20\/11|teacher'?s?\s*day/,
    vi: 'Nghỉ Lễ Nhà Giáo Việt Nam 20/11',
    en: "Vietnamese Teachers' Day (Off)",
    theme: 'celebration'
  },
  // Easter Break
  {
    pattern: /phuc sinh|easter/,
    vi: 'Nghỉ Lễ Phục Sinh',
    en: 'Easter Holiday',
    theme: 'celebration'
  },
  // Thanksgiving Break
  {
    pattern: /ta on|thanksgiving/,
    vi: 'Nghỉ Lễ Tạ Ơn',
    en: 'Thanksgiving Holiday',
    theme: 'celebration'
  },
  // Vietnam Culture Day / Heritage Day (if marked as holiday)
  {
    pattern: /van hoa viet nam|ngay van hoa|culture day/,
    vi: 'Nghỉ Ngày Văn Hóa Việt Nam',
    en: 'Vietnam Culture Day Holiday',
    theme: 'national'
  },
  // Seasonal & Academic Breaks
  {
    pattern: /nghi he|summer break|summer holiday/,
    vi: 'Nghỉ Hè',
    en: 'Summer Break',
    theme: 'generic'
  },
  {
    pattern: /nghi dong|winter break|winter holiday/,
    vi: 'Nghỉ Đông',
    en: 'Winter Break',
    theme: 'christmas'
  },
  {
    pattern: /nghi xuan|spring break|spring holiday/,
    vi: 'Nghỉ Xuân',
    en: 'Spring Break',
    theme: 'tet'
  },
  {
    pattern: /nghi thu|autumn break|fall break/,
    vi: 'Nghỉ Thu',
    en: 'Autumn Break',
    theme: 'midautumn'
  },
  {
    pattern: /nghi giua ky|mid[-\s]?semester break|mid[-\s]?term break|half[-\s]?term/,
    vi: 'Nghỉ Giữa Kỳ',
    en: 'Mid-Term Break',
    theme: 'generic'
  },
  {
    pattern: /nghi cuoi ky|end[-\s]?of[-\s]?term break|semester break/,
    vi: 'Nghỉ Cuối Học Kỳ',
    en: 'Semester Break',
    theme: 'generic'
  },
  {
    pattern: /nghi bu|compensatory|make[-\s]?up day off/,
    vi: 'Ngày Nghỉ Bù',
    en: 'Compensatory Day Off',
    theme: 'generic'
  },
  {
    pattern: /nghi chuyen mon|nghi giao vien|teacher planning|in[-\s]?service|pd day/,
    vi: 'Ngày Bồi Dưỡng Giáo Viên (Nghỉ Học)',
    en: 'Staff Development Day (No School)',
    theme: 'generic'
  },
  {
    pattern: /nghi bao|thoi tiet|storm|typhoon|weather/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Nghỉ Học Do Thời Tiết',
    en: 'Weather Closure (No School)',
    theme: 'generic'
  }
];

/**
 * Complete catalog of Vietnamese cultural festivals, observances, and international school celebrations.
 */
const FESTIVAL_CATALOG: SpecialCatalogEntry[] = [
  // Christmas
  {
    pattern: /hoat dong giang sinh|christmas activit/,
    vi: 'Hoạt Động Giáng Sinh',
    en: 'Christmas Activity',
    theme: 'christmas'
  },
  {
    pattern: /le hoi giang sinh|christmas festival|xmas festival|christmas party|tiec giang sinh/,
    vi: 'Lễ Hội Giáng Sinh',
    en: 'Christmas Festival',
    theme: 'christmas'
  },
  {
    pattern: /giang sinh|noel|christmas|xmas/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Lễ Giáng Sinh',
    en: 'Christmas Celebration',
    theme: 'christmas'
  },
  // Lunar New Year / Tết / Spring Fair
  {
    pattern: /hoi xuan|spring fair|spring festival|tet fair|cho tet|hoi cho tet|hoi cho xuan/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Hội Xuân',
    en: 'Spring Festival (Hội Xuân)',
    theme: 'tet'
  },
  {
    pattern: /tat nien|year[-\s]?end party|year[-\s]?end celebration/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Tiệc Tất Niên',
    en: 'Year-End Celebration',
    theme: 'tet'
  },
  {
    pattern: /ong cong ong tao|kitchen gods|23\/12\s*(?:al|am)/,
    vi: 'Tết Ông Công Ông Táo',
    en: 'Kitchen Gods Day',
    theme: 'tet'
  },
  {
    pattern: /nguyen tieu|ram thang gieng|lantern festival/,
    vi: 'Tết Nguyên Tiêu (Rằm Tháng Giêng)',
    en: 'Lantern Festival',
    theme: 'midautumn'
  },
  {
    pattern: /han thuc|banh troi|cold food festival/,
    vi: 'Tết Hàn Thực',
    en: 'Cold Food Festival (Tết Hàn Thực)',
    theme: 'celebration'
  },
  {
    pattern: /doan ngo|giet sau bo|0?5\/0?5\s*(?:al|am)|dragon boat/,
    vi: 'Tết Đoan Ngọ',
    en: 'Mid-Year Festival (Tết Đoan Ngọ)',
    theme: 'tet'
  },
  {
    pattern: /\btet\b|mung xuan|du xuan|lunar new year/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Hoạt Động Đón Tết',
    en: 'Lunar New Year Celebration',
    theme: 'tet'
  },
  // Mid-Autumn / Vu Lan / Vesak
  {
    pattern: /trung thu|ram thang tam|mid[-\s]?autumn|mooncake|moon festival/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Lễ Hội Trung Thu',
    en: 'Mid-Autumn Festival',
    theme: 'midautumn'
  },
  {
    pattern: /vu lan|ram thang bay|15\/0?7\s*(?:al|am)/,
    vi: 'Lễ Vu Lan',
    en: 'Vu Lan Festival',
    theme: 'midautumn'
  },
  {
    pattern: /phat dan|vesak|buddha'?s?\s*birthday/,
    vi: 'Đại Lễ Phật Đản',
    en: "Vesak (Buddha's Birthday)",
    theme: 'midautumn'
  },
  // National & Commemorative Vietnamese Days
  {
    pattern: /quoc khanh|national day|\b0?2\/0?9\b/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Lễ Kỷ Niệm Quốc Khánh 2/9',
    en: 'Vietnam National Day',
    theme: 'national'
  },
  {
    pattern: /gio to|hung vuong/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Giỗ Tổ Hùng Vương',
    en: "Hung Kings' Commemoration Day",
    theme: 'national'
  },
  {
    pattern: /giai phong|thong nhat|30\/0?4|reunification/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Kỷ Niệm Giải Phóng Miền Nam 30/4',
    en: 'Reunification Day (30/4)',
    theme: 'national'
  },
  {
    pattern: /quoc te lao dong|\b0?1\/0?5\b|labor day|labour day/,
    vi: 'Ngày Quốc Tế Lao Động 1/5',
    en: 'International Labor Day',
    theme: 'national'
  },
  {
    pattern: /cach mang thang tam|19\/0?8|august revolution/,
    vi: 'Kỷ Niệm Cách Mạng Tháng Tám 19/8',
    en: 'August Revolution Day',
    theme: 'national'
  },
  {
    pattern: /thuong binh liet si|27\/0?7|war invalids/,
    vi: 'Ngày Thương Binh – Liệt Sĩ 27/7',
    en: 'War Invalids & Martyrs Day',
    theme: 'national'
  },
  {
    pattern: /qdnd|quan doi nhan dan|22\/12|army day/,
    vi: 'Ngày Thành Lập QĐND Việt Nam 22/12',
    en: "Vietnam People's Army Day",
    theme: 'national'
  },
  // Appreciation & Community Days in Vietnam
  {
    pattern: /nha giao|20\/11|teacher'?s?\s*day/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Ngày Nhà Giáo Việt Nam 20/11',
    en: "Vietnamese Teachers' Day (20/11)",
    theme: 'celebration'
  },
  {
    pattern: /phu nu viet nam|20\/10/,
    vi: 'Ngày Phụ Nữ Việt Nam 20/10',
    en: "Vietnamese Women's Day (20/10)",
    theme: 'celebration'
  },
  {
    pattern: /quoc te phu nu|0?8\/0?3|international women|women'?s?\s*day/,
    vi: 'Ngày Quốc Tế Phụ Nữ 8/3',
    en: "International Women's Day (8/3)",
    theme: 'celebration'
  },
  {
    pattern: /thieu nhi|0?1\/0?6|children'?s?\s*day/,
    vi: 'Ngày Quốc Tế Thiếu Nhi 1/6',
    en: "International Children's Day (1/6)",
    theme: 'celebration'
  },
  {
    pattern: /thanh lap doan|ngay doan|26\/0?3|youth day/,
    vi: 'Ngày Thành Lập Đoàn 26/3',
    en: 'Youth Union Day (26/3)',
    theme: 'celebration'
  },
  {
    pattern: /gia dinh viet nam|28\/0?6|family day/,
    vi: 'Ngày Gia Đình Việt Nam 28/6',
    en: 'Vietnamese Family Day',
    theme: 'celebration'
  },
  {
    pattern: /doanh nhan viet nam|13\/10|entrepreneurs'? day/,
    vi: 'Ngày Doanh Nhân Việt Nam 13/10',
    en: "Vietnamese Entrepreneurs' Day",
    theme: 'celebration'
  },
  {
    pattern: /ngay sach|van hoa doc|21\/0?4|book day|world book/,
    vi: 'Ngày Sách & Văn Hóa Đọc',
    en: 'Book & Reading Day',
    theme: 'celebration'
  },
  // International / School Festivals
  {
    pattern: /halloween/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Lễ Hội Halloween',
    en: 'Halloween Festival',
    theme: 'halloween'
  },
  {
    pattern: /valentine|tinh nhan|14\/0?2/,
    vi: 'Lễ Tình Nhân (Valentine)',
    en: "Valentine's Day",
    theme: 'celebration'
  },
  {
    pattern: /phuc sinh|easter/,
    vi: 'Lễ Phục Sinh',
    en: 'Easter Celebration',
    theme: 'celebration'
  },
  {
    pattern: /ta on|thanksgiving/,
    vi: 'Lễ Tạ Ơn',
    en: 'Thanksgiving Celebration',
    theme: 'celebration'
  },
  {
    pattern: /countdown|new year'?s?\s*eve|dem giao thua|31\/12/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Lễ Đón Năm Mới',
    en: "New Year's Eve Celebration",
    theme: 'newyear'
  },
  {
    pattern: /earth day|ngay trai dat|22\/0?4/,
    vi: 'Ngày Trái Đất (Earth Day)',
    en: 'Earth Day',
    theme: 'celebration'
  },
  {
    pattern: /sports day|hoi thao|field day|dai hoi the thao/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Hội Thao Trường',
    en: 'Sports Day',
    theme: 'celebration'
  },
  {
    pattern: /science fair|hoi cho khoa hoc/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Hội Chợ Khoa Học',
    en: 'Science Fair',
    theme: 'celebration'
  },
  {
    pattern: /steam day|stem day|ngay hoi stem|ngay hoi steam/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Ngày Hội STEM / STEAM',
    en: 'STEM / STEAM Day',
    theme: 'celebration'
  },
  {
    pattern: /cultural day|international day|un day|ngay hoi van hoa|ngay quoc te/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Ngày Hội Văn Hóa Quốc Tế',
    en: 'International / Cultural Day',
    theme: 'celebration'
  },
  {
    pattern: /be giang|tong ket|le tot nghiep|graduation|award ceremony/,
    vi: (firstLine) => formatTitleCaseVi(firstLine) || 'Lễ Tổng Kết & Tốt Nghiệp',
    en: 'Closing & Graduation Ceremony',
    theme: 'celebration'
  }
];

const PRESERVE_UPPER_TOKENS = new Set([
  'TIS', 'LMS', 'HKI', 'HKII', 'HK1', 'HK2', 'GKI', 'GKII', 'GK1', 'GK2', 'GK', 'CK',
  'I', 'II', 'III', 'IV', 'V', 'STEM', 'STEAM', 'PE', 'ICT', 'CS', 'TN', 'XH', 'GDKTPL',
  'GDTC', 'GDQP', 'GDCD', 'GDĐP', 'KHTN', 'HĐTN', 'AI', 'UN', 'QĐND', 'AL'
]);

const padTime = (t: string): string => {
  const [h, m] = (t || '0:0').split(':').map(Number);
  return `${String(h || 0).padStart(2, '0')}:${String(m || 0).padStart(2, '0')}`;
};

export function stripDiacritics(input: string): string {
  return (input || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase();
}

export function formatTitleCaseVi(raw: string): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((word) => {
      const bare = word.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
      if (!bare) return word;
      if (PRESERVE_UPPER_TOKENS.has(bare.toUpperCase())) {
        return word.replace(bare, bare.toUpperCase());
      }
      if (/^\d+[/-]\d+$/.test(bare)) return word;
      const lower = word.toLocaleLowerCase('vi');
      return lower.replace(/\p{L}/u, (ch) => ch.toLocaleUpperCase('vi'));
    })
    .join(' ');
}

export function formatWeekLabel(name: string, language: 'vi' | 'en'): string {
  const trimmed = (name || '').trim();
  if (!trimmed) return language === 'en' ? 'Week' : 'Tuần';
  if (language === 'en') {
    const m = trimmed.match(/^tuần\s*(\d+.*)$/i);
    if (m) return `Week ${m[1]}`;
  }
  return trimmed;
}

export function formatTeacherDisplay(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  // Normalize all-caps Vietnamese teacher names from sheet headers (e.g. "Cô TIỀNG" -> "Cô Tiềng")
  if (/^(Cô|Thầy)\s+[A-ZÀ-Ỹ\s]+$/.test(trimmed) && !/[a-zà-ỹ]/.test(trimmed.replace(/^(Cô|Thầy)\s+/, ''))) {
    return formatTitleCaseVi(trimmed);
  }
  return trimmed;
}

export function extractTimeRange(text: string): string | undefined {
  const normalized = (text || '').replace(/[\u2010-\u2015\u2212]/g, '-');
  const m = normalized.match(/(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})/);
  if (!m) return undefined;
  return `${padTime(m[1])} - ${padTime(m[2])}`;
}

export function localizeVenue(room: string, language: 'vi' | 'en'): string {
  const clean = (room || '').trim();
  if (!clean || language === 'vi') return clean;
  const norm = stripDiacritics(clean);
  if (norm === 'thu vien') return 'Library';
  if (norm === 'hoi truong') return 'Auditorium';
  if (norm === 'san truong') return 'School Yard';
  if (norm.includes('tam ly')) return 'Psychology Room';
  if (norm === 'phong thi nghiem') return 'Science Lab';
  return clean;
}

export function formatRoomBadge(room?: string, language: 'vi' | 'en' = 'vi'): string {
  if (!room) return '';
  const clean = room.trim();
  if (!clean) return '';
  if (language === 'en') {
    const localized = localizeVenue(clean, 'en');
    if (localized !== clean) return localized;
  }
  if (/^(phòng|room|p\.)/i.test(clean)) return clean;
  if (/^r\s*\d+[a-z]?$/i.test(clean)) {
    return `P.${clean.replace(/^r\s*/i, '')}`;
  }
  if (/^\d+[a-z]?$/i.test(clean)) {
    return `P.${clean}`;
  }
  return clean;
}

export function formatRoomLocation(room?: string): string {
  const clean = (room || '').trim();
  if (!clean) return 'TIS';
  if (/^(phòng|room|p\.)/i.test(clean)) return clean;
  if (/^r\s*\d+[a-z]?$/i.test(clean)) return `Phòng ${clean.replace(/^r\s*/i, '')}`;
  if (/^\d+[a-z]?$/i.test(clean)) return `Phòng ${clean}`;
  return clean;
}

export function detectSpecialDayTheme(text: string): SpecialDayTheme {
  const norm = stripDiacritics(text);
  if (/giang sinh|noel|christmas|xmas|nghi dong|winter break|winter camp/.test(norm)) return 'christmas';
  if (/trung thu|mid[-\s]?autumn|vu lan|phat dan|vesak|nguyen tieu|ram thang|lantern/.test(norm)) return 'midautumn';
  if (/halloween/.test(norm)) return 'halloween';
  if (/(?:\btet\b|lunar new year|hoi xuan|cho tet|spring fair|spring break|nghi xuan|mung xuan|tat nien|ong cong ong tao|doan ngo)/.test(norm) && !/duong lich|tet tay/.test(norm)) {
    return 'tet';
  }
  if (/tet duong lich|tet tay|new year|countdown|giao thua|31\/12|\b0?1\/0?1\b/.test(norm)) return 'newyear';
  if (/quoc khanh|national day|\b0?2\/0?9\b|gio to|hung vuong|giai phong|thong nhat|30\/0?4|lao dong|\b0?1\/0?5\b|reunification|labor day|labour day|cach mang thang tam|19\/0?8|thuong binh|27\/0?7|qdnd|22\/12|van hoa viet nam/.test(norm)) {
    return 'national';
  }
  if (/nha giao|20\/11|phu nu|0?8\/0?3|20\/10|thieu nhi|0?1\/0?6|thanh lap doan|26\/0?3|gia dinh|28\/0?6|doanh nhan|13\/10|ngay sach|21\/0?4|valentine|14\/0?2|phuc sinh|easter|ta on|thanksgiving|earth day|le hoi|festival|ngay hoi|carnival|gala|prom|talent|sports day|hoi thao|van nghe|ky niem|hoat dong|fair|camp|be giang|tong ket|tot nghiep|graduation|celebrat/.test(norm)) {
    return 'celebration';
  }
  return 'generic';
}

export function isHolidayText(raw: string): boolean {
  const norm = stripDiacritics(raw);
  return /(?:^|\s)(?:nghi le|nghi tet|nghi ngay|nghi he|nghi dong|nghi xuan|nghi thu|nghi giua ky|nghi cuoi ky|nghi bu|nghi hoc|nghi chuyen mon|nghi giao vien|nghi bao|ngay nghi|mung\s*[1-9]\s*tet|school holiday|public holiday|national holiday|day off|no school|holiday|mid[-\s]?term break|mid[-\s]?semester break|half[-\s]?term|winter break|summer break|spring break|autumn break|fall break|semester break|pd day|in[-\s]?service)(?:\b|$)/.test(norm)
    || /^(?:nghi\s+(?:van hoa|quoc khanh|gio to|giai phong|lao dong|giang sinh|noel|christmas|phuc sinh|ta on|nha giao))(?:\b|$)/.test(norm);
}

export function isExamText(raw: string): boolean {
  const firstLine = (raw || '').split('\n').map(l => l.trim()).filter(Boolean)[0] || '';
  const norm = stripDiacritics(firstLine);
  return /^(?:kiem\s*tra|kt\s+(?:hk|gk|ck|\d|15|45|mon)|bai\s*thi|bai\s*kiem\s*tra|thi\s+(?:hk|gk|ck|cuoi|giua|thu|hoc\s*ky|tot\s*nghiep)|exam\b|midterm\b|final\s*exam|semester\s*exam|test\b|quiz\b|danh\s*gia\s*(?:giua|cuoi|dinh\s*ky))/.test(norm)
    || /\b(?:kiem tra hki|kiem tra hkii|kiem tra gk|kiem tra ck|thi hki|thi hkii|midterm exam|final exam)\b/.test(norm);
}

export function isFestivalText(raw: string): boolean {
  if (!raw || isHolidayText(raw) || isExamText(raw)) return false;
  const norm = stripDiacritics(raw);
  if (/(?:good morning|khai giang|rehearsal|da ngoai|field trip|hdtn)/.test(norm)) return false;
  if (/hoat dong\s*(?:trai nghiem|huong nghiep)/.test(norm)) return false;
  return /\b(?:giang sinh|noel|christmas|xmas|trung thu|mid[-\s]?autumn|ram thang tam|ram thang gieng|ram thang bay|nguyen tieu|vu lan|han thuc|doan ngo|phat dan|vesak|ong cong ong tao|tat nien|halloween|valentine|easter|phuc sinh|thanksgiving|ta on|earth day|countdown|new year'?s?\s*eve|le hoi|festival|ngay hoi|hoi xuan|hoi cho|spring fair|tet fair|cho tet|carnival|gala|prom|talent show|sports day|field day|hoi thao|van nghe|nha giao|20\/11|0?8\/0?3|20\/10|0?1\/0?6|26\/0?3|28\/0?6|13\/10|21\/0?4|22\/0?4|14\/0?2|19\/0?8|27\/0?7|22\/12|31\/12|quoc khanh|national day|gio to|hung vuong|giai phong|thong nhat|30\/0?4|ky niem|cultural day|international day|un day|book day|science fair|steam day|stem day|career day|summer camp|winter camp|be giang|tong ket|tot nghiep|graduation|award ceremony|tet)\b/.test(norm)
    || /^hoat dong\b/.test(norm);
}

export function isWholeSchoolOrMergedEventText(raw: string): boolean {
  if (!raw) return false;
  if (isHolidayText(raw) || isFestivalText(raw) || isExamText(raw)) return true;
  const u = raw.toUpperCase();
  return u.includes('NGHỈ LỄ')
    || u.includes('KHAI GIẢNG')
    || u.includes('REHEARSAL')
    || u.includes('GOOD MORNING')
    || u.includes('DÃ NGOẠI')
    || u.includes('FIELD TRIP')
    || u.includes('HỘI ĐỒNG');
}

export function isSessionPropagatableEventText(raw: string): boolean {
  if (!raw) return false;
  if (isHolidayText(raw) || isFestivalText(raw)) return true;
  const norm = stripDiacritics(raw);
  return /da ngoai|field trip|khai giang|be giang|tong ket|le tot nghiep/.test(norm);
}

export function parseHolidayCell(raw: string): ParsedSpecialCell | null {
  const lines = (raw || '').split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || '';
  if (!firstLine || !isHolidayText(firstLine)) return null;

  const norm = stripDiacritics(lines.join(' '));
  const note = lines.join(' • ');
  const eventTime = extractTimeRange(lines.join(' '));

  for (const entry of HOLIDAY_CATALOG) {
    if (entry.pattern.test(norm)) {
      const vi = typeof entry.vi === 'function' ? entry.vi(firstLine, norm) : entry.vi;
      return {
        vi,
        en: entry.en,
        teacher: 'Nghỉ toàn trường',
        note,
        type: 'holiday',
        eventTime,
        eventTheme: entry.theme
      };
    }
  }

  // Generic dynamic holiday — preserve the actual sheet label instead of falling back to 2/9
  const prettyVi = formatTitleCaseVi(firstLine);
  const enStripped = prettyVi.replace(/^(?:Nghỉ Lễ|Nghỉ Học|Ngày Nghỉ|Nghỉ)\s*[:\-–]?\s*/i, '').trim();
  const prettyEn = !enStripped || /^nghỉ(?:\s*lễ)?$/i.test(firstLine.trim())
    ? 'School Holiday'
    : /holiday|day off|no school/i.test(enStripped)
      ? enStripped
      : `${enStripped} (Holiday)`;

  return {
    vi: prettyVi || 'Nghỉ Lễ',
    en: prettyEn,
    teacher: 'Nghỉ toàn trường',
    note,
    type: 'holiday',
    eventTime,
    eventTheme: detectSpecialDayTheme(lines.join(' '))
  };
}

export function parseFestivalCell(raw: string): ParsedSpecialCell | null {
  const lines = (raw || '').split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || '';
  if (!firstLine || !isFestivalText(lines.join(' '))) return null;

  const norm = stripDiacritics(lines.join(' '));
  const eventTime = extractTimeRange(lines.join(' '));
  const extraLines = lines.slice(1).filter(l => !extractTimeRange(l));
  let room: string | undefined;
  for (const l of extraLines) {
    if (/(thư viện|hội trường|sân|phòng|room|hall|auditorium|library|stage|gym|^p\.?\s*\d|^r\s*\d|\d{3,4})/i.test(l)) {
      room = l;
      break;
    }
  }

  let vi = formatTitleCaseVi(firstLine);
  let en = vi;
  let theme = detectSpecialDayTheme(lines.join(' '));

  for (const entry of FESTIVAL_CATALOG) {
    if (entry.pattern.test(norm)) {
      vi = typeof entry.vi === 'function' ? entry.vi(firstLine, norm) : entry.vi;
      en = entry.en;
      theme = entry.theme;
      break;
    }
  }

  const noteParts = [eventTime, ...extraLines.filter(l => l !== room)].filter(Boolean);
  return {
    vi,
    en,
    teacher: 'Toàn Trường',
    note: noteParts.join(' • ') || (eventTime || ''),
    type: 'festival',
    room,
    eventTime,
    eventTheme: theme
  };
}

export function parseExamCell(raw: string): ParsedSpecialCell | null {
  const lines = (raw || '').split('\n').map(l => l.trim()).filter(Boolean);
  const firstLine = lines[0] || '';
  if (!firstLine || !isExamText(firstLine)) return null;

  let eventTime: string | undefined;
  let room: string | undefined;
  let teacher = '';
  const extraNotes: string[] = [];

  for (const line of lines.slice(1)) {
    const timeFound = extractTimeRange(line);
    if (timeFound && !eventTime) {
      eventTime = timeFound;
      continue;
    }
    if (/^(mr|ms|mrs|thầy|cô|gv|giám thị)\b/i.test(line)) {
      teacher = line;
      continue;
    }
    if (!room && /(thư viện|hội trường|phòng|room|hall|library|lab|sân|tầng|auditorium|^p\.?\s*\d|^r\s*\d|\b\d{3,4}[a-z]?\b)/i.test(line)) {
      room = line;
      continue;
    }
    extraNotes.push(line);
  }

  // Split header e.g. "KIỂM TRA HKI-LÝ", "KIỂM TRA HKI - GDKTPL", "EXAM: MATH", "THI HKII TOÁN"
  const parts = firstLine.split(/[-–—:]/).map(p => p.trim()).filter(Boolean);
  const prefixRaw = parts[0] || firstLine;
  const subjectRaw = parts.slice(1).join(' - ').trim();

  const normPrefix = stripDiacritics(prefixRaw);
  let termVi = '';
  let termEn = '';
  if (/\bhk\s*ii\b|\bhk\s*2\b/.test(normPrefix)) {
    termVi = 'HKII';
    termEn = 'Semester 2';
  } else if (/\bhk\s*i\b|\bhk\s*1\b/.test(normPrefix)) {
    termVi = 'HKI';
    termEn = 'Semester 1';
  } else if (/\bgk\s*ii\b|\bgk\s*2\b|giua\s*ky\s*(?:ii|2)/.test(normPrefix)) {
    termVi = 'GKII';
    termEn = 'Midterm 2';
  } else if (/\bgk\s*i\b|\bgk\s*1\b|giua\s*ky\s*(?:i|1)/.test(normPrefix)) {
    termVi = 'GKI';
    termEn = 'Midterm 1';
  } else if (/\bgk\b|giua\s*ky|midterm/.test(normPrefix)) {
    termVi = 'Giữa Kỳ';
    termEn = 'Midterm';
  } else if (/\bck\b|cuoi\s*ky|final/.test(normPrefix)) {
    termVi = 'Cuối Kỳ';
    termEn = 'Final';
  } else if (/15\s*'?|15\s*phut/.test(normPrefix)) {
    termVi = '15 Phút';
    termEn = '15-Min';
  } else if (/45\s*'?|1\s*tiet/.test(normPrefix)) {
    termVi = '1 Tiết';
    termEn = '45-Min';
  }

  let subjectVi = '';
  let subjectEn = '';
  if (subjectRaw) {
    const upperSub = subjectRaw.replace(/\s*\d+$/, '').trim().toUpperCase();
    const mapped = SUBJECT_NAME_MAP[upperSub];
    if (mapped) {
      subjectVi = mapped.vi;
      subjectEn = mapped.en;
    } else {
      subjectVi = formatTitleCaseVi(subjectRaw);
      subjectEn = subjectVi;
    }
  }

  const isQuiz = /\bquiz\b|15\s*'?/i.test(firstLine);
  const labelVi = termVi ? `Kiểm Tra ${termVi}` : isQuiz ? 'Kiểm Tra Nhanh' : 'Kiểm Tra';
  const labelEn = termEn ? `${termEn} Exam` : isQuiz ? 'Quiz' : 'Exam / Test';

  const vi = subjectVi ? `${labelVi} · ${subjectVi}` : labelVi;
  const en = subjectEn ? `${labelEn} · ${subjectEn}` : labelEn;

  const noteParts = [eventTime, room, ...extraNotes].filter(Boolean);

  return {
    vi,
    en,
    teacher: teacher || 'Giám thị',
    note: noteParts.join(' • '),
    type: 'exam',
    room,
    eventTime
  };
}

export function getSpecialDayVisual(theme?: SpecialDayTheme): SpecialDayVisual {
  switch (theme) {
    case 'christmas':
      return {
        surfaceBg: '#f2f5f1',
        borderColor: 'rgba(19, 78, 56, 0.20)',
        inkColor: '#134e38',
        mutedColor: '#3a4a41',
        ruleColor: 'rgba(19, 78, 56, 0.12)',
        stubBg: '#e5ece6',
        accentBg: '#134e38',
        accentFg: '#f7faf8',
        confettiColors: ['#8c2632', '#134e38', '#b88b2e', '#e7f0ea', '#f5eceb'],
        motif: 'christmas',
        illustrationSrc: '/illustrations/christmas.webp',
        illustrationWidth: 800,
        illustrationHeight: 754,
        containerClass: 'bg-[#f2f5f1] border-[#134e38]/20',
        iconBoxClass: 'bg-[#e5ece6] text-[#134e38] border-[#134e38]/20',
        badgeClass: 'bg-[#e5ece6] text-[#134e38] border-[#134e38]/20',
        titleClass: 'text-[#134e38]',
        subtitleClass: 'text-[#3a4a41]',
        iconName: 'pine'
      };
    case 'tet':
      return {
        surfaceBg: '#fbf2f0',
        borderColor: 'rgba(143, 29, 36, 0.20)',
        inkColor: '#8f1d24',
        mutedColor: '#4f3a36',
        ruleColor: 'rgba(143, 29, 36, 0.12)',
        stubBg: '#f4e4e0',
        accentBg: '#8f1d24',
        accentFg: '#fdf9f8',
        confettiColors: ['#a6262e', '#b8821e', '#d9a441', '#f5e6e1', '#fcf6e8'],
        motif: 'tet',
        illustrationSrc: '/illustrations/tet.webp',
        illustrationWidth: 800,
        illustrationHeight: 831,
        containerClass: 'bg-[#fbf2f0] border-[#8f1d24]/20',
        iconBoxClass: 'bg-[#f4e4e0] text-[#8f1d24] border-[#8f1d24]/20',
        badgeClass: 'bg-[#f4e4e0] text-[#8f1d24] border-[#8f1d24]/20',
        titleClass: 'text-[#8f1d24]',
        subtitleClass: 'text-[#4f3a36]',
        iconName: 'fireworks'
      };
    case 'midautumn':
      return {
        surfaceBg: '#f9f4ea',
        borderColor: 'rgba(124, 63, 9, 0.20)',
        inkColor: '#7c3f09',
        mutedColor: '#524030',
        ruleColor: 'rgba(124, 63, 9, 0.12)',
        stubBg: '#f0e5d1',
        accentBg: '#7c3f09',
        accentFg: '#fdfaf4',
        confettiColors: ['#b55d12', '#c88a22', '#7c3f09', '#f2e8d6', '#f9ead8'],
        motif: 'midautumn',
        illustrationSrc: '/illustrations/midautumn.webp',
        illustrationWidth: 800,
        illustrationHeight: 662,
        containerClass: 'bg-[#f9f4ea] border-[#7c3f09]/20',
        iconBoxClass: 'bg-[#f0e5d1] text-[#7c3f09] border-[#7c3f09]/20',
        badgeClass: 'bg-[#f0e5d1] text-[#7c3f09] border-[#7c3f09]/20',
        titleClass: 'text-[#7c3f09]',
        subtitleClass: 'text-[#524030]',
        iconName: 'lantern'
      };
    case 'halloween':
      return {
        surfaceBg: '#f7f1f5',
        borderColor: 'rgba(91, 33, 73, 0.20)',
        inkColor: '#5b2149',
        mutedColor: '#4c3b46',
        ruleColor: 'rgba(91, 33, 73, 0.12)',
        stubBg: '#ece1e9',
        accentBg: '#5b2149',
        accentFg: '#fbf7fa',
        confettiColors: ['#5b2149', '#b85318', '#8a5d96', '#ede3eb', '#fae9de'],
        motif: 'halloween',
        illustrationSrc: '/illustrations/halloween.webp',
        illustrationWidth: 800,
        illustrationHeight: 751,
        containerClass: 'bg-[#f7f1f5] border-[#5b2149]/20',
        iconBoxClass: 'bg-[#ece1e9] text-[#5b2149] border-[#5b2149]/20',
        badgeClass: 'bg-[#ece1e9] text-[#5b2149] border-[#5b2149]/20',
        titleClass: 'text-[#5b2149]',
        subtitleClass: 'text-[#4c3b46]',
        iconName: 'sparkles'
      };
    case 'national':
      return {
        surfaceBg: '#fbf2f0',
        borderColor: 'rgba(143, 37, 25, 0.20)',
        inkColor: '#8f2519',
        mutedColor: '#4f3b35',
        ruleColor: 'rgba(143, 37, 25, 0.12)',
        stubBg: '#f4e3de',
        accentBg: '#8f2519',
        accentFg: '#fcf8f6',
        confettiColors: ['#9f2d20', '#c48a1d', '#d4674a', '#f4e4df', '#faf3e3'],
        motif: 'national',
        illustrationSrc: '/illustrations/national.webp',
        illustrationWidth: 800,
        illustrationHeight: 599,
        containerClass: 'bg-[#fbf2f0] border-[#8f2519]/20',
        iconBoxClass: 'bg-[#f4e3de] text-[#8f2519] border-[#8f2519]/20',
        badgeClass: 'bg-[#f4e3de] text-[#8f2519] border-[#8f2519]/20',
        titleClass: 'text-[#8f2519]',
        subtitleClass: 'text-[#4f3b35]',
        iconName: 'flag'
      };
    case 'newyear':
      return {
        surfaceBg: '#f2f6fa',
        borderColor: 'rgba(30, 65, 99, 0.22)',
        inkColor: '#1e4163',
        mutedColor: '#3a4956',
        ruleColor: 'rgba(30, 65, 99, 0.14)',
        stubBg: '#e4ecf4',
        accentBg: '#1e4163',
        accentFg: '#f7fafd',
        confettiColors: ['#1e4163', '#b88b2e', '#3c7399', '#e4ecf4', '#f8f2e2'],
        motif: 'newyear',
        containerClass: 'bg-[#f2f6fa] border-[#1e4163]/25',
        iconBoxClass: 'bg-[#e4ecf4] text-[#1e4163] border-[#1e4163]/20',
        badgeClass: 'bg-[#e4ecf4] text-[#1e4163] border-[#1e4163]/20',
        titleClass: 'text-[#1e4163]',
        subtitleClass: 'text-[#3a4956]',
        iconName: 'fireworks'
      };
    case 'celebration':
      return {
        surfaceBg: '#fbf2f4',
        borderColor: 'rgba(127, 34, 56, 0.22)',
        inkColor: '#7f2238',
        mutedColor: '#4e393f',
        ruleColor: 'rgba(127, 34, 56, 0.14)',
        stubBg: '#f4e3e7',
        accentBg: '#7f2238',
        accentFg: '#fcf7f8',
        confettiColors: ['#7f2238', '#c48a1d', '#d4674a', '#f4e3e7', '#faf3e3'],
        motif: 'celebration',
        containerClass: 'bg-[#fbf2f4] border-[#7f2238]/25',
        iconBoxClass: 'bg-[#f4e3e7] text-[#7f2238] border-[#7f2238]/20',
        badgeClass: 'bg-[#f4e3e7] text-[#7f2238] border-[#7f2238]/20',
        titleClass: 'text-[#7f2238]',
        subtitleClass: 'text-[#4e393f]',
        iconName: 'party'
      };
    default:
      return {
        surfaceBg: '#f3f5f7',
        borderColor: 'rgba(42, 54, 66, 0.20)',
        inkColor: '#2a3642',
        mutedColor: '#46515c',
        ruleColor: 'rgba(42, 54, 66, 0.12)',
        stubBg: '#e6eaee',
        accentBg: '#2a3642',
        accentFg: '#f8f9fa',
        confettiColors: ['#2a3642', '#d4674a', '#b88b2e', '#e7eaee', '#f5f0e6'],
        motif: 'generic',
        illustrationSrc: '/illustrations/generic.webp',
        illustrationWidth: 800,
        illustrationHeight: 616,
        containerClass: 'bg-[#f3f5f7] border-[#2a3642]/20',
        iconBoxClass: 'bg-[#e6eaee] text-[#2a3642] border-[#2a3642]/20',
        badgeClass: 'bg-[#e6eaee] text-[#2a3642] border-[#2a3642]/20',
        titleClass: 'text-[#2a3642]',
        subtitleClass: 'text-[#46515c]',
        iconName: 'calendar'
      };
  }
}
