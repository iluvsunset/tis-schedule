import React from 'react';
import { motion } from 'framer-motion';
import confetti from 'canvas-confetti';
import { DayKey, Language, ScheduleItem, ScheduleData, WeekTabInfo } from '../types/schedule';
import { SCHEDULE_DATA } from '../data/scheduleData';
import { VietnamTimeInfo, getDateStatus, formatScheduleDate } from '../utils/vietnamTime';
import { listContainerVariants as containerVariants, listItemVariants as itemVariants } from '../utils/motionTokens';
import { TimelineCard } from './TimelineCard';
import { WeekSelectorButton } from './WeekSelectorButton';
import { Sun, Sunset, Coffee, Utensils, Sparkles, FileEdit, Gift, PineTree, PartyPopper, Fireworks, Lantern, Flag, Calendar } from './icons';
import { detectSpecialDayTheme, formatRoomBadge, getSpecialDayVisual, SpecialDayVisual } from '../utils/specialDays';

const SpecialDayIcon: React.FC<{ name: SpecialDayVisual['iconName']; className?: string }> = ({ name, className }) => {
  switch (name) {
    case 'pine': return <PineTree className={className} />;
    case 'gift': return <Gift className={className} />;
    case 'fireworks': return <Fireworks className={className} />;
    case 'lantern': return <Lantern className={className} />;
    case 'flag': return <Flag className={className} />;
    case 'party': return <PartyPopper className={className} />;
    case 'calendar': return <Calendar className={className} />;
    case 'sparkles':
    default: return <Sparkles className={className} />;
  }
};

interface TimelineViewProps {
  selectedDay: DayKey;
  language: Language;
  activeFilter: string;
  searchQuery: string;
  vnTime: VietnamTimeInfo;
  scheduleData?: ScheduleData;
  availableWeeks?: WeekTabInfo[];
  selectedWeekGid?: string;
  onSelectWeek?: (gid: string) => void;
  isMinimalMode?: boolean;
  onOpenRoomSelector?: () => void;
  onSwitchToLiveFocus?: () => void;
}

