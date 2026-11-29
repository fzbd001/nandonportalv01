import React, { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { Header } from './components/Header.tsx';
import { UpdateTicker } from './components/UpdateTicker.tsx';
import { StaffView } from './components/StaffView.tsx';
import { LoginModal } from './components/modals/LoginModal.tsx';

// Code-split heavy views and on-demand modals so initial startup stays ultra-light
const BossRadarView = lazy(() =>
  import('./components/BossRadarView.tsx').then((m) => ({ default: m.BossRadarView }))
);
const InspectModal = lazy(() =>
  import('./components/modals/InspectModal.tsx').then((m) => ({ default: m.InspectModal }))
);
const AssignDirectiveModal = lazy(() =>
  import('./components/modals/AssignDirectiveModal.tsx').then((m) => ({ default: m.AssignDirectiveModal }))
);
const ProfileEditModal = lazy(() =>
  import('./components/modals/ProfileEditModal.tsx').then((m) => ({ default: m.ProfileEditModal }))
);
const RegisterUserModal = lazy(() =>
  import('./components/modals/RegisterUserModal.tsx').then((m) => ({ default: m.RegisterUserModal }))
);
const PermanentLogoModal = lazy(() =>
  import('./components/modals/PermanentLogoModal.tsx').then((m) => ({ default: m.PermanentLogoModal }))
);
const DownloadReportModal = lazy(() =>
  import('./components/modals/DownloadReportModal.tsx').then((m) => ({ default: m.DownloadReportModal }))
);
const StudioChatModal = lazy(() =>
  import('./components/modals/StudioChatModal.tsx').then((m) => ({ default: m.StudioChatModal }))
);
import {
  AttendanceLog,
  AttendanceMetaStore,
  ChatMessage,
  DayAttendanceMeta,
  Deliverable,
  ExportTimeframe,
  NotificationItem,
  User,
  WorkLocation,
  WorkLocationStore,
  WorkSession
} from './types.ts';
import {
  appendChatMessageInSupabase,
  checkSupabaseStatus,
  deleteDeliverableFromSupabase,
  deleteUserFromSupabase,
  fetchAttendanceFromSupabase,
  fetchAttendanceMetaFromSupabase,
  fetchBundledStudioSettingsFromSupabase,
  fetchChatMessagesFromSupabase,
  fetchDeliverablesFromSupabase,
  fetchEmployeeDateAttendanceFromSupabase,
  fetchStudioAnnouncementFromSupabase,
  fetchStudioLogoFromSupabase,
  fetchUsersFromSupabase,
  getLastSupabaseSyncError,
  saveStudioAnnouncementInSupabase,
  saveStudioLogoInSupabase,
  StudioAttendanceBroadcastPayload,
  StudioChatPresenceUser,
  subscribeToStudioChatChannel,
  supabase,
  SupabaseStatus,
  SupabaseWriteResult,
  updateDayAttendanceMetaInSupabase,
  upsertAttendanceInSupabase,
  upsertDeliverableInSupabase,
  upsertEmployeeWorkLocationInSupabase,
  upsertUserInSupabase
} from './utils/supabase.ts';
import {
  DEFAULT_ANNOUNCEMENT,
  EMPTY_ATTENDANCE_META,
  EMPTY_WORK_LOCATIONS,
  findActiveOrTodayLog,
  formatDateEnglish,
  formatTime12h,
  generateInitialAttendance,
  generateInitialDeliverables,
  getAttendanceMetaKey,
  getDayAttendanceMeta,
  getPersistentWorkLocation,
  getTodayDateString,
  INITIAL_USERS,
  MAX_CHAT_HISTORY,
  mergeChatMessages,
  OFFICE_MAX_SHIFT_MINUTES,
  safeRemoveStorage,
  safeSetStorage,
  STORAGE_KEYS
} from './utils/storage.ts';
import { playChime } from './utils/audio.ts';

// Skip local Express /api calls when running on static GitHub Pages so clicks never waste 404 requests
const isStaticHosting =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('github.io') || window.location.protocol === 'file:');

function syncLocalExpressApi(url: string, init?: RequestInit): void {
  if (isStaticHosting) return;
  fetch(url, init).catch(() => {
    // offline/local fallback
  });
}

