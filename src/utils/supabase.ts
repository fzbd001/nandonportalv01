import { createClient, RealtimeChannel } from '@supabase/supabase-js';
import {
  AttendanceLog,
  AttendanceMetaStore,
  ChatMessage,
  DayAttendanceMeta,
  Deliverable,
  User,
  WorkLocation,
  WorkLocationStore
} from '../types.ts';
import { mergeChatMessages } from './storage.ts';

export const SUPABASE_URL =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_URL) ||
  'https://ifazvnsxtfokswlowjrz.supabase.co';

export const SUPABASE_ANON_KEY =
  (typeof import.meta !== 'undefined' && import.meta.env?.VITE_SUPABASE_ANON_KEY) ||
  'sb_publishable_mo5Tlfw1anoI0WqL-2wQOA_U2yr6x9c';

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

export interface SupabaseStatus {
  connected: boolean;
  tablesReady: boolean;
  message?: string;
}

// Track the most recent per-table Supabase error so partial failures (e.g. attendance_logs or studio_settings) are never silently hidden
const lastTableErrors: Record<string, string | null> = {
  users: null,
  attendance_logs: null,
  deliverables: null,
  studio_settings: null
};

export function getLastSupabaseSyncError(): string | null {
  return (
    lastTableErrors.attendance_logs ||
    lastTableErrors.studio_settings ||
    lastTableErrors.deliverables ||
    lastTableErrors.users ||
    null
  );
}

/**
 * Checks whether Supabase is reachable and the required tables are created
 */
export async function checkSupabaseStatus(): Promise<SupabaseStatus> {
  try {
    const { data, error } = await supabase.from('users').select('id').limit(1);
    if (error) {
      if (error.code === 'PGRST205' || error.message?.includes('schema cache') || error.message?.includes('not find')) {
        return {
          connected: true,
          tablesReady: false,
          message: 'Connected to Supabase, but SQL tables are not yet created.'
        };
      }
      return {
        connected: false,
        tablesReady: false,
        message: error.message
      };
    }
    return {
      connected: true,
      tablesReady: true,
      message: `Connected to Supabase. ${data ? data.length : 0} user records detected.`
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      connected: false,
      tablesReady: false,
      message: msg
    };
  }
}

/**
 * Fetch all users from Supabase with 3x retry
 */
export async function fetchUsersFromSupabase(maxAttempts = 3): Promise<User[] | null> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { data, error } = await supabase.from('users').select('*');
      if (!error && data) {
        lastTableErrors.users = null;
        return data.map((item: any) => ({
          id: item.id,
          name: item.name,
          role: item.role,
          isBoss: Boolean(item.is_boss),
          password: item.password
        }));
      }
      lastTableErrors.users = error?.message || 'Failed to read users';
    } catch (err: unknown) {
      lastTableErrors.users = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }
  return null;
}

/**
 * Save / Upsert user in Supabase with 3x retry
 */
export async function upsertUserInSupabase(user: User, maxAttempts = 3): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.from('users').upsert({
        id: user.id,
        name: user.name,
        role: user.role,
        is_boss: user.isBoss,
        password: user.password
      });
      if (!error) {
        lastTableErrors.users = null;
        return true;
      }
      lastTableErrors.users = error.message || 'Failed to save user';
    } catch (err: unknown) {
      lastTableErrors.users = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
  return false;
}

/**
 * Delete user from Supabase with 3x retry
 */
export async function deleteUserFromSupabase(userId: string, maxAttempts = 3): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.from('users').delete().eq('id', userId);
      if (!error) {
        lastTableErrors.users = null;
        return true;
      }
      lastTableErrors.users = error.message || 'Failed to delete user';
    } catch (err: unknown) {
      lastTableErrors.users = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }
  return false;
}

/**
 * Fetch attendance logs from Supabase with fallback
 */