export const TimelineView: React.FC<TimelineViewProps> = ({
  selectedDay,
  language,
  activeFilter,
  searchQuery,
  vnTime,
  scheduleData,
  availableWeeks,
  selectedWeekGid,
  onSelectWeek,
  isMinimalMode,
  onOpenRoomSelector: _onOpenRoomSelector,
  onSwitchToLiveFocus
}) => {
  const currentSchedule = scheduleData || SCHEDULE_DATA;
  const dayData = currentSchedule.weekSchedule.find(d => d.dayKey === selectedDay) || currentSchedule.weekSchedule[0];

  // Determine relative day state by comparing actual calendar dates
  const dateStatus = getDateStatus(dayData.date, vnTime.dateStr);
  const isToday = dateStatus === 'today';
  const isPastDay = dateStatus === 'past';

  const hasAnimatedRef = React.useRef(false);
  React.useEffect(() => {
    hasAnimatedRef.current = true;
  }, []);

  // Filter helper
  const filterItems = (items: ScheduleItem[]) => {
    return items.filter(item => {
      if (item.type === 'break') return true;

      // Search Query Filter
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchSubject = (item.subjectVi || '').toLowerCase().includes(q) || (item.subjectEn || '').toLowerCase().includes(q);
        const matchTeacher = (item.teacher || '').toLowerCase().includes(q);
        const matchRoom = (item.room || '').toLowerCase().includes(q);
        const matchClass = (item.classNameVi || '').toLowerCase().includes(q) || (item.classNameEn || '').toLowerCase().includes(q);
        const matchNote = (item.note || '').toLowerCase().includes(q);
        if (!matchSubject && !matchTeacher && !matchRoom && !matchClass && !matchNote) return false;
      }

      // Category / Type Filter
      if (activeFilter === 'all') return true;
      if (activeFilter === 'stem') {
        return ['math', 'physics', 'chemistry', 'biology', 'cs', 'science'].includes(item.type);
      }
      if (activeFilter === 'humanities') {
        return ['literature', 'english'].includes(item.type);
      }
      if (activeFilter === 'activity') {
        return ['pe', 'homeroom', 'event', 'festival'].includes(item.type);
      }
      return item.type === activeFilter;
    });
  };

  const morningItems = filterItems(dayData.morning);
  const afternoonItems = filterItems(dayData.afternoon);

  const nonBreakMorning = dayData.morning.filter(i => i.type !== 'break');
  const nonBreakAfternoon = dayData.afternoon.filter(i => i.type !== 'break');
  const allNonBreakItems = [...nonBreakMorning, ...nonBreakAfternoon];

  // Lesson counts (excluding breaks)
  const morningLessons = morningItems.filter(i => i.type !== 'break').length;
  const afternoonLessons = afternoonItems.filter(i => i.type !== 'break').length;
  const totalLessons = morningLessons + afternoonLessons;

  // Deduplicated exam items (merged multi-period exams count once)
  const uniqueExams = React.useMemo(() => {
    const seen = new Set<string>();
    const list: ScheduleItem[] = [];
    for (const item of allNonBreakItems) {
      if (item.type !== 'exam') continue;
      const key = `${item.subjectVi}|${item.eventTime || ''}|${item.room || ''}`;
      if (!seen.has(key)) {
        seen.add(key);
        list.push(item);
      }
    }
    return list;
  }, [allNonBreakItems]);

  const isHolidayItem = (i: ScheduleItem) => i.type === 'holiday' || /nghỉ lễ|holiday/i.test(i.subjectVi) || /holiday/i.test(i.subjectEn);
  const isFestivalItem = (i: ScheduleItem) => i.type === 'festival';

  // Detect all-day holiday / festival / exam day (requires at least 1 non-break entry!)
  const isAllDayHoliday = React.useMemo(() => {
    return allNonBreakItems.length > 0 && allNonBreakItems.every(isHolidayItem);
  }, [allNonBreakItems]);

  const isAllDayFestival = React.useMemo(() => {
    return !isAllDayHoliday && allNonBreakItems.length > 0 && allNonBreakItems.every(isFestivalItem);
  }, [isAllDayHoliday, allNonBreakItems]);

  const isAllDayExam = React.useMemo(() => {
    return !isAllDayHoliday && !isAllDayFestival && allNonBreakItems.length > 0 && allNonBreakItems.every(i => i.type === 'exam');
  }, [isAllDayHoliday, isAllDayFestival, allNonBreakItems]);

  // Detect session-long holiday or festival (e.g. Wednesday afternoon "HOẠT ĐỘNG GIÁNG SINH")
  const getSessionSpecial = (items: ScheduleItem[]): ScheduleItem | null => {
    const nb = items.filter(i => i.type !== 'break');
    if (nb.length === 0) return null;
    const first = nb[0];
    if (!isHolidayItem(first) && !isFestivalItem(first)) return null;
    const sameTypeAndTitle = nb.every(i =>
      (isHolidayItem(first) ? isHolidayItem(i) : isFestivalItem(i)) && i.subjectVi === first.subjectVi
    );
    return sameTypeAndTitle ? first : null;
  };

  const morningSessionSpecial = !searchQuery.trim() ? getSessionSpecial(morningItems) : null;
  const afternoonSessionSpecial = !searchQuery.trim() ? getSessionSpecial(afternoonItems) : null;

  const regularLessonCount = allNonBreakItems.filter(i => i.type !== 'exam' && i.type !== 'holiday' && i.type !== 'festival').length;

  const primarySpecialItem = isAllDayHoliday || isAllDayFestival ? allNonBreakItems[0] : null;
  const primarySpecialTheme = primarySpecialItem
    ? (primarySpecialItem.eventTheme || detectSpecialDayTheme(`${primarySpecialItem.subjectVi} ${primarySpecialItem.note || ''}`))
    : 'generic';
  const primarySpecialVisual = getSpecialDayVisual(primarySpecialTheme);

  const triggerCelebrationConfetti = (e?: React.MouseEvent, colors?: string[]) => {
    const origin = e
      ? { x: e.clientX / window.innerWidth, y: e.clientY / window.innerHeight }
      : { x: 0.5, y: 0.5 };

    confetti({
      particleCount: 75,
      spread: 70,
      origin,
      colors: colors || ['#d4674a', '#f7e7a9', '#d3e3c4', '#f6d5d8', '#d4e4ea']
    });
  };

  // Helper to determine active/past states of periods
  const getPeriodStatus = (item: ScheduleItem) => {
    if (!isToday) {
      return { isCurrent: false, isPast: isPastDay, remainingMinutes: 0 };
    }

    try {
      const [sh, sm] = (item.startTime || '').split(':').map(Number);
      const [eh, em] = (item.endTime || '').split(':').map(Number);
      const startMin = (sh || 0) * 60 + (sm || 0);
      const endMin = (eh || 0) * 60 + (em || 0);
      const currentMin = vnTime.totalMinutes;

      const isCurrent = currentMin >= startMin && currentMin < endMin;
      const isPast = currentMin >= endMin;
      const remainingMinutes = isCurrent ? endMin - currentMin : 0;

      return { isCurrent, isPast, remainingMinutes };
    } catch {
      return { isCurrent: false, isPast: false, remainingMinutes: 0 };
    }
  };

  // Format date display
  const formattedDate = formatScheduleDate(dayData.date) || dayData.date;
  const dayTitle = language === 'vi' 
    ? `${dayData.dayNameVi} · ${formattedDate}`
    : `${dayData.dayNameEn} · ${formattedDate}`;

  // Lunch status calculation
  const lunchStatus = (() => {
    const [lsh, lsm] = (dayData.lunch?.startTime || '11:30').split(':').map(Number);
    const [leh, lem] = (dayData.lunch?.endTime || '13:30').split(':').map(Number);
    const startMin = (lsh || 11) * 60 + (lsm || 30);
    const endMin = (leh || 13) * 60 + (lem || 30);
    const currentMin = vnTime.totalMinutes;

    if (isToday) {
      const isCurrent = currentMin >= startMin && currentMin < endMin;
      const isPast = currentMin >= endMin;
      const remainingMinutes = isCurrent ? endMin - currentMin : 0;
      return { isCurrent, isPast, remainingMinutes };
    }
    if (isPastDay) return { isCurrent: false, isPast: true, remainingMinutes: 0 };
    return { isCurrent: false, isPast: false, remainingMinutes: 0 };
  })();

  // Format day subtitle accurately for holidays, festivals, exam days, and mixed days
  const daySubtitle = (() => {
    if (isAllDayHoliday) {
      return language === 'vi' ? 'Ngày nghỉ lễ toàn trường' : 'All-day school holiday';
    }
    if (isAllDayFestival) {
      return language === 'vi' ? 'Lễ hội & hoạt động cả ngày' : 'All-day festival & activity';
    }
    if (isAllDayExam) {
      return language === 'vi'
        ? `Ngày kiểm tra · ${uniqueExams.length} bài thi`
        : `Exam day · ${uniqueExams.length} ${uniqueExams.length === 1 ? 'exam' : 'exams'}`;
    }
    if (allNonBreakItems.length === 0) {
      return language === 'vi' ? 'Không có lịch học trong ngày' : 'No scheduled periods';
    }
    const parts: string[] = [];
    if (regularLessonCount > 0) {
      parts.push(language === 'vi' ? `${regularLessonCount} tiết học` : `${regularLessonCount} ${regularLessonCount === 1 ? 'lesson' : 'lessons'}`);
    } else if (totalLessons > 0 && uniqueExams.length === 0 && !morningSessionSpecial && !afternoonSessionSpecial) {
      parts.push(language === 'vi' ? `Tổng cộng ${totalLessons} tiết học trong ngày` : `${totalLessons} total lessons today`);
    }
    if (uniqueExams.length > 0) {
      parts.push(language === 'vi' ? `${uniqueExams.length} bài kiểm tra` : `${uniqueExams.length} ${uniqueExams.length === 1 ? 'exam' : 'exams'}`);
    }
    if (morningSessionSpecial) {
      parts.push(language === 'vi' ? morningSessionSpecial.subjectVi : morningSessionSpecial.subjectEn);
    }
    if (afternoonSessionSpecial && afternoonSessionSpecial.subjectVi !== morningSessionSpecial?.subjectVi) {
      parts.push(language === 'vi' ? afternoonSessionSpecial.subjectVi : afternoonSessionSpecial.subjectEn);
    }
    return parts.join(' · ');
  })();

  const renderSessionSpecialCard = (special: ScheduleItem, sessionTimeRange: string, sessionKey: string) => {
    const theme = special.eventTheme || detectSpecialDayTheme(`${special.subjectVi} ${special.note || ''}`);
    const visual = getSpecialDayVisual(theme);
    const isHol = isHolidayItem(special);
    const title = language === 'vi' ? special.subjectVi : special.subjectEn;
    const iconName = isHol ? visual.iconName : (theme === 'christmas' ? 'gift' : visual.iconName);

    return (
      <motion.div
        key={`session-special-${sessionKey}-${selectedDay}`}
        initial={{ opacity: 0, scale: 0.98, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.28 }}
        whileTap={{ scale: 0.99 }}
        onClick={(e) => triggerCelebrationConfetti(e, visual.confettiColors)}
        className={`rounded-3xl p-6 sm:p-8 border-[1.5px] bg-gradient-to-br ${visual.containerClass} text-center space-y-3 shadow-xs cursor-pointer select-none transition-transform hover:-translate-y-0.5`}
      >
        <div className={`w-12 h-12 rounded-2xl border mx-auto flex items-center justify-center shadow-xs ${visual.iconBoxClass}`}>
          <SpecialDayIcon name={iconName} className="w-6 h-6" />
        </div>
        <div className="flex items-center justify-center gap-2 flex-wrap">
          <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-mono font-black uppercase tracking-wider border ${visual.badgeClass}`}>
            {isHol
              ? (language === 'vi' ? 'Nghỉ lễ' : 'Holiday')
              : (language === 'vi' ? 'Lễ hội & Sự kiện' : 'Festival & Event')}
          </span>
          <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold tabular-nums bg-white/80 text-[var(--fg-secondary)] border border-[var(--border)]">
            {special.eventTime || sessionTimeRange}
          </span>
          {special.room && isFestivalItem(special) && special.room.trim().toLowerCase() !== (currentSchedule.room || '').trim().toLowerCase() && (
            <span className="px-2.5 py-0.5 rounded-full text-[10px] font-mono font-bold bg-white/80 text-[var(--fg-secondary)] border border-[var(--border)]">
              {formatRoomBadge(special.room, language)}
            </span>
          )}
        </div>
        <h4 className={`text-xl sm:text-2xl font-display font-black tracking-tight ${visual.titleClass}`}>
          {title}
        </h4>
        <p className={`text-xs sm:text-sm font-medium max-w-sm mx-auto ${visual.subtitleClass}`}>
          {isHol
            ? (language === 'vi' ? 'Không có tiết học trong buổi này. (Nhấn để mừng lễ)' : 'No classes during this session. (Tap to celebrate)')
            : (language === 'vi' ? 'Hoạt động toàn trường thay cho tiết học thường lệ. (Nhấn để tung hoa)' : 'School-wide celebration replacing regular periods. (Tap to celebrate)')}
        </p>
      </motion.div>
    );
  };

  return (
    <div className="space-y-5 sm:space-y-6 select-none relative z-20 w-full">
      
      {/* Prominent, Adorable Day Status / Greeting Banner */}
      {!isMinimalMode && (
        <motion.div 
          key={`banner-${selectedDay}`}
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="bg-white rounded-3xl p-4 sm:p-6 pt-5 sm:pt-6 border-[1.5px] border-[var(--border)] shadow-puffy flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-30"
        >
          {/* Soft decorative ambient glow in top corner contained cleanly */}
          <div className="absolute inset-0 rounded-3xl overflow-hidden pointer-events-none">
            <div className="absolute -top-12 -right-12 w-44 h-44 rounded-full bg-[#fef3c7]/40 blur-2xl" />
          </div>

          {/* Left: Day Title, Date & Exam/Special Pill */}
          <div className="space-y-1.5 min-w-0 relative z-10 pt-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-2xl sm:text-3xl font-display font-black text-[var(--fg)] tracking-tight leading-snug">
                {dayTitle}
              </h2>
              {uniqueExams.length > 0 && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-black uppercase tracking-wider bg-[#fef3c7] text-[#92400e] border border-[#fcd34d] shadow-xs flex items-center gap-1.5 shrink-0">
                  <FileEdit className="w-3.5 h-3.5 text-[#b45309]" />
                  <span>{language === 'vi' ? `${uniqueExams.length} bài kiểm tra` : `${uniqueExams.length} ${uniqueExams.length === 1 ? 'Exam' : 'Exams'}`}</span>
                </span>
              )}
              {(isAllDayFestival || morningSessionSpecial && isFestivalItem(morningSessionSpecial) || afternoonSessionSpecial && isFestivalItem(afternoonSessionSpecial)) && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-mono font-black uppercase tracking-wider bg-[#ffe4e6] text-[#9f1239] border border-[#fecdd3] shadow-xs flex items-center gap-1.5 shrink-0">
                  <PartyPopper className="w-3.5 h-3.5 text-[#e11d48]" />
                  <span>{language === 'vi' ? 'Lễ hội' : 'Festival'}</span>
                </span>
              )}
            </div>

            <p className="text-xs sm:text-sm text-[var(--fg-muted)] font-semibold flex items-center gap-2 flex-wrap">
              <span>{daySubtitle}</span>
              {isToday && (
                <>
                  <span>•</span>
                  <span className="text-[var(--accent)] font-bold">{vnTime.timeStr} (UTC+7)</span>
                </>
              )}
            </p>
          </div>

          {/* Right: Quick Action Controls */}
          <div className="flex items-center gap-2 sm:gap-3 flex-wrap shrink-0 relative z-20">
            {/* Week Selector Button if available */}
            {availableWeeks && availableWeeks.length > 0 && onSelectWeek && (
              <WeekSelectorButton
                availableWeeks={availableWeeks}
                selectedWeekGid={selectedWeekGid}
                onSelectWeek={onSelectWeek}
                language={language}
              />
            )}

            {/* Live Room Switcher Button */}
            {onSwitchToLiveFocus && (
              <button
                type="button"
                onClick={onSwitchToLiveFocus}
                className="btn-cozy px-3.5 py-2.5 rounded-2xl text-xs font-mono font-bold text-[var(--fg)] hover:text-[var(--accent)] transition cursor-pointer shadow-xs flex items-center gap-1.5"
                title={language === 'vi' ? 'Màn hình hiển thị 1 môn đang bắt đầu' : 'Single starting subject display'}
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
                <span>{language === 'vi' ? 'Phòng Trực Tiếp' : 'Live Room'}</span>
              </button>
            )}
          </div>
        </motion.div>
      )}

      {/* All-Day Holiday or All-Day Festival Celebration Card (dynamic title & theme) */}
      {(isAllDayHoliday || isAllDayFestival) && primarySpecialItem ? (
        <motion.div 
          key={`special-${selectedDay}`}
          initial={{ opacity: 0, scale: 0.98, y: 8 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          onClick={(e) => triggerCelebrationConfetti(e, primarySpecialVisual.confettiColors)}
          className={`rounded-3xl p-8 sm:p-12 border-[1.5px] bg-gradient-to-br ${primarySpecialVisual.containerClass} text-center space-y-4 shadow-puffy cursor-pointer select-none`}
        >
          <div className={`w-16 h-16 rounded-3xl border mx-auto flex items-center justify-center shadow-sm ${primarySpecialVisual.iconBoxClass}`}>
            <SpecialDayIcon
              name={isAllDayFestival && primarySpecialTheme === 'christmas' ? 'gift' : primarySpecialVisual.iconName}
              className="w-8 h-8"
            />
          </div>
          <div className="flex items-center justify-center gap-2 flex-wrap">
            <span className={`px-3 py-1 rounded-full text-[11px] font-mono font-black uppercase tracking-wider border ${primarySpecialVisual.badgeClass}`}>
              {isAllDayHoliday
                ? (language === 'vi' ? 'Nghỉ lễ toàn trường' : 'School Holiday')
                : (language === 'vi' ? 'Lễ hội & Sự kiện cả ngày' : 'All-Day Festival')}
            </span>
            {primarySpecialItem.eventTime && (
              <span className="px-3 py-1 rounded-full text-[11px] font-mono font-bold tabular-nums bg-white/80 text-[var(--fg-secondary)] border border-[var(--border)]">
                {primarySpecialItem.eventTime}
              </span>
            )}
          </div>
          <h3 className={`text-2xl sm:text-4xl font-display font-black tracking-tight uppercase ${primarySpecialVisual.titleClass}`}>
            {language === 'vi' ? primarySpecialItem.subjectVi : primarySpecialItem.subjectEn}
          </h3>
          <p className={`text-xs sm:text-sm font-medium max-w-md mx-auto ${primarySpecialVisual.subtitleClass}`}>
            {isAllDayHoliday
              ? (language === 'vi'
                  ? 'Toàn trường TIS nghỉ lễ. Không có tiết học trong ngày. (Nhấn để mừng lễ)'
                  : 'All TIS classes are off for this holiday. (Tap to celebrate)')
              : (language === 'vi'
                  ? 'Toàn trường tham gia lễ hội & hoạt động đặc biệt cả ngày. (Nhấn để tung hoa)'
                  : 'School-wide festival & celebration all day long. (Tap to celebrate)')}
          </p>
        </motion.div>
      ) : allNonBreakItems.length === 0 ? (
        /* Empty / Unsupported day fallback — never mislabel as 2/9 National Day */
        <motion.div
          key={`empty-${selectedDay}`}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25 }}
          className="bg-white rounded-3xl p-8 sm:p-12 border-[1.5px] border-dashed border-[var(--border)] text-center space-y-3 shadow-puffy"
        >
          <div className="w-12 h-12 rounded-2xl bg-[var(--bg-subtle)] border border-[var(--border)] mx-auto flex items-center justify-center text-[var(--fg-muted)]">
            <Calendar className="w-6 h-6" />
          </div>
          <h3 className="text-lg sm:text-2xl font-display font-black text-[var(--fg)] tracking-tight">
            {language === 'vi' ? 'Không có lịch học cho ngày này' : 'No schedule for this day'}
          </h3>
          <p className="text-xs sm:text-sm text-[var(--fg-muted)] font-medium max-w-md mx-auto">
            {language === 'vi'
              ? 'Ngày này chưa có dữ liệu tiết học trong bảng thời khóa biểu.'
              : 'This day has no scheduled classes in the current timetable sheet.'}
          </p>
        </motion.div>
      ) : (
        /* Regular Day / Exam Day / Half-Day Festival Bento Grid */
        <div className="space-y-5 sm:space-y-6">
          {/* Compact Exam Overview Strip when the day has exams */}
          {uniqueExams.length > 0 && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="rounded-3xl p-4 sm:p-5 border-[1.5px] border-[#fcd34d] bg-gradient-to-r from-[#fffbeb] via-[#fef3c7]/70 to-[#fff7ed] shadow-puffy flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-[#fde68a]/80 border border-[#fcd34d] flex items-center justify-center text-[#92400e] shrink-0">
                  <FileEdit className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-display font-black text-sm sm:text-base text-[#78350f] tracking-tight">
                      {isAllDayExam
                        ? (language === 'vi' ? 'Ngày Kiểm Tra Tập Trung' : 'Scheduled Exam Day')
                        : (language === 'vi' ? 'Có Bài Kiểm Tra Hôm Nay' : 'Exams Scheduled Today')}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-black uppercase bg-[#92400e] text-[#fffbeb]">
                      {uniqueExams.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap mt-1 text-xs font-semibold text-[#92400e]">
                    {uniqueExams.map((ex, idx) => (
                      <span key={`ex-summary-${idx}`} className="inline-flex items-center gap-1.5 bg-white/75 px-2.5 py-0.5 rounded-full border border-[#fcd34d]/80">
                        <span className="font-bold text-[#78350f]">{language === 'vi' ? ex.subjectVi : ex.subjectEn}</span>
                        {ex.eventTime && <span className="font-mono tabular-nums text-[11px]">{ex.eventTime}</span>}
                        {ex.room && <span className="text-[11px] text-[#b45309]">· {formatRoomBadge(ex.room, language)}</span>}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            </motion.div>
          )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 sm:gap-6 lg:gap-8 items-start w-full min-w-0">
          
          {/* Column 1 (Left): Morning Session Section */}
          <div className="bg-white rounded-3xl p-3 xs:p-4 sm:p-6 border-[1.5px] border-[var(--border)] shadow-puffy flex flex-col gap-3 sm:gap-4 min-w-0 w-full overflow-hidden">
            
            {/* Morning Header: Sun Icon & 07:40 - 11:30 */}
            <div className="flex items-center justify-between px-1 pb-3 border-b border-[var(--border)]/70">
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-2xl bg-[#fef3c7] flex items-center justify-center text-[#92400e] shadow-xs shrink-0">
                  <Sun className="w-4.5 h-4.5 text-[#d97706]" />
                </div>
                <h3 className="font-display font-black text-base sm:text-lg text-[var(--fg)] tracking-tight">
                  {language === 'vi' ? 'Buổi Sáng' : 'Morning Session'}
                </h3>
              </div>
              <span className="px-3 py-1 rounded-full text-xs font-bold font-mono tabular-nums bg-[#fef3c7] text-[#92400e] border border-[#fde68a] shadow-xs">
                07:40 – 11:30
              </span>
            </div>

            {morningSessionSpecial ? (
              renderSessionSpecialCard(morningSessionSpecial, '07:40 – 11:55', 'morning')
            ) : morningItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-[var(--fg-muted)] rounded-2xl border-[1.5px] border-dashed border-[var(--border)] bg-[#faf8f2] font-medium">
                {language === 'vi' ? 'Không có tiết học nào phù hợp bộ lọc' : 'No periods matching filter'}
              </div>
            ) : (
              <motion.div 
                variants={containerVariants}
                initial={hasAnimatedRef.current ? false : "hidden"}
                animate="visible"
                className="space-y-3"
              >
                {morningItems.map((item, idx) => {
                  const status = getPeriodStatus(item);
                  return (
                    <TimelineCard
                      key={`morning-${item.period}-${idx}`}
                      item={item}
                      language={language}
                      isCurrent={status.isCurrent}
                      isPast={status.isPast}
                      remainingMinutes={status.remainingMinutes}
                      vnTime={vnTime}
                      variants={itemVariants}
                    />
                  );
                })}
              </motion.div>
            )}
          </div>

          {/* Column 2 (Right): Lunch Break Connector + Afternoon Session Section */}
          <div className="flex flex-col gap-5 sm:gap-6 lg:gap-8">

            {/* Standalone Lunch Break Connector Card: Cozy Café Styling (11:30 – 13:30) */}
            <motion.div 
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              whileHover={{ y: -1.5, transition: { duration: 0.18 } }}
              className={`p-4 sm:p-5 rounded-3xl border-[1.5px] transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 select-none card-cozy-interactive ${
                lunchStatus.isCurrent
                  ? 'bg-gradient-to-r from-[#fffbeb] via-[#fef3c7] to-[#fff7ed] border-[var(--accent)] card-current-glow ring-2 ring-[var(--accent)]/20 shadow-md text-[var(--fg)]'
                  : lunchStatus.isPast
                    ? 'bg-white/80 border-[var(--border)] text-[var(--fg-faint)] opacity-70 shadow-xs'
                    : 'bg-white border-[var(--border)] text-[var(--fg-secondary)] shadow-puffy hover:border-[var(--border-hover)]'
              }`}
            >
              <div className="flex items-center gap-3.5 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-[#fef3c7] text-[#92400e] border border-[#fde68a] flex items-center justify-center shadow-xs shrink-0">
                  {lunchStatus.isCurrent ? (
                    <Utensils className="w-5 h-5 text-[var(--accent)] animate-pulse" />
                  ) : (
                    <Coffee className="w-5 h-5 text-[#92400e]" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-display font-black text-sm sm:text-base text-[var(--fg)] tracking-tight truncate">
                      {language === 'vi' ? dayData.lunch.titleVi : dayData.lunch.titleEn}
                    </span>
                    {lunchStatus.isCurrent && (
                      <span className="px-2.5 py-0.5 rounded-full font-mono font-black text-[11px] bg-[#ffedd5] text-[#9a3412] border border-[#fed7aa] shadow-xs tabular-nums shrink-0">
                        {language === 'vi' ? `Còn ${lunchStatus.remainingMinutes}p` : `${lunchStatus.remainingMinutes}m left`}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] sm:text-xs text-[var(--fg-muted)] font-medium mt-0.5 truncate">
                    {language === 'vi' 
                      ? 'Giờ ăn trưa, nạp năng lượng & nghỉ ngơi tại trường' 
                      : 'Lunch break & rest time at school'}
                  </p>
                </div>
              </div>

              <div className="shrink-0 text-right sm:self-center">
                <span className={`px-3.5 py-1.5 rounded-full text-xs font-mono font-bold tabular-nums border shadow-xs inline-block ${
                  lunchStatus.isCurrent 
                    ? 'bg-[var(--accent)] text-white border-[var(--accent)]'
                    : lunchStatus.isPast 
                      ? 'bg-[var(--bg-subtle)] text-[var(--fg-faint)] border-[var(--border)] line-through'
                      : 'bg-[#fff8f0] text-[var(--accent)] border-[var(--border)]'
                }`}>
                  11:30 – 13:30
                </span>
              </div>
            </motion.div>

            {/* Afternoon Session Section */}
            <div className="bg-white rounded-3xl p-3 xs:p-4 sm:p-6 border-[1.5px] border-[var(--border)] shadow-puffy flex flex-col gap-3 sm:gap-4 min-w-0 w-full overflow-hidden">
              
              {/* Afternoon Header: Sunset Icon & 13:30 - 16:05 */}
              <div className="flex items-center justify-between px-1 pb-3 border-b border-[var(--border)]/70">
                <div className="flex items-center gap-3">
                  <div className="w-8 h-8 rounded-2xl bg-[#e0f2fe] flex items-center justify-center text-[#0369a1] shadow-xs shrink-0">
                    <Sunset className="w-4.5 h-4.5 text-[#0284c7]" />
                  </div>
                  <h3 className="font-display font-black text-base sm:text-lg text-[var(--fg)] tracking-tight">
                    {language === 'vi' ? 'Buổi Chiều' : 'Afternoon Session'}
                  </h3>
                </div>
                <span className="px-3 py-1 rounded-full text-xs font-bold font-mono tabular-nums bg-[#e0f2fe] text-[#0369a1] border border-[#bae6fd] shadow-xs">
                  13:30 – 16:05
                </span>
              </div>

              {afternoonSessionSpecial ? (
                renderSessionSpecialCard(afternoonSessionSpecial, '13:30 – 16:05', 'afternoon')
              ) : afternoonItems.length === 0 ? (
                <div className="p-8 text-center text-xs text-[var(--fg-muted)] rounded-2xl border-[1.5px] border-dashed border-[var(--border)] bg-[#faf8f2] font-medium">
                  {language === 'vi' ? 'Không có tiết học buổi chiều' : 'No afternoon classes'}
                </div>
              ) : (
                <motion.div 
                  variants={containerVariants}
                  initial={hasAnimatedRef.current ? false : "hidden"}
                  animate="visible"
                  className="space-y-3"
                >
                  {afternoonItems.map((item, idx) => {
                    const status = getPeriodStatus(item);
                    return (
                      <TimelineCard
                        key={`afternoon-${item.period}-${idx}`}
                        item={item}
                        language={language}
                        isCurrent={status.isCurrent}
                        isPast={status.isPast}
                        remainingMinutes={status.remainingMinutes}
                        vnTime={vnTime}
                        variants={itemVariants}
                      />
                    );
                  })}
                </motion.div>
              )}
            </div>

          </div>
        </div>
        </div>
      )}
    </div>
  );
};
