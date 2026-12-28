import React, { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Language, ViewMode, DayKey, ScheduleData, WeekTabInfo, INITIAL_ROOMS, INITIAL_CLASSES, RoomInfo } from './types/schedule';
import { getFallbackRoomSchedule } from './data/scheduleData';
import { fetchLiveRoomSchedule, fetchLiveSchedule, getAllSheetTabs } from './services/googleSheetService';
import { Navbar } from './components/Navbar';
import { MinimalHeaderCard } from './components/MinimalHeaderCard';
import { TimelineView } from './components/TimelineView';
import { WeeklyMatrixView } from './components/WeeklyMatrixView';
import { TeacherModal } from './components/TeacherModal';
import { RoomSelectorModal } from './components/RoomSelectorModal';
import { SingleSubjectFocusScreen } from './components/SingleSubjectFocusScreen';
import { IntroVideoLoader } from './components/IntroVideoLoader';
import { ScreensaverVideoLoop } from './components/ScreensaverVideoLoop';
import { NotificationPermissionModal } from './components/NotificationPermissionModal';
import { getVietnamTime, VietnamTimeInfo, getDateStatus } from './utils/vietnamTime';
import { checkAndTriggerEveningReminder } from './utils/notificationService';
import { initCreamyKeyboardListener } from './utils/audio';

const ROOM_CACHE_PREFIX = 'tis_room_cache_v3_';

const DAY_OF_WEEK_MAP: Record<number, DayKey> = {
  0: 'sun',
  1: 'mon',
  2: 'tue',
  3: 'wed',
  4: 'thu',
  5: 'fri',
  6: 'sat',
};

import {
  CLASS_TO_ROOM_MAP,
  ROOM_TO_CLASS_MAP,
  isKnownRoom,
  isKnownClass,
  ParsedRoute,
  parsePath
} from './utils/routeUtils';

export {
  CLASS_TO_ROOM_MAP,
  ROOM_TO_CLASS_MAP,
  isKnownRoom,
  isKnownClass,
  type ParsedRoute,
  parsePath
};

export interface AppProps {
  initialUrl?: string;
}

