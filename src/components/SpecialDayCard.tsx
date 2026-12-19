import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { Language, ScheduleItem } from '../types/schedule';
import {
  detectSpecialDayTheme,
  formatRoomBadge,
  getSpecialDayVisual,
  SpecialDayVisual
} from '../utils/specialDays';

interface SpecialDayCardProps {
  item: ScheduleItem;
  language: Language;
  variant: 'full' | 'session';
  dateStr?: string;
  timeRange?: string;
  defaultRoom?: string;
  onCelebrate?: (e: React.MouseEvent<HTMLButtonElement>, colors: string[]) => void;
}

const EN_SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

function formatCompactDate(dateStr: string | undefined, language: Language): string {
  if (!dateStr) return '';
  const match = dateStr.trim().match(/^(\d{1,2})[/\-.](\d{1,2})(?:[/\-.](\d{2,4}))?/);
  if (!match) return dateStr.trim();
  const day = parseInt(match[1], 10);
  const monthNum = parseInt(match[2], 10);
  const yearRaw = match[3] || '';
  const year = yearRaw.length === 2 ? `20${yearRaw}` : yearRaw;
  if (language === 'vi') {
    return year ? `${day}/${monthNum}/${year}` : `${day}/${monthNum}`;
  }
  const monthName = EN_SHORT_MONTHS[monthNum - 1] || String(monthNum);
  return year ? `${day} ${monthName} ${year}` : `${day} ${monthName}`;
}

/**
 * Bold flat geometric poster artwork used only for the two themes
 * whose raster illustrations are pending quota reset (newyear, celebration).
 */
const FlatGeometricPoster: React.FC<{ motif: SpecialDayVisual['motif']; sizeClass: string }> = ({
  motif,
  sizeClass
}) => {
  if (motif === 'newyear') {
    return (
      <svg
        aria-hidden="true"
        focusable="false"
        viewBox="0 0 280 220"
        className={`select-none ${sizeClass}`}
      >
        <g>
          {/* Left secondary burst */}
          <circle cx="72" cy="112" r="9" fill="#c95843" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => {
            const rad = (deg * Math.PI) / 180;
            return (
              <line
                key={`l-${deg}`}
                x1={72 + Math.cos(rad) * 18}
                y1={112 + Math.sin(rad) * 18}
                x2={72 + Math.cos(rad) * (deg % 90 === 0 ? 44 : 32)}
                y2={112 + Math.sin(rad) * (deg % 90 === 0 ? 44 : 32)}
                stroke={deg % 90 === 0 ? '#49769d' : '#d1a03e'}
                strokeWidth={deg % 90 === 0 ? 6 : 5}
                strokeLinecap="round"
              />
            );
          })}
          {/* Primary centered burst */}
          <circle cx="158" cy="86" r="14" fill="#d1a03e" />
          {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg, idx) => {
            const rad = (deg * Math.PI) / 180;
            const len = idx % 2 === 0 ? 68 : 48;
            return (
              <line
                key={`m-${deg}`}
                x1={158 + Math.cos(rad) * 24}
                y1={86 + Math.sin(rad) * 24}
                x2={158 + Math.cos(rad) * len}
                y2={86 + Math.sin(rad) * len}
                stroke={idx % 3 === 0 ? '#1e4163' : idx % 3 === 1 ? '#d1a03e' : '#c95843'}
                strokeWidth={idx % 2 === 0 ? 8 : 6}
                strokeLinecap="round"
              />
            );
          })}
          {/* Confetti triangles and bars */}
          <polygon points="108,176 126,158 134,186" fill="#1e4163" />
          <polygon points="212,158 232,148 228,172" fill="#c95843" />
          <rect x="150" y="176" width="38" height="10" rx="5" fill="#49769d" transform="rotate(-12 169 181)" />
          <rect x="76" y="178" width="22" height="10" rx="5" fill="#d1a03e" transform="rotate(18 87 183)" />
          <circle cx="228" cy="52" r="8" fill="#49769d" />
          <circle cx="96" cy="48" r="6" fill="#d1a03e" />
        </g>
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 280 220"
      className={`select-none ${sizeClass}`}
    >
      <g>
        {/* Top festoon bunting */}
        <path d="M24,38 Q140,78 256,38" fill="none" stroke="#7f2238" strokeWidth="3.5" strokeLinecap="round" />
        <polygon points="44,45 78,56 54,96" fill="#d4674a" />
        <polygon points="94,58 128,63 108,104" fill="#d9a133" />
        <polygon points="146,63 180,58 166,104" fill="#7f2238" />
        <polygon points="196,55 230,45 220,96" fill="#ebb9c3" />
        {/* Flat bouquet rosettes */}
        <rect x="134" y="132" width="12" height="66" rx="4" fill="#3f7358" />
        <rect x="108" y="138" width="10" height="58" rx="4" fill="#3f7358" transform="rotate(-18 113 167)" />
        <rect x="162" y="138" width="10" height="58" rx="4" fill="#3f7358" transform="rotate(18 167 167)" />
        <ellipse cx="102" cy="176" rx="22" ry="11" fill="#3f7358" transform="rotate(-24 102 176)" />
        <ellipse cx="178" cy="176" rx="22" ry="11" fill="#3f7358" transform="rotate(24 178 176)" />
        <circle cx="140" cy="130" r="24" fill="#d9a133" />
        <circle cx="140" cy="130" r="10" fill="#7f2238" />
        <circle cx="96" cy="144" r="20" fill="#d4674a" />
        <circle cx="96" cy="144" r="8" fill="#fdf2f4" />
        <circle cx="184" cy="144" r="20" fill="#ebb9c3" />
        <circle cx="184" cy="144" r="8" fill="#7f2238" />
        {/* Geometric wrap */}
        <polygon points="118,170 162,170 148,204 132,204" fill="#7f2238" />
        <circle cx="62" cy="118" r="6" fill="#d9a133" />
        <circle cx="222" cy="118" r="6" fill="#d4674a" />
      </g>
    </svg>
  );
};

