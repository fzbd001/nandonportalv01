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
 * Fetch deliverables from Supabase with retry
 */
export async function fetchDeliverablesFromSupabase(maxAttempts = 2): Promise<Deliverable[] | null> {
  let lastError = 'Unknown deliverables read error';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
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
      if (!error && data) {
        lastTableErrors.deliverables = null;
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
      }
      lastError = error?.message || error?.code || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
    }
  }
  lastTableErrors.deliverables = lastError;
  console.warn('[NANDAN Supabase] fetchDeliverables failed:', lastError);
  return null;
}

/**
 * Upsert deliverable in Supabase with conflict handling, update/insert fallback & retry
 */
export async function upsertDeliverableInSupabase(
  deliverable: Deliverable,
  maxAttempts = 4
): Promise<boolean> {
  const payload = {
    id: deliverable.id,
    emp_id: deliverable.empId,
    category: deliverable.category,
    title: deliverable.title,
    notes: deliverable.notes || '',
    progress: Math.min(100, Math.max(0, Math.round(Number(deliverable.progress) || 0))),
    completed: Boolean(deliverable.completed),
    timestamp: deliverable.timestamp,
    date: deliverable.date
  };
  let lastError = 'Unknown deliverable write error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase
        .from('deliverables')
        .upsert(payload, { onConflict: 'id' });
      if (!error) {
        lastTableErrors.deliverables = null;
        return true;
      }
      lastError = error.message || error.code || lastError;

      // Fallback when table lacks PRIMARY KEY / UNIQUE constraint on id
      const { data: updatedRows, error: updateErr } = await supabase
        .from('deliverables')
        .update({
          emp_id: payload.emp_id,
          category: payload.category,
          title: payload.title,
          notes: payload.notes,
          progress: payload.progress,
          completed: payload.completed,
          timestamp: payload.timestamp,
          date: payload.date
        })
        .eq('id', payload.id)
        .select('id');

      if (!updateErr && Array.isArray(updatedRows) && updatedRows.length > 0) {
        lastTableErrors.deliverables = null;
        return true;
      }

      const { error: insertErr } = await supabase.from('deliverables').insert(payload);
      if (!insertErr) {
        lastTableErrors.deliverables = null;
        return true;
      }

      lastError = insertErr.message || updateErr?.message || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 650 * attempt));
    }
  }
  lastTableErrors.deliverables = lastError;
  console.warn(`[NANDAN Supabase] upsert deliverable("${deliverable.id}") failed:`, lastError);
  return false;
}

/**
 * Delete deliverable from Supabase with automatic retry
 */
export async function deleteDeliverableFromSupabase(id: string, maxAttempts = 3): Promise<boolean> {
  let lastError = 'Unknown deliverable delete error';
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { error } = await supabase.from('deliverables').delete().eq('id', id);
      if (!error) {
        lastTableErrors.deliverables = null;
        return true;
      }
      lastError = error.message || error.code || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 700 * attempt));
    }
  }
  lastTableErrors.deliverables = lastError;
  console.warn(`[NANDAN Supabase] delete deliverable("${id}") failed:`, lastError);
  return false;
}

interface StudioSettingReadResult {
  ok: boolean;
  value: string | null;
  error?: string;
}

/**
 * Duplicate-row-safe & schema-tolerant reader for studio_settings.
 * Never uses .maybeSingle() so PGRST116 (duplicate rows) can never break reads/writes.
 */