export default function App() {
  const [users, setUsers] = useState<User[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.USERS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return INITIAL_USERS;
  });

  const [currentUser, setCurrentUser] = useState<User | null>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.ACTIVE_USER);
      if (stored) {
        return JSON.parse(stored);
      }
    } catch {
      // ignore
    }
    return null;
  });

  const [activeSessionLocation, setActiveSessionLocation] = useState<WorkLocation | null>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.ACTIVE_SESSION_LOCATION);
      if (stored === 'Home' || stored === 'Office') {
        return stored;
      }
    } catch {
      // ignore
    }
    return null;
  });

  const [currentDateStr, setCurrentDateStr] = useState<string>(() => getTodayDateString());

  const [currentViewMode, setCurrentViewMode] = useState<'staff' | 'boss'>('staff');

  const [attendanceLogs, setAttendanceLogs] = useState<AttendanceLog[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.ATTENDANCE);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return generateInitialAttendance();
  });

  const [deliverables, setDeliverables] = useState<Deliverable[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.DELIVERABLES);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed;
        }
      }
    } catch {
      // ignore
    }
    return generateInitialDeliverables();
  });

  const [savedLogo, setSavedLogo] = useState<string | null>(() => {
    return localStorage.getItem(STORAGE_KEYS.LOGO);
  });

  const [announcement, setAnnouncement] = useState<string>(() => {
    return localStorage.getItem(STORAGE_KEYS.ANNOUNCEMENT) || DEFAULT_ANNOUNCEMENT;
  });

  const [readNotifIds, setReadNotifIds] = useState<string[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.READ_NOTIFS);
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  });

  const [workLocations, setWorkLocations] = useState<WorkLocationStore>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.WORK_LOCATIONS);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object') {
          return {
            latestByEmp: parsed.latestByEmp && typeof parsed.latestByEmp === 'object' ? parsed.latestByEmp : {},
            byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {},
          };
        }
      }
    } catch {
      // ignore
    }
    return EMPTY_WORK_LOCATIONS;
  });

  const [attendanceMeta, setAttendanceMeta] = useState<AttendanceMetaStore>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.ATTENDANCE_META);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object' && parsed.byKey && typeof parsed.byKey === 'object') {
          return { byKey: parsed.byKey };
        }
      }
    } catch {
      // ignore
    }
    return EMPTY_ATTENDANCE_META;
  });

  const [systemLogoutNotice, setSystemLogoutNotice] = useState<string | null>(null);

  // Studio Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.CHAT_MESSAGES);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (Array.isArray(parsed)) {
          return mergeChatMessages([], parsed);
        }
      }
    } catch {
      // ignore
    }
    return [];
  });

  const [chatLastReadByUser, setChatLastReadByUser] = useState<Record<string, number>>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEYS.CHAT_LAST_READ);
      if (stored) {
        const parsed = JSON.parse(stored);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch {
      // ignore
    }
    return {};
  });

  const [isChatModalOpen, setIsChatModalOpen] = useState(false);
  const [onlineChatUsers, setOnlineChatUsers] = useState<StudioChatPresenceUser[]>([]);
  const chatChannelRef = useRef<RealtimeChannel | null>(null);
  const isChatModalOpenRef = useRef(false);

  useEffect(() => {
    isChatModalOpenRef.current = isChatModalOpen;
  }, [isChatModalOpen]);

  // Modals state
  const [inspectingUser, setInspectingUser] = useState<User | null>(null);
  const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
  const [isRegisterModalOpen, setIsRegisterModalOpen] = useState(false);
  const [isAssignModalOpen, setIsAssignModalOpen] = useState(false);
  const [isLogoModalOpen, setIsLogoModalOpen] = useState(false);
  const [isDownloadModalOpen, setIsDownloadModalOpen] = useState(false);
  const [supabaseStatus, setSupabaseStatus] = useState<SupabaseStatus>({
    connected: true,
    tablesReady: false,
    message: 'Connecting to Supabase...'
  });

  const isSyncingRef = useRef(false);
  const lastSyncAtRef = useRef(0);
  const lastUsersSyncAtRef = useRef(0);
  const hasSyncedUsersRef = useRef(false);
  const hasSyncedLogoRef = useRef(false);
  const retryTimerRef = useRef<number | null>(null);
  const pendingAttendanceRef = useRef<Map<string, { log: AttendanceLog; savedAt: number; synced: boolean }>>(new Map());
  const pendingDayMetaRef = useRef<Map<string, { meta: DayAttendanceMeta; savedAt: number }>>(new Map());
  const pendingWorkLocationRef = useRef<
    Map<string, { empId: string; date: string; loginTime: string; location: WorkLocation; savedAt: number }>
  >(new Map());
  const lastAutoLocSyncRef = useRef<{ key: string; at: number }>({ key: '', at: 0 });
  const pendingAnnouncementRef = useRef<{ text: string; savedAt: number; synced: boolean } | null>(null);
  const pendingDeliverablesRef = useRef<Map<string, { task: Deliverable; savedAt: number; synced: boolean }>>(new Map());
  const pendingDeletedDeliverablesRef = useRef<Map<string, number>>(new Map());
  const pendingChatMessagesRef = useRef<Map<string, ChatMessage>>(new Map());
  const chatMessagesRef = useRef<ChatMessage[]>(chatMessages);
  const isFlushingChatRef = useRef(false);
  const needsAnotherChatFlushRef = useRef(false);
  const [liveDirectiveToast, setLiveDirectiveToast] = useState<{
    id: string;
    title: string;
    category: string;
    extraCount: number;
  } | null>(null);
  const directiveToastTimerRef = useRef<number | null>(null);
  const seenDirectiveIdsRef = useRef<Set<string>>(new Set());
  const loginTimestampRef = useRef<number>(Date.now());

  const triggerLiveDirectiveToast = (newTasks: Deliverable[]) => {
    if (newTasks.length === 0) return;
    const primary = newTasks[0];
    const cleanTitle = primary.title.replace('[DIRECTOR DIRECTIVE]', '').trim() || primary.category;
    setLiveDirectiveToast({
      id: primary.id,
      title: cleanTitle,
      category: primary.category,
      extraCount: Math.max(0, newTasks.length - 1)
    });
    if (directiveToastTimerRef.current !== null) {
      window.clearTimeout(directiveToastTimerRef.current);
    }
    directiveToastTimerRef.current = window.setTimeout(() => {
      setLiveDirectiveToast(null);
      directiveToastTimerRef.current = null;
    }, 12000);
  };

  // Seed seen directive IDs whenever the logged-in user changes so old tasks never re-trigger a live toast
  useEffect(() => {
    loginTimestampRef.current = Date.now();
    const existing = new Set<string>();
    deliverables.forEach((d) => {
      if (d && d.id && d.title.includes('[DIRECTOR DIRECTIVE]')) {
        existing.add(d.id);
      }
    });
    seenDirectiveIdsRef.current = existing;
    setLiveDirectiveToast(null);
  }, [currentUser?.id]);

  // Fallback live toast detection when a newly assigned directive arrives via polling or cross-tab storage
  useEffect(() => {
    if (!currentUser || currentUser.isBoss) return;
    const myNormId = (currentUser.id || '').trim().toLowerCase();
    const newlyArrived: Deliverable[] = [];

    deliverables.forEach((task) => {
      if (
        !task ||
        !task.id ||
        !task.title.includes('[DIRECTOR DIRECTIVE]') ||
        (task.empId || '').trim().toLowerCase() !== myNormId
      ) {
        return;
      }
      if (seenDirectiveIdsRef.current.has(task.id)) return;
      seenDirectiveIdsRef.current.add(task.id);

      // Extract creation timestamp from id (`del-<ms>-<idx>`) to ensure it was assigned after login
      const match = /^del-(\d+)/.exec(task.id);
      const createdTs = match ? Number(match[1]) : 0;
      if (createdTs >= loginTimestampRef.current - 5000) {
        newlyArrived.push(task);
      }
    });

    if (newlyArrived.length > 0) {
      triggerLiveDirectiveToast(newlyArrived);
    }
  }, [deliverables, currentUser?.id, currentUser?.isBoss]);

  const isRemoteLogNewerThanLocal = (remote: AttendanceLog, local: AttendanceLog): boolean => {
    const remoteTs = Number(remote.checkInTimestamp) || 0;
    const localTs = Number(local.checkInTimestamp) || 0;
    if (remoteTs > localTs) return true;
    // Boss Approve resuming the same shift row (isCheckedIn flipped false -> true)
    if (remote.isCheckedIn && !local.isCheckedIn && remoteTs >= localTs) return true;
    return false;
  };

  useEffect(() => {
    chatMessagesRef.current = chatMessages;
  }, [chatMessages]);

  const flushPendingChatMessages = async (): Promise<boolean> => {
    if (pendingChatMessagesRef.current.size === 0) return true;
    if (isFlushingChatRef.current) {
      needsAnotherChatFlushRef.current = true;
      return true;
    }

    isFlushingChatRef.current = true;
    let allSaved = true;

    try {
      do {
        needsAnotherChatFlushRef.current = false;
        const pendingList = Array.from(pendingChatMessagesRef.current.values());
        if (pendingList.length === 0) break;

        const res = await appendChatMessageInSupabase(pendingList, chatMessagesRef.current, 3);
        if (res.saved) {
          pendingList.forEach((m) => pendingChatMessagesRef.current.delete(m.id));
          const merged = mergeChatMessages(chatMessagesRef.current, res.messages);
          chatMessagesRef.current = merged;
          setChatMessages(merged);
          setSupabaseStatus((prev) =>
            prev.connected && prev.tablesReady
              ? prev
              : { connected: true, tablesReady: true, message: 'Connected to Supabase.' }
          );
        } else {
          allSaved = false;
          if (res.error) {
            setSupabaseStatus({
              connected: false,
              tablesReady: false,
              message: `Chat sync error: ${res.error}`
            });
          }
          break;
        }
      } while (needsAnotherChatFlushRef.current && pendingChatMessagesRef.current.size > 0);
    } finally {
      isFlushingChatRef.current = false;
    }

    return allSaved;
  };

  const reconcileRemoteChatMessages = (remote: ChatMessage[], shouldMarkRead = false) => {
    const localBefore = chatMessagesRef.current;
    const remoteIds = new Set(remote.map((m) => m.id));
    const oldestRemoteTs =
      remote.length >= MAX_CHAT_HISTORY ? Number(remote[0]?.createdAt) || 0 : 0;

    // Self-healing backfill: any local messages missing from Supabase (e.g. from earlier live broadcasts or offline sends) get pushed up automatically
    const missingFromRemote = localBefore.filter(
      (m) =>
        m &&
        m.id &&
        !remoteIds.has(m.id) &&
        (oldestRemoteTs === 0 || (Number(m.createdAt) || 0) >= oldestRemoteTs)
    );

    const merged = mergeChatMessages(localBefore, remote);
    chatMessagesRef.current = merged;
    setChatMessages(merged);

    if (shouldMarkRead && currentUser) {
      const latestTs =
        merged.length > 0 ? Math.max(...merged.map((m) => Number(m.createdAt) || 0)) : Date.now();
      setChatLastReadByUser((prev) => ({
        ...prev,
        [currentUser.id]: Math.max(prev[currentUser.id] || 0, latestTs, Date.now())
      }));
    }

    if (missingFromRemote.length > 0) {
      missingFromRemote.forEach((m) => pendingChatMessagesRef.current.set(m.id, m));
      flushPendingChatMessages().catch(() => {});
    }
  };

  const persistAndBroadcastAttendance = async (
    log: AttendanceLog,
    options?: {
      workLocation?: {
        empId: string;
        date: string;
        loginTime: string;
        location: WorkLocation;
        fallbackStore: WorkLocationStore;
      };
      dayMeta?: {
        empId: string;
        date: string;
        meta: DayAttendanceMeta;
        fallbackStore: AttendanceMetaStore;
      };
    }
  ) => {
    const nowMs = Date.now();
    const targetEmp = (log.empId || '').trim().toLowerCase();
    // Clear any older pending entries for the same employee + date before storing this latest state
    for (const [pendingId, entry] of Array.from(pendingAttendanceRef.current.entries())) {
      if (
        pendingId !== log.id &&
        (entry.log.empId || '').trim().toLowerCase() === targetEmp &&
        entry.log.date === log.date
      ) {
        pendingAttendanceRef.current.delete(pendingId);
      }
    }
    pendingAttendanceRef.current.set(log.id, { log, savedAt: nowMs, synced: false });

    if (options?.dayMeta) {
      const metaKey = getAttendanceMetaKey(options.dayMeta.empId, options.dayMeta.date);
      pendingDayMetaRef.current.set(metaKey, { meta: options.dayMeta.meta, savedAt: nowMs });
    }
    if (options?.workLocation) {
      const wl = options.workLocation;
      pendingWorkLocationRef.current.set(`${wl.empId}__${wl.date}`, {
        empId: wl.empId,
        date: wl.date,
        loginTime: wl.loginTime,
        location: wl.location,
        savedAt: nowMs
      });
    }

    // 1. Instant real-time broadcast over existing WebSocket (0 Postgres connections — Boss/Staff see updates in <0.3s)
    const broadcastPayload: StudioAttendanceBroadcastPayload = {
      log,
      workLocation: options?.workLocation
        ? {
            empId: options.workLocation.empId,
            date: options.workLocation.date,
            loginTime: options.workLocation.loginTime,
            location: options.workLocation.location
          }
        : undefined,
      dayMeta: options?.dayMeta
        ? {
            empId: options.dayMeta.empId,
            date: options.dayMeta.date,
            meta: options.dayMeta.meta
          }
        : undefined
    };

    const sendBroadcast = () => {
      if (chatChannelRef.current) {
        chatChannelRef.current
          .send({
            type: 'broadcast',
            event: 'studio:attendance',
            payload: broadcastPayload
          })
          .catch(() => {
            // ignore broadcast failure — DB save below is source of truth
          });
      }
    };

    sendBroadcast();

    // 2. Save critical attendance_logs row FIRST (with 3x retry) before touching settings rows
    const writeRes = await upsertAttendanceInSupabase(log, 3);
    const currentPending = pendingAttendanceRef.current.get(log.id);
    if (currentPending && currentPending.savedAt === nowMs) {
      pendingAttendanceRef.current.set(log.id, {
        log,
        savedAt: nowMs,
        synced: writeRes.ok
      });
    }
    if (!writeRes.ok && writeRes.error) {
      setSupabaseStatus({
        connected: false,
        tablesReady: false,
        message: `Attendance save error: ${writeRes.error}`
      });
    } else if (writeRes.ok) {
      setSupabaseStatus((prev) =>
        prev.connected && prev.tablesReady
          ? prev
          : { connected: true, tablesReady: true, message: 'Connected to Supabase.' }
      );
    }

    // 3. Sequentially save metadata & work location (1 DB query at a time, never bursts pool)
    if (options?.dayMeta) {
      try {
        const mergedMeta = await updateDayAttendanceMetaInSupabase(
          options.dayMeta.empId,
          options.dayMeta.date,
          () => options.dayMeta!.meta,
          options.dayMeta.fallbackStore,
          3
        );
        setAttendanceMeta(mergedMeta);
      } catch {
        // offline fallback
      }
    }

    if (options?.workLocation) {
      try {
        const mergedLoc = await upsertEmployeeWorkLocationInSupabase(
          options.workLocation.empId,
          options.workLocation.date,
          options.workLocation.loginTime,
          options.workLocation.location,
          options.workLocation.fallbackStore,
          3
        );
        setWorkLocations(mergedLoc);
      } catch {
        // offline fallback
      }
    }

    // 4. Send post-commit confirmation broadcast so any device that had an in-flight read locks onto the committed state
    if (writeRes.ok) {
      sendBroadcast();
    }
  };

  const mergeRemoteWorkLocations = (remoteLoc: WorkLocationStore): WorkLocationStore => {
    const nowMs = Date.now();
    const latestByEmp = { ...remoteLoc.latestByEmp };
    const byDate = { ...remoteLoc.byDate };
    for (const [key, entry] of Array.from(pendingWorkLocationRef.current.entries())) {
      if (nowMs - entry.savedAt < 20000) {
        latestByEmp[entry.empId] = {
          location: entry.location,
          loginTime: entry.loginTime,
          date: entry.date
        };
        byDate[key] = entry.location;
      } else {
        pendingWorkLocationRef.current.delete(key);
      }
    }
    return { latestByEmp, byDate };
  };

  const mergeRemoteAttendanceMeta = (remoteMeta: AttendanceMetaStore): AttendanceMetaStore => {
    const nowMs = Date.now();
    const mergedByKey: Record<string, DayAttendanceMeta> = { ...remoteMeta.byKey };
    for (const [key, entry] of Array.from(pendingDayMetaRef.current.entries())) {
      const remoteEntry = mergedByKey[key];
      const remoteIsNewerApproval = Boolean(
        remoteEntry?.reCheckInAllowed && !entry.meta.reCheckInAllowed
      );
      if (!remoteIsNewerApproval && nowMs - entry.savedAt < 15000) {
        mergedByKey[key] = entry.meta;
      } else {
        pendingDayMetaRef.current.delete(key);
      }
    }
    return { byKey: mergedByKey };
  };

  const applyRemoteAnnouncement = (remoteText: string | null | undefined) => {
    if (!remoteText || !remoteText.trim()) return;
    const pendingAnn = pendingAnnouncementRef.current;
    // Never overwrite a local Boss edit that has not yet finished syncing to Supabase
    if (pendingAnn && !pendingAnn.synced) return;
    if (
      !pendingAnn ||
      Date.now() - pendingAnn.savedAt >= 25000 ||
      remoteText === pendingAnn.text
    ) {
      if (pendingAnn && remoteText === pendingAnn.text) {
        pendingAnnouncementRef.current = null;
      }
      setAnnouncement(remoteText);
      safeSetStorage(STORAGE_KEYS.ANNOUNCEMENT, remoteText);
    }
  };

  const applyBundledSettings = (bundled: Awaited<ReturnType<typeof fetchBundledStudioSettingsFromSupabase>>) => {
    if (!bundled) return false;
    if (bundled.announcement) {
      applyRemoteAnnouncement(bundled.announcement);
    }
    if (bundled.workLocations) {
      const mergedLoc = mergeRemoteWorkLocations(bundled.workLocations);
      setWorkLocations(mergedLoc);
      safeSetStorage(STORAGE_KEYS.WORK_LOCATIONS, JSON.stringify(mergedLoc));
    }
    if (bundled.attendanceMeta) {
      const mergedMeta = mergeRemoteAttendanceMeta(bundled.attendanceMeta);
      setAttendanceMeta(mergedMeta);
      safeSetStorage(STORAGE_KEYS.ATTENDANCE_META, JSON.stringify(mergedMeta));
    }
    if (bundled.chatMessages !== null) {
      reconcileRemoteChatMessages(bundled.chatMessages);
    }
    return true;
  };

  // Sequential, connection-pool-friendly cloud sync (max 1 active DB query per browser tab at a time)
  const runCloudSync = async (fullSync = false) => {
    if (isSyncingRef.current) return;
    isSyncingRef.current = true;
    lastSyncAtRef.current = Date.now();

    try {
      let anySuccess = false;
      const shouldFetchUsers =
        fullSync || !hasSyncedUsersRef.current || Date.now() - lastUsersSyncAtRef.current > 45000;

      // Retry any unsynced Studio Announcement first so Boss updates always persist to Supabase
      const pendingAnn = pendingAnnouncementRef.current;
      if (pendingAnn && !pendingAnn.synced) {
        const annRes = await saveStudioAnnouncementInSupabase(pendingAnn.text, 2);
        if (annRes.ok && pendingAnnouncementRef.current?.text === pendingAnn.text) {
          pendingAnnouncementRef.current = {
            text: pendingAnn.text,
            savedAt: Date.now(),
            synced: true
          };
          if (chatChannelRef.current) {
            chatChannelRef.current
              .send({
                type: 'broadcast',
                event: 'studio:announcement',
                payload: { text: pendingAnn.text }
              })
              .catch(() => {});
          }
        }
      }

      // Retry any unsynced Studio Chat messages before reading remote rows
      if (pendingChatMessagesRef.current.size > 0) {
        await flushPendingChatMessages();
      }

      if (shouldFetchUsers) {
        const dbUsers = await fetchUsersFromSupabase();
        if (dbUsers && dbUsers.length > 0) {
          setUsers(dbUsers);
          hasSyncedUsersRef.current = true;
          lastUsersSyncAtRef.current = Date.now();
          anySuccess = true;
        }
      }

      // Read remote attendance FIRST so a newer remote update (such as Boss Approve) is NEVER overwritten by an older local Check-Out
      const dbLogs = await fetchAttendanceFromSupabase();
      if (dbLogs !== null) {
        const nowMs = Date.now();
        const mergedById = new Map<string, AttendanceLog>();
        dbLogs.forEach((l) => mergedById.set(l.id, l));

        for (const [id, entry] of Array.from(pendingAttendanceRef.current.entries())) {
          const entryEmp = (entry.log.empId || '').trim().toLowerCase();
          const matchingRemoteRows = dbLogs.filter(
            (r) =>
              r.id === id ||
              ((r.empId || '').trim().toLowerCase() === entryEmp && r.date === entry.log.date)
          );
          const remoteNewer = matchingRemoteRows.some((r) => isRemoteLogNewerThanLocal(r, entry.log));

          if (remoteNewer) {
            // Remote state (e.g. Boss Approve or newer check-in) supersedes local pending state
            pendingAttendanceRef.current.delete(id);
            continue;
          }

          if (!entry.synced) {
            const res = await upsertAttendanceInSupabase(entry.log, 2);
            if (res.ok) {
              pendingAttendanceRef.current.set(id, { ...entry, synced: true, savedAt: Date.now() });
            }
            mergedById.set(id, entry.log);
          } else if (nowMs - entry.savedAt < 20000) {
            mergedById.set(id, entry.log);
          } else {
            pendingAttendanceRef.current.delete(id);
          }
        }

        if (mergedById.size > 0) {
          setAttendanceLogs(Array.from(mergedById.values()));
        }
        anySuccess = true;
      } else {
        // Offline / read failed: still retry unsynced local writes if any
        for (const [id, entry] of Array.from(pendingAttendanceRef.current.entries())) {
          if (!entry.synced) {
            const res = await upsertAttendanceInSupabase(entry.log, 2);
            if (res.ok) {
              pendingAttendanceRef.current.set(id, { ...entry, synced: true, savedAt: Date.now() });
            }
          }
        }
      }

      // Flush any unsynced deliverables (e.g. Boss directives or employee tasks) before reading remote table
      for (const [taskId, entry] of Array.from(pendingDeliverablesRef.current.entries())) {
        if (!entry.synced) {
          const saved = await upsertDeliverableInSupabase(entry.task, 2);
          if (saved) {
            pendingDeliverablesRef.current.set(taskId, {
              ...entry,
              synced: true,
              savedAt: Date.now()
            });
          }
        }
      }

      const dbDeliv = await fetchDeliverablesFromSupabase(2);
      if (dbDeliv !== null) {
        const nowMs = Date.now();
        // Prune expired delete tombstones (>25s)
        for (const [delId, deletedAt] of Array.from(pendingDeletedDeliverablesRef.current.entries())) {
          if (nowMs - deletedAt > 25000) {
            pendingDeletedDeliverablesRef.current.delete(delId);
          }
        }
        const mergedById = new Map<string, Deliverable>();
        dbDeliv.forEach((d) => {
          if (!pendingDeletedDeliverablesRef.current.has(d.id)) {
            mergedById.set(d.id, d);
          }
        });
        for (const [taskId, entry] of Array.from(pendingDeliverablesRef.current.entries())) {
          if (pendingDeletedDeliverablesRef.current.has(taskId)) {
            pendingDeliverablesRef.current.delete(taskId);
            continue;
          }
          if (!entry.synced || nowMs - entry.savedAt < 25000) {
            mergedById.set(taskId, entry.task);
          } else {
            pendingDeliverablesRef.current.delete(taskId);
          }
        }
        setDeliverables(Array.from(mergedById.values()));
        anySuccess = true;
      }

      // Lightweight settings bundle ONLY (never includes bulky studio_logo)
      const bundled = await fetchBundledStudioSettingsFromSupabase();
      if (applyBundledSettings(bundled)) {
        anySuccess = true;
      }

      // Dedicated tiny 1-row fallback for studio_announcement if the multi-key bundle missed or timed out
      if (!bundled || !bundled.announcement) {
        const directAnn = await fetchStudioAnnouncementFromSupabase(2);
        if (directAnn) {
          applyRemoteAnnouncement(directAnn);
          anySuccess = true;
        }
      }

      // Dedicated fallback for Studio Chat history if the multi-key bundle missed or timed out
      if (!bundled || bundled.chatMessages === null) {
        const directChat = await fetchChatMessagesFromSupabase(2);
        if (directChat !== null) {
          reconcileRemoteChatMessages(directChat);
          anySuccess = true;
        }
      }

      // Fetch optional custom studio_logo separately at most once (built-in ./favicon.png already renders immediately)
      if (!hasSyncedLogoRef.current) {
        hasSyncedLogoRef.current = true;
        fetchStudioLogoFromSupabase()
          .then((remoteLogo) => {
            if (remoteLogo) {
              setSavedLogo(remoteLogo);
              safeSetStorage(STORAGE_KEYS.LOGO, remoteLogo);
            }
          })
          .catch(() => {
            // default ./favicon.png remains visible
          });
      }

      const tableError = getLastSupabaseSyncError();
      if (tableError) {
        setSupabaseStatus({
          connected: false,
          tablesReady: false,
          message: tableError
        });
      } else if (anySuccess) {
        if (retryTimerRef.current !== null) {
          window.clearTimeout(retryTimerRef.current);
          retryTimerRef.current = null;
        }
        setSupabaseStatus((prev) =>
          prev.connected && prev.tablesReady
            ? prev
            : { connected: true, tablesReady: true, message: 'Connected to Supabase.' }
        );
      } else {
        const status = await checkSupabaseStatus();
        setSupabaseStatus(status);
        // Auto-retry in 10s if Supabase is still waking up / restarting
        if (!status.connected && retryTimerRef.current === null) {
          retryTimerRef.current = window.setTimeout(() => {
            retryTimerRef.current = null;
            runCloudSync(true);
          }, 10000);
        }
      }
    } catch {
      const status = await checkSupabaseStatus();
      setSupabaseStatus(status);
    } finally {
      isSyncingRef.current = false;
    }
  };

  const handleForceSync = async () => {
    // Pull fresh cloud data without wiping existing local cache first
    await runCloudSync(true);
  };

  useEffect(() => {
    runCloudSync(true);

    const checkDateRollover = () => {
      const latestDate = getTodayDateString();
      setCurrentDateStr((prev) => (prev === latestDate ? prev : latestDate));
    };

    const syncIfNeeded = (minCooldownMs = 8000) => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastSyncAtRef.current < minCooldownMs) return;
      checkDateRollover();
      runCloudSync(false);
    };

    // 20s + small per-tab jitter (sequential 1-query-at-a-time) so Boss sees live updates reliably without stressing DB pool
    const jitterMs = Math.floor(Math.random() * 4000);
    const interval = setInterval(() => {
      checkDateRollover();
      if (document.visibilityState === 'visible') {
        runCloudSync(false);
      }
    }, 20000 + jitterMs);

    const onFocusSync = () => syncIfNeeded(8000);
    const onOnlineSync = () => {
      checkDateRollover();
      runCloudSync(true);
    };
    const onVisibilitySync = () => {
      if (document.visibilityState === 'visible') {
        syncIfNeeded(8000);
      }
    };

    const onStorageSync = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.ANNOUNCEMENT && typeof e.newValue === 'string' && e.newValue.trim()) {
        setAnnouncement(e.newValue);
      } else if (e.key === STORAGE_KEYS.CHAT_MESSAGES && typeof e.newValue === 'string') {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setChatMessages((prev) => {
              const merged = mergeChatMessages(prev, parsed);
              chatMessagesRef.current = merged;
              return merged;
            });
          }
        } catch {
          // ignore malformed storage
        }
      } else if (e.key === STORAGE_KEYS.DELIVERABLES && typeof e.newValue === 'string') {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) {
            setDeliverables(parsed);
          }
        } catch {
          // ignore malformed storage
        }
      }
    };

    window.addEventListener('focus', onFocusSync);
    window.addEventListener('online', onOnlineSync);
    window.addEventListener('storage', onStorageSync);
    document.addEventListener('visibilitychange', onVisibilitySync);
    return () => {
      clearInterval(interval);
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
      window.removeEventListener('focus', onFocusSync);
      window.removeEventListener('online', onOnlineSync);
      window.removeEventListener('storage', onStorageSync);
      document.removeEventListener('visibilitychange', onVisibilitySync);
    };
  }, []);

  // Debounced, quota-safe localStorage sync so heavy JSON.stringify never blocks button clicks
  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.USERS, JSON.stringify(users)), 180);
    return () => window.clearTimeout(id);
  }, [users]);

  useEffect(() => {
    if (currentUser) {
      safeSetStorage(STORAGE_KEYS.ACTIVE_USER, JSON.stringify(currentUser));
      if (currentUser.isBoss) {
        setCurrentViewMode('boss');
      } else {
        setCurrentViewMode('staff');
      }
    } else {
      safeRemoveStorage(STORAGE_KEYS.ACTIVE_USER);
    }
  }, [currentUser]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.ATTENDANCE, JSON.stringify(attendanceLogs)), 200);
    return () => window.clearTimeout(id);
  }, [attendanceLogs]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.DELIVERABLES, JSON.stringify(deliverables)), 200);
    return () => window.clearTimeout(id);
  }, [deliverables]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.READ_NOTIFS, JSON.stringify(readNotifIds)), 180);
    return () => window.clearTimeout(id);
  }, [readNotifIds]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.WORK_LOCATIONS, JSON.stringify(workLocations)), 180);
    return () => window.clearTimeout(id);
  }, [workLocations]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.ATTENDANCE_META, JSON.stringify(attendanceMeta)), 200);
    return () => window.clearTimeout(id);
  }, [attendanceMeta]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.CHAT_MESSAGES, JSON.stringify(chatMessages)), 200);
    return () => window.clearTimeout(id);
  }, [chatMessages]);

  useEffect(() => {
    const id = window.setTimeout(() => safeSetStorage(STORAGE_KEYS.CHAT_LAST_READ, JSON.stringify(chatLastReadByUser)), 180);
    return () => window.clearTimeout(id);
  }, [chatLastReadByUser]);

  // Real-time WebSocket subscription for Studio Chat (Broadcast + Presence + DB changes)
  useEffect(() => {
    if (!currentUser) {
      if (chatChannelRef.current) {
        supabase.removeChannel(chatChannelRef.current);
        chatChannelRef.current = null;
      }
      setOnlineChatUsers([]);
      setIsChatModalOpen(false);
      return;
    }

    const channel = subscribeToStudioChatChannel(
      {
        id: currentUser.id,
        name: currentUser.name,
        role: currentUser.role,
        isBoss: currentUser.isBoss
      },
      (incomingMsg) => {
        if (!chatMessagesRef.current.some((m) => m.id === incomingMsg.id)) {
          const next = mergeChatMessages(chatMessagesRef.current, [incomingMsg]);
          chatMessagesRef.current = next;
          setChatMessages(next);
        }
        if (incomingMsg.senderId !== currentUser.id) {
          if (isChatModalOpenRef.current) {
            setChatLastReadByUser((prev) => ({
              ...prev,
              [currentUser.id]: Math.max(Date.now(), incomingMsg.createdAt)
            }));
          }
        }
      },
      (remoteMsgs) => {
        setChatMessages((prev) => mergeChatMessages(prev, remoteMsgs));
      },
      (onlineUsersList) => {
        setOnlineChatUsers(onlineUsersList);
      },
      (attendanceEvent) => {
        const incomingLog = attendanceEvent.log;
        const incomingEmp = (incomingLog.empId || '').trim().toLowerCase();
        const nowMs = Date.now();

        // Clear any older pending local entries for this same employee + date (e.g. old Check-Out superseded by Boss Approve)
        for (const [pendingId, entry] of Array.from(pendingAttendanceRef.current.entries())) {
          if (
            (entry.log.empId || '').trim().toLowerCase() === incomingEmp &&
            entry.log.date === incomingLog.date
          ) {
            pendingAttendanceRef.current.delete(pendingId);
          }
        }
        pendingAttendanceRef.current.set(incomingLog.id, {
          log: incomingLog,
          savedAt: nowMs,
          synced: true
        });
        setAttendanceLogs((prev) => {
          const exists = prev.some((l) => l.id === incomingLog.id);
          const updated = exists
            ? prev.map((l) => (l.id === incomingLog.id ? incomingLog : l))
            : [incomingLog, ...prev];
          // If incoming event puts the employee Active for this date, remove any stale duplicate Checked-Out row for same emp+date
          if (incomingLog.isCheckedIn) {
            return updated.filter(
              (l) =>
                l.id === incomingLog.id ||
                !(
                  (l.empId || '').trim().toLowerCase() === incomingEmp &&
                  l.date === incomingLog.date &&
                  !l.isCheckedIn
                )
            );
          }
          return updated;
        });
        if (attendanceEvent.workLocation) {
          const wl = attendanceEvent.workLocation;
          pendingWorkLocationRef.current.set(`${wl.empId}__${wl.date}`, {
            empId: wl.empId,
            date: wl.date,
            loginTime: wl.loginTime,
            location: wl.location,
            savedAt: nowMs
          });
          setWorkLocations((prev) => ({
            latestByEmp: {
              ...prev.latestByEmp,
              [wl.empId]: { location: wl.location, loginTime: wl.loginTime, date: wl.date }
            },
            byDate: {
              ...prev.byDate,
              [`${wl.empId}__${wl.date}`]: wl.location
            }
          }));
        }
        if (attendanceEvent.dayMeta) {
          const dm = attendanceEvent.dayMeta;
          const key = getAttendanceMetaKey(dm.empId, dm.date);
          pendingDayMetaRef.current.set(key, { meta: dm.meta, savedAt: nowMs });
          setAttendanceMeta((prev) => ({
            byKey: {
              ...prev.byKey,
              [key]: dm.meta
            }
          }));
        }
      },
      (wl) => {
        pendingWorkLocationRef.current.set(`${wl.empId}__${wl.date}`, {
          empId: wl.empId,
          date: wl.date,
          loginTime: wl.loginTime,
          location: wl.location,
          savedAt: Date.now()
        });
        setWorkLocations((prev) => ({
          latestByEmp: {
            ...prev.latestByEmp,
            [wl.empId]: { location: wl.location, loginTime: wl.loginTime, date: wl.date }
          },
          byDate: {
            ...prev.byDate,
            [`${wl.empId}__${wl.date}`]: wl.location
          }
        }));
      },
      () => {
        if (!currentUser.isBoss && activeSessionLocation) {
          const today = getTodayDateString();
          const loginTime = formatTime12h(new Date());
          channel
            .send({
              type: 'broadcast',
              event: 'studio:work_location',
              payload: {
                empId: currentUser.id,
                date: today,
                loginTime,
                location: activeSessionLocation
              }
            })
            .catch(() => {
              // ignore broadcast error
            });
        }
        // Pull the latest ticker, deliverables & Studio Chat history immediately whenever the realtime channel connects/reconnects
        fetchStudioAnnouncementFromSupabase(2)
          .then((latestAnn) => {
            if (latestAnn) applyRemoteAnnouncement(latestAnn);
          })
          .catch(() => {});
        fetchChatMessagesFromSupabase(2)
          .then((remoteChat) => {
            if (remoteChat !== null) reconcileRemoteChatMessages(remoteChat);
          })
          .catch(() => {});
        fetchDeliverablesFromSupabase(2)
          .then((remoteDeliv) => {
            if (remoteDeliv !== null) {
              setDeliverables((prev) => {
                const byId = new Map<string, Deliverable>();
                remoteDeliv.forEach((d) => {
                  if (!pendingDeletedDeliverablesRef.current.has(d.id)) byId.set(d.id, d);
                });
                prev.forEach((d) => {
                  if (pendingDeliverablesRef.current.has(d.id) && !pendingDeletedDeliverablesRef.current.has(d.id)) {
                    byId.set(d.id, pendingDeliverablesRef.current.get(d.id)!.task);
                  }
                });
                return Array.from(byId.values());
              });
            }
          })
          .catch(() => {});
      },
      (incomingAnnouncement) => {
        pendingAnnouncementRef.current = {
          text: incomingAnnouncement,
          savedAt: Date.now(),
          synced: true
        };
        setAnnouncement(incomingAnnouncement);
        safeSetStorage(STORAGE_KEYS.ANNOUNCEMENT, incomingAnnouncement);
      },
      (delivEvent) => {
        if (delivEvent.action === 'delete' && delivEvent.taskId) {
          pendingDeletedDeliverablesRef.current.set(delivEvent.taskId, Date.now());
          pendingDeliverablesRef.current.delete(delivEvent.taskId);
          setDeliverables((prev) => prev.filter((d) => d.id !== delivEvent.taskId));
          return;
        }
        if (delivEvent.action === 'upsert' && delivEvent.tasks && delivEvent.tasks.length > 0) {
          const incomingTasks = delivEvent.tasks;
          const nowMs = Date.now();
          incomingTasks.forEach((t) => {
            pendingDeletedDeliverablesRef.current.delete(t.id);
            pendingDeliverablesRef.current.set(t.id, { task: t, savedAt: nowMs, synced: true });
          });

          // Synchronously detect newly assigned Boss Directives BEFORE React 18 batched setDeliverables
          const myNormId = (currentUser.id || '').trim().toLowerCase();
          const newDirectivesForMe: Deliverable[] = [];
          if (!currentUser.isBoss) {
            incomingTasks.forEach((t) => {
              if (
                t &&
                t.id &&
                t.title.includes('[DIRECTOR DIRECTIVE]') &&
                (t.empId || '').trim().toLowerCase() === myNormId &&
                !seenDirectiveIdsRef.current.has(t.id)
              ) {
                seenDirectiveIdsRef.current.add(t.id);
                newDirectivesForMe.push(t);
              }
            });
          }

          setDeliverables((prev) => {
            const byId = new Map<string, Deliverable>();
            // Put incoming new tasks first so newly assigned tasks show at the very top of Today's Deliverables
            incomingTasks.forEach((t) => {
              byId.set(t.id, t);
            });
            prev.forEach((d) => {
              if (!byId.has(d.id)) byId.set(d.id, d);
            });
            return Array.from(byId.values());
          });

          if (newDirectivesForMe.length > 0) {
            triggerLiveDirectiveToast(newDirectivesForMe);
          }
        }
      }
    );

    chatChannelRef.current = channel;

    return () => {
      supabase.removeChannel(channel);
      if (chatChannelRef.current === channel) {
        chatChannelRef.current = null;
      }
    };
  }, [currentUser?.id, currentUser?.name, currentUser?.role, currentUser?.isBoss, activeSessionLocation]);

  // Self-healing work location sync: if an employee's PC is logged in as From Office / From Home
  // but Supabase still has an older location for today, automatically push & broadcast the active location
  useEffect(() => {
    if (!currentUser || currentUser.isBoss || !activeSessionLocation) return;
    const today = currentDateStr;
    const dateKey = `${currentUser.id}__${today}`;
    const storedDateLoc = workLocations.byDate?.[dateKey];
    const storedLatest = workLocations.latestByEmp?.[currentUser.id];
    const isAlreadyMatched =
      storedDateLoc === activeSessionLocation &&
      storedLatest?.location === activeSessionLocation &&
      storedLatest?.date === today;
    if (isAlreadyMatched) return;

    const nowMs = Date.now();
    const syncSig = `${dateKey}:${activeSessionLocation}`;
    if (lastAutoLocSyncRef.current.key === syncSig && nowMs - lastAutoLocSyncRef.current.at < 8000) {
      return;
    }
    lastAutoLocSyncRef.current = { key: syncSig, at: nowMs };

    const loginTime = formatTime12h(new Date());
    const nextStore: WorkLocationStore = {
      latestByEmp: {
        ...workLocations.latestByEmp,
        [currentUser.id]: { location: activeSessionLocation, loginTime, date: today }
      },
      byDate: {
        ...workLocations.byDate,
        [dateKey]: activeSessionLocation
      }
    };
    pendingWorkLocationRef.current.set(dateKey, {
      empId: currentUser.id,
      date: today,
      loginTime,
      location: activeSessionLocation,
      savedAt: nowMs
    });
    setWorkLocations(nextStore);

    if (chatChannelRef.current) {
      chatChannelRef.current
        .send({
          type: 'broadcast',
          event: 'studio:work_location',
          payload: {
            empId: currentUser.id,
            date: today,
            loginTime,
            location: activeSessionLocation
          }
        })
        .catch(() => {
          // ignore broadcast error
        });
    }

    upsertEmployeeWorkLocationInSupabase(currentUser.id, today, loginTime, activeSessionLocation, nextStore, 3)
      .then((merged) => setWorkLocations(merged))
      .catch(() => {
        // will retry on next sync if offline
      });
  }, [currentUser?.id, currentUser?.isBoss, activeSessionLocation, currentDateStr, workLocations]);

  // 9-Hour Office Auto Check-Out & Auto System Logout Watcher
  useEffect(() => {
    const enforceOfficeNineHourRule = () => {
      const today = getTodayDateString();
      const nowMs = Date.now();

      const overdueEntries = attendanceLogs
        .map((log) => {
          if (!log.isCheckedIn || !log.checkInTimestamp) return null;
          const staffUser = users.find((u) => u.id === log.empId);
          if (staffUser?.isBoss) return null;

          const targetDate = log.date || today;
          const dayMeta = getDayAttendanceMeta(attendanceMeta, log.empId, targetDate);
          const openSession = dayMeta?.sessions?.find((s) => !s.checkOutTime);
          const sessionLocHint = currentUser?.id === log.empId ? activeSessionLocation : null;
          const effectiveLoc =
            openSession?.location ||
            getPersistentWorkLocation(workLocations, log.empId, targetDate, sessionLocHint) ||
            'Office';
          if (effectiveLoc !== 'Office') return null;

          const isOwnActiveShift = Boolean(currentUser && !currentUser.isBoss && currentUser.id === log.empId);
          const priorMins = log.totalMinutes || 0;
          const isBossApprovedResume = Boolean(dayMeta?.reCheckInAllowed);
          const alreadyHitSystemLogout =
            isBossApprovedResume || Boolean(dayMeta?.systemLogout) || priorMins >= OFFICE_MAX_SHIFT_MINUTES;
          const allowedSessionMinutes = alreadyHitSystemLogout
            ? OFFICE_MAX_SHIFT_MINUTES
            : Math.max(1, OFFICE_MAX_SHIFT_MINUTES - priorMins);
          const allowedSessionMs = allowedSessionMinutes * 60 * 1000;

          // Only enforce exact 9h cutoff on the employee's own PC; on other PCs (e.g. Boss) add a 3-hour clock-skew safety buffer
          const skewBufferMs = isOwnActiveShift ? 0 : 3 * 60 * 60 * 1000;
          if (nowMs - log.checkInTimestamp < allowedSessionMs + skewBufferMs) return null;
          return { log, targetDate, allowedSessionMinutes, allowedSessionMs };
        })
        .filter((entry): entry is { log: AttendanceLog; targetDate: string; allowedSessionMinutes: number; allowedSessionMs: number } => Boolean(entry));

      if (overdueEntries.length === 0) return;

      const updatedLogMap = new Map<string, AttendanceLog>();
      const nextMetaByKey: Record<string, DayAttendanceMeta> = { ...attendanceMeta.byKey };
      let shouldLogoutCurrentUser = false;

      overdueEntries.forEach(({ log, targetDate, allowedSessionMinutes, allowedSessionMs }) => {
        const autoOutMs = log.checkInTimestamp + allowedSessionMs;
        const autoOutTimeStr = formatTime12h(new Date(autoOutMs));
        const key = getAttendanceMetaKey(log.empId, targetDate);
        const existingMeta = nextMetaByKey[key] || { sessions: [] };

        let updatedSessions: WorkSession[];
        const openIdx = existingMeta.sessions.findIndex((s) => !s.checkOutTime);
        if (openIdx >= 0) {
          updatedSessions = existingMeta.sessions.map((s, idx) =>
            idx === openIdx
              ? {
                  ...s,
                  checkOutTime: autoOutTimeStr,
                  minutes: allowedSessionMinutes,
                  isSystemLogout: true
                }
              : s
          );
        } else {
          updatedSessions = [
            ...existingMeta.sessions,
            {
              id: `sess-sys-${autoOutMs}`,
              checkInTime: log.checkInTime || formatTime12h(new Date(log.checkInTimestamp)),
              checkInTimestamp: log.checkInTimestamp,
              checkOutTime: autoOutTimeStr,
              minutes: allowedSessionMinutes,
              location: 'Office',
              isSystemLogout: true
            }
          ];
        }

        const totalMinutes = updatedSessions.reduce((sum, s) => sum + (s.minutes || 0), 0);

        const nextDayMeta: DayAttendanceMeta = {
          ...existingMeta,
          sessions: updatedSessions,
          systemLogout: true,
          systemLogoutTime: autoOutTimeStr,
          reCheckInAllowed: false
        };
        nextMetaByKey[key] = nextDayMeta;

        const updatedLog: AttendanceLog = {
          ...log,
          isCheckedIn: false,
          checkOutTime: autoOutTimeStr,
          totalMinutes
        };
        updatedLogMap.set(log.id, updatedLog);

        upsertAttendanceInSupabase(updatedLog);
        updateDayAttendanceMetaInSupabase(
          log.empId,
          targetDate,
          () => nextDayMeta,
          { byKey: nextMetaByKey }
        ).catch(() => {
          // offline fallback
        });

        syncLocalExpressApi('/api/attendance/check-out', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ empId: log.empId })
        });

        if (currentUser && !currentUser.isBoss && currentUser.id === log.empId) {
          shouldLogoutCurrentUser = true;
        }
      });

      setAttendanceLogs((prev) => prev.map((l) => updatedLogMap.get(l.id) || l));
      setAttendanceMeta({ byKey: nextMetaByKey });

      if (shouldLogoutCurrentUser) {
        setSystemLogoutNotice(
          'System Logout: Your 9-hour Office shift limit was reached, so the system automatically checked you out and logged you out. Boss permission is required to check in again today.'
        );
        setActiveSessionLocation(null);
        safeRemoveStorage(STORAGE_KEYS.ACTIVE_SESSION_LOCATION);
        setCurrentUser(null);
      }
    };

    enforceOfficeNineHourRule();
    const timer = setInterval(enforceOfficeNineHourRule, 30000);
    return () => clearInterval(timer);
  }, [attendanceLogs, attendanceMeta, workLocations, users, currentUser, activeSessionLocation]);

  // Sync browser tab favicon with saved studio logo or default NANDAN icon
  useEffect(() => {
    const iconLink = document.querySelector<HTMLLinkElement>("link[rel='icon']");
    if (iconLink) {
      iconLink.href = savedLogo || './favicon.png';
    }
  }, [savedLogo]);

  // Notifications generator (newest-first, case-insensitive empId match so new directives always appear at top)
  const notifications: NotificationItem[] = [];
  if (currentUser) {
    const myNormId = (currentUser.id || '').trim().toLowerCase();
    deliverables.forEach((task) => {
      if (task.title.includes('[DIRECTOR DIRECTIVE]')) {
        const taskNormEmp = (task.empId || '').trim().toLowerCase();
        if (currentUser.isBoss || taskNormEmp === myNormId) {
          const assignedStaff = users.find((u) => (u.id || '').trim().toLowerCase() === taskNormEmp);
          notifications.push({
            id: `notif-${task.id}`,
            taskId: task.id,
            title: currentUser.isBoss
              ? `Directive to ${assignedStaff ? assignedStaff.name : task.empId}`
              : `New Director Directive Assigned`,
            desc: task.title.replace('[DIRECTOR DIRECTIVE]', '').trim(),
            time: task.timestamp || 'Today',
            icon: 'fa-bullhorn',
            iconBg: 'bg-rose-50 text-rose-600 border-rose-200'
          });
        }
      }
    });

    const todayStr = getTodayDateString();
    const myLog = findActiveOrTodayLog(attendanceLogs, currentUser.id, todayStr);
    if (myLog && myLog.isCheckedIn) {
      notifications.push({
        id: `notif-checkin-${currentUser.id}-${myLog.date}`,
        title: 'Shift Active',
        desc: `You checked in at ${myLog.checkInTime}. Creative operations running.`,
        time: myLog.checkInTime || 'Today',
        icon: 'fa-circle-check',
        iconBg: 'bg-emerald-50 text-emerald-600 border-emerald-200'
      });
    }
  }

  // Boss handler: grant permission & immediately resume Office employee into Checked-In state
  // (Employee does NOT need to click Check-In again; total daily time keeps accumulating until final Check-Out)
  const handleToggleReCheckInPermission = async (empId: string, allow: boolean) => {
    const today = getTodayDateString();
    const targetEmp = (empId || '').trim().toLowerCase();
    const key = getAttendanceMetaKey(empId, today);
    const now = new Date();
    const nowTs = now.getTime();
    const timeStr = formatTime12h(now);

    const activeOrToday = findActiveOrTodayLog(attendanceLogs, empId, today);
    const localTodayLogs = attendanceLogs.filter(
      (a) => (a.empId || '').trim().toLowerCase() === targetEmp && a.date === today
    );
    let existingLog: AttendanceLog | undefined =
      localTodayLogs.find((a) => a.isCheckedIn) ||
      localTodayLogs[0] ||
      (activeOrToday?.date === today ? activeOrToday : undefined);

    const staffUser = users.find((u) => (u.id || '').trim().toLowerCase() === targetEmp);
    const existingMeta = attendanceMeta.byKey[key] || { sessions: [] };

    if (!allow) {
      const targetDate = activeOrToday?.date || today;
      const targetKey = getAttendanceMetaKey(empId, targetDate);
      const targetMeta = attendanceMeta.byKey[targetKey] || { sessions: [] };
      const updatedDay: DayAttendanceMeta = {
        ...targetMeta,
        reCheckInAllowed: false,
        reCheckInGrantedAt: undefined
      };
      const nextStore: AttendanceMetaStore = {
        byKey: {
          ...attendanceMeta.byKey,
          [targetKey]: updatedDay
        }
      };
      pendingDayMetaRef.current.set(targetKey, { meta: updatedDay, savedAt: nowTs });
      setAttendanceMeta(nextStore);
      updateDayAttendanceMetaInSupabase(
        empId,
        targetDate,
        (cur) => ({
          ...cur,
          reCheckInAllowed: false,
          reCheckInGrantedAt: undefined
        }),
        nextStore,
        3
      )
        .then((merged) => setAttendanceMeta(merged))
        .catch(() => {
          // offline fallback
        });
      return;
    }

    const todayLoc: WorkLocation = getPersistentWorkLocation(workLocations, empId, today) || 'Office';

    // Preserve all completed sessions from earlier today so daily total time adds up cleanly
    let existingSessions: WorkSession[] = existingMeta.sessions ? [...existingMeta.sessions] : [];
    if (existingSessions.length === 0 && existingLog && existingLog.checkInTime && existingLog.checkOutTime) {
      existingSessions = [
        {
          id: `sess-legacy-${existingLog.id}`,
          checkInTime: existingLog.checkInTime,
          checkInTimestamp: existingLog.checkInTimestamp || nowTs,
          checkOutTime: existingLog.checkOutTime,
          minutes: existingLog.totalMinutes || 0,
          location: todayLoc,
          isSystemLogout: Boolean(existingMeta.systemLogout)
        }
      ];
    }

    const priorCompletedMins =
      existingSessions.length > 0
        ? existingSessions.reduce((sum, s) => sum + (s.checkOutTime ? (s.minutes || 0) : 0), 0)
        : (existingLog ? (existingLog.totalMinutes || 0) : 0);

    const hasOpenSession = existingSessions.some((s) => !s.checkOutTime);
    const updatedSessions: WorkSession[] = hasOpenSession
      ? existingSessions
      : [
          ...existingSessions,
          {
            id: `sess-${nowTs}`,
            checkInTime: timeStr,
            checkInTimestamp: nowTs,
            checkOutTime: null,
            minutes: 0,
            location: todayLoc
          }
        ];

    const nextDayMeta: DayAttendanceMeta = {
      ...existingMeta,
      sessions: updatedSessions,
      systemLogout: false,
      reCheckInAllowed: true,
      reCheckInGrantedAt: timeStr
    };

    const nextMetaStore: AttendanceMetaStore = {
      byKey: {
        ...attendanceMeta.byKey,
        [key]: nextDayMeta
      }
    };

    const primaryExisting = existingLog;
    const resumedLog: AttendanceLog = primaryExisting
      ? {
          ...primaryExisting,
          empId,
          staffName: staffUser ? staffUser.name : (primaryExisting.staffName || empId),
          isCheckedIn: true,
          checkInTime: timeStr,
          checkInTimestamp: nowTs,
          checkOutTime: null,
          date: today,
          dateFormatted: formatDateEnglish(now),
          totalMinutes: priorCompletedMins
        }
      : {
          id: `att-${nowTs}`,
          empId,
          staffName: staffUser ? staffUser.name : empId,
          date: today,
          dateFormatted: formatDateEnglish(now),
          checkInTime: timeStr,
          checkInTimestamp: nowTs,
          checkOutTime: null,
          isCheckedIn: true,
          totalMinutes: priorCompletedMins
        };

    // 1. Instant 0ms UI update on Boss console (no waiting on Supabase round-trip)
    pendingDayMetaRef.current.set(key, { meta: nextDayMeta, savedAt: nowTs });
    setAttendanceMeta(nextMetaStore);
    setAttendanceLogs((prev) => {
      const others = prev.filter(
        (a) => !((a.empId || '').trim().toLowerCase() === targetEmp && a.date === today)
      );
      return [resumedLog, ...others];
    });

    playChime();

    // 2. Instant WebSocket broadcast + background Supabase persistence (with 3x retry & duplicate-row cleanup)
    const persistPromise = persistAndBroadcastAttendance(resumedLog, {
      dayMeta: {
        empId,
        date: today,
        meta: nextDayMeta,
        fallbackStore: nextMetaStore
      }
    });

    // Check for any duplicate rows for (empId, today) in Supabase in parallel so no stale Checked-Out row remains
    const dedupePromise = fetchEmployeeDateAttendanceFromSupabase(empId, today)
      .then(async (remoteTodayLogs) => {
        const duplicateIds = new Set<string>();
        [...localTodayLogs, ...(remoteTodayLogs || [])].forEach((r) => {
          if (r && r.id && r.id !== resumedLog.id) duplicateIds.add(r.id);
        });
        for (const dupId of Array.from(duplicateIds)) {
          await upsertAttendanceInSupabase({ ...resumedLog, id: dupId }, 2).catch(() => {
            // ignore duplicate sync error
          });
        }
      })
      .catch(() => {
        // ignore transient read failure
      });

    syncLocalExpressApi('/api/attendance/check-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ empId })
    });

    await Promise.allSettled([persistPromise, dedupePromise]);
  };

  // Attendance handlers
  const handleCheckIn = async () => {
    if (!currentUser) return;
    const today = getTodayDateString();
    const myNormId = currentUser.id.trim().toLowerCase();
    const activeOrToday = findActiveOrTodayLog(attendanceLogs, currentUser.id, today);
    if (activeOrToday?.isCheckedIn) return;
    const existing = attendanceLogs.find(
      (a) => (a.empId || '').trim().toLowerCase() === myNormId && a.date === today
    );
    if (existing?.isCheckedIn) return;

    const todayLoc: WorkLocation =
      getPersistentWorkLocation(workLocations, currentUser.id, today, activeSessionLocation) || 'Office';
    const dayMeta = getDayAttendanceMeta(attendanceMeta, currentUser.id, today);

    const hasCheckedOutBeforeToday = Boolean(
      existing &&
      !existing.isCheckedIn &&
      (existing.checkOutTime ||
        existing.totalMinutes > 0 ||
        (dayMeta?.sessions?.length ?? 0) > 0 ||
        dayMeta?.systemLogout)
    );

    // Office rule: employees cannot self re-check-in after checking out unless Boss granted permission;
    // Boss clicking "Give Permission" directly restores them to Checked-In status.
    if (!currentUser.isBoss && todayLoc === 'Office' && hasCheckedOutBeforeToday && !dayMeta?.reCheckInAllowed) {
      return;
    }

    const now = new Date();
    const nowTs = now.getTime();
    const timeStr = formatTime12h(now);
    const metaKey = getAttendanceMetaKey(currentUser.id, today);

    // ALWAYS persist & broadcast today's active work location (From Office / From Home) on Check-In
    // so Boss's screen is 100% synced with the employee's chosen login mode even if an earlier login save failed
    const existingLatest = workLocations.latestByEmp?.[currentUser.id];
    const preservedLoginTime =
      existingLatest && existingLatest.date === today && existingLatest.location === todayLoc && existingLatest.loginTime
        ? existingLatest.loginTime
        : timeStr;
    const nextWorkLocStore: WorkLocationStore = {
      latestByEmp: {
        ...workLocations.latestByEmp,
        [currentUser.id]: { location: todayLoc, loginTime: preservedLoginTime, date: today }
      },
      byDate: {
        ...workLocations.byDate,
        [`${currentUser.id}__${today}`]: todayLoc
      }
    };
    setWorkLocations(nextWorkLocStore);
    const pendingWorkLocationOption = {
      empId: currentUser.id,
      date: today,
      loginTime: preservedLoginTime,
      location: todayLoc,
      fallbackStore: nextWorkLocStore
    };

    // Preserve prior completed sessions today (for Home multiple check-in or Boss-approved Office re-check-in)
    let existingSessions: WorkSession[] = dayMeta?.sessions ? [...dayMeta.sessions] : [];
    if (existingSessions.length === 0 && existing && existing.checkInTime && existing.checkOutTime) {
      existingSessions = [
        {
          id: `sess-legacy-${existing.id}`,
          checkInTime: existing.checkInTime,
          checkInTimestamp: existing.checkInTimestamp || nowTs,
          checkOutTime: existing.checkOutTime,
          minutes: existing.totalMinutes || 0,
          location: todayLoc,
          isSystemLogout: Boolean(dayMeta?.systemLogout)
        }
      ];
    }

    const priorCompletedMins =
      existingSessions.length > 0
        ? existingSessions.reduce((sum, s) => sum + (s.checkOutTime ? (s.minutes || 0) : 0), 0)
        : (existing && !existing.isCheckedIn ? (existing.totalMinutes || 0) : 0);

    const newSession: WorkSession = {
      id: `sess-${nowTs}`,
      checkInTime: timeStr,
      checkInTimestamp: nowTs,
      checkOutTime: null,
      minutes: 0,
      location: todayLoc
    };

    const nextDayMeta: DayAttendanceMeta = {
      ...(dayMeta || { sessions: [] }),
      sessions: [...existingSessions, newSession],
      reCheckInAllowed: false // consume one-time Boss permission upon check-in
    };

    const nextMetaStore: AttendanceMetaStore = {
      byKey: {
        ...attendanceMeta.byKey,
        [metaKey]: nextDayMeta
      }
    };
    setAttendanceMeta(nextMetaStore);

    let targetLog: AttendanceLog;
    if (!existing) {
      targetLog = {
        id: `att-${nowTs}`,
        empId: currentUser.id,
        staffName: currentUser.name,
        date: today,
        dateFormatted: formatDateEnglish(now),
        checkInTime: timeStr,
        checkInTimestamp: nowTs,
        checkOutTime: null,
        isCheckedIn: true,
        totalMinutes: 0
      };
      setAttendanceLogs((prev) => [targetLog, ...prev]);
    } else {
      targetLog = {
        ...existing,
        isCheckedIn: true,
        checkInTime: timeStr,
        checkInTimestamp: nowTs,
        checkOutTime: null,
        dateFormatted: formatDateEnglish(now),
        totalMinutes: priorCompletedMins
      };
      setAttendanceLogs((prev) =>
        prev.map((a) => ((a.empId || '').trim().toLowerCase() === myNormId && a.date === today ? targetLog : a))
      );
    }

    playChime();

    await persistAndBroadcastAttendance(targetLog, {
      dayMeta: {
        empId: currentUser.id,
        date: today,
        meta: nextDayMeta,
        fallbackStore: nextMetaStore
      },
      workLocation: pendingWorkLocationOption
    });

    // Node.js Express server sync (skipped on static GitHub Pages)
    syncLocalExpressApi('/api/attendance/check-in', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ empId: currentUser.id })
    });
  };

  const handleCheckOut = async () => {
    if (!currentUser) return;
    const today = getTodayDateString();
    const myNormId = currentUser.id.trim().toLowerCase();
    const candidateLog = findActiveOrTodayLog(attendanceLogs, currentUser.id, today);
    const activeLog = candidateLog?.isCheckedIn
      ? candidateLog
      : attendanceLogs.find((log) => (log.empId || '').trim().toLowerCase() === myNormId && log.isCheckedIn);
    if (!activeLog) return;

    const logDate = activeLog.date || today;
    const now = new Date();
    const nowTs = now.getTime();
    const timeStr = formatTime12h(now);
    const startMs = activeLog.checkInTimestamp || nowTs;
    const sessionMins = Math.max(1, Math.round(Math.max(0, nowTs - startMs) / 60000));

    const todayLoc: WorkLocation =
      getPersistentWorkLocation(workLocations, currentUser.id, logDate, activeSessionLocation) || 'Office';
    const metaKey = getAttendanceMetaKey(currentUser.id, logDate);
    const existingMeta = attendanceMeta.byKey[metaKey] || { sessions: [] };

    let updatedSessions: WorkSession[];
    const openIdx = existingMeta.sessions.findIndex((s) => !s.checkOutTime);
    if (openIdx >= 0) {
      updatedSessions = existingMeta.sessions.map((s, idx) =>
        idx === openIdx
          ? {
              ...s,
              checkOutTime: timeStr,
              minutes: sessionMins,
              location: todayLoc
            }
          : s
      );
    } else {
      updatedSessions = [
        ...existingMeta.sessions,
        {
          id: `sess-${nowTs}`,
          checkInTime: activeLog.checkInTime || timeStr,
          checkInTimestamp: startMs,
          checkOutTime: timeStr,
          minutes: sessionMins,
          location: todayLoc
        }
      ];
    }

    const accumulatedTotalMinutes = updatedSessions.reduce((sum, s) => sum + (s.minutes || 0), 0);

    const nextDayMeta: DayAttendanceMeta = {
      ...existingMeta,
      sessions: updatedSessions,
      reCheckInAllowed: false
    };
    const nextMetaStore: AttendanceMetaStore = {
      byKey: {
        ...attendanceMeta.byKey,
        [metaKey]: nextDayMeta
      }
    };
    setAttendanceMeta(nextMetaStore);

    const updatedLog: AttendanceLog = {
      ...activeLog,
      isCheckedIn: false,
      checkOutTime: timeStr,
      totalMinutes: accumulatedTotalMinutes
    };

    setAttendanceLogs((prev) =>
      prev.map((log) => (log.id === activeLog.id ? updatedLog : log))
    );

    playChime();

    const existingLatestOut = workLocations.latestByEmp?.[currentUser.id];
    const preservedLoginTimeOut =
      existingLatestOut && existingLatestOut.date === logDate && existingLatestOut.location === todayLoc && existingLatestOut.loginTime
        ? existingLatestOut.loginTime
        : timeStr;
    const nextWorkLocStoreOut: WorkLocationStore = {
      latestByEmp: {
        ...workLocations.latestByEmp,
        [currentUser.id]: { location: todayLoc, loginTime: preservedLoginTimeOut, date: logDate }
      },
      byDate: {
        ...workLocations.byDate,
        [`${currentUser.id}__${logDate}`]: todayLoc
      }
    };
    setWorkLocations(nextWorkLocStoreOut);

    await persistAndBroadcastAttendance(updatedLog, {
      dayMeta: {
        empId: currentUser.id,
        date: logDate,
        meta: nextDayMeta,
        fallbackStore: nextMetaStore
      },
      workLocation: {
        empId: currentUser.id,
        date: logDate,
        loginTime: preservedLoginTimeOut,
        location: todayLoc,
        fallbackStore: nextWorkLocStoreOut
      }
    });

    // Node.js Express server sync (skipped on static GitHub Pages)
    syncLocalExpressApi('/api/attendance/check-out', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ empId: currentUser.id })
    });
  };

  // Helper to check if employee deliverables are locked (checked out / not checked in)
  const isCurrentEmployeeCheckedIn = (): boolean => {
    if (!currentUser) return false;
    if (currentUser.isBoss) return true;
    const today = getTodayDateString();
    const myTodayLog = findActiveOrTodayLog(attendanceLogs, currentUser.id, today);
    return Boolean(myTodayLog?.isCheckedIn);
  };

  // Deliverables handlers (locked for employees who are checked out / not checked in)
  const handleSubmitDeliverable = async (category: string, title: string, notes: string, progress: number) => {
    if (!currentUser || !isCurrentEmployeeCheckedIn()) return;
    const newTask: Deliverable = {
      id: `del-${Date.now()}`,
      empId: currentUser.id,
      category,
      title,
      notes,
      progress,
      completed: progress >= 100,
      timestamp: formatTime12h(new Date()),
      date: getTodayDateString()
    };

    pendingDeliverablesRef.current.set(newTask.id, { task: newTask, savedAt: Date.now(), synced: false });
    setDeliverables((prev) => [newTask, ...prev]);
    playChime();

    if (chatChannelRef.current) {
      chatChannelRef.current
        .send({ type: 'broadcast', event: 'studio:deliverables', payload: { action: 'upsert', tasks: [newTask] } })
        .catch(() => {});
    }

    upsertDeliverableInSupabase(newTask, 4).then((saved) => {
      if (saved && pendingDeliverablesRef.current.has(newTask.id)) {
        pendingDeliverablesRef.current.set(newTask.id, { task: newTask, savedAt: Date.now(), synced: true });
      }
    });

    syncLocalExpressApi('/api/deliverables', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newTask)
    });
  };

  const handleAdjustProgress = (taskId: string, delta: number) => {
    if (!isCurrentEmployeeCheckedIn()) return;
    const currentTask = deliverables.find((t) => t.id === taskId);
    if (!currentTask) return;
    const nextProg = Math.min(100, Math.max(0, currentTask.progress + delta));
    const targetTask: Deliverable = {
      ...currentTask,
      progress: nextProg,
      completed: nextProg >= 100
    };

    pendingDeliverablesRef.current.set(taskId, { task: targetTask, savedAt: Date.now(), synced: false });
    setDeliverables((prev) => prev.map((t) => (t.id === taskId ? targetTask : t)));

    if (chatChannelRef.current) {
      chatChannelRef.current
        .send({ type: 'broadcast', event: 'studio:deliverables', payload: { action: 'upsert', tasks: [targetTask] } })
        .catch(() => {});
    }

    upsertDeliverableInSupabase(targetTask, 4).then((saved) => {
      if (saved && pendingDeliverablesRef.current.has(taskId)) {
        pendingDeliverablesRef.current.set(taskId, { task: targetTask, savedAt: Date.now(), synced: true });
      }
    });

    syncLocalExpressApi(`/api/deliverables/${taskId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ progress: nextProg })
    });
  };

  const handleToggleCompleted = (taskId: string) => {
    if (!isCurrentEmployeeCheckedIn()) return;
    const currentTask = deliverables.find((t) => t.id === taskId);
    if (!currentTask) return;
    const completedVal = currentTask.progress < 100;
    const targetTask: Deliverable = {
      ...currentTask,
      completed: completedVal,
      progress: completedVal ? 100 : 0
    };

    pendingDeliverablesRef.current.set(taskId, { task: targetTask, savedAt: Date.now(), synced: false });
    setDeliverables((prev) => prev.map((t) => (t.id === taskId ? targetTask : t)));
    playChime();

    if (chatChannelRef.current) {
      chatChannelRef.current
        .send({ type: 'broadcast', event: 'studio:deliverables', payload: { action: 'upsert', tasks: [targetTask] } })
        .catch(() => {});
    }

    upsertDeliverableInSupabase(targetTask, 4).then((saved) => {
      if (saved && pendingDeliverablesRef.current.has(taskId)) {
        pendingDeliverablesRef.current.set(taskId, { task: targetTask, savedAt: Date.now(), synced: true });
      }
    });

    syncLocalExpressApi(`/api/deliverables/${taskId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ completed: completedVal })
    });
  };

  const handleDeleteDeliverable = (taskId: string) => {
    if (!isCurrentEmployeeCheckedIn()) return;
    pendingDeletedDeliverablesRef.current.set(taskId, Date.now());
    pendingDeliverablesRef.current.delete(taskId);
    setDeliverables((prev) => prev.filter((t) => t.id !== taskId));

    if (chatChannelRef.current) {
      chatChannelRef.current
        .send({ type: 'broadcast', event: 'studio:deliverables', payload: { action: 'delete', taskId } })
        .catch(() => {});
    }

    void deleteDeliverableFromSupabase(taskId);

    syncLocalExpressApi(`/api/deliverables/${taskId}`, {
      method: 'DELETE'
    });
  };

  // Boss Directive handler — instant 0ms UI + live WebSocket broadcast + verified Supabase upsert + post-commit broadcast
  const handleAssignDirective = (
    empId: string,
    categories: string[],
    title: string,
    instructions: string
  ) => {
    const now = new Date();
    const baseTs = now.getTime();
    const timeStr = formatTime12h(now);
    const today = getTodayDateString(now);

    const newTasks: Deliverable[] = categories.map((cat, idx) => ({
      id: `del-${baseTs}-${idx}`,
      empId: empId.trim(),
      category: cat,
      title: title.trim() ? `[DIRECTOR DIRECTIVE] ${title.trim()}` : `[DIRECTOR DIRECTIVE] ${cat}`,
      notes: instructions,
      progress: 0,
      completed: false,
      timestamp: timeStr,
      date: today
    }));

    newTasks.forEach((task) => {
      pendingDeliverablesRef.current.set(task.id, { task, savedAt: baseTs, synced: false });
    });
    setDeliverables((prev) => [...newTasks, ...prev]);
    playChime();

    const broadcastDirectives = () => {
      if (chatChannelRef.current) {
        chatChannelRef.current
          .send({
            type: 'broadcast',
            event: 'studio:deliverables',
            payload: { action: 'upsert', tasks: newTasks }
          })
          .catch(() => {});
      }
    };

    // 1. Instant live broadcast so the assigned Employee sees the notification & task immediately
    broadcastDirectives();

    // 2. Persist all assigned tasks to Supabase and send post-commit confirmation broadcast
    Promise.all(
      newTasks.map(async (task) => {
        const saved = await upsertDeliverableInSupabase(task, 4);
        if (saved && pendingDeliverablesRef.current.has(task.id)) {
          pendingDeliverablesRef.current.set(task.id, { task, savedAt: Date.now(), synced: true });
        }
        syncLocalExpressApi('/api/deliverables', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(task)
        });
        return saved;
      })
    )
      .then((results) => {
        if (results.some(Boolean)) {
          broadcastDirectives();
        }
      })
      .catch(() => {});
  };

  // Auth handlers (checks local cache first, then fetches latest cloud roster once if not matched)
  const handleLogin = async (
    empId: string,
    passwordInput: string,
    workLocation: WorkLocation
  ): Promise<boolean> => {
    const findMatchedUser = (list: User[]): User | undefined =>
      list.find(
        (u) =>
          u.id.toLowerCase() === empId.toLowerCase() ||
          (u.isBoss && (empId.toLowerCase() === 'boss123' || empId.toLowerCase() === 'boss-01'))
      );

    let user = findMatchedUser(users);
    if (!user || user.password !== passwordInput) {
      // Refresh cloud user roster once in case Boss just added this ID or updated their password
      try {
        const freshUsers = await fetchUsersFromSupabase(2);
        if (freshUsers && freshUsers.length > 0) {
          setUsers(freshUsers);
          hasSyncedUsersRef.current = true;
          lastUsersSyncAtRef.current = Date.now();
          user = findMatchedUser(freshUsers);
        }
      } catch {
        // fallback to local list
      }
    }

    if (!user || user.password !== passwordInput) return false;

    const today = getTodayDateString();
    const loginTime = formatTime12h(new Date());
    const nextStore: WorkLocationStore = {
      latestByEmp: {
        ...workLocations.latestByEmp,
        [user.id]: { location: workLocation, loginTime, date: today }
      },
      byDate: {
        ...workLocations.byDate,
        [`${user.id}__${today}`]: workLocation
      }
    };
    setWorkLocations(nextStore);
    setActiveSessionLocation(workLocation);
    safeSetStorage(STORAGE_KEYS.ACTIVE_SESSION_LOCATION, workLocation);
    pendingWorkLocationRef.current.set(`${user.id}__${today}`, {
      empId: user.id,
      date: today,
      loginTime,
      location: workLocation,
      savedAt: Date.now()
    });
    upsertEmployeeWorkLocationInSupabase(user.id, today, loginTime, workLocation, nextStore, 3)
      .then((merged) => {
        setWorkLocations(merged);
        if (chatChannelRef.current) {
          chatChannelRef.current
            .send({
              type: 'broadcast',
              event: 'studio:work_location',
              payload: { empId: user!.id, date: today, loginTime, location: workLocation }
            })
            .catch(() => {
              // ignore broadcast error
            });
        }
      })
      .catch(() => {
        // offline fallback
      });
    setSystemLogoutNotice(null);
    setCurrentUser(user);
    playChime();
    // Immediately pull the latest Boss ticker, deliverables & Studio Chat history on login so a new PC never misses anything
    fetchStudioAnnouncementFromSupabase(2)
      .then((latestAnn) => {
        if (latestAnn) applyRemoteAnnouncement(latestAnn);
      })
      .catch(() => {});
    fetchChatMessagesFromSupabase(2)
      .then((remoteChat) => {
        if (remoteChat !== null) reconcileRemoteChatMessages(remoteChat);
      })
      .catch(() => {});
    fetchDeliverablesFromSupabase(2)
      .then((remoteDeliv) => {
        if (remoteDeliv !== null) {
          setDeliverables(remoteDeliv);
        }
      })
      .catch(() => {});
    return true;
  };

  const handleSignOut = () => {
    setActiveSessionLocation(null);
    safeRemoveStorage(STORAGE_KEYS.ACTIVE_SESSION_LOCATION);
    setCurrentUser(null);
  };

  // Profile edit
  const handleSaveProfile = async (updated: Partial<User>) => {
    if (!currentUser) return;
    const nextUser = { ...currentUser, ...updated };
    setCurrentUser(nextUser);
    setUsers((prev) => prev.map((u) => (u.id === currentUser.id ? nextUser : u)));
    void upsertUserInSupabase(nextUser);

    syncLocalExpressApi(`/api/users/${currentUser.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updated)
    });
  };

  // Register custom user
  const handleRegisterUser = (newUser: User): boolean => {
    setUsers((prev) => [...prev, newUser]);
    playChime();
    void upsertUserInSupabase(newUser);

    syncLocalExpressApi('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newUser)
    });

    return true;
  };

  // Update an employee's password (Boss)
  const handleUpdateEmployeePassword = (userId: string, newPassword: string) => {
    const targetUser = users.find((u) => u.id === userId);
    if (!targetUser) return;
    const updatedUser: User = { ...targetUser, password: newPassword };

    setUsers((prev) => prev.map((u) => (u.id === userId ? updatedUser : u)));
    playChime();

    void upsertUserInSupabase(updatedUser);
    syncLocalExpressApi(`/api/users/${userId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: newPassword })
    });
  };

  // Delete an employee account (Boss)
  const handleDeleteEmployee = (userId: string) => {
    setUsers((prev) => prev.filter((u) => u.id !== userId || u.isBoss));
    playChime();
    void deleteUserFromSupabase(userId);

    syncLocalExpressApi(`/api/users/${userId}`, {
      method: 'DELETE'
    });
  };

  // Logo handlers
  const handleSaveLogo = (logo: string) => {
    setSavedLogo(logo);
    safeSetStorage(STORAGE_KEYS.LOGO, logo);
    void saveStudioLogoInSupabase(logo);
  };

  const handleResetLogo = () => {
    setSavedLogo(null);
    safeRemoveStorage(STORAGE_KEYS.LOGO);
    void saveStudioLogoInSupabase(null);
  };

  // Studio announcement ticker handler (Boss) — instant 0ms UI + WebSocket broadcast + verified DB save + post-commit broadcast
  const handleSaveAnnouncement = async (newText: string): Promise<SupabaseWriteResult> => {
    const startedAt = Date.now();
    pendingAnnouncementRef.current = { text: newText, savedAt: startedAt, synced: false };
    setAnnouncement(newText);
    safeSetStorage(STORAGE_KEYS.ANNOUNCEMENT, newText);
    playChime();

    const broadcastAnnouncement = () => {
      if (chatChannelRef.current) {
        chatChannelRef.current
          .send({
            type: 'broadcast',
            event: 'studio:announcement',
            payload: { text: newText, updatedAt: Date.now() }
          })
          .catch(() => {
            // ignore broadcast error
          });
      }
    };

    // 1. Immediate optimistic broadcast to all currently online Employees
    broadcastAnnouncement();

    // 2. Persist & verify in Supabase with retries
    const writeRes = await saveStudioAnnouncementInSupabase(newText, 4);
    if (writeRes.ok) {
      if (pendingAnnouncementRef.current?.text === newText) {
        pendingAnnouncementRef.current = { text: newText, savedAt: Date.now(), synced: true };
      }
      // 3. Post-commit confirmation broadcast so any Employee with an in-flight read locks onto the committed ticker
      broadcastAnnouncement();
    }

    return writeRes;
  };

  // Notifications mark read
  const handleMarkAllRead = () => {
    const allIds = notifications.map((n) => n.id);
    setReadNotifIds(allIds);
  };

  const handleMarkSingleRead = (id: string) => {
    if (!readNotifIds.includes(id)) {
      setReadNotifIds((prev) => [...prev, id]);
    }
  };

  const handleNotificationClick = (item: NotificationItem) => {
    // 1. Mark as read
    handleMarkSingleRead(item.id);

    // 2. Switch to staff view where Today's Deliverables is displayed
    setCurrentViewMode('staff');

    // 3. Smoothly scroll to Today's Deliverables section or specific task card
    setTimeout(() => {
      if (item.taskId) {
        const specificTask = document.getElementById(`deliverable-${item.taskId}`);
        if (specificTask) {
          specificTask.scrollIntoView({ behavior: 'smooth', block: 'center' });
          specificTask.classList.add('ring-4', 'ring-rose-500', 'ring-offset-2', 'bg-rose-50/80', 'transition-all', 'duration-500');
          setTimeout(() => {
            specificTask.classList.remove('ring-4', 'ring-rose-500', 'ring-offset-2', 'bg-rose-50/80');
          }, 3000);
          return;
        }
      }

      const section = document.getElementById('todays-deliverables-section');
      if (section) {
        section.scrollIntoView({ behavior: 'smooth', block: 'start' });
        section.classList.add('ring-4', 'ring-rose-400', 'ring-offset-2', 'transition-all', 'duration-500');
        setTimeout(() => {
          section.classList.remove('ring-4', 'ring-rose-400', 'ring-offset-2');
        }, 2500);
      }
    }, 120);
  };

  // Studio Chat handlers
  const markChatAsReadForCurrentUser = (messagesRefList: ChatMessage[] = chatMessages) => {
    if (!currentUser) return;
    const latestTs =
      messagesRefList.length > 0
        ? Math.max(Date.now(), messagesRefList[messagesRefList.length - 1].createdAt)
        : Date.now();
    setChatLastReadByUser((prev) => ({
      ...prev,
      [currentUser.id]: latestTs
    }));
  };

  const syncLatestAttendanceForChat = async (includeUsers = false) => {
    if (includeUsers || Date.now() - lastUsersSyncAtRef.current > 30000) {
      const dbUsers = await fetchUsersFromSupabase();
      if (dbUsers && dbUsers.length > 0) {
        setUsers(dbUsers);
        hasSyncedUsersRef.current = true;
        lastUsersSyncAtRef.current = Date.now();
      }
    }
    const dbLogs = await fetchAttendanceFromSupabase();
    if (dbLogs !== null) {
      const nowMs = Date.now();
      const mergedById = new Map<string, AttendanceLog>();
      dbLogs.forEach((l) => mergedById.set(l.id, l));
      for (const [id, entry] of Array.from(pendingAttendanceRef.current.entries())) {
        const entryEmp = (entry.log.empId || '').trim().toLowerCase();
        const matchingRemoteRows = dbLogs.filter(
          (r) =>
            r.id === id ||
            ((r.empId || '').trim().toLowerCase() === entryEmp && r.date === entry.log.date)
        );
        const remoteNewer = matchingRemoteRows.some((r) => isRemoteLogNewerThanLocal(r, entry.log));
        if (remoteNewer) {
          pendingAttendanceRef.current.delete(id);
          continue;
        }
        if (!entry.synced || nowMs - entry.savedAt < 20000) {
          mergedById.set(id, entry.log);
        }
      }
      if (mergedById.size > 0) {
        setAttendanceLogs(Array.from(mergedById.values()));
      }
    }
  };

  const handleRefreshChat = async () => {
    try {
      if (pendingChatMessagesRef.current.size > 0) {
        await flushPendingChatMessages();
      }
      const remote = await fetchChatMessagesFromSupabase(2);
      if (remote !== null) {
        reconcileRemoteChatMessages(remote, true);
        setSupabaseStatus((prev) =>
          prev.connected && prev.tablesReady
            ? prev
            : { connected: true, tablesReady: true, message: 'Connected to Supabase.' }
        );
      } else {
        await runCloudSync(true);
        return;
      }
      await syncLatestAttendanceForChat(true);
    } catch {
      await runCloudSync(true);
    }
  };

  // Fast 4-second live chat sync while Studio Chat modal is open (+ attendance online refresh every 12s)
  useEffect(() => {
    if (!isChatModalOpen || !currentUser) return;
    let tickCount = 0;
    const chatPoll = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      tickCount += 1;
      if (pendingChatMessagesRef.current.size > 0) {
        flushPendingChatMessages();
        return;
      }
      fetchChatMessagesFromSupabase(1)
        .then((remote) => {
          if (remote !== null) {
            reconcileRemoteChatMessages(remote, true);
          }
          if (tickCount % 3 === 0) {
            syncLatestAttendanceForChat().catch(() => {
              // ignore transient poll hiccup
            });
          }
        })
        .catch(() => {
          // ignore transient poll hiccup
        });
    }, 4000);

    return () => window.clearInterval(chatPoll);
  }, [isChatModalOpen, currentUser?.id]);

  const handleOpenChatModal = () => {
    setIsChatModalOpen(true);
    markChatAsReadForCurrentUser(chatMessages);
    handleRefreshChat();
  };

  const handleSendChatMessage = (text: string) => {
    if (!currentUser) return;
    const trimmed = text.trim();
    if (!trimmed) return;

    const now = new Date();
    const nowTs = now.getTime();
    const newMsg: ChatMessage = {
      id: `chat-${nowTs}-${Math.random().toString(36).slice(2, 7)}`,
      senderId: currentUser.id,
      senderName: currentUser.name,
      senderRole: currentUser.role,
      isBoss: currentUser.isBoss,
      text: trimmed,
      time: formatTime12h(now),
      date: getTodayDateString(now),
      dateLabel: formatDateEnglish(now),
      createdAt: nowTs
    };

    // Track in pending queue until confirmed persisted in Supabase
    pendingChatMessagesRef.current.set(newMsg.id, newMsg);

    // Optimistic local state + synchronous ref update so immediate flush includes newMsg
    const nextMerged = mergeChatMessages(chatMessagesRef.current, [newMsg]);
    chatMessagesRef.current = nextMerged;
    setChatMessages(nextMerged);
    setChatLastReadByUser((prev) => ({
      ...prev,
      [currentUser.id]: nowTs
    }));

    // Instant live WebSocket broadcast via Supabase Realtime channel
    if (chatChannelRef.current) {
      chatChannelRef.current
        .send({
          type: 'broadcast',
          event: 'chat:message',
          payload: newMsg
        })
        .catch(() => {
          // ignore transient broadcast error
        });
    }

    // Serialized authoritative persistence in Supabase with 3x retry & automatic pending queue flush
    flushPendingChatMessages().catch(() => {
      // retried automatically on next 4s/20s sync
    });

    // Express API sync fallback (skipped on static GitHub Pages)
    syncLocalExpressApi('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newMsg)
    });
  };

  const currentUserChatLastRead = currentUser ? (chatLastReadByUser[currentUser.id] || 0) : 0;
  const unreadChatCount =
    currentUser && !isChatModalOpen
      ? chatMessages.filter(
          (m) => m.senderId !== currentUser.id && m.createdAt > currentUserChatLastRead
        ).length
      : 0;

  // Export handlers (reportExport loaded on demand only when Boss exports)
  const handleExportCSV = async (timeframe: ExportTimeframe, filterMember: string) => {
    const { executeExportCSV } = await import('./utils/reportExport.ts');
    executeExportCSV(users, attendanceLogs, deliverables, filterMember, timeframe, workLocations, attendanceMeta);
    playChime();
    setIsDownloadModalOpen(false);
  };

  const handleDownloadPDF = async (timeframe: ExportTimeframe, filterMember: string) => {
    const { generateAndPrintPDFReport } = await import('./utils/reportExport.ts');
    generateAndPrintPDFReport(users, attendanceLogs, deliverables, filterMember, timeframe, savedLogo, workLocations, attendanceMeta);
    playChime();
    setIsDownloadModalOpen(false);
  };

  // Current user's today attendance log & 5-day logs (synced to canonical Studio Timezone BDT)
  const todayStr = currentDateStr;
  const currentUserTodayLog = currentUser
    ? findActiveOrTodayLog(attendanceLogs, currentUser.id, todayStr)
    : undefined;
  const effectiveUserDate = currentUserTodayLog?.date || todayStr;
  const currentUserTodayWorkLocation = currentUser
    ? getPersistentWorkLocation(workLocations, currentUser.id, effectiveUserDate, activeSessionLocation)
    : null;
  const currentUserTodayMeta = currentUser
    ? getDayAttendanceMeta(attendanceMeta, currentUser.id, effectiveUserDate)
    : null;

  const isWaitingForBossApproval = Boolean(
    currentUser &&
    !currentUser.isBoss &&
    !currentUserTodayLog?.isCheckedIn &&
    (currentUserTodayWorkLocation || 'Office') === 'Office' &&
    (currentUserTodayLog?.checkOutTime ||
      (currentUserTodayLog?.totalMinutes ?? 0) > 0 ||
      (currentUserTodayMeta?.sessions?.length ?? 0) > 0 ||
      currentUserTodayMeta?.systemLogout) &&
    !currentUserTodayMeta?.reCheckInAllowed
  );

  // Fast single-employee check for Boss Approval (used both by the "Check Approval" button and 5s auto-poll while locked)
  const handleCheckBossApproval = async (manualTrigger = false) => {
    if (!currentUser || currentUser.isBoss) return;
    const empId = currentUser.id;
    const targetDate = getTodayDateString();
    const targetEmp = empId.trim().toLowerCase();

    try {
      const remoteRows = await fetchEmployeeDateAttendanceFromSupabase(empId, targetDate);
      if (remoteRows && remoteRows.length > 0) {
        const activeRow = remoteRows.find((r) => r.isCheckedIn) || remoteRows[0];
        if (activeRow.isCheckedIn) {
          // Clear any stale local Check-Out pending entry for this employee + date
          for (const [pendingId, entry] of Array.from(pendingAttendanceRef.current.entries())) {
            if (
              (entry.log.empId || '').trim().toLowerCase() === targetEmp &&
              entry.log.date === targetDate
            ) {
              pendingAttendanceRef.current.delete(pendingId);
            }
          }
          pendingAttendanceRef.current.set(activeRow.id, {
            log: activeRow,
            savedAt: Date.now(),
            synced: true
          });
        }
        setAttendanceLogs((prev) => {
          const others = prev.filter(
            (a) => !((a.empId || '').trim().toLowerCase() === targetEmp && a.date === targetDate)
          );
          return [activeRow, ...others];
        });
      }

      const remoteMeta = await fetchAttendanceMetaFromSupabase();
      if (remoteMeta) {
        const mergedMeta = mergeRemoteAttendanceMeta(remoteMeta);
        setAttendanceMeta(mergedMeta);
        safeSetStorage(STORAGE_KEYS.ATTENDANCE_META, JSON.stringify(mergedMeta));
      }
    } catch {
      if (manualTrigger) {
        await runCloudSync(false);
      }
    }
  };

  // Auto-check every 5 seconds while an Office employee is waiting on the "Boss Permission Needed" screen
  useEffect(() => {
    if (!isWaitingForBossApproval || !currentUser?.id) return;
    const pollId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        handleCheckBossApproval(false);
      }
    }, 5000);
    return () => window.clearInterval(pollId);
  }, [isWaitingForBossApproval, currentUser?.id]);

  const currentUser5DayLogs = currentUser
    ? attendanceLogs
        .filter((a) => a.empId === currentUser.id)
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
        .slice(0, 5)
    : [];

  const staffList = users.filter((u) => !u.isBoss);

  return (
    <div className="p-3 sm:p-6 lg:p-8 flex flex-col justify-start items-center relative min-h-screen overflow-x-hidden selection:bg-rose-500 selection:text-white">
      {/* Main App Layout when authenticated */}
      {currentUser ? (
        <>
          <Header
            currentUser={currentUser}
            currentViewMode={currentViewMode}
            onSwitchViewMode={(mode) => setCurrentViewMode(mode)}
            savedLogo={savedLogo}
            onOpenLogoModal={() => setIsLogoModalOpen(true)}
            onOpenProfileModal={() => setIsProfileModalOpen(true)}
            onOpenRegisterModal={() => setIsRegisterModalOpen(true)}
            onOpenChatModal={handleOpenChatModal}
            unreadChatCount={unreadChatCount}
            onForceSync={handleForceSync}
            onSignOut={handleSignOut}
            notifications={notifications}
            readNotifIds={readNotifIds}
            onMarkAllRead={handleMarkAllRead}
            onMarkSingleRead={handleMarkSingleRead}
            onNotificationClick={handleNotificationClick}
          />

          <UpdateTicker
            announcement={announcement}
            isBoss={currentUser.isBoss}
            onSaveAnnouncement={handleSaveAnnouncement}
          />

          {liveDirectiveToast && !currentUser.isBoss && (
            <div className="fixed top-5 right-4 sm:right-6 z-[60] w-[calc(100vw-2rem)] max-w-sm animate-in fade-in slide-in-from-top-3 duration-200">
              <div className="bg-white border-2 border-rose-500 rounded-2xl p-3.5 shadow-2xl shadow-rose-500/20 flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-rose-600 to-rose-500 text-white flex items-center justify-center flex-shrink-0 shadow-sm">
                  <i className="fa-solid fa-bullhorn text-sm"></i>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-rose-600">
                      New Directive Assigned
                    </span>
                    <button
                      type="button"
                      onClick={() => setLiveDirectiveToast(null)}
                      className="w-6 h-6 rounded-full hover:bg-slate-100 text-slate-400 hover:text-slate-700 flex items-center justify-center flex-shrink-0 cursor-pointer"
                      title="Dismiss"
                    >
                      <i className="fa-solid fa-xmark text-xs"></i>
                    </button>
                  </div>
                  <p className="text-sm font-extrabold text-slate-900 mt-0.5 truncate">
                    {liveDirectiveToast.title}
                  </p>
                  <p className="text-xs font-medium text-slate-500 truncate">
                    {liveDirectiveToast.category}
                    {liveDirectiveToast.extraCount > 0
                      ? ` (+${liveDirectiveToast.extraCount} more assigned)`
                      : ''}
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      handleNotificationClick({
                        id: `notif-${liveDirectiveToast.id}`,
                        taskId: liveDirectiveToast.id,
                        title: 'New Director Directive Assigned',
                        desc: liveDirectiveToast.title,
                        time: 'Just now',
                        icon: 'fa-bullhorn',
                        iconBg: 'bg-rose-50 text-rose-600 border-rose-200'
                      });
                      setLiveDirectiveToast(null);
                    }}
                    className="mt-2.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-rose-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                  >
                    <i className="fa-solid fa-arrow-down text-[10px]"></i>
                    <span>View Task</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          <main className="w-full max-w-7xl mx-auto flex flex-col gap-6">
            {currentViewMode === 'staff' ? (
              <StaffView
                currentUser={currentUser}
                todayLog={currentUserTodayLog}
                todayWorkLocation={currentUserTodayWorkLocation}
                todayMeta={currentUserTodayMeta}
                attendanceMeta={attendanceMeta}
                workLocations={workLocations}
                staff5DayLogs={currentUser5DayLogs}
                deliverables={deliverables}
                onCheckIn={handleCheckIn}
                onCheckOut={handleCheckOut}
                onCheckBossApproval={() => handleCheckBossApproval(true)}
                onSubmitDeliverable={handleSubmitDeliverable}
                onAdjustProgress={handleAdjustProgress}
                onToggleCompleted={handleToggleCompleted}
                onDeleteDeliverable={handleDeleteDeliverable}
              />
            ) : (
              <Suspense
                fallback={
                  <div className="glass-panel rounded-3xl p-10 text-center text-xs font-semibold text-slate-400">
                    Loading Director Console...
                  </div>
                }
              >
                <BossRadarView
                  users={users}
                  attendanceLogs={attendanceLogs}
                  deliverables={deliverables}
                  workLocations={workLocations}
                  attendanceMeta={attendanceMeta}
                  onToggleReCheckInPermission={handleToggleReCheckInPermission}
                  onOpenDownloadModal={() => setIsDownloadModalOpen(true)}
                  onOpenAssignModal={() => setIsAssignModalOpen(true)}
                  onOpenTeamIdsModal={() => setIsRegisterModalOpen(true)}
                  onInspectUser={(u) => setInspectingUser(u)}
                  onRefreshLive={() => runCloudSync(false)}
                />
              </Suspense>
            )}
          </main>
        </>
      ) : (
        <LoginModal
          savedLogo={savedLogo}
          systemLogoutNotice={systemLogoutNotice}
          onDismissNotice={() => setSystemLogoutNotice(null)}
          onOpenLogoModal={() => setIsLogoModalOpen(true)}
          onLogin={handleLogin}
        />
      )}

      {/* Lazy-Loaded Modals */}
      <Suspense fallback={null}>
        {isLogoModalOpen && (
          <PermanentLogoModal
            onClose={() => setIsLogoModalOpen(false)}
            onSaveLogo={handleSaveLogo}
            onResetLogo={handleResetLogo}
          />
        )}

        {isProfileModalOpen && currentUser && (
          <ProfileEditModal
            currentUser={currentUser}
            onClose={() => setIsProfileModalOpen(false)}
            onSave={handleSaveProfile}
          />
        )}

        {isRegisterModalOpen && (
          <RegisterUserModal
            users={users}
            onClose={() => setIsRegisterModalOpen(false)}
            onRegister={handleRegisterUser}
            onUpdatePassword={handleUpdateEmployeePassword}
            onDeleteUser={handleDeleteEmployee}
          />
        )}

        {isAssignModalOpen && (
          <AssignDirectiveModal
            staffList={staffList}
            onClose={() => setIsAssignModalOpen(false)}
            onAssign={handleAssignDirective}
          />
        )}

        {isDownloadModalOpen && (
          <DownloadReportModal
            staffList={staffList}
            onClose={() => setIsDownloadModalOpen(false)}
            onExportCSV={handleExportCSV}
            onDownloadPDF={handleDownloadPDF}
          />
        )}

        {inspectingUser && (
          <InspectModal
            user={inspectingUser}
            deliverables={deliverables}
            attendanceLogs={attendanceLogs}
            workLocations={workLocations}
            attendanceMeta={attendanceMeta}
            onToggleReCheckInPermission={handleToggleReCheckInPermission}
            onClose={() => setInspectingUser(null)}
          />
        )}

        {isChatModalOpen && currentUser && (
          <StudioChatModal
            currentUser={currentUser}
            users={users}
            attendanceLogs={attendanceLogs}
            messages={chatMessages}
            onlineUsers={onlineChatUsers}
            connectionError={null}
            onRefresh={handleRefreshChat}
            onSendMessage={handleSendChatMessage}
            onClose={() => {
              markChatAsReadForCurrentUser(chatMessages);
              setIsChatModalOpen(false);
            }}
          />
        )}
      </Suspense>
    </div>
  );
}
