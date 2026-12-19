import React, { useMemo } from 'react';
import { motion } from 'framer-motion';
import { ScheduleData, Language, DayKey } from '../types/schedule';
import { VietnamTimeInfo, getDateStatus } from '../utils/vietnamTime';
import { Clock, MapPin } from './icons';
import { detectSpecialDayTheme, formatRoomBadge, getSpecialDayVisual } from '../utils/specialDays';

interface SingleSubjectFocusScreenProps {
  scheduleData: ScheduleData;
  language: Language;
  vnTime: VietnamTimeInfo;
  selectedDay: DayKey;
  onOpenRoomSelector: () => void;
}

export const SingleSubjectFocusScreen: React.FC<SingleSubjectFocusScreenProps> = ({
  scheduleData,
  language,
  vnTime,
  selectedDay,
  onOpenRoomSelector
}) => {
  const currentSchedule = scheduleData;
  const dayData = currentSchedule.weekSchedule.find(d => d.dayKey === selectedDay) || currentSchedule.weekSchedule[0];
  const dateStatus = getDateStatus(dayData.date, vnTime.dateStr);
  const isToday = dateStatus === 'today';

  // Find all active periods for the day
  const allPeriods = useMemo(() => {
    return [...dayData.morning, ...dayData.afternoon].filter(item => item.type !== 'break');
  }, [dayData]);

  const currentTotalMinutes = vnTime.totalMinutes;

  // Find ONLY the currently active live subject or starting session
  const liveState = useMemo(() => {
    if (!isToday) {
      // Viewing a day other than today: show first session of that day as scheduled preview
      const first = allPeriods[0];
      return {
        status: 'scheduled' as const,
        item: first || null,
        badgeText: language === 'vi' ? 'Tiết học dự kiến' : 'Scheduled Session',
        timeRemainingText: first ? first.time : '',
        progressPercent: 0
      };
    }

    let activeItem = null;
    let nextStartingItem = null;
    let progressPercent = 0;
    let remainingMinutes = 0;
    let minutesUntilStart = 0;

    for (let i = 0; i < allPeriods.length; i++) {
      const p = allPeriods[i];
      const [sh, sm] = (p.startTime || '').split(':').map(Number);
      const [eh, em] = (p.endTime || '').split(':').map(Number);
      const startMin = (sh || 0) * 60 + (sm || 0);
      const endMin = (eh || 0) * 60 + (em || 0);

      // Subject is currently live right now
      if (currentTotalMinutes >= startMin && currentTotalMinutes < endMin) {
        activeItem = p;
        const duration = endMin - startMin;
        const elapsed = currentTotalMinutes - startMin;
        remainingMinutes = endMin - currentTotalMinutes;
        progressPercent = duration > 0 ? Math.min(100, Math.max(0, Math.round((elapsed / duration) * 100))) : 0;
        break;
      } else if (currentTotalMinutes < startMin && !nextStartingItem) {
        nextStartingItem = p;
        minutesUntilStart = startMin - currentTotalMinutes;
      }
    }

    if (activeItem) {
      return {
        status: 'live' as const,
        item: activeItem,
        badgeText: language === 'vi' ? `Đang diễn ra, còn ${remainingMinutes} phút` : `Live, ${remainingMinutes}m left`,
        timeRemainingText: `${remainingMinutes}m`,
        progressPercent
      };
    }

    if (nextStartingItem) {
      return {
        status: 'starting-soon' as const,
        item: nextStartingItem,
        badgeText: language === 'vi' ? `Sắp bắt đầu, còn ${minutesUntilStart} phút` : `Starts in ${minutesUntilStart}m`,
        timeRemainingText: `${minutesUntilStart}m`,
        progressPercent: 0
      };
    }

    return {
      status: 'concluded' as const,
      item: null,
      badgeText: language === 'vi' ? 'HÔM NAY KHÔNG CÒN TIẾT HỌC' : 'ALL SESSIONS CONCLUDED',
      timeRemainingText: '',
      progressPercent: 100
    };
  }, [allPeriods, currentTotalMinutes, isToday, language]);

  const subject = liveState.item;
  const isExam = subject?.type === 'exam';
  const isFestival = subject?.type === 'festival';
  const isHoliday = subject?.type === 'holiday' || (allPeriods.length > 0 && allPeriods.every(i => i.type === 'holiday'));
  const subjectName = subject ? (language === 'vi' ? subject.subjectVi : subject.subjectEn) : null;
  const className = subject ? (language === 'vi' ? (subject.classNameVi || currentSchedule.gradeTitleVi) : (subject.classNameEn || currentSchedule.gradeTitleEn)) : '';
  const teacher = isExam && subject?.teacher === 'Giám thị'
    ? (language === 'vi' ? 'Giám thị' : 'Proctor')
    : isHoliday
      ? (language === 'vi' ? 'Nghỉ toàn trường' : 'School Closed')
      : (subject?.teacher || (language === 'vi' ? 'Chưa phân công' : 'TBA'));
  const displayRoom = (subject?.type === 'exam' || subject?.type === 'festival') && subject.room
    ? formatRoomBadge(subject.room, language)
    : formatRoomBadge(currentSchedule.room, language);
  const specialVisual = (isFestival || isHoliday)
    ? getSpecialDayVisual(subject?.eventTheme || detectSpecialDayTheme(`${subject?.subjectVi || ''} ${subject?.note || ''}`))
    : null;
  const isSpecial = isExam || isFestival || isHoliday;

  if (isSpecial && subject) {
    const ink = isExam ? '#78350f' : (specialVisual?.inkColor || '#2a3642');
    const muted = isExam ? '#574224' : (specialVisual?.mutedColor || '#46515c');
    const bg = isExam ? '#f9f2e4' : (specialVisual?.surfaceBg || '#f3f5f7');
    const stub = isExam ? '#f0e3c7' : (specialVisual?.stubBg || '#e6eaee');
    const border = isExam ? 'rgba(120, 53, 15, 0.20)' : (specialVisual?.borderColor || 'rgba(42, 54, 66, 0.20)');
    const rule = isExam ? 'rgba(120, 53, 15, 0.12)' : (specialVisual?.ruleColor || 'rgba(42, 54, 66, 0.12)');
    const imgSrc = isExam ? '/illustrations/exam.webp' : specialVisual?.illustrationSrc;
    const imgW = isExam ? 800 : specialVisual?.illustrationWidth;
    const imgH = isExam ? 426 : specialVisual?.illustrationHeight;
    const focusMeta = [
      isHoliday ? (language === 'vi' ? 'Cả ngày' : 'All day') : (subject.eventTime || subject.time),
      displayRoom,
      teacher
    ].filter(Boolean).join(', ');

    return (
      <div className="w-full flex justify-center items-center my-auto py-4 sm:py-8 select-text">
        <motion.article
          initial={{ opacity: 0, transform: 'translate3d(0, 8px, 0)' }}
          animate={{ opacity: 1, transform: 'translate3d(0, 0, 0)' }}
          transition={{ duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
          style={{ backgroundColor: bg, borderColor: border }}
          className="w-full max-w-[92vw] sm:max-w-xl md:max-w-2xl mx-auto rounded-[16px] border overflow-hidden"
        >
          {imgSrc && (
            <div className="px-6 pt-8 pb-2 flex items-center justify-center">
              <img
                src={imgSrc}
                alt=""
                width={imgW}
                height={imgH}
                loading="eager"
                decoding="async"
                className="w-auto h-auto max-h-[190px] sm:max-h-[230px] max-w-full object-contain select-none"
              />
            </div>
          )}

          <div className="p-6 sm:p-9 pt-3 sm:pt-4 space-y-3 text-center">
            <h1
              className="text-3xl sm:text-5xl font-display font-black tracking-[-0.025em] leading-[1.06] text-balance"
              style={{ color: ink }}
            >
              {subjectName}
            </h1>

            <p className="text-sm sm:text-base font-bold tabular-nums m-0" style={{ color: muted }}>
              {focusMeta}
            </p>

            {!isHoliday && (
              <div className="pt-1 flex justify-center">
                <span
                  className="px-2.5 py-1 rounded-[6px] text-xs font-extrabold leading-none tabular-nums"
                  style={{
                    backgroundColor: liveState.status === 'live' ? 'var(--accent)' : stub,
                    color: liveState.status === 'live' ? '#ffffff' : ink
                  }}
                >
                  {liveState.badgeText}
                </span>
              </div>
            )}

            {liveState.status === 'live' && (
              <div className="pt-3 max-w-md mx-auto space-y-1.5" style={{ borderColor: rule }}>
                <div className="h-2 w-full overflow-hidden rounded-[2px]" style={{ backgroundColor: stub }}>
                  <motion.div
                    className="h-full origin-left"
                    style={{ backgroundColor: ink }}
                    initial={{ transform: 'scaleX(0)' }}
                    animate={{ transform: `scaleX(${liveState.progressPercent / 100})` }}
                    transition={{ duration: 0.45, ease: [0.23, 1, 0.32, 1] }}
                  />
                </div>
                <div className="flex justify-between text-xs font-extrabold tabular-nums" style={{ color: muted }}>
                  <span>{subject.startTime}</span>
                  <span style={{ color: ink }}>{subject.endTime}</span>
                </div>
              </div>
            )}
          </div>
        </motion.article>
      </div>
    );
  }

  return (
    <div className="w-full flex justify-center items-center my-auto py-4 sm:py-8 select-none">
      <motion.div
        layout
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
        className="w-fit min-w-[300px] max-w-[92vw] sm:max-w-xl md:max-w-2xl mx-auto rounded-[28px] px-6 py-8 sm:px-12 sm:py-10 text-center overflow-hidden shadow-puffy space-y-4 sm:space-y-5 flex flex-col items-center justify-center border-[1.5px] od-glass border-[var(--border)]"
      >
        {/* Quick Room & Clock Pills */}
        <div className="flex items-center justify-center gap-2 text-xs font-bold text-[var(--fg-muted)]">
          <span className="flex items-center gap-1.5 bg-[var(--surface-solid)] px-3 py-1 rounded-full border border-[var(--border)] shadow-xs">
            <MapPin className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span>{displayRoom}</span>
          </span>
          <span className="flex items-center gap-1.5 bg-[var(--surface-solid)] px-3 py-1 rounded-full border border-[var(--border)] shadow-xs">
            <Clock className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="font-mono tabular-nums">{vnTime.timeStr}</span>
          </span>
        </div>

        {/* Status Pill */}
        <div className="inline-flex items-center gap-2 flex-wrap justify-center">
          {liveState.status === 'live' ? (
            <span className="chip-peach px-4 py-1.5 rounded-full text-xs font-mono font-bold tracking-wider uppercase shadow-xs tabular-nums flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[var(--accent)] animate-pulse" />
              {liveState.badgeText}
            </span>
          ) : liveState.status === 'starting-soon' ? (
            <span className="chip-butter px-4 py-1.5 rounded-full text-xs font-mono font-bold tracking-wider uppercase shadow-xs tabular-nums flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-[#7a5f12] animate-pulse" />
              {liveState.badgeText}
            </span>
          ) : (
            <span className="bg-[var(--surface-solid)] text-[var(--fg-muted)] px-4 py-1.5 rounded-full text-xs font-mono font-bold tracking-wider uppercase border border-[var(--border)] shadow-xs">
              {liveState.badgeText}
            </span>
          )}
        </div>

        {/* ONLY THE 1 LIVE SUBJECT (OR VACANT STATE) */}
        {subject ? (
          <div className="space-y-3 sm:space-y-4 max-w-2xl mx-auto w-full pt-1">
            {typeof subject.period === 'number' && (
              <span className="text-xs uppercase font-mono text-[var(--fg-muted)] tracking-widest block font-bold tabular-nums">
                {language === 'vi' ? `Tiết ${subject.period}` : `Period ${subject.period}`} · {subject.eventTime || subject.time}
              </span>
            )}

            <h1 className="text-4xl sm:text-6xl font-display font-black tracking-tight leading-tight text-[var(--fg)]">
              {subjectName}
            </h1>

            <div className="pt-1 text-base sm:text-lg text-[var(--fg-secondary)] font-semibold flex items-center justify-center gap-2 flex-wrap">
              <span className="text-[var(--fg)] font-bold">{className}</span>
              <span className="text-[var(--fg-faint)]">·</span>
              <span>{teacher}</span>
            </div>

            {subject.note && (
              <div className="text-xs font-mono text-[var(--fg-muted)] pt-0.5">
                {subject.note}
              </div>
            )}

            {/* Real-time Hairline Progress Track (for live subject) */}
            {liveState.status === 'live' && (
              <div className="max-w-md mx-auto mt-6 space-y-2">
                <div className="h-2 w-full bg-[var(--bg-subtle)] overflow-hidden rounded-full border border-[var(--border)]/40">
                  <motion.div 
                    className="h-full bg-[var(--accent)] rounded-full"
                    initial={{ width: 0 }}
                    animate={{ width: `${liveState.progressPercent}%` }}
                    transition={{ duration: 0.8, ease: 'easeOut' }}
                  />
                </div>
                <div className="flex justify-between text-xs font-mono font-bold text-[var(--fg-muted)] tabular-nums">
                  <span>{subject.startTime}</span>
                  <span className="text-[var(--fg)]">{subject.endTime}</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          /* Vacant / No Live Subject State */
          <div className="space-y-3 max-w-lg mx-auto w-full pt-1">
            <h2 className="text-2xl sm:text-3xl font-display font-black text-[var(--fg)] tracking-tight">
              {language === 'vi' ? `Hiện không có tiết học nào đang diễn ra` : `No Class Currently in Session`}
            </h2>
            <p className="text-sm text-[var(--fg-secondary)] max-w-md mx-auto leading-relaxed">
              {language === 'vi' 
                ? `Phòng ${currentSchedule.room} hiện đang trống hoặc đã kết thúc các tiết học trong ngày.`
                : `Room ${currentSchedule.room} is currently unoccupied or all sessions have concluded.`}
            </p>
            <div className="pt-3">
              <button
                type="button"
                onClick={onOpenRoomSelector}
                className="btn-cozy px-6 py-2.5 rounded-2xl text-xs font-mono font-bold uppercase tracking-wider text-[var(--fg)] transition cursor-pointer shadow-xs"
              >
                {language === 'vi' ? 'Đổi phòng / Chọn lớp' : 'Change Room / Class'}
              </button>
            </div>
          </div>
        )}

      </motion.div>
    </div>
  );
};
