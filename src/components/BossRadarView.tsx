import React, { useEffect, useMemo, useState } from 'react';
import { AttendanceLog, AttendanceMetaStore, Deliverable, User, WorkLocationStore } from '../types.ts';
import {
  computeShiftMinutes,
  findActiveOrTodayLog,
  formatDateEnglish,
  getDayAttendanceMeta,
  getTodayDateString,
  getWorkLocationForDate,
  isAttendanceRowActive
} from '../utils/storage.ts';
import { StudioChatPresenceUser } from '../utils/supabase.ts';
import { WeeklyHeatmapChart } from './WeeklyHeatmapChart.tsx';

interface BossRadarViewProps {
  users: User[];
  attendanceLogs: AttendanceLog[];
  deliverables: Deliverable[];
  workLocations: WorkLocationStore;
  attendanceMeta: AttendanceMetaStore;
  onlinePresenceUsers?: StudioChatPresenceUser[];
  attendanceError?: string | null;
  onDismissAttendanceError?: () => void;
  onToggleReCheckInPermission: (empId: string, allow: boolean) => void;
  onOpenDownloadModal: () => void;
  onOpenAssignModal: () => void;
  onOpenTeamIdsModal: () => void;
  onInspectUser: (user: User) => void;
  onRefreshLive?: () => Promise<void> | void;
}

