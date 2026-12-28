import React, { useMemo } from 'react';
import { motion, Variants } from 'framer-motion';
import { ScheduleItem, Language } from '../types/schedule';
import { springTactile, springCard, springProgress } from '../utils/motionTokens';
import { Coffee, User, MapPin, FileEdit, PartyPopper, PineTree } from './icons';
import { VietnamTimeInfo } from '../utils/vietnamTime';
import { detectSpecialDayTheme, formatRoomBadge, getSpecialDayVisual } from '../utils/specialDays';

interface TimelineCardProps {
  item: ScheduleItem;
  language: Language;
  isCurrent?: boolean;
  isPast?: boolean;
  remainingMinutes?: number;
  vnTime?: VietnamTimeInfo;
  index?: number;
  variants?: Variants;
}

const getPeriodBadgeStyle = (period: number | string, isCurrent: boolean) => {
  if (isCurrent) {
    return 'bg-[var(--accent)] text-white shadow-sm ring-2 ring-[var(--accent)]/30';
  }
  const num = typeof period === 'number' ? period : parseInt(String(period), 10);
  switch (num) {
    case 1: return 'bg-[#ffedd5] text-[#9a3412] border border-[#fed7aa]'; // T1 peach
    case 2: return 'bg-[#fef3c7] text-[#92400e] border border-[#fde68a]'; // T2 butter
    case 3: return 'bg-[#d1fae5] text-[#065f46] border border-[#a7f3d0]'; // T3 sage
    case 4: return 'bg-[#e0f2fe] text-[#0369a1] border border-[#bae6fd]'; // T4 mist
    case 5: return 'bg-[#ede9fe] text-[#5b21b6] border border-[#ddd6fe]'; // T5 lilac
    case 6: return 'bg-[#ffe4e6] text-[#9f1239] border border-[#fecdd3]'; // T6 blush
    default: return 'bg-[#ffedd5] text-[#9a3412] border border-[#fed7aa]';
  }
};