async function readStudioSettingRow(
  key: string,
  maxAttempts = 2
): Promise<StudioSettingReadResult> {
  let lastError = 'Unknown read error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { data, error } = await supabase
        .from('studio_settings')
        .select('key, value, updated_at')
        .eq('key', key)
        .order('updated_at', { ascending: false })
        .limit(1);

      if (!error && Array.isArray(data)) {
        lastTableErrors.studio_settings = null;
        const val = data[0]?.value;
        return { ok: true, value: typeof val === 'string' ? val : null };
      }

      lastError = error?.message || error?.code || lastError;

      // Fallback if table does not have updated_at column
      const { data: fallbackData, error: fallbackErr } = await supabase
        .from('studio_settings')
        .select('key, value')
        .eq('key', key)
        .limit(10);

      if (!fallbackErr && Array.isArray(fallbackData)) {
        lastTableErrors.studio_settings = null;
        const lastValid = [...fallbackData]
          .reverse()
          .find((r: any) => r && typeof r.value === 'string' && r.value.length > 0);
        return { ok: true, value: lastValid ? lastValid.value : null };
      }

      lastError = fallbackErr?.message || fallbackErr?.code || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 450 * attempt));
    }
  }

  lastTableErrors.studio_settings = lastError;
  console.warn(`[NANDAN Supabase] read studio_settings("${key}") failed:`, lastError);
  return { ok: false, value: null, error: lastError };
}

/**
 * Schema-tolerant writer for studio_settings:
 * 1) upsert with updated_at + onConflict: 'key'
 * 2) upsert without updated_at + onConflict: 'key'
 * 3) update existing row(s) by key, or insert if no row exists (works even without UNIQUE constraint on key)
 */
async function writeStudioSettingRow(
  key: string,
  value: string,
  maxAttempts = 3
): Promise<SupabaseWriteResult> {
  let lastError = 'Unknown write error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const nowIso = new Date().toISOString();
      const { error } = await supabase
        .from('studio_settings')
        .upsert({ key, value, updated_at: nowIso }, { onConflict: 'key' });

      if (!error) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      lastError = error.message || error.code || lastError;

      const { error: upsertNoTsErr } = await supabase
        .from('studio_settings')
        .upsert({ key, value }, { onConflict: 'key' });

      if (!upsertNoTsErr) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      // Fallback when table lacks PRIMARY KEY / UNIQUE constraint on key
      const { data: updatedRows, error: updateErr } = await supabase
        .from('studio_settings')
        .update({ value })
        .eq('key', key)
        .select('key');

      if (!updateErr && Array.isArray(updatedRows) && updatedRows.length > 0) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      const { error: insertErr } = await supabase
        .from('studio_settings')
        .insert({ key, value });

      if (!insertErr) {
        lastTableErrors.studio_settings = null;
        return { ok: true };
      }

      lastError = insertErr.message || updateErr?.message || upsertNoTsErr.message || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 650 * attempt));
    }
  }

  lastTableErrors.studio_settings = lastError;
  console.warn(`[NANDAN Supabase] write studio_settings("${key}") failed:`, lastError);
  return { ok: false, error: lastError };
}

/**
 * Save studio logo in Supabase with automatic retry
 */