export const BossRadarView: React.FC<BossRadarViewProps> = ({
  users,
  attendanceLogs,
  deliverables,
  workLocations,
  attendanceMeta,
  onlinePresenceUsers = [],
  attendanceError,
  onDismissAttendanceError,
  onToggleReCheckInPermission,
  onOpenDownloadModal,
  onOpenAssignModal,
  onOpenTeamIdsModal,
  onInspectUser
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [justApprovedMap, setJustApprovedMap] = useState<Record<string, boolean>>({});
  const [, setLiveTick] = useState(0);
  const today = getTodayDateString();

  // Presence is ONLY used as a small "app open now" indicator dot — NEVER for duty status
  const appOpenIds = useMemo(() => {
    return new Set(onlinePresenceUsers.map((u) => (u.id || '').trim().toLowerCase()));
  }, [onlinePresenceUsers]);

  const handleBossApproveClick = (empId: string) => {
    setJustApprovedMap((prev) => ({ ...prev, [empId]: true }));
    onToggleReCheckInPermission(empId, true);
    window.setTimeout(() => {
      setJustApprovedMap((prev) => {
        const next = { ...prev };
        delete next[empId];
        return next;
      });
    }, 2400);
  };

  // Keep live shift durations ticking smoothly on the Director Console
  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveTick((t) => t + 1);
    }, 15000);
    return () => window.clearInterval(timer);
  }, []);

  const staffList = users.filter((u) => !u.isBoss);

  // Strict DB-derived stats: Active Now = today's row with is_checked_in = true AND check_out_time = null
  let activeDutyCount = 0;
  let checkedOutTodayCount = 0;
  let officeSignInCount = 0;
  let homeSignInCount = 0;

  staffList.forEach((s) => {
    const log = findActiveOrTodayLog(attendanceLogs, s.id, today);
    const meta = getDayAttendanceMeta(attendanceMeta, s.id, today);
    const isPresent = Boolean(log && log.date === today && isAttendanceRowActive(log));
    if (isPresent) {
      activeDutyCount++;
    } else if (log && (log.checkOutTime || log.totalMinutes > 0 || log.checkInTime)) {
      checkedOutTodayCount++;
    }
    const loc =
      getWorkLocationForDate(workLocations, s.id, today, false) ||
      (log ? (meta?.sessions?.[0]?.location || getWorkLocationForDate(workLocations, s.id, today, true)) : null);
    if (isPresent && loc === 'Office') officeSignInCount++;
    if (isPresent && loc === 'Home') homeSignInCount++;
  });

  const todayTasks = deliverables.filter((d) => d.date === today);
  const completedTasksCount = todayTasks.filter((d) => d.progress >= 100).length;
  const inProgressTasksCount = todayTasks.filter((d) => d.progress < 100).length;

  // Filtered staff list based on search
  const filteredStaff = staffList.filter((s) => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return (
      s.name.toLowerCase().includes(q) ||
      s.role.toLowerCase().includes(q) ||
      s.id.toLowerCase().includes(q)
    );
  });

  return (
    <div className="flex flex-col gap-6">
      {/* Boss Top Operations Console Card */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                Director Live Operations Console
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200 whitespace-nowrap">
                <i className="fa-solid fa-earth-asia text-emerald-600 text-[10px]"></i>
                Studio Date: {formatDateEnglish(new Date())} (BDT)
              </span>
            </div>
            <p className="text-xs sm:text-sm font-semibold text-slate-500 mt-0.5">
              Real-time global attendance radar, workflow monitoring &amp; confidential task delegation.
            </p>
          </div>
          <div className="flex items-center justify-end gap-2 flex-wrap lg:flex-nowrap flex-shrink-0">
            <button
              onClick={onOpenTeamIdsModal}
              className="px-3.5 py-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <i className="fa-solid fa-id-card-clip text-rose-400 text-xs"></i> Team IDs &amp; Access
            </button>
            <button
              onClick={onOpenDownloadModal}
              className="px-3.5 py-2.5 rounded-full bg-white/90 border border-slate-200/90 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <i className="fa-solid fa-file-arrow-down text-rose-500 text-xs"></i> Download Report
            </button>
            <button
              onClick={onOpenAssignModal}
              className="px-4 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-rose-600 text-white text-xs font-bold hover:shadow-lg hover:shadow-rose-500/30 transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <i className="fa-solid fa-paper-plane text-xs"></i> Assign Job Directive
            </button>
          </div>
        </div>

        {attendanceError && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <i className="fa-solid fa-circle-exclamation text-rose-600 mt-0.5 flex-shrink-0"></i>
              <div className="min-w-0">
                <div className="font-extrabold text-rose-800">Attendance sync error</div>
                <p className="text-[11px] font-medium text-rose-700 mt-0.5 break-words">{attendanceError}</p>
              </div>
            </div>
            {onDismissAttendanceError && (
              <button
                type="button"
                onClick={onDismissAttendanceError}
                className="w-7 h-7 rounded-full hover:bg-rose-100 text-rose-500 hover:text-rose-800 flex items-center justify-center flex-shrink-0 cursor-pointer"
                title="Dismiss"
              >
                <i className="fa-solid fa-xmark text-xs"></i>
              </button>
            )}
          </div>
        )}

        {/* 4 Boss Metric Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 pt-1">
          <div className="stat-card rounded-2xl p-4">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">TEAM CREATIVES</span>
            <div className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {staffList.length} Staff
            </div>
          </div>
          <div className="stat-card rounded-2xl p-4">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">ACTIVE NOW (ON DUTY)</span>
            <div className="text-xl sm:text-2xl font-extrabold text-emerald-600 mt-1">
              {activeDutyCount} Active
            </div>
            {(officeSignInCount > 0 || homeSignInCount > 0) && (
              <div className="text-[11px] font-semibold text-slate-500 mt-1 flex items-center gap-2">
                <span className="text-rose-600">{officeSignInCount} Office</span>
                <span>•</span>
                <span className="text-indigo-600">{homeSignInCount} Home</span>
              </div>
            )}
          </div>
          <div className="stat-card rounded-2xl p-4">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">DELIVERABLES IN PROGRESS</span>
            <div className="text-xl sm:text-2xl font-extrabold text-amber-500 mt-1">
              {inProgressTasksCount} Tasks
            </div>
          </div>
          <div className="stat-card rounded-2xl p-4">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">100% COMPLETED TODAY</span>
            <div className="text-xl sm:text-2xl font-extrabold text-rose-600 mt-1">
              {completedTasksCount} Completed
            </div>
          </div>
        </div>
      </section>

      {/* Today's Live Attendance & Deliverable Progress Table (Immediately visible at top of Boss Dashboard) */}
      <section className="glass-panel rounded-3xl p-6 sm:p-7 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Today&apos;s Attendance &amp; Live Team Radar
              </h3>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                {activeDutyCount} On Duty
              </span>
              {checkedOutTodayCount > 0 && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10.5px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                  {checkedOutTodayCount} Checked Out
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Live check-in &amp; check-out times, total hours worked today, and deliverable progress ({formatDateEnglish(new Date())})
            </p>
          </div>
          {/* Clean Search Pill Bar */}
          <div className="relative w-full sm:w-72">
            <span className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
              <i className="fa-solid fa-magnifying-glass text-xs"></i>
            </span>
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search creative or role..."
              className="w-full bg-white/90 border border-slate-200/90 rounded-full pl-9 pr-4 py-2 text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/30 shadow-xs"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200/80 text-[11px] uppercase tracking-wider font-bold text-slate-400">
                <th className="py-3.5 px-4 font-bold">CREATIVE</th>
                <th className="py-3.5 px-4 font-bold text-center">DUTY STATUS</th>
                <th className="py-3.5 px-4 font-bold text-center">WORK LOCATION</th>
                <th className="py-3.5 px-4 font-bold text-center">CHECK IN</th>
                <th className="py-3.5 px-4 font-bold text-center">CHECK OUT</th>
                <th className="py-3.5 px-4 font-bold text-center">TOTAL HOURS</th>
                <th className="py-3.5 px-4 font-bold w-48">WORK VELOCITY</th>
                <th className="py-3.5 px-4 font-bold text-right">ACTIONS</th>
              </tr>
            </thead>
            <tbody className="text-xs divide-y divide-slate-100">
              {filteredStaff.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400 text-xs">
                    No creative members match your search.
                  </td>
                </tr>
              ) : (
                filteredStaff.map((staff) => {
                  const staffNormId = (staff.id || '').trim().toLowerCase();
                  const log = findActiveOrTodayLog(attendanceLogs, staff.id, today);
                  // Duty status derived strictly from attendance_logs (today's row with is_checked_in = true && check_out_time = null)
                  const isPresent = Boolean(log && log.date === today && isAttendanceRowActive(log));
                  // Presence is ONLY a subtle "app open now" dot
                  const isAppOpenNow = appOpenIds.has(staffNormId);

                  const dayMeta = getDayAttendanceMeta(attendanceMeta, staff.id, today);
                  const latestSessionLoc =
                    dayMeta?.sessions && dayMeta.sessions.length > 0
                      ? dayMeta.sessions[dayMeta.sessions.length - 1].location
                      : null;
                  const todayLoc =
                    getWorkLocationForDate(workLocations, staff.id, today, false) ||
                    (log ? (latestSessionLoc || getWorkLocationForDate(workLocations, staff.id, today, true)) : null);
                  const latestRecord = workLocations.latestByEmp?.[staff.id];
                  const loginTimeToday =
                    latestRecord && latestRecord.date === today ? latestRecord.loginTime : null;

                  const hasCheckedOutToday = Boolean(
                    log &&
                    !isPresent &&
                    (log.checkOutTime ||
                      log.checkInTime ||
                      log.totalMinutes > 0 ||
                      (dayMeta?.sessions?.length ?? 0) > 0 ||
                      dayMeta?.systemLogout)
                  );
                  const isSystemLogout = Boolean(dayMeta?.systemLogout && !isPresent && hasCheckedOutToday);
                  const isReCheckInAllowed = Boolean(dayMeta?.reCheckInAllowed);
                  // Show Boss Approve ONLY for "From Office" employees who checked out (or got System Logout)
                  const isOfficeToday = todayLoc === 'Office' || (todayLoc !== 'Home' && hasCheckedOutToday);
                  const canBossApprove = Boolean(!isPresent && hasCheckedOutToday && isOfficeToday);
                  const sessionCount = log ? (dayMeta?.sessions?.length || 0) : 0;

                  const checkIn = log
                    ? (dayMeta?.sessions && dayMeta.sessions.length > 0
                        ? dayMeta.sessions[0].checkInTime
                        : (log.checkInTime || '--:--'))
                    : '--:--';

                  const totalMinsToday = log ? computeShiftMinutes(log, Date.now()) : 0;
                  let shiftTimeText = '--';
                  if (isPresent) {
                    const hrs = Math.floor(totalMinsToday / 60);
                    const remM = totalMinsToday % 60;
                    shiftTimeText = hrs > 0 ? `${hrs}h ${String(remM).padStart(2, '0')}m` : `${remM}m`;
                  } else if (log && totalMinsToday > 0) {
                    const hrs = Math.floor(totalMinsToday / 60);
                    const remM = totalMinsToday % 60;
                    shiftTimeText = hrs > 0 ? `${hrs}h ${String(remM).padStart(2, '0')}m` : `${remM}m`;
                  }

                  const staffTasks = deliverables.filter(
                    (d) => (d.empId || '').trim().toLowerCase() === staffNormId && d.date === today
                  );
                  const compTasks = staffTasks.filter((d) => d.progress >= 100).length;
                  const totalTasks = staffTasks.length;
                  const avgVelocity =
                    totalTasks > 0
                      ? Math.round(staffTasks.reduce((acc, t) => acc + t.progress, 0) / totalTasks)
                      : 0;

                  const isJustApproved = Boolean(justApprovedMap[staff.id]);

                  return (
                    <tr
                      key={staff.id}
                      className={`transition-colors ${
                        isJustApproved ? 'bg-emerald-50/70' : 'hover:bg-white/70'
                      }`}
                    >
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="relative flex-shrink-0">
                            <div className="w-9 h-9 rounded-full bg-slate-900 text-white font-bold flex items-center justify-center text-xs shadow-sm">
                              {staff.name.charAt(0).toUpperCase()}
                            </div>
                            {isAppOpenNow && (
                              <span
                                title="App open now"
                                className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-sky-500 ring-2 ring-white"
                              ></span>
                            )}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 text-xs sm:text-sm flex items-center gap-1.5">
                              <span>{staff.name}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 font-medium">{staff.role}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {isPresent ? (
                          todayLoc === 'Home' ? (
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Active • Home
                            </span>
                          ) : (
                            <div className="flex flex-col items-center gap-0.5">
                              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                                <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></span> Active • In Office
                              </span>
                              {isReCheckInAllowed && (
                                <span className="text-[9px] font-bold text-emerald-700">
                                  Boss Approved{dayMeta?.reCheckInGrantedAt ? ` • ${dayMeta.reCheckInGrantedAt}` : ''}
                                </span>
                              )}
                            </div>
                          )
                        ) : isSystemLogout ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-300">
                            <i className="fa-solid fa-power-off text-[10px]"></i> System Logout
                          </span>
                        ) : hasCheckedOutToday ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                            <i className="fa-regular fa-circle-check text-[10px]"></i> Checked Out
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-3 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-600 border border-rose-200">
                            Absent
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {todayLoc === 'Office' ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-900 text-white">
                              <i className="fa-solid fa-building text-rose-400 text-[10px]"></i> From Office
                            </span>
                            {loginTimeToday && (
                              <span className="text-[10px] text-slate-400 font-mono">Signed {loginTimeToday}</span>
                            )}
                          </div>
                        ) : todayLoc === 'Home' ? (
                          <div className="flex flex-col items-center gap-0.5">
                            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              <i className="fa-solid fa-house-laptop text-indigo-600 text-[10px]"></i> From Home
                            </span>
                            {loginTimeToday && (
                              <span className="text-[10px] text-slate-400 font-mono">Signed {loginTimeToday}</span>
                            )}
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-400 font-medium">Not Signed In</span>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-center font-mono font-bold text-xs text-slate-700">
                        {checkIn}
                      </td>
                      <td className="py-3.5 px-4 text-center">
                        {isPresent ? (
                          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                            On duty
                          </span>
                        ) : (
                          <>
                            <div className="font-mono font-bold text-xs text-slate-700">
                              {log?.checkOutTime || '--:--'}
                            </div>
                            {isSystemLogout && (
                              <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-rose-50 text-rose-600 border border-rose-200">
                                System Logout
                              </span>
                            )}
                          </>
                        )}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-center font-mono font-bold text-xs ${
                          isPresent ? 'text-emerald-700' : 'text-slate-700'
                        }`}
                      >
                        <div className="inline-flex items-center gap-1">
                          <span>{shiftTimeText}</span>
                          {isPresent && (
                            <span className="text-[9px] font-sans font-extrabold uppercase text-emerald-600">
                              live
                            </span>
                          )}
                        </div>
                        {sessionCount > 1 && (
                          <div>
                            <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[9px] font-sans font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                              {sessionCount} sessions
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="flex flex-col gap-1 w-44">
                          <div className="flex items-center justify-between text-[11px] font-bold">
                            <span className={avgVelocity >= 100 ? 'text-emerald-600 font-extrabold' : 'text-rose-600'}>
                              {avgVelocity}%
                            </span>
                            <span className="text-slate-400 font-normal">
                              {compTasks}/{totalTasks} tasks
                            </span>
                          </div>
                          <div className="w-full bg-slate-100 rounded-full h-1.5 overflow-hidden">
                            <div
                              className={`h-full ${
                                avgVelocity >= 100
                                  ? 'bg-gradient-to-r from-emerald-500 to-emerald-600'
                                  : 'bg-gradient-to-r from-rose-500 to-rose-600'
                              }`}
                              style={{ width: `${avgVelocity}%` }}
                            ></div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-2">
                          {canBossApprove && !isJustApproved && (
                            <button
                              type="button"
                              onClick={() => handleBossApproveClick(staff.id)}
                              title="Boss Approve — immediately sets employee back to Active Checked In status"
                              className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-amber-500 hover:bg-emerald-600 active:scale-95 text-white shadow-xs transition-all cursor-pointer inline-flex items-center gap-1.5 whitespace-nowrap"
                            >
                              <i className="fa-solid fa-unlock-keyhole text-[10px]"></i>
                              <span>Boss Approve</span>
                            </button>
                          )}
                          {isJustApproved && (
                            <span className="px-3.5 py-1.5 rounded-full text-xs font-bold bg-emerald-600 text-white shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap">
                              <i className="fa-solid fa-check text-[10px]"></i>
                              <span>Approved</span>
                            </span>
                          )}
                          <button
                            onClick={() => onInspectUser(staff)}
                            className="px-3.5 py-1.5 rounded-full text-xs font-bold text-rose-600 hover:text-white hover:bg-rose-600 border border-rose-200 hover:border-transparent transition-all shadow-xs cursor-pointer whitespace-nowrap"
                          >
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Weekly 7-Day Attendance Heatmap & Trend Chart */}
      <WeeklyHeatmapChart
        users={users}
        attendanceLogs={attendanceLogs}
        deliverables={deliverables}
        onInspectUser={onInspectUser}
      />
    </div>
  );
};