export const TimelineCard: React.FC<TimelineCardProps> = ({
  item,
  language,
  isCurrent = false,
  isPast = false,
  remainingMinutes = 0,
  vnTime,
  index = 0,
  variants
}) => {
  const isBreak = item.type === 'break';
  const isExam = item.type === 'exam';
  const isFestival = item.type === 'festival';
  const isHoliday = item.type === 'holiday';
  const subjectName = language === 'vi' ? item.subjectVi : item.subjectEn;
  const className = language === 'vi' ? (item.classNameVi || '') : (item.classNameEn || '');
  const specialVisual = (isFestival || isHoliday)
    ? getSpecialDayVisual(item.eventTheme || detectSpecialDayTheme(`${item.subjectVi} ${item.note || ''}`))
    : null;
  const displayTeacher = isExam && item.teacher === 'Giám thị'
    ? (language === 'vi' ? 'Giám thị' : 'Proctor')
    : isFestival && item.teacher === 'Toàn Trường'
      ? (language === 'vi' ? 'Toàn Trường' : 'All School')
      : isHoliday && item.teacher === 'Nghỉ toàn trường'
        ? (language === 'vi' ? 'Nghỉ toàn trường' : 'School Closed')
        : (item.teacher || (language === 'vi' ? 'Chưa phân công' : 'TBA'));
  const displayTime = item.eventTime || item.time;

  // Calculate real-time progress percentage elapsed for current period
  const progressPercent = useMemo(() => {
    if (!isCurrent) return 0;
    try {
      const [sh, sm] = (item.startTime || '').split(':').map(Number);
      const [eh, em] = (item.endTime || '').split(':').map(Number);
      const startMin = (sh || 0) * 60 + (sm || 0);
      const endMin = (eh || 0) * 60 + (em || 0);
      const duration = endMin - startMin;
      if (duration <= 0) return 0;
      const currentPreciseMin = vnTime 
        ? (vnTime.totalMinutes + vnTime.seconds / 60)
        : (endMin - remainingMinutes);
      const elapsed = currentPreciseMin - startMin;
      return Math.min(100, Math.max(0, Math.round((elapsed / duration) * 100)));
    } catch {
      return 0;
    }
  }, [isCurrent, item.startTime, item.endTime, remainingMinutes, vnTime]);

  // Break / recess: cute dashed coffee break strip with Coffee icon
  if (isBreak) {
    return (
      <motion.div
        variants={variants}
        initial={variants ? undefined : { opacity: 0, y: 6 }}
        animate={variants ? undefined : { opacity: 1, y: 0 }}
        transition={variants ? undefined : { duration: 0.22, delay: index * 0.03 }}
        whileHover={{ y: -1, transition: { duration: 0.16 } }}
        whileTap={{ scale: 0.99, transition: springTactile }}
        className={`py-3 sm:py-3.5 px-4 sm:px-5 rounded-2xl sm:rounded-3xl border-2 border-dashed flex items-center justify-between transition-all select-none ${
          isCurrent
            ? 'bg-[#fef9ee] border-[var(--accent)] text-[var(--fg)] font-bold shadow-sm ring-2 ring-[var(--accent)]/20'
            : isPast
              ? 'bg-white/40 border-[var(--border)] text-[var(--fg-faint)] opacity-60'
              : 'bg-white/80 border-[var(--border)] text-[var(--fg-secondary)] hover:border-[var(--border-hover)]'
        }`}
      >
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-xl bg-[#fef3c7] flex items-center justify-center text-[#92400e] shadow-xs shrink-0">
            <Coffee className={`w-4 h-4 ${isCurrent ? 'text-[var(--accent)]' : ''}`} />
          </div>
          <span className="font-display font-black text-sm sm:text-base text-[var(--fg)]">
            {subjectName}
          </span>
          {isCurrent ? (
            <span className="text-[11px] font-mono font-bold text-[var(--accent)] tabular-nums">
              {language === 'vi' ? `Còn ${remainingMinutes}p` : `${remainingMinutes}m left`}
            </span>
          ) : (
            <span className="text-xs text-[var(--fg-muted)] font-medium">
              {item.note === '15 phút giải lao'
                ? (language === 'vi' ? '• 15 phút giải lao' : '• 15 min break')
                : item.note ? `• ${item.note}` : (language === 'vi' ? '• 15p' : '• 15m')}
            </span>
          )}
        </div>
        <span className={`font-mono text-xs sm:text-sm font-bold tabular-nums ${isPast ? 'line-through text-[var(--fg-faint)]' : 'text-[var(--fg-muted)]'}`}>
          {item.time}
        </span>
      </motion.div>
    );
  }

  const isSpecial = isExam || isFestival || isHoliday;
  const specialSurfaceStyle = useMemo<React.CSSProperties | undefined>(() => {
    if (isExam) {
      return { backgroundColor: '#f9f2e4', borderColor: 'rgba(120, 53, 15, 0.20)' };
    }
    if ((isFestival || isHoliday) && specialVisual) {
      return { backgroundColor: specialVisual.surfaceBg, borderColor: specialVisual.borderColor };
    }
    return undefined;
  }, [isExam, isFestival, isHoliday, specialVisual]);

  if (isSpecial) {
    const specialInk = isExam ? '#78350f' : (specialVisual?.inkColor || '#2a3642');
    const specialMuted = isExam ? '#574224' : (specialVisual?.mutedColor || '#46515c');
    const specialStub = isExam ? '#f0e3c7' : (specialVisual?.stubBg || '#e6eaee');
    const specialBorder = isExam ? 'rgba(120, 53, 15, 0.20)' : (specialVisual?.borderColor || 'rgba(42, 54, 66, 0.20)');
    const typeLabel = isExam
      ? (language === 'vi' ? 'Kiểm tra' : 'Exam')
      : isFestival
        ? (language === 'vi' ? 'Lễ hội' : 'Festival')
        : (language === 'vi' ? 'Nghỉ lễ' : 'Holiday');

    return (
      <motion.article
        variants={variants}
        initial={variants ? undefined : { opacity: 0, transform: 'translate3d(0, 6px, 0)' }}
        animate={variants ? undefined : { opacity: 1, transform: 'translate3d(0, 0, 0)' }}
        transition={variants ? undefined : { duration: 0.22, ease: [0.23, 1, 0.32, 1], delay: index * 0.03 }}
        style={isCurrent ? { ...specialSurfaceStyle, borderColor: 'var(--accent)' } : specialSurfaceStyle}
        className={`border rounded-[14px] p-3.5 sm:p-4 relative overflow-hidden flex items-center justify-between gap-3 sm:gap-4 select-text ${
          isPast ? 'opacity-65' : ''
        }`}
      >
        {isCurrent && (
          <div className="absolute bottom-0 left-0 right-0 h-1 overflow-hidden" style={{ backgroundColor: specialStub }}>
            <motion.div
              className="h-full origin-left"
              style={{ backgroundColor: 'var(--accent)' }}
              initial={{ transform: 'scaleX(0)' }}
              animate={{ transform: `scaleX(${progressPercent / 100})` }}
              transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}
            />
          </div>
        )}

        <div className="flex items-start gap-3 min-w-0 flex-1">
          <div
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-[8px] border flex items-center justify-center shrink-0 mt-0.5"
            style={{ backgroundColor: specialStub, borderColor: specialBorder, color: specialInk }}
            aria-hidden="true"
          >
            {isExam ? (
              <FileEdit className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
            ) : isFestival ? (
              <PartyPopper className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
            ) : (
              <PineTree className="w-4 h-4 sm:w-[18px] sm:h-[18px]" />
            )}
          </div>

          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h4
                className={`font-display font-black text-sm sm:text-base leading-snug tracking-[-0.01em] ${
                  isPast ? 'line-through' : ''
                }`}
                style={{ color: specialInk }}
              >
                {subjectName}
              </h4>
              {!isExam && (
                <span className="text-[11px] font-bold leading-none shrink-0" style={{ color: specialMuted }}>
                  {typeLabel}
                </span>
              )}
              {isCurrent && (
                <span className="text-[11px] font-bold leading-none text-[var(--accent)] tabular-nums shrink-0">
                  {language === 'vi' ? `Còn ${remainingMinutes}p` : `${remainingMinutes}m left`}
                </span>
              )}
              {isPast && (
                <span className="text-[11px] font-semibold leading-none shrink-0" style={{ color: specialMuted }}>
                  {language === 'vi' ? 'Đã xong' : 'Done'}
                </span>
              )}
            </div>

            <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-xs font-semibold" style={{ color: specialMuted }}>
              {className && <span>{className}</span>}
              <span className="inline-flex items-center gap-1">
                <User className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate max-w-[160px] sm:max-w-[200px]">{displayTeacher}</span>
              </span>
              {(isExam || isFestival) && (typeof item.period === 'number' || /^\d+-\d+$/.test(String(item.period))) && (
                <span className="tabular-nums font-bold">
                  {language === 'vi' ? `Tiết ${String(item.period).replace('-', '–')}` : `${String(item.period).includes('-') ? 'Periods' : 'Period'} ${String(item.period).replace('-', '–')}`}
                </span>
              )}
            </div>
            {isFestival && item.note && item.note !== displayTime && (
              <p className="text-[11px] font-semibold leading-snug pt-0.5 m-0" style={{ color: specialMuted }}>
                {item.note}
              </p>
            )}
          </div>
        </div>

        <div className="text-right shrink-0 flex flex-col items-end gap-1">
          <span
            className={`text-xs sm:text-[13px] font-extrabold tabular-nums whitespace-nowrap ${
              isPast ? 'line-through' : ''
            }`}
            style={{ color: isCurrent ? 'var(--accent)' : specialInk }}
          >
            {displayTime}
          </span>
          {item.room && !isHoliday && (
            <span
              className="text-[11px] font-semibold whitespace-nowrap inline-flex items-center gap-1"
              style={{ color: specialMuted }}
            >
              <MapPin className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[110px] sm:max-w-[140px]">{formatRoomBadge(item.room, language)}</span>
            </span>
          )}
        </div>
      </motion.article>
    );
  }

  return (
    <motion.div
      layout
      variants={variants}
      initial={variants ? undefined : { opacity: 0, y: 10 }}
      animate={variants ? undefined : { opacity: 1, y: 0 }}
      transition={variants ? undefined : { ...springCard, delay: index * 0.04 }}
      whileHover={{ y: -2, transition: { duration: 0.18, ease: [0.34, 1.56, 0.64, 1] } }}
      whileTap={{ scale: 0.985, y: 1, transition: springTactile }}
      className={`card-cozy-interactive border-[1.5px] rounded-2xl sm:rounded-3xl p-3 xs:p-3.5 sm:p-4.5 transition-all duration-200 relative overflow-hidden flex items-center justify-between gap-2.5 xs:gap-3.5 sm:gap-5 group cursor-pointer select-none ${
        isCurrent
          ? 'bg-white border-[var(--accent)] card-current-glow ring-2 ring-[var(--accent)]/20 shadow-md'
          : isPast
            ? 'bg-white border-[#ebdccb] opacity-65 hover:opacity-100 shadow-xs'
            : 'bg-white border-[#ded0be] shadow-sm hover:shadow-md hover:border-[#cbbbaa]'
      }`}
    >
      {/* Real-time Hairline Progress Bar for Active Period */}
      {isCurrent && (
        <div className="absolute bottom-0 left-0 right-0 h-1.5 bg-[var(--accent-muted)] overflow-hidden">
          <motion.div
            className="h-full bg-[var(--accent)] rounded-full"
            initial={{ width: 0 }}
            animate={{ width: `${progressPercent}%` }}
            transition={springProgress}
          />
        </div>
      )}

      {/* Left: Adorable Squircle Pastel Period Badge */}
      <div className="flex items-center gap-2.5 xs:gap-3.5 sm:gap-4 min-w-0 flex-1 relative z-10">
        <div
          className={`w-9 h-9 xs:w-10 xs:h-10 sm:w-12 sm:h-12 rounded-xl xs:rounded-2xl sm:rounded-[18px] flex items-center justify-center font-display font-black text-xs xs:text-sm sm:text-base shrink-0 shadow-xs tabular-nums transition-transform group-hover:scale-105 ${getPeriodBadgeStyle(item.period, isCurrent)}`}
        >
          {typeof item.period === 'number'
            ? `T${item.period}`
            : /^\d+-\d+$/.test(String(item.period))
              ? `T${String(item.period).replace('-', '–')}`
              : 'T'}
        </div>

        {/* Center: Subject title, teacher badge with person icon, note */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 xs:gap-2 flex-wrap">
            <h4
              className={`font-display font-black text-sm xs:text-base sm:text-lg leading-tight tracking-tight truncate ${
                isCurrent
                  ? 'text-[var(--fg)]'
                  : isPast
                    ? 'text-[var(--fg-muted)] line-through decoration-[var(--fg-faint)]'
                    : 'text-[var(--fg)]'
              }`}
            >
              {subjectName}
            </h4>

            {isCurrent && (
              <span className="text-[11px] font-mono font-bold text-[var(--accent)] tabular-nums shrink-0">
                {language === 'vi' ? `Còn ${remainingMinutes}p` : `${remainingMinutes}m left`}
              </span>
            )}

            {isPast && (
              <span className="text-[11px] font-semibold text-[var(--fg-faint)] shrink-0">
                {language === 'vi' ? 'Đã xong' : 'Done'}
              </span>
            )}
          </div>

          {/* Teacher & Note */}
          <div className="flex items-center gap-x-2.5 gap-y-1 flex-wrap mt-1 text-xs font-semibold text-[var(--fg-secondary)]">
            {className && (
              <span className="text-[var(--fg-muted)] shrink-0">
                {className}
              </span>
            )}
            <span className="inline-flex items-center gap-1 shrink-0">
              <User className="w-3.5 h-3.5 text-[var(--fg-muted)] shrink-0" />
              <span className="truncate max-w-[140px] sm:max-w-[200px]">
                {displayTeacher}
              </span>
            </span>
            {item.note && (
              <span className="text-[11px] sm:text-xs text-[var(--fg-muted)] font-medium truncate max-w-[160px] sm:max-w-[240px]">
                {item.note}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Right: Plain time and room metadata */}
      <div className="text-right shrink-0 flex flex-col items-end gap-0.5 relative z-10">
        <span
          className={`text-xs sm:text-[13px] font-mono font-extrabold tabular-nums whitespace-nowrap ${
            isCurrent
              ? 'text-[var(--accent)]'
              : isPast
                ? 'text-[var(--fg-faint)] line-through'
                : 'text-[var(--fg)]'
          }`}
        >
          {displayTime}
        </span>
        {item.room && (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold whitespace-nowrap text-[var(--fg-muted)]">
            <MapPin className="w-3 h-3 shrink-0" />
            <span className="truncate max-w-[110px] xs:max-w-[130px]">{formatRoomBadge(item.room, language)}</span>
          </span>
        )}
      </div>
    </motion.div>
  );
};