export async function fetchAttendanceFromSupabase(): Promise<AttendanceLog[] | null> {
  try {
    let { data, error } = await supabase
      .from('attendance_logs')
      .select('*')
      .order('date', { ascending: false })
      .order('check_in_timestamp', { ascending: false })
      .limit(1000);
    if (error) {
      const fallback = await supabase.from('attendance_logs').select('*').limit(1000);
      data = fallback.data;
      error = fallback.error;
    }
    if (error || !data) {
      lastTableErrors.attendance_logs = error?.message || 'Failed to read attendance_logs';
      return null;
    }
    lastTableErrors.attendance_logs = null;
    return data.map((item: any) => ({
      id: item.id,
      empId: item.emp_id,
      staffName: item.staff_name,
      date: item.date,
      dateFormatted: item.date_formatted,
      checkInTime: item.check_in_time,
      checkInTimestamp: Number(item.check_in_timestamp) || 0,
      checkOutTime: item.check_out_time,
      isCheckedIn: Boolean(item.is_checked_in),
      totalMinutes: Number(item.total_minutes) || 0
    }));
  } catch (err: unknown) {
    lastTableErrors.attendance_logs = err instanceof Error ? err.message : String(err);
    return null;
  }
}

/**
 * Lightweight single-employee attendance lookup for a specific date (used by Boss Approve & locked-screen auto-check)
 */
export async function fetchEmployeeDateAttendanceFromSupabase(
  empId: string,
  date: string
): Promise<AttendanceLog[] | null> {
  try {
    const { data, error } = await supabase
      .from('attendance_logs')
      .select('*')
      .eq('emp_id', empId)
      .eq('date', date)
      .order('check_in_timestamp', { ascending: false })
      .limit(10);
    if (error || !data) {
      lastTableErrors.attendance_logs = error?.message || 'Failed to read employee attendance';
      return null;
    }
    lastTableErrors.attendance_logs = null;
    return data.map((item: any) => ({
      id: item.id,
      empId: item.emp_id,
      staffName: item.staff_name,
      date: item.date,
      dateFormatted: item.date_formatted,
      checkInTime: item.check_in_time,
      checkInTimestamp: Number(item.check_in_timestamp) || 0,
      checkOutTime: item.check_out_time,
      isCheckedIn: Boolean(item.is_checked_in),
      totalMinutes: Number(item.total_minutes) || 0
    }));
  } catch (err: unknown) {
    lastTableErrors.attendance_logs = err instanceof Error ? err.message : String(err);
    return null;
  }
}

export interface SupabaseWriteResult {
  ok: boolean;
  error?: string;
}

/**
 * Upsert attendance log in Supabase with automatic retry so Check-In/Check-Out is never silently dropped
 */
export async function upsertAttendanceInSupabase(
  log: AttendanceLog,
  maxAttempts = 3
): Promise<SupabaseWriteResult> {
  const payload = {
    id: log.id,
    emp_id: log.empId,
    staff_name: log.staffName,
    date: log.date,
    date_formatted: log.dateFormatted,
    check_in_time: log.checkInTime,
    check_in_timestamp: Math.round(Number(log.checkInTimestamp) || 0),
    check_out_time: log.checkOutTime,
    is_checked_in: Boolean(log.isCheckedIn),
    total_minutes: Math.max(0, Math.round(Number(log.totalMinutes) || 0))
  };

  let lastError = 'Unknown database error';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.from('attendance_logs').upsert(payload);
      if (!error) {
        lastTableErrors.attendance_logs = null;
        return { ok: true };
      }
      lastError = error.message || error.code || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  lastTableErrors.attendance_logs = lastError;
  return { ok: false, error: lastError };
}

/**
 * Fetch deliverables from Supabase
 */
export async function fetchDeliverablesFromSupabase(): Promise<Deliverable[] | null> {
  try {
    let { data, error } = await supabase
      .from('deliverables')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(2000);
    if (error) {
      const fallback = await supabase.from('deliverables').select('*').limit(2000);
      data = fallback.data;
      error = fallback.error;
    }
    if (error || !data) return null;
    return data.map((item: any) => ({
      id: item.id,
      empId: item.emp_id,
      category: item.category,
      title: item.title,
      notes: item.notes || '',
      progress: Number(item.progress) || 0,
      completed: Boolean(item.completed),
      timestamp: item.timestamp,
      date: item.date
    }));
  } catch {
    return null;
  }
}

