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
import {
  formatDateEnglish,
  formatTime12h,
  generateUuidV4,
  getTodayDateString,
  mergeChatMessages,
  safeSetStorage
} from './storage.ts';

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
  studio_settings: null,
  chat_messages: null
};

export function getLastSupabaseSyncError(): string | null {
  return (
    lastTableErrors.attendance_logs ||
    lastTableErrors.chat_messages ||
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

export function mapAttendanceRow(item: any): AttendanceLog {
  return {
    id: String(item.id),
    empId: String(item.emp_id || ''),
    staffName: String(item.staff_name || ''),
    date: String(item.date || ''),
    dateFormatted: item.date_formatted || '',
    checkInTime: item.check_in_time ?? null,
    checkInTimestamp: Number(item.check_in_timestamp) || 0,
    checkOutTime: item.check_out_time ?? null,
    isCheckedIn: Boolean(item.is_checked_in),
    totalMinutes: Number(item.total_minutes) || 0
  };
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
      console.warn('[NANDAN Supabase] fetchAttendance failed:', lastTableErrors.attendance_logs);
      return null;
    }
    lastTableErrors.attendance_logs = null;
    return data.map(mapAttendanceRow);
  } catch (err: unknown) {
    lastTableErrors.attendance_logs = err instanceof Error ? err.message : String(err);
    console.warn('[NANDAN Supabase] fetchAttendance exception:', lastTableErrors.attendance_logs);
    return null;
  }
}

/**
 * Lightweight single-employee attendance lookup for a specific date
 * (used on check-in to reuse today's open row, on Boss Approve, and on locked-screen auto-check)
 */
export async function fetchEmployeeDateAttendanceFromSupabase(
  empId: string,
  date: string
): Promise<AttendanceLog[] | null> {
  try {
    const { data, error } = await supabase
      .from('attendance_logs')
      .select('*')
      .ilike('emp_id', empId.trim())
      .eq('date', date)
      .order('check_in_timestamp', { ascending: false })
      .limit(20);
    if (error || !data) {
      lastTableErrors.attendance_logs = error?.message || 'Failed to read employee attendance';
      console.warn('[NANDAN Supabase] fetchEmployeeDateAttendance failed:', lastTableErrors.attendance_logs);
      return null;
    }
    lastTableErrors.attendance_logs = null;
    return data.map(mapAttendanceRow);
  } catch (err: unknown) {
    lastTableErrors.attendance_logs = err instanceof Error ? err.message : String(err);
    console.warn('[NANDAN Supabase] fetchEmployeeDateAttendance exception:', lastTableErrors.attendance_logs);
    return null;
  }
}

export interface SupabaseWriteResult {
  ok: boolean;
  error?: string;
}

/**
 * Upsert attendance log in Supabase with conflict handling, update/insert fallback & automatic retry.
 * Never swallows errors — returns { ok: false, error } so UI can display failures instead of faking check-in.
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
      const { error } = await supabase
        .from('attendance_logs')
        .upsert(payload, { onConflict: 'id' });
      if (!error) {
        lastTableErrors.attendance_logs = null;
        return { ok: true };
      }
      lastError = error.message || error.code || lastError;

      // Fallback if table lacks PRIMARY KEY / UNIQUE constraint on id
      const { data: updatedRows, error: updateErr } = await supabase
        .from('attendance_logs')
        .update({
          emp_id: payload.emp_id,
          staff_name: payload.staff_name,
          date: payload.date,
          date_formatted: payload.date_formatted,
          check_in_time: payload.check_in_time,
          check_in_timestamp: payload.check_in_timestamp,
          check_out_time: payload.check_out_time,
          is_checked_in: payload.is_checked_in,
          total_minutes: payload.total_minutes
        })
        .eq('id', payload.id)
        .select('id');

      if (!updateErr && Array.isArray(updatedRows) && updatedRows.length > 0) {
        lastTableErrors.attendance_logs = null;
        return { ok: true };
      }

      const { error: insertErr } = await supabase.from('attendance_logs').insert(payload);
      if (!insertErr) {
        lastTableErrors.attendance_logs = null;
        return { ok: true };
      }

      lastError = insertErr.message || updateErr?.message || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 850 * attempt));
    }
  }
  lastTableErrors.attendance_logs = lastError;
  console.warn(`[NANDAN Supabase] upsert attendance_logs("${log.id}") failed:`, lastError);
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

const LEGACY_STUDIO_CHAT_SETTINGS_KEY = 'studio_chat_messages_v1';
const CHAT_MIGRATION_FLAG_KEY = 'nandan_chat_table_migrated_v1';
let hasAttemptedLegacyChatMigration = false;

export function mapChatMessageRow(row: any): ChatMessage {
  const parsedDate = row?.created_at ? new Date(row.created_at) : new Date();
  const validDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
  return {
    id: String(row.id),
    senderId: String(row.sender_id || ''),
    senderName: String(row.sender_name || row.sender_id || 'Team Member'),
    senderRole: String(row.sender_role || ''),
    isBoss: Boolean(row.is_boss),
    text: String(row.text || ''),
    time: formatTime12h(validDate),
    date: getTodayDateString(validDate),
    dateLabel: formatDateEnglish(validDate),
    createdAt: validDate.getTime()
  };
}

export interface ChatFetchResult {
  ok: boolean;
  messages: ChatMessage[];
  error?: string;
}

export interface ChatInsertResult {
  ok: boolean;
  message?: ChatMessage;
  error?: string;
}

/**
 * One-time helper: if public.chat_messages is empty, migrates any legacy JSON blob messages
 * from studio_settings (studio_chat_messages_v1) into public.chat_messages once.
 */