export async function saveStudioLogoInSupabase(
  logoDataUrl: string | null,
  maxAttempts = 3
): Promise<boolean> {
  if (!logoDataUrl) {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const { error } = await supabase.from('studio_settings').delete().eq('key', 'studio_logo');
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
  const res = await writeStudioSettingRow('studio_logo', logoDataUrl, maxAttempts);
  return res.ok;
}

/**
 * Fetch studio logo from Supabase
 */
export async function fetchStudioLogoFromSupabase(): Promise<string | null> {
  const res = await readStudioSettingRow('studio_logo', 1);
  return res.ok ? res.value : null;
}

/**
 * Save studio announcement ticker text in Supabase with conflict handling & retry
 */
export async function saveStudioAnnouncementInSupabase(
  text: string,
  maxAttempts = 4
): Promise<SupabaseWriteResult> {
  return writeStudioSettingRow('studio_announcement', text, maxAttempts);
}

/**
 * Fetch studio announcement ticker text directly from Supabase (tiny 1-row query with retry)
 */
export async function fetchStudioAnnouncementFromSupabase(maxAttempts = 2): Promise<string | null> {
  const res = await readStudioSettingRow('studio_announcement', maxAttempts);
  return res.ok && res.value && res.value.trim() ? res.value : null;
}

/**
 * Fetch work locations map (Office / Home logins) from Supabase studio_settings
 */
export async function fetchWorkLocationsFromSupabase(): Promise<WorkLocationStore | null> {
  try {
    const res = await readStudioSettingRow('work_locations_v1', 2);
    if (!res.ok || !res.value) return null;
    const parsed = JSON.parse(res.value);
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
  const res = await writeStudioSettingRow('work_locations_v1', JSON.stringify(store), 2);
  return res.ok;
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
    const readRes = await readStudioSettingRow('work_locations_v1', 1);

    if (readRes.ok && readRes.value) {
      try {
        const parsed = JSON.parse(readRes.value);
        if (parsed && typeof parsed === 'object') {
          remote = {
            latestByEmp: parsed.latestByEmp && typeof parsed.latestByEmp === 'object' ? parsed.latestByEmp : {},
            byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {}
          };
        }
      } catch {
        // ignore malformed json
      }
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

    if (readRes.ok) {
      const writeRes = await writeStudioSettingRow('work_locations_v1', JSON.stringify(next), 1);
      if (writeRes.ok) {
        return next;
      }
      lastError = writeRes.error || 'Failed to save work_locations_v1';
    } else {
      lastError = readRes.error || 'Failed to read work_locations_v1';
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 750 * attempt));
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
    const res = await readStudioSettingRow('attendance_meta_v1', 2);
    if (!res.ok || !res.value) return null;
    const parsed = JSON.parse(res.value);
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
  const res = await writeStudioSettingRow('attendance_meta_v1', JSON.stringify(store), 2);
  return res.ok;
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
    const readRes = await readStudioSettingRow('attendance_meta_v1', 1);

    if (readRes.ok && readRes.value) {
      try {
        const parsed = JSON.parse(readRes.value);
        if (parsed && typeof parsed === 'object' && parsed.byKey && typeof parsed.byKey === 'object') {
          remote = { byKey: parsed.byKey };
        }
      } catch {
        // ignore malformed json
      }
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

    if (readRes.ok) {
      const writeRes = await writeStudioSettingRow('attendance_meta_v1', JSON.stringify(next), 1);
      if (writeRes.ok) {
        return next;
      }
      lastError = writeRes.error || 'Failed to save attendance_meta_v1';
    } else {
      lastError = readRes.error || 'Failed to read attendance_meta_v1';
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 750 * attempt));
    }
  }

  if (lastError) {
    lastTableErrors.studio_settings = lastError;
  }
  return finalNext || fallbackStore || { byKey: {} };
}

const STUDIO_CHAT_SETTINGS_KEY = 'studio_chat_messages_v1';

/**
 * Fetch Studio Chat group message history from Supabase studio_settings with retry
 */