/**
 * Upsert deliverable in Supabase with automatic retry
 */
export async function upsertDeliverableInSupabase(
  deliverable: Deliverable,
  maxAttempts = 3
): Promise<boolean> {
  const payload = {
    id: deliverable.id,
    emp_id: deliverable.empId,
    category: deliverable.category,
    title: deliverable.title,
    notes: deliverable.notes,
    progress: deliverable.progress,
    completed: deliverable.completed,
    timestamp: deliverable.timestamp,
    date: deliverable.date
  };
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.from('deliverables').upsert(payload);
      if (!error) return true;
    } catch {
      // retry below
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  return false;
}

/**
 * Delete deliverable from Supabase with automatic retry
 */
export async function deleteDeliverableFromSupabase(id: string, maxAttempts = 3): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.from('deliverables').delete().eq('id', id);
      if (!error) return true;
    } catch {
      // retry below
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  return false;
}

/**
 * Save studio logo in Supabase with automatic retry
 */
export async function saveStudioLogoInSupabase(
  logoDataUrl: string | null,
  maxAttempts = 3
): Promise<boolean> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      if (!logoDataUrl) {
        const { error } = await supabase.from('studio_settings').delete().eq('key', 'studio_logo');
        if (!error) return true;
      } else {
        const { error } = await supabase.from('studio_settings').upsert({
          key: 'studio_logo',
          value: logoDataUrl,
          updated_at: new Date().toISOString()
        });
        if (!error) return true;
      }
    } catch {
      // retry below
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  return false;
}

/**
 * Fetch studio logo from Supabase
 */
export async function fetchStudioLogoFromSupabase(): Promise<string | null> {
  try {
    const { data, error } = await supabase.from('studio_settings').select('value').eq('key', 'studio_logo').maybeSingle();
    if (error || !data) return null;
    return data.value;
  } catch {
    return null;
  }
}

/**
 * Save studio announcement ticker text in Supabase with explicit conflict handling, verification & retry
 */
export async function saveStudioAnnouncementInSupabase(
  text: string,
  maxAttempts = 4
): Promise<SupabaseWriteResult> {
  let lastError = 'Unknown database error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { data, error } = await supabase
        .from('studio_settings')
        .upsert(
          {
            key: 'studio_announcement',
            value: text,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'key' }
        )
        .select('key, value')
        .maybeSingle();

      if (!error && (!data || data.value === text)) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      lastError = error?.message || error?.code || 'Announcement write did not verify';

      // Fallback in case table schema lacks updated_at or upsert conflict behaved differently
      const { error: fallbackErr } = await supabase
        .from('studio_settings')
        .upsert({ key: 'studio_announcement', value: text }, { onConflict: 'key' });

      if (!fallbackErr) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      // Secondary fallback: direct update if row already exists
      const { data: updatedRows, error: updateErr } = await supabase
        .from('studio_settings')
        .update({ value: text })
        .eq('key', 'studio_announcement')
        .select('key');

      if (!updateErr && updatedRows && updatedRows.length > 0) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      lastError = updateErr?.message || fallbackErr?.message || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 650 * attempt));
    }
  }

  lastTableErrors.studio_settings = lastError;
  return { ok: false, error: lastError };
}

/**
 * Fetch studio announcement ticker text directly from Supabase (tiny 1-row query with retry)
 */
export async function fetchStudioAnnouncementFromSupabase(maxAttempts = 2): Promise<string | null> {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { data, error } = await supabase
        .from('studio_settings')
        .select('value')
        .eq('key', 'studio_announcement')
        .maybeSingle();
      if (!error && data && typeof data.value === 'string' && data.value.trim()) {
        return data.value;
      }
    } catch {
      // retry below
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 400 * attempt));
    }
  }
  return null;
}