export const App: React.FC<AppProps> = ({ initialUrl }) => {
  const location = useLocation();
  const navigate = useNavigate();

  const currentPath = typeof window !== 'undefined' ? window.location.pathname : (initialUrl || location?.pathname || '/');
  const initialRoute = parsePath(currentPath);

  // View Type: 'room' (single live subject only) vs 'class' (full timetable schedule like normal)
  const [viewType, setViewType] = useState<'room' | 'class'>(initialRoute.viewType);
  const [selectedRoomId, setSelectedRoomId] = useState<string>(initialRoute.roomId);
  const [selectedClassId, setSelectedClassId] = useState<string>(initialRoute.classId);
  const [language, setLanguage] = useState<Language>(initialRoute.lang);

  const [scheduleData, setScheduleData] = useState<ScheduleData | null>(() => {
    try {
      const route = parsePath(currentPath);
      if (!route.isValid) {
        return null;
      }
      const target = route.viewType === 'room' ? route.roomId : (CLASS_TO_ROOM_MAP[route.classId] || route.roomId);
      return getFallbackRoomSchedule(target);
    } catch (e) {
      return getFallbackRoomSchedule('504');
    }
  });

  const [viewMode, setViewMode] = useState<ViewMode>(() => {
    if (typeof window === 'undefined') return 'timeline';
    try {
      const params = new URLSearchParams(window.location.search);
      const p = params.get('view');
      if (p === 'grid' || p === 'matrix' || params.get('day') === 'all') return 'grid';
    } catch (e) {}
    return 'timeline';
  });
  const [selectedDay, setSelectedDay] = useState<DayKey>(() => {
    if (typeof window === 'undefined') return 'mon';
    try {
      const p = new URLSearchParams(window.location.search).get('day');
      if (p === 'mon' || p === 'tue' || p === 'wed' || p === 'thu' || p === 'fri' || p === 'sat' || p === 'sun') {
        return p as DayKey;
      }
    } catch (e) {}
    return 'mon';
  });
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [vnTime, setVnTime] = useState<VietnamTimeInfo>(getVietnamTime());
  
  // Cinematic Intro Video Loader: Prioritize loading the video first before any components
  const [showIntroVideo, setShowIntroVideo] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const searchParams = new URLSearchParams(window.location.search);
      if (searchParams.get('nointro') === '1' || searchParams.get('skipintro') === '1') return false;
      if (sessionStorage.getItem('tis_intro_seen') === 'true') return false;
      if (typeof navigator !== 'undefined' && !navigator.onLine) return false;
      const conn = (navigator as any)?.connection;
      if (conn && (conn.saveData || conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g')) {
        return false;
      }
    } catch (e) {}
    return true;
  });
  const [isRoomModalOpen, setIsRoomModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return new URLSearchParams(window.location.search).get('modal') === 'class';
    } catch (e) {}
    return false;
  });

  const [isTeacherModalOpen, setIsTeacherModalOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return new URLSearchParams(window.location.search).get('modal') === 'teacher';
    } catch (e) {}
    return false;
  });
  const [availableWeeks, setAvailableWeeks] = useState<WeekTabInfo[]>([]);
  const [selectedWeekGid, setSelectedWeekGid] = useState<string>('');
  const [rooms] = useState<RoomInfo[]>(INITIAL_ROOMS);

  // Full-Screen Minimal Focus Mode State
  const [isMinimalMode, setIsMinimalMode] = useState<boolean>(false);

  // 10s Inactivity Ambient Screensaver State & Dev Console Test Mode
  const [isScreensaverActive, setIsScreensaverActive] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const p = new URLSearchParams(window.location.search);
      if (p.get('screensaver') === '1') return true;
    } catch (e) {}
    return false;
  });
  const [isScreensaverLocked, setIsScreensaverLocked] = useState<boolean>(false);
  const isScreensaverLockedRef = useRef<boolean>(false);

  // Dev Console Test Helper: Allows user to lock the loop so it cannot be stopped except via console command
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const startTest = () => {
      setShowIntroVideo(false);
      isScreensaverLockedRef.current = true;
      setIsScreensaverLocked(true);
      setIsScreensaverActive(true);
      if (import.meta.env.DEV) {
        console.log(
          '%c[Screensaver Test Mode] 🔒 Video loop & clock are locked!\nNormal mouse, keyboard, click, and touch activities will NOT stop it.\n\n👉 To exit test mode, run in console: stopLoop() or screensaver.stop()',
          'color: #ee5421; font-weight: bold; font-size: 13px;'
        );
      }
    };

    const stopTest = () => {
      isScreensaverLockedRef.current = false;
      setIsScreensaverLocked(false);
      setIsScreensaverActive(false);
      if (import.meta.env.DEV) {
        console.log(
          '%c[Screensaver Test Mode] 🔓 Video loop unlocked and dismissed.\nNormal 10s idle behavior is restored.',
          'color: #22c55e; font-weight: bold; font-size: 13px;'
        );
      }
    };

    window.startLoop = startTest;
    window.stopLoop = stopTest;
    window.startloop = startTest;
    window.stoploop = stopTest;
    window.lockScreensaver = startTest;
    window.unlockScreensaver = stopTest;
    window.lockscreensaver = startTest;
    window.unlockscreensaver = stopTest;
    window.screensaver = {
      start: startTest,
      stop: stopTest,
      lock: startTest,
      unlock: stopTest,
      startloop: startTest,
      stoploop: stopTest,
      isLocked: () => isScreensaverLockedRef.current,
    };

    if (import.meta.env.DEV) {
      console.log(
        '%c💡 [Screensaver Dev Helper] Test mode available!\nType startLoop() or startloop() to lock the screensaver loop indefinitely.\nType stopLoop() or stoploop() to stop.',
        'color: #ee5421; font-weight: 600;'
      );
    }

    return () => {
      delete window.startLoop;
      delete window.stopLoop;
      delete window.startloop;
      delete window.stoploop;
      delete window.lockScreensaver;
      delete window.unlockScreensaver;
      delete window.lockscreensaver;
      delete window.unlockscreensaver;
      delete window.screensaver;
    };
  }, []);

  // 10s Inactivity Screensaver: Activates looping video with ambient time clock until user keyboard/mouse activity
  useEffect(() => {
    // If the initial intro video is actively playing on startup, wait until it finishes
    if (showIntroVideo) return;

    let idleTimer: ReturnType<typeof setTimeout> | null = null;

    const startIdleTimer = () => {
      if (idleTimer) clearTimeout(idleTimer);
      // 15 seconds of idle inactivity before ambient screensaver activates
      idleTimer = setTimeout(() => {
        setIsScreensaverActive(true);
      }, 15000);
    };

    const handleUserActivity = (e: Event) => {
      // In dev test lock mode, do not dismiss on activity
      if (isScreensaverLockedRef.current) return;

      // Allow clicking interactive screensaver buttons (e.g. Mute/Unmute audio, Fullscreen) without dismissing the screensaver
      if (e.target instanceof Element && e.target.closest('button, [data-interactive="true"]')) {
        return;
      }

      // Allow keyboard shortcuts 'm'/'M' (Audio toggle) and 'f'/'F' (Fullscreen toggle) without dismissing the screensaver
      if (e instanceof KeyboardEvent && (e.key === 'm' || e.key === 'M' || e.key === 'f' || e.key === 'F')) {
        return;
      }

      setIsScreensaverActive(false);
      startIdleTimer();
    };

    const events = ['mousemove', 'mousedown', 'keydown', 'touchstart', 'wheel', 'scroll'];
    events.forEach((evt) => {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    });

    startIdleTimer();

    return () => {
      if (idleTimer) clearTimeout(idleTimer);
      events.forEach((evt) => {
        window.removeEventListener(evt, handleUserActivity);
      });
    };
  }, [showIntroVideo]);

  // Creamy Mechanical Keyboard Interaction Sound Effect
  useEffect(() => {
    const cleanup = initCreamyKeyboardListener();
    return cleanup;
  }, []);

  const handleToggleMinimalMode = () => {
    setIsMinimalMode(prev => {
      const next = !prev;
      localStorage.setItem('tis_minimal_mode', String(next));
      return next;
    });
  };

  const handleIntroComplete = () => {
    try {
      sessionStorage.setItem('tis_intro_seen', 'true');
    } catch (e) {}
    setShowIntroVideo(false);
  };

  // Safe client-side mount initialization: load saved preferences
  useEffect(() => {
    try {
      if (localStorage.getItem('tis_minimal_mode') === 'true') {
        setIsMinimalMode(true);
      }
      localStorage.removeItem('tis_theme_pref');
      document.documentElement.classList.remove('dark');
      document.documentElement.setAttribute('data-theme', 'light');
      const route = parsePath(window.location.pathname);

      if (route.isValid) {
        const target = route.viewType === 'room' ? route.roomId : (CLASS_TO_ROOM_MAP[route.classId] || route.roomId);
        const cached = localStorage.getItem(`${ROOM_CACHE_PREFIX}${target}`);
        if (cached) {
          setScheduleData(JSON.parse(cached));
        }
      }
    } catch (e) {}
  }, []);

  // 1. Initialize day, load weeks & sync live schedule
  useEffect(() => {
    const currentVn = getVietnamTime();
    setVnTime(currentVn);
    
    const resolveDayForSchedule = (data: ScheduleData | null) => {
      const mapped = DAY_OF_WEEK_MAP[currentVn.dayOfWeek] || 'mon';
      if (!data || !data.weekSchedule.length) return mapped;
      const todayInSchedule = data.weekSchedule.find(d => getDateStatus(d.date, currentVn.dateStr) === 'today');
      if (todayInSchedule) return todayInSchedule.dayKey;
      if (data.weekSchedule.some(d => d.dayKey === mapped)) return mapped;
      return data.weekSchedule[0].dayKey;
    };

    const urlDay = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('day')
      : null;
    const hasExplicitUrlDay = urlDay === 'mon' || urlDay === 'tue' || urlDay === 'wed' || urlDay === 'thu' || urlDay === 'fri' || urlDay === 'sat' || urlDay === 'sun';

    if (!hasExplicitUrlDay) {
      setSelectedDay(resolveDayForSchedule(scheduleData));
    }

    getAllSheetTabs().then((tabs) => {
      setAvailableWeeks(tabs);
      const latestTab = tabs.find(t => t.isLatest) || tabs[tabs.length - 1];
      const latestGid = latestTab?.gid;
      if (latestGid) {
        setSelectedWeekGid(latestGid);
      }
      
      if (viewType === 'room') {
        if (!isKnownRoom(selectedRoomId)) return;
        fetchLiveRoomSchedule(latestGid, selectedRoomId).then((freshData) => {
          if (freshData) {
            try {
              localStorage.setItem(`${ROOM_CACHE_PREFIX}${selectedRoomId}`, JSON.stringify(freshData));
            } catch (e) {}
            setScheduleData(freshData);
            if (!hasExplicitUrlDay) setSelectedDay(resolveDayForSchedule(freshData));
          }
        }).catch((e) => console.warn('Initial live room sync fallback:', e));
      } else {
        if (!isKnownClass(selectedClassId)) return;
        fetchLiveSchedule(latestGid, selectedClassId).then((freshData) => {
          if (freshData) {
            try {
              localStorage.setItem(`${ROOM_CACHE_PREFIX}${selectedRoomId}`, JSON.stringify(freshData));
            } catch (e) {}
            setScheduleData(freshData);
            if (!hasExplicitUrlDay) setSelectedDay(resolveDayForSchedule(freshData));
          }
        }).catch((e) => console.warn('Initial live class sync fallback:', e));
      }
    }).catch((e) => console.warn('Tabs fetch fallback:', e));
  }, [selectedRoomId, selectedClassId, viewType]);

  // Synchronize route changes from browser navigation / back / forward / deep links
  useEffect(() => {
    const route = parsePath(location.pathname);

    if (route.lang !== language) {
      setLanguage(route.lang);
      localStorage.setItem('tis_language', route.lang);
    }

    if (route.viewType !== viewType) {
      setViewType(route.viewType);
    }

    if (route.roomId !== selectedRoomId) {
      setSelectedRoomId(route.roomId);
      localStorage.setItem('tis_selected_room', route.roomId);
      setIsRoomModalOpen(false);
    }

    if (route.classId !== selectedClassId) {
      setSelectedClassId(route.classId);
      localStorage.setItem('tis_selected_class', route.classId);
    }

    // Synchronously resolve fallback schedule data to avoid 404 flash
    if (route.isValid) {
      const target = route.viewType === 'room' ? route.roomId : (CLASS_TO_ROOM_MAP[route.classId] || route.roomId);
      const cached = localStorage.getItem(`${ROOM_CACHE_PREFIX}${target}`);
      if (cached) {
        try {
          setScheduleData(JSON.parse(cached));
        } catch (e) {
          setScheduleData(getFallbackRoomSchedule(target));
        }
      } else {
        const fallback = getFallbackRoomSchedule(target);
        if (fallback) {
          setScheduleData(fallback);
        }
      }
    } else {
      setScheduleData(null);
    }
  }, [location.pathname, navigate]);

  // Handle Room Selection: Navigates directly to Room Live View (Single live subject only)
  const handleSelectRoom = (roomId: string) => {
    const cleanId = roomId.trim().replace(/^room\s*/i, '').replace(/^p\.?\s*/i, '');
    setSelectedRoomId(cleanId);
    setViewType('room');
    localStorage.setItem('tis_selected_room', cleanId);
    setIsRoomModalOpen(false);

    const valid = isKnownRoom(cleanId);
    if (valid) {
      const fallback = getFallbackRoomSchedule(cleanId);
      setScheduleData(fallback);
    } else {
      setScheduleData(null);
    }

    const targetUrl = `/${language}/room/${cleanId}/live`;
    navigate(targetUrl);

    if (valid) {
      fetchLiveRoomSchedule(selectedWeekGid, cleanId).then((freshData) => {
        if (freshData) {
          try {
            localStorage.setItem(`${ROOM_CACHE_PREFIX}${cleanId}`, JSON.stringify(freshData));
          } catch (e) {}
          setScheduleData(freshData);
        }
      }).catch(err => console.warn('Room fetch live error:', err));
    }
  };

  // Handle Class Selection: Navigates to Class Timetable View (Full schedule as normal)
  const handleSelectClass = (classId: string, mappedRoomId?: string) => {
    const cleanRoom = mappedRoomId || CLASS_TO_ROOM_MAP[classId] || '504';
    setSelectedClassId(classId);
    setSelectedRoomId(cleanRoom);
    setViewType('class');
    localStorage.setItem('tis_selected_class', classId);
    localStorage.setItem('tis_selected_room', cleanRoom);
    setIsRoomModalOpen(false);

    const fallback = getFallbackRoomSchedule(cleanRoom);
    setScheduleData(fallback);

    const targetUrl = `/${language}/${classId}`;
    navigate(targetUrl);

    fetchLiveSchedule(selectedWeekGid, classId).then((freshData) => {
      if (freshData) {
        try {
          localStorage.setItem(`${ROOM_CACHE_PREFIX}${cleanRoom}`, JSON.stringify(freshData));
        } catch (e) {}
        setScheduleData(freshData);
      }
    }).catch(err => console.warn('Class fetch live error:', err));
  };

  // Handle Language Switch with Route Sync
  const handleLanguageChange = (newLang: Language) => {
    setLanguage(newLang);
    localStorage.setItem('tis_language', newLang);
    if (viewType === 'room') {
      navigate(`/${newLang}/room/${selectedRoomId}/live`);
    } else {
      navigate(`/${newLang}/${selectedClassId}`);
    }
  };

  // Handle Week Switch
  const handleSelectWeek = async (gid: string) => {
    setSelectedWeekGid(gid);
    try {
      if (viewType === 'room') {
        const freshData = await fetchLiveRoomSchedule(gid, selectedRoomId);
        if (freshData) setScheduleData(freshData);
      } else {
        const freshData = await fetchLiveSchedule(gid, selectedClassId);
        if (freshData) setScheduleData(freshData);
      }
    } catch (e) {
      console.warn('Week switch fetch fallback:', e);
    }
  };

  // Enforce permanent Cozy Cream Light Mode (Zero Dark Mode)
  useEffect(() => {
    document.documentElement.classList.remove('dark');
    document.documentElement.setAttribute('data-theme', 'light');
    try {
      localStorage.removeItem('tis_theme_pref');
    } catch (e) {}
  }, []);

  // Real-time ticker strictly in Vietnam Time (UTC+7) + Evening Reminder Check
  useEffect(() => {
    const interval = setInterval(() => {
      setVnTime(getVietnamTime());
      checkAndTriggerEveningReminder(language);
    }, 1000);
    return () => clearInterval(interval);
  }, [language]);

  // Keyboard shortcut listener for Full-Screen Minimal Mode (F / Escape) + Day Navigation (Arrow Keys)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) {
        return;
      }
      if (e.key === 'Escape' && isMinimalMode) {
        setIsMinimalMode(false);
      } else if (e.key === 'f' || e.key === 'F') {
        handleToggleMinimalMode();
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const availableKeys = scheduleData?.weekSchedule?.map(d => d.dayKey);
        const dayKeys: DayKey[] = availableKeys && availableKeys.length > 0 ? availableKeys : ['mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
        const currentIndex = Math.max(0, dayKeys.indexOf(selectedDay));
        if (e.key === 'ArrowRight') {
          const nextIndex = (currentIndex + 1) % dayKeys.length;
          setSelectedDay(dayKeys[nextIndex]);
        } else if (e.key === 'ArrowLeft') {
          const prevIndex = (currentIndex - 1 + dayKeys.length) % dayKeys.length;
          setSelectedDay(dayKeys[prevIndex]);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isMinimalMode, selectedDay, scheduleData]);

  // Priority load the video intro first before any components
  if (showIntroVideo) {
    return <IntroVideoLoader onComplete={handleIntroComplete} />;
  }

  return (
    <div className={`min-h-[100dvh] bg-[var(--bg)] relative text-[var(--fg)] transition-colors duration-200 font-sans flex flex-col ${isMinimalMode ? 'justify-start md:justify-center items-center py-1 sm:py-3' : 'justify-between'}`}>
      
      {/* Non-intrusive First-Time Notification Permission Prompt */}
      <NotificationPermissionModal language={language} />

      {/* Cozy Atmospheric Depth Blobs */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden -z-10 no-print">
        <div className="absolute top-[-50px] left-1/4 w-[500px] h-[350px] rounded-full bg-[#f9d9c4]/20 blur-3xl transform-gpu pointer-events-none cozy-blob" />
        <div className="absolute bottom-[-50px] right-1/4 w-[550px] h-[350px] rounded-full bg-[#f7e7a9]/20 blur-3xl transform-gpu pointer-events-none cozy-blob" />
        <div className="absolute top-1/2 left-[-100px] w-[350px] h-[350px] rounded-full bg-[#d3e3c4]/15 blur-3xl transform-gpu pointer-events-none cozy-blob" />
      </div>

      {/* Main Responsive Container (Full Width Utilization) */}
      <div className={`relative z-10 w-full max-w-[1850px] mx-auto px-2.5 xs:px-4 sm:px-6 lg:px-8 xl:px-10 ${isMinimalMode ? 'md:my-auto justify-start md:justify-center' : ''} pt-1 sm:pt-3 pb-6 sm:pb-10 flex-1 flex flex-col transition-all duration-300`}>
        
        {/* Top Header Card */}
        {isMinimalMode ? (
          <MinimalHeaderCard
            vnTime={vnTime}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            language={language}
            scheduleData={scheduleData}
            availableWeeks={availableWeeks}
            selectedWeekGid={selectedWeekGid}
            onSelectWeek={handleSelectWeek}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            onToggleMinimalMode={handleToggleMinimalMode}
          />
        ) : (
          <Navbar
            language={language}
            onLanguageChange={handleLanguageChange}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            vnTime={vnTime}
            selectedDay={selectedDay}
            onSelectDay={setSelectedDay}
            viewMode={viewMode}
            onViewModeChange={setViewMode}
            onOpenTeacherModal={() => setIsTeacherModalOpen(true)}
            onOpenClassModal={() => setIsRoomModalOpen(true)}
            onOpenRoomSelector={() => setIsRoomModalOpen(true)}
            scheduleData={scheduleData}
            isMinimalMode={isMinimalMode}
            viewType={viewType}
            selectedClassId={selectedClassId}
            onSelectClass={handleSelectClass}
          />
        )}

        {/* Primary Schedule View: Choice between Single Starting Subject Screen, Full Timetable, or Room Not Found Screen */}
        <main className={`flex-1 ${viewType === 'room' || isMinimalMode ? 'flex flex-col justify-center items-center my-auto w-full' : 'mt-1 sm:mt-1.5'} relative z-0`}>
          <AnimatePresence mode="wait">
            {!scheduleData ? (
              /* Room Not Found Screen (Cozy Cream Styling) */
              <motion.div
                key={`not-found-${selectedRoomId}`}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -14 }}
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                className="w-full max-w-lg mx-auto my-auto py-12 px-8 text-center space-y-6 od-glass rounded-3xl"
              >
                <div className="w-16 h-16 mx-auto rounded-3xl bg-[var(--surface-solid)] border-[1.5px] border-[var(--border)] shadow-puffy flex items-center justify-center font-display font-black text-2xl text-[var(--accent)] select-none">
                  404
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-extrabold uppercase tracking-wider text-[#9f1239] inline-block">
                    {language === 'vi' ? 'Phòng học không tồn tại' : 'Room Not Found'}
                  </span>
                  <h2 className="text-2xl sm:text-3xl font-display font-black tracking-tight text-[var(--fg)]">
                    {language === 'vi' ? `Không tìm thấy phòng "${selectedRoomId}"` : `Room "${selectedRoomId}" not found`}
                  </h2>
                  <p className="text-sm text-[var(--fg-muted)] max-w-sm mx-auto leading-relaxed">
                    {language === 'vi'
                      ? 'Số phòng này không có trong danh sách thời khóa biểu của trường. Vui lòng kiểm tra lại hoặc thử chọn trực tiếp theo Lớp học của bạn.'
                      : 'This room number was not found in the timetable. Please check the room number or choose your class.'}
                  </p>
                </div>

                <div className="flex flex-col sm:flex-row items-center justify-center gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setIsRoomModalOpen(true)}
                    className="w-full sm:w-auto px-6 py-3 rounded-2xl bg-[var(--accent)] hover:bg-[var(--accent-hover)] text-[var(--accent-fg)] font-bold text-xs uppercase tracking-wider transition cursor-pointer shadow-[0_3px_0_rgba(0,0,0,0.12)] active:translate-y-0.5"
                  >
                    {language === 'vi' ? 'Chọn theo Lớp học' : 'Choose by Class'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsRoomModalOpen(true)}
                    className="w-full sm:w-auto px-6 py-3 rounded-2xl btn-cozy font-semibold text-xs uppercase tracking-wider cursor-pointer"
                  >
                    {language === 'vi' ? 'Nhập lại số phòng' : 'Re-enter Room'}
                  </button>
                </div>
              </motion.div>
            ) : viewType === 'room' ? (
              /* Dedicated Room Live View: ONLY single live subject, no calendar for whole day */
              <motion.div
                key={`room-live-${selectedRoomId}`}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
                className="w-full flex justify-center items-center my-auto"
              >
                <SingleSubjectFocusScreen
                  scheduleData={scheduleData}
                  language={language}
                  vnTime={vnTime}
                  selectedDay={selectedDay}
                  onOpenRoomSelector={() => setIsRoomModalOpen(true)}
                />
              </motion.div>
            ) : viewMode === 'timeline' ? (
              /* Class View: Full Timetable Schedule like normal in the old code */
              <motion.div
                key={`class-timeline-${selectedClassId}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className={isMinimalMode ? 'w-full md:my-auto' : ''}
              >
                <TimelineView
                  selectedDay={selectedDay}
                  language={language}
                  activeFilter="all"
                  searchQuery={searchQuery}
                  vnTime={vnTime}
                  scheduleData={scheduleData}
                  availableWeeks={availableWeeks}
                  selectedWeekGid={selectedWeekGid}
                  onSelectWeek={handleSelectWeek}
                  isMinimalMode={isMinimalMode}
                  onOpenRoomSelector={() => setIsRoomModalOpen(true)}
                />
              </motion.div>
            ) : (
              /* Class View: Full Week Grid Matrix */
              <motion.div
                key={`class-matrix-${selectedClassId}`}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className={isMinimalMode ? 'w-full my-auto' : ''}
              >
                <WeeklyMatrixView
                  language={language}
                  activeFilter="all"
                  searchQuery={searchQuery}
                  vnTime={vnTime}
                  scheduleData={scheduleData}
                  availableWeeks={availableWeeks}
                  selectedWeekGid={selectedWeekGid}
                  onSelectWeek={handleSelectWeek}
                  isMinimalMode={isMinimalMode}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </main>

        {/* Cozy Soft Footer (Only in Class View) */}
        {!isMinimalMode && scheduleData && viewType === 'class' && (
          <footer className="mt-auto pt-8 pb-3 text-center text-[12px] font-sans text-[var(--fg-faint)] no-print">
            <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
              <span className="font-bold text-[var(--fg-secondary)]">
                {language === 'vi' ? (scheduleData.roomNameVi || `Phòng ${selectedRoomId}`) : (scheduleData.roomNameEn || `Room ${selectedRoomId}`)}
              </span>
              <span>·</span>
              <span>{language === 'vi' ? (scheduleData.floorVi || 'Tầng 5') : (scheduleData.floorEn || 'Floor 5')}</span>
              <span>·</span>
              <span>{language === 'vi' ? (scheduleData.gradeTitleVi || 'Lớp 11-TN') : (scheduleData.gradeTitleEn || 'Grade 11-TN')}</span>
              <span>·</span>
              <span>{language === 'vi' ? 'GV Phụ trách' : 'Overseer'}: {scheduleData.homeroomTeacher?.name}</span>
            </div>
          </footer>
        )}

        {/* Two-Panel Horizontal Room Selection & Class Choosing Modal */}
        <RoomSelectorModal
          isOpen={isRoomModalOpen}
          onClose={() => setIsRoomModalOpen(false)}
          rooms={rooms}
          classes={INITIAL_CLASSES}
          selectedRoomId={selectedRoomId}
          selectedClassId={selectedClassId}
          onSelectRoom={handleSelectRoom}
          onSelectClass={handleSelectClass}
          language={language}
          onLanguageChange={handleLanguageChange}
          allowClose={Boolean(typeof window !== 'undefined' && typeof localStorage !== 'undefined' && localStorage.getItem('tis_selected_room')) && scheduleData !== null}
        />

        {/* Teacher Roster Modal */}
        <TeacherModal
          isOpen={isTeacherModalOpen}
          onClose={() => setIsTeacherModalOpen(false)}
          language={language}
        />

      </div>

      {/* 10s Inactivity Ambient Screensaver with Looping Video & Live Clock */}
      <AnimatePresence>
        {isScreensaverActive && (
          <ScreensaverVideoLoop
            vnTime={vnTime}
            language={language}
            scheduleData={scheduleData}
            onDismiss={() => {
              if (!isScreensaverLockedRef.current) {
                setIsScreensaverActive(false);
              }
            }}
            locked={isScreensaverLocked}
          />
        )}
      </AnimatePresence>

    </div>
  );
};