export async function fetchChatMessagesFromSupabase(maxAttempts = 2): Promise<ChatMessage[] | null> {
  try {
    const res = await readStudioSettingRow(STUDIO_CHAT_SETTINGS_KEY, maxAttempts);
    if (!res.ok) return null;
    if (!res.value) return [];
    const parsed = JSON.parse(res.value);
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
 * Fetch-merge-upsert one or more Studio Chat messages in Supabase (lossless merge of remote + local + incoming)
 */
export async function appendChatMessageInSupabase(
  newMessages: ChatMessage | ChatMessage[],
  fallbackMessages: ChatMessage[] = [],
  maxAttempts = 3
): Promise<ChatSaveResult> {
  const incomingList = Array.isArray(newMessages) ? newMessages : [newMessages];
  let lastError = 'Unknown chat sync error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    let remote: ChatMessage[] = [];
    const readRes = await readStudioSettingRow(STUDIO_CHAT_SETTINGS_KEY, 1);

    if (readRes.ok && readRes.value) {
      try {
        const parsed = JSON.parse(readRes.value);
        if (Array.isArray(parsed)) {
          remote = mergeChatMessages([], parsed);
        }
      } catch {
        // ignore malformed json
      }
    }

    if (readRes.ok) {
      // Lossless merge: combine remote DB history + local cache (including live WebSocket broadcasts) + new messages
      const merged = mergeChatMessages(mergeChatMessages(remote, fallbackMessages), incomingList);
      const writeRes = await writeStudioSettingRow(
        STUDIO_CHAT_SETTINGS_KEY,
        JSON.stringify(merged),
        1
      );
      if (writeRes.ok) {
        return { messages: merged, saved: true };
      }
      lastError = writeRes.error || 'Write failed';
    } else {
      lastError = readRes.error || 'Read failed';
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 850 * attempt));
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
    let { data, error } = await supabase
      .from('studio_settings')
      .select('key, value, updated_at')
      .in('key', keys)
      .order('updated_at', { ascending: true });

    if (error) {
      const fallback = await supabase
        .from('studio_settings')
        .select('key, value')
        .in('key', keys);
      data = fallback.data as any;
      error = fallback.error;
    }

    if (error || !data) {
      lastTableErrors.studio_settings = error?.message || 'Failed to read studio_settings';
      console.warn('[NANDAN Supabase] fetchBundledStudioSettings failed:', lastTableErrors.studio_settings);
      return null;
    }
    lastTableErrors.studio_settings = null;

    // Because rows are ordered by updated_at ASC, newer rows overwrite older duplicates if any exist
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
    console.warn('[NANDAN Supabase] fetchBundledStudioSettings exception:', lastTableErrors.studio_settings);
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

export interface StudioDeliverableBroadcastPayload {
  action: 'upsert' | 'delete';
  tasks?: Deliverable[];
  taskId?: string;
}

/**
 * Subscribe to the live Studio Realtime WebSocket channel (Chat + Attendance + Deliverables + Announcement + Presence)
 */
export function subscribeToStudioChatChannel(
  currentUser: StudioChatPresenceUser,
  onIncomingMessage: (msg: ChatMessage) => void,
  _onRemoteHistoryUpdate: (messages: ChatMessage[]) => void,
  onOnlineUsersChange: (users: StudioChatPresenceUser[]) => void,
  onAttendanceBroadcast?: (payload: StudioAttendanceBroadcastPayload) => void,
  onWorkLocationBroadcast?: (payload: StudioWorkLocationBroadcastPayload) => void,
  onSubscribed?: () => void,
  onAnnouncementBroadcast?: (text: string) => void,
  onDeliverableEvent?: (payload: StudioDeliverableBroadcastPayload) => void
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
    .on('broadcast', { event: 'studio:deliverables' }, ({ payload }) => {
      if (onDeliverableEvent && payload && typeof payload === 'object') {
        if (payload.action === 'upsert' && Array.isArray(payload.tasks) && payload.tasks.length > 0) {
          onDeliverableEvent({ action: 'upsert', tasks: payload.tasks as Deliverable[] });
        } else if (payload.action === 'delete' && typeof payload.taskId === 'string') {
          onDeliverableEvent({ action: 'delete', taskId: payload.taskId });
        }
      }
    })
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'deliverables'
      },
      (change: any) => {
        if (!onDeliverableEvent) return;
        if (change?.eventType === 'DELETE') {
          const oldId = change?.old?.id;
          if (typeof oldId === 'string') {
            onDeliverableEvent({ action: 'delete', taskId: oldId });
          }
          return;
        }
        const row = change?.new;
        if (row && typeof row.id === 'string' && typeof row.emp_id === 'string') {
          onDeliverableEvent({
            action: 'upsert',
            tasks: [
              {
                id: row.id,
                empId: row.emp_id,
                category: row.category,
                title: row.title,
                notes: row.notes || '',
                progress: Number(row.progress) || 0,
                completed: Boolean(row.completed),
                timestamp: row.timestamp,
                date: row.date
              }
            ]
          });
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