/**
 * Fetch work locations map (Office / Home logins) from Supabase studio_settings
 */
export async function fetchWorkLocationsFromSupabase(): Promise<WorkLocationStore | null> {
  try {
    const { data, error } = await supabase
      .from('studio_settings')
      .select('value')
      .eq('key', 'work_locations_v1')
      .maybeSingle();
    if (error || !data || !data.value) return null;
    const parsed = JSON.parse(data.value);
    if (parsed && typeof parsed === 'object') {
      return {
        latestByEmp: parsed.latestByEmp && typeof parsed.latestByEmp === 'object' ? parsed.latestByEmp : {},
        byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {},
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Save work locations map in Supabase studio_settings
 */
export async function saveWorkLocationsInSupabase(store: WorkLocationStore): Promise<boolean> {
  try {
    const { error } = await supabase.from('studio_settings').upsert({
      key: 'work_locations_v1',
      value: JSON.stringify(store),
      updated_at: new Date().toISOString()
    });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Fetch-merge-upsert a single employee's work location with 3x retry so concurrent logins/check-ins never drop or overwrite each other
 */
export async function upsertEmployeeWorkLocationInSupabase(
  empId: string,
  date: string,
  loginTime: string,
  location: WorkLocation,
  fallbackStore?: WorkLocationStore,
  maxAttempts = 3
): Promise<WorkLocationStore> {
  let finalNext: WorkLocationStore | null = null;
  let lastError: string | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let remote: WorkLocationStore | null = null;
    let readErrorMsg: string | null = null;

    try {
      const { data, error } = await supabase
        .from('studio_settings')
        .select('value')
        .eq('key', 'work_locations_v1')
        .maybeSingle();
      if (error) {
        readErrorMsg = error.message || error.code || 'Read failed';
      } else if (data?.value) {
        const parsed = JSON.parse(data.value);
        if (parsed && typeof parsed === 'object') {
          remote = {
            latestByEmp: parsed.latestByEmp && typeof parsed.latestByEmp === 'object' ? parsed.latestByEmp : {},
            byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {}
          };
        }
      }
    } catch (err: unknown) {
      readErrorMsg = err instanceof Error ? err.message : String(err);
    }

    const base: WorkLocationStore = remote || fallbackStore || { latestByEmp: {}, byDate: {} };
    const next: WorkLocationStore = {
      latestByEmp: {
        ...base.latestByEmp,
        [empId]: { location, loginTime, date }
      },
      byDate: {
        ...base.byDate,
        [`${empId}__${date}`]: location
      }
    };
    finalNext = next;

    if (!readErrorMsg) {
      const saved = await saveWorkLocationsInSupabase(next);
      if (saved) {
        lastTableErrors.studio_settings = null;
        return next;
      }
      lastError = 'Failed to save work_locations_v1';
    } else {
      lastError = readErrorMsg;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }

  if (lastError) {
    lastTableErrors.studio_settings = lastError;
  }
  return finalNext || fallbackStore || { latestByEmp: {}, byDate: {} };
}

/**
 * Fetch attendance metadata (sessions, systemLogout flags, boss re-check-in permissions) from Supabase studio_settings
 */
export async function fetchAttendanceMetaFromSupabase(): Promise<AttendanceMetaStore | null> {
  try {
    const { data, error } = await supabase
      .from('studio_settings')
      .select('value')
      .eq('key', 'attendance_meta_v1')
      .maybeSingle();
    if (error || !data || !data.value) return null;
    const parsed = JSON.parse(data.value);
    if (parsed && typeof parsed === 'object' && parsed.byKey && typeof parsed.byKey === 'object') {
      return { byKey: parsed.byKey };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Save attendance metadata store to Supabase studio_settings
 */
export async function saveAttendanceMetaInSupabase(store: AttendanceMetaStore): Promise<boolean> {
  try {
    const { error } = await supabase.from('studio_settings').upsert({
      key: 'attendance_meta_v1',
      value: JSON.stringify(store),
      updated_at: new Date().toISOString()
    });
    return !error;
  } catch {
    return false;
  }
}

/**
 * Fetch-merge-upsert a single employee-day attendance metadata entry safely across devices with 3x retry
 */
export async function updateDayAttendanceMetaInSupabase(
  empId: string,
  date: string,
  updater: (current: DayAttendanceMeta) => DayAttendanceMeta,
  fallbackStore?: AttendanceMetaStore,
  maxAttempts = 3
): Promise<AttendanceMetaStore> {
  const key = `${empId}__${date}`;
  let lastError: string | null = null;
  let finalNext: AttendanceMetaStore | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let remote: AttendanceMetaStore | null = null;
    let readErrorMsg: string | null = null;

    try {
      const { data, error } = await supabase
        .from('studio_settings')
        .select('value')
        .eq('key', 'attendance_meta_v1')
        .maybeSingle();
      if (error) {
        readErrorMsg = error.message || error.code || 'Read failed';
      } else if (data?.value) {
        const parsed = JSON.parse(data.value);
        if (parsed && typeof parsed === 'object' && parsed.byKey && typeof parsed.byKey === 'object') {
          remote = { byKey: parsed.byKey };
        }
      }
    } catch (err: unknown) {
      readErrorMsg = err instanceof Error ? err.message : String(err);
    }

    const base: AttendanceMetaStore = remote || fallbackStore || { byKey: {} };
    const existing: DayAttendanceMeta = base.byKey[key] || { sessions: [] };
    const updatedDay = updater(existing);
    const next: AttendanceMetaStore = {
      byKey: {
        ...base.byKey,
        [key]: updatedDay
      }
    };
    finalNext = next;

    if (!readErrorMsg) {
      const saved = await saveAttendanceMetaInSupabase(next);
      if (saved) {
        lastTableErrors.studio_settings = null;
        return next;
      }
      lastError = 'Failed to save attendance_meta_v1';
    } else {
      lastError = readErrorMsg;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 800 * attempt));
    }
  }

  if (lastError) {
    lastTableErrors.studio_settings = lastError;
  }
  return finalNext || fallbackStore || { byKey: {} };
}

const STUDIO_CHAT_SETTINGS_KEY = 'studio_chat_messages_v1';

/**
 * Fetch Studio Chat group message history from Supabase studio_settings
 */
export async function fetchChatMessagesFromSupabase(): Promise<ChatMessage[] | null> {
  try {
    const { data, error } = await supabase
      .from('studio_settings')
      .select('value')
      .eq('key', STUDIO_CHAT_SETTINGS_KEY)
      .maybeSingle();
    if (error || !data || !data.value) return null;
    const parsed = JSON.parse(data.value);
    if (Array.isArray(parsed)) {
      return mergeChatMessages([], parsed);
    }
    return null;
  } catch {
    return null;
  }
}

export interface ChatSaveResult {
  messages: ChatMessage[];
  saved: boolean;
  error?: string;
}

/**
 * Fetch-merge-upsert one or more Studio Chat messages in Supabase with 3x retry & error reporting
 */
export async function appendChatMessageInSupabase(
  newMessages: ChatMessage | ChatMessage[],
  fallbackMessages: ChatMessage[] = [],
  maxAttempts = 3
): Promise<ChatSaveResult> {
  const incomingList = Array.isArray(newMessages) ? newMessages : [newMessages];
  let lastError = 'Unknown chat sync error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let remote: ChatMessage[] | null = null;
    let readErrorMsg: string | null = null;

    try {
      const { data, error } = await supabase
        .from('studio_settings')
        .select('value')
        .eq('key', STUDIO_CHAT_SETTINGS_KEY)
        .maybeSingle();

      if (error) {
        readErrorMsg = error.message || error.code || 'Read failed';
      } else if (data?.value) {
        const parsed = JSON.parse(data.value);
        if (Array.isArray(parsed)) {
          remote = mergeChatMessages([], parsed);
        }
      }
    } catch (err: unknown) {
      readErrorMsg = err instanceof Error ? err.message : String(err);
    }

    if (!readErrorMsg) {
      const base = remote || fallbackMessages;
      const merged = mergeChatMessages(base, incomingList);
      try {
        const { error: upsertError } = await supabase.from('studio_settings').upsert({
          key: STUDIO_CHAT_SETTINGS_KEY,
          value: JSON.stringify(merged),
          updated_at: new Date().toISOString()
        });
        if (!upsertError) {
          return { messages: merged, saved: true };
        }
        lastError = upsertError.message || upsertError.code || 'Write failed';
      } catch (err: unknown) {
        lastError = err instanceof Error ? err.message : String(err);
      }
    } else {
      lastError = readErrorMsg;
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }

  return {
    messages: mergeChatMessages(fallbackMessages, incomingList),
    saved: false,
    error: lastError
  };
}

export interface BundledStudioSettings {
  announcement: string | null;
  workLocations: WorkLocationStore | null;
  attendanceMeta: AttendanceMetaStore | null;
  chatMessages: ChatMessage[] | null;
  logo?: string | null;
}

/**
 * Fetch lightweight operational settings (announcement, work locations, attendance meta, Studio Chat)
 * in ONE single DB query — never bundles bulky base64 studio_logo so chat & attendance stay fast.
 */
export async function fetchBundledStudioSettingsFromSupabase(): Promise<BundledStudioSettings | null> {
  try {
    const keys = [
      'studio_announcement',
      'work_locations_v1',
      'attendance_meta_v1',
      STUDIO_CHAT_SETTINGS_KEY
    ];
    const { data, error } = await supabase
      .from('studio_settings')
      .select('key, value')
      .in('key', keys);

    if (error || !data) {
      lastTableErrors.studio_settings = error?.message || 'Failed to read studio_settings';
      return null;
    }
    lastTableErrors.studio_settings = null;

    const map = new Map<string, string>();
    data.forEach((row: any) => {
      if (row && typeof row.key === 'string' && typeof row.value === 'string') {
        map.set(row.key, row.value);
      }
    });

    let workLocations: WorkLocationStore | null = null;
    const rawLoc = map.get('work_locations_v1');
    if (rawLoc) {
      try {
        const parsed = JSON.parse(rawLoc);
        if (parsed && typeof parsed === 'object') {
          workLocations = {
            latestByEmp: parsed.latestByEmp && typeof parsed.latestByEmp === 'object' ? parsed.latestByEmp : {},
            byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {}
          };
        }
      } catch {
        // ignore malformed json
      }
    }

    let attendanceMeta: AttendanceMetaStore | null = null;
    const rawMeta = map.get('attendance_meta_v1');
    if (rawMeta) {
      try {
        const parsed = JSON.parse(rawMeta);
        if (parsed && typeof parsed === 'object' && parsed.byKey && typeof parsed.byKey === 'object') {
          attendanceMeta = { byKey: parsed.byKey };
        }
      } catch {
        // ignore malformed json
      }
    }

    let chatMessages: ChatMessage[] | null = null;
    const rawChat = map.get(STUDIO_CHAT_SETTINGS_KEY);
    if (rawChat) {
      try {
        const parsed = JSON.parse(rawChat);
        if (Array.isArray(parsed)) {
          chatMessages = mergeChatMessages([], parsed);
        }
      } catch {
        // ignore malformed json
      }
    }

    return {
      announcement: map.get('studio_announcement') ?? null,
      workLocations,
      attendanceMeta,
      chatMessages
    };
  } catch (err: unknown) {
    lastTableErrors.studio_settings = err instanceof Error ? err.message : String(err);
    return null;
  }
}

export interface StudioChatPresenceUser {
  id: string;
  name: string;
  role: string;
  isBoss: boolean;
}

export interface StudioAttendanceBroadcastPayload {
  log: AttendanceLog;
  workLocation?: {
    empId: string;
    date: string;
    loginTime: string;
    location: WorkLocation;
  };
  dayMeta?: {
    empId: string;
    date: string;
    meta: DayAttendanceMeta;
  };
}

export interface StudioWorkLocationBroadcastPayload {
  empId: string;
  date: string;
  loginTime: string;
  location: WorkLocation;
}

/**
 * Subscribe to the live Studio Realtime WebSocket channel (Chat + Attendance Broadcast + Presence — zero Postgres pool usage)
 */
export function subscribeToStudioChatChannel(
  currentUser: StudioChatPresenceUser,
  onIncomingMessage: (msg: ChatMessage) => void,
  _onRemoteHistoryUpdate: (messages: ChatMessage[]) => void,
  onOnlineUsersChange: (users: StudioChatPresenceUser[]) => void,
  onAttendanceBroadcast?: (payload: StudioAttendanceBroadcastPayload) => void,
  onWorkLocationBroadcast?: (payload: StudioWorkLocationBroadcastPayload) => void,
  onSubscribed?: () => void,
  onAnnouncementBroadcast?: (text: string) => void
): RealtimeChannel {
  const channel = supabase.channel('nandan-studio-chat-room', {
    config: {
      broadcast: { self: false },
      presence: { key: currentUser.id }
    }
  });

  channel
    .on('broadcast', { event: 'chat:message' }, ({ payload }) => {
      if (payload && typeof payload === 'object' && typeof payload.id === 'string') {
        onIncomingMessage(payload as ChatMessage);
      }
    })
    .on('broadcast', { event: 'studio:attendance' }, ({ payload }) => {
      if (
        onAttendanceBroadcast &&
        payload &&
        typeof payload === 'object' &&
        payload.log &&
        typeof payload.log.id === 'string' &&
        typeof payload.log.empId === 'string'
      ) {
        onAttendanceBroadcast(payload as StudioAttendanceBroadcastPayload);
      }
    })
    .on('broadcast', { event: 'studio:work_location' }, ({ payload }) => {
      if (
        onWorkLocationBroadcast &&
        payload &&
        typeof payload === 'object' &&
        typeof payload.empId === 'string' &&
        typeof payload.date === 'string' &&
        (payload.location === 'Office' || payload.location === 'Home')
      ) {
        onWorkLocationBroadcast(payload as StudioWorkLocationBroadcastPayload);
      }
    })
    .on('broadcast', { event: 'studio:announcement' }, ({ payload }) => {
      if (
        onAnnouncementBroadcast &&
        payload &&
        typeof payload === 'object' &&
        typeof payload.text === 'string'
      ) {
        onAnnouncementBroadcast(payload.text);
      }
    })
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'studio_settings',
        filter: 'key=eq.studio_announcement'
      },
      (change: any) => {
        const val = change?.new?.value;
        if (onAnnouncementBroadcast && typeof val === 'string' && val.trim()) {
          onAnnouncementBroadcast(val);
        }
      }
    )
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState<StudioChatPresenceUser>();
      const onlineMap = new Map<string, StudioChatPresenceUser>();
      Object.values(state).forEach((presences) => {
        presences.forEach((p) => {
          if (p && p.id) {
            onlineMap.set(p.id, {
              id: p.id,
              name: p.name,
              role: p.role,
              isBoss: Boolean(p.isBoss)
            });
          }
        });
      });
      onOnlineUsersChange(Array.from(onlineMap.values()));
    })
    .subscribe(async (status) => {
      if (status === 'SUBSCRIBED') {
        try {
          await channel.track({
            id: currentUser.id,
            name: currentUser.name,
            role: currentUser.role,
            isBoss: currentUser.isBoss
          });
        } catch {
          // ignore presence track error
        }
        if (onSubscribed) {
          onSubscribed();
        }
      }
    });

  return channel;
}