export const SpecialDayCard: React.FC<SpecialDayCardProps> = ({
  item,
  language,
  variant,
  dateStr,
  timeRange,
  defaultRoom,
  onCelebrate
}) => {
  const prefersReducedMotion = useReducedMotion();
  const [celebrated, setCelebrated] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const isHoliday = item.type === 'holiday' || /nghỉ lễ|holiday/i.test(item.subjectVi) || /holiday/i.test(item.subjectEn);
  const theme = item.eventTheme || detectSpecialDayTheme(`${item.subjectVi} ${item.note || ''}`);
  const visual = getSpecialDayVisual(theme);

  const title = language === 'vi' ? item.subjectVi : item.subjectEn;
  const compactDate = variant === 'full' ? formatCompactDate(dateStr, language) : '';
  const displayTime = item.eventTime || timeRange || '';

  const showExplicitRoom = useMemo(() => {
    if (isHoliday || !item.room) return false;
    const roomClean = item.room.trim().toLowerCase();
    if (!roomClean) return false;
    if (defaultRoom && roomClean === defaultRoom.trim().toLowerCase()) return false;
    return true;
  }, [defaultRoom, isHoliday, item.room]);

  const metaLine = [
    compactDate,
    displayTime,
    showExplicitRoom && item.room ? formatRoomBadge(item.room, language) : ''
  ].filter(Boolean).join(', ');

  const actionLabel = celebrated
    ? (isHoliday
        ? (language === 'vi' ? 'Đã mừng lễ' : 'Celebrated')
        : (language === 'vi' ? 'Đã tung hoa' : 'Celebrated'))
    : (isHoliday
        ? (language === 'vi' ? 'Mừng lễ' : 'Celebrate')
        : (language === 'vi' ? 'Tung hoa' : 'Celebrate'));

  const handleActionClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (onCelebrate && !prefersReducedMotion) {
      onCelebrate(e, visual.confettiColors);
    }
    setCelebrated(true);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setCelebrated(false);
    }, 1600);
  };

  const cssVars = {
    '--sd-surface': visual.surfaceBg,
    '--sd-border': visual.borderColor,
    '--sd-ink': visual.inkColor,
    '--sd-muted': visual.mutedColor,
    '--sd-rule': visual.ruleColor,
    '--sd-stub': visual.stubBg,
    '--sd-accent': visual.accentBg,
    '--sd-accent-fg': visual.accentFg
  } as React.CSSProperties;

  const artwork = visual.illustrationSrc ? (
    <img
      src={visual.illustrationSrc}
      alt=""
      width={visual.illustrationWidth}
      height={visual.illustrationHeight}
      loading="eager"
      decoding="async"
      className={
        variant === 'full'
          ? 'w-auto h-auto max-h-[210px] sm:max-h-[260px] max-w-full object-contain mx-auto select-none'
          : 'w-auto h-auto max-h-[195px] sm:max-h-[230px] max-w-full object-contain mx-auto select-none'
      }
    />
  ) : (
    <FlatGeometricPoster
      motif={visual.motif}
      sizeClass={
        variant === 'full'
          ? 'w-auto max-h-[200px] sm:max-h-[245px] max-w-full mx-auto'
          : 'w-auto max-h-[185px] sm:max-h-[215px] max-w-full mx-auto'
      }
    />
  );

  if (variant === 'full') {
    return (
      <motion.article
        initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, transform: 'translate3d(0, 8px, 0)' }}
        animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, transform: 'translate3d(0, 0, 0)' }}
        transition={{ duration: prefersReducedMotion ? 0.14 : 0.24, ease: [0.23, 1, 0.32, 1] }}
        style={{
          ...cssVars,
          backgroundColor: visual.surfaceBg,
          borderColor: visual.borderColor
        }}
        className="special-day-card relative overflow-hidden rounded-[16px] border select-text"
      >
        <div className="special-day-layout--full">
          <div className="p-6 pt-3 sm:p-10 sm:pr-4 flex flex-col items-start justify-center gap-4">
            <h3
              className="font-display font-black text-[2rem] sm:text-[2.75rem] leading-[1.04] tracking-[-0.025em] text-balance"
              style={{ color: visual.inkColor }}
            >
              {title}
            </h3>

            {metaLine && (
              <p
                className="text-sm sm:text-base font-bold tabular-nums m-0"
                style={{ color: visual.mutedColor }}
              >
                {metaLine}
              </p>
            )}

            {onCelebrate && (
              <button
                type="button"
                data-state={celebrated ? 'done' : 'idle'}
                onClick={handleActionClick}
                aria-label={`${actionLabel}: ${title}`}
                className="special-day-btn text-[13px] font-extrabold mt-1"
              >
                <span>{actionLabel}</span>
              </button>
            )}
          </div>

          <div className="special-day-art--full flex items-center justify-center">
            {artwork}
          </div>
        </div>

        <span className="sr-only" role="status" aria-live="polite">
          {celebrated ? actionLabel : ''}
        </span>
      </motion.article>
    );
  }

  return (
    <motion.article
      initial={prefersReducedMotion ? { opacity: 0 } : { opacity: 0, transform: 'translate3d(0, 8px, 0)' }}
      animate={prefersReducedMotion ? { opacity: 1 } : { opacity: 1, transform: 'translate3d(0, 0, 0)' }}
      transition={{ duration: prefersReducedMotion ? 0.14 : 0.24, ease: [0.23, 1, 0.32, 1] }}
      style={{
        ...cssVars,
        backgroundColor: visual.surfaceBg,
        borderColor: visual.borderColor
      }}
      className="special-day-card relative overflow-hidden rounded-[14px] border select-text"
    >
      <div className="px-6 pt-6 pb-2 sm:px-7 sm:pt-7 sm:pb-2 flex items-center justify-center">
        {artwork}
      </div>

      <div className="px-5 pt-2 pb-5 sm:px-6 sm:pt-3 sm:pb-6 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h4
            className="font-display font-black text-[1.45rem] sm:text-[1.75rem] leading-[1.08] tracking-[-0.02em] text-balance"
            style={{ color: visual.inkColor }}
          >
            {title}
          </h4>

          {metaLine && (
            <p
              className="text-xs sm:text-sm font-bold tabular-nums m-0"
              style={{ color: visual.mutedColor }}
            >
              {metaLine}
            </p>
          )}
        </div>

        {onCelebrate && (
          <button
            type="button"
            data-state={celebrated ? 'done' : 'idle'}
            onClick={handleActionClick}
            aria-label={`${actionLabel}: ${title}`}
            className="special-day-btn text-[13px] font-extrabold shrink-0"
          >
            <span>{actionLabel}</span>
          </button>
        )}
      </div>

      <span className="sr-only" role="status" aria-live="polite">
        {celebrated ? actionLabel : ''}
      </span>
    </motion.article>
  );
};