async function migrateLegacyChatBlobIfNeeded(): Promise<ChatMessage[] | null> {
  if (hasAttemptedLegacyChatMigration) return null;
  hasAttemptedLegacyChatMigration = true;
  try {
    if (typeof localStorage !== 'undefined' && localStorage.getItem(CHAT_MIGRATION_FLAG_KEY) === '1') {
      return null;
    }
  } catch {
    // ignore storage read error
  }

  try {
    const legacy = await readStudioSettingRow(LEGACY_STUDIO_CHAT_SETTINGS_KEY, 1);
    if (!legacy.ok || !legacy.value) {
      safeSetStorage(CHAT_MIGRATION_FLAG_KEY, '1');
      return null;
    }
    const parsed = JSON.parse(legacy.value);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      safeSetStorage(CHAT_MIGRATION_FLAG_KEY, '1');
      return null;
    }

    const rowsToInsert = parsed
      .filter((m: any) => m && typeof m.text === 'string' && m.text.trim() && typeof m.senderId === 'string' && m.senderId.trim())
      .slice(-250)
      .map((m: any) => {
        const ts = Number(m.createdAt);
        const createdAtIso = Number.isFinite(ts) && ts > 0 ? new Date(ts).toISOString() : new Date().toISOString();
        return {
          id: generateUuidV4(),
          sender_id: String(m.senderId),
          sender_name: String(m.senderName || m.senderId),
          sender_role: String(m.senderRole || ''),
          is_boss: Boolean(m.isBoss),
          text: String(m.text),
          created_at: createdAtIso
        };
      });

    if (rowsToInsert.length === 0) {
      safeSetStorage(CHAT_MIGRATION_FLAG_KEY, '1');
      return null;
    }

    const { data, error } = await supabase
      .from('chat_messages')
      .insert(rowsToInsert)
      .select('id, sender_id, sender_name, sender_role, is_boss, text, created_at');

    if (!error && Array.isArray(data)) {
      safeSetStorage(CHAT_MIGRATION_FLAG_KEY, '1');
      return mergeChatMessages([], data.map(mapChatMessageRow));
    }
  } catch (err: unknown) {
    console.warn('[NANDAN Supabase] legacy chat blob migration skipped:', err instanceof Error ? err.message : String(err));
  }
  return null;
}

/**
 * Fetch recent Studio Chat messages directly from the public.chat_messages table (last 250, ordered chronologically).
 * Never swallows errors — returns { ok: false, messages: [], error } on failure.
 */
export async function fetchChatMessagesFromSupabase(
  limit = 250,
  maxAttempts = 3
): Promise<ChatFetchResult> {
  let lastError = 'Unknown chat read error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('id, sender_id, sender_name, sender_role, is_boss, text, created_at')
        .order('created_at', { ascending: false })
        .limit(limit);

      if (!error && Array.isArray(data)) {
        lastTableErrors.chat_messages = null;
        if (data.length === 0) {
          const migrated = await migrateLegacyChatBlobIfNeeded();
          if (migrated && migrated.length > 0) {
            return { ok: true, messages: migrated };
          }
          return { ok: true, messages: [] };
        }
        const chronological = [...data].reverse().map(mapChatMessageRow);
        return { ok: true, messages: chronological };
      }

      lastError = error?.message || error?.code || lastError;
      const errCode = String(error?.code || '');
      // Do not retry permanent schema/RLS errors (e.g. table not created yet or permission denied)
      if (errCode === 'PGRST205' || errCode === '42P01' || errCode === '42501') {
        break;
      }
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 600 * attempt));
    }
  }

  lastTableErrors.chat_messages = lastError;
  console.warn('[NANDAN Supabase] fetch chat_messages failed:', lastError);
  return { ok: false, messages: [], error: lastError };
}

/**
 * Insert ONE chat message row into public.chat_messages (no read-modify-write, no JSON blob).
 * Never swallows errors — returns { ok: false, error } so UI can show exact failure.
 */
export async function insertChatMessageInSupabase(
  msg: {
    id: string;
    senderId: string;
    senderName: string;
    senderRole: string;
    isBoss: boolean;
    text: string;
  },
  maxAttempts = 3
): Promise<ChatInsertResult> {
  const payload = {
    id: msg.id,
    sender_id: msg.senderId,
    sender_name: msg.senderName,
    sender_role: msg.senderRole,
    is_boss: Boolean(msg.isBoss),
    text: msg.text
  };

  let lastError = 'Unknown chat send error';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const { data, error } = await supabase
        .from('chat_messages')
        .insert(payload)
        .select('id, sender_id, sender_name, sender_role, is_boss, text, created_at')
        .single();

      if (!error && data) {
        lastTableErrors.chat_messages = null;
        return { ok: true, message: mapChatMessageRow(data) };
      }

      // Duplicate PK (23505) means an earlier attempt already persisted this exact UUID row
      if (error?.code === '23505') {
        lastTableErrors.chat_messages = null;
        return {
          ok: true,
          message: mapChatMessageRow({
            ...payload,
            created_at: new Date().toISOString()
          })
        };
      }

      lastError = error?.message || error?.code || lastError;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }

    if (attempt < maxAttempts) {
      await new Promise((resolve) => setTimeout(resolve, 650 * attempt));
    }
  }

  lastTableErrors.chat_messages = lastError;
  console.warn('[NANDAN Supabase] insert chat_messages failed:', lastError);
  return { ok: false, error: lastError };
}

export interface BundledStudioSettings {
  announcement: string | null;
  workLocations: WorkLocationStore | null;
  attendanceMeta: AttendanceMetaStore | null;
  logo?: string | null;
}

/**
 * Fetch lightweight operational settings (announcement, work locations, attendance meta)
 * in ONE single DB query — never bundles bulky studio_logo or chat history.
 */
export async function fetchBundledStudioSettingsFromSupabase(): Promise<BundledStudioSettings | null> {
  try {
    const keys = [
      'studio_announcement',
      'work_locations_v1',
      'attendance_meta_v1'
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

    return {
      announcement: map.get('studio_announcement') ?? null,
      workLocations,
      attendanceMeta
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

export interface StudioAttendanceDbChangeEvent {
  action: 'upsert' | 'delete';
  log?: AttendanceLog;
  logId?: string;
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
 * Subscribe to the live Studio Realtime WebSocket channel:
 * - postgres_changes on public.attendance_logs (INSERT + UPDATE + DELETE)
 * - postgres_changes on public.chat_messages (INSERT)
 * - postgres_changes on public.deliverables (*)
 * - postgres_changes on public.studio_settings (studio_announcement)
 * - Fast broadcast hints + Presence ("app open now" indicator only)
 */
export function subscribeToStudioChatChannel(
  currentUser: StudioChatPresenceUser,
  onIncomingMessage: (msg: ChatMessage) => void,
  onOnlineUsersChange: (users: StudioChatPresenceUser[]) => void,
  onAttendanceDbChange?: (event: StudioAttendanceDbChangeEvent) => void,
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
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'chat_messages'
      },
      (change: any) => {
        const row = change?.new;
        if (row && typeof row.id === 'string' && typeof row.text === 'string') {
          onIncomingMessage(mapChatMessageRow(row));
        }
      }
    )
    .on('broadcast', { event: 'chat:message' }, ({ payload }) => {
      if (payload && typeof payload === 'object' && typeof payload.id === 'string') {
        onIncomingMessage(payload as ChatMessage);
      }
    })
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'attendance_logs'
      },
      (change: any) => {
        if (!onAttendanceDbChange) return;
        if (change?.eventType === 'DELETE') {
          const oldId = change?.old?.id;
          if (typeof oldId === 'string') {
            onAttendanceDbChange({ action: 'delete', logId: oldId });
          }
          return;
        }
        const row = change?.new;
        if (row && typeof row.id === 'string' && typeof row.emp_id === 'string') {
          onAttendanceDbChange({
            action: 'upsert',
            log: mapAttendanceRow(row)
          });
        }
      }
    )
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



