import React, { useEffect, useState } from 'react';
import { AttendanceLog, AttendanceMetaStore, Deliverable, User, WorkLocationStore } from '../types.ts';
import {
  findActiveOrTodayLog,
  formatDateEnglish,
  getDayAttendanceMeta,
  getTodayDateString,
  getWorkLocationForDate
} from '../utils/storage.ts';
import { WeeklyHeatmapChart } from './WeeklyHeatmapChart.tsx';

interface BossRadarViewProps {
  users: User[];
  attendanceLogs: AttendanceLog[];
  deliverables: Deliverable[];
  workLocations: WorkLocationStore;
  attendanceMeta: AttendanceMetaStore;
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
  onToggleReCheckInPermission,
  onOpenDownloadModal,
  onOpenAssignModal,
  onOpenTeamIdsModal,
  onInspectUser,
  onRefreshLive
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [, setLiveTick] = useState(0);
  const today = getTodayDateString();

  // Keep live shift durations ticking smoothly on the Director Console
  useEffect(() => {
    const timer = window.setInterval(() => {
      setLiveTick((t) => t + 1);
    }, 30000);
    return () => window.clearInterval(timer);
  }, []);

  const handleRefreshClick = async () => {
    if (!onRefreshLive || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshLive();
    } finally {
      window.setTimeout(() => setIsRefreshing(false), 500);
    }
  };

  const staffList = users.filter(u => !u.isBoss);

  // Stats calculation (unified Studio Timezone + live active lookup across all timezones)
  let activeDutyCount = 0;
  let officeSignInCount = 0;
  let homeSignInCount = 0;
  const staffNeedingPermission: { user: User; statusLabel: string }[] = [];

  staffList.forEach(s => {
    const log = findActiveOrTodayLog(attendanceLogs, s.id, today);
    const effectiveDate = log?.date || today;
    const meta = getDayAttendanceMeta(attendanceMeta, s.id, effectiveDate);
    const isPresent = Boolean(log && log.isCheckedIn);
    if (isPresent) activeDutyCount++;
    const loc =
      getWorkLocationForDate(workLocations, s.id, effectiveDate, false) ||
      (log ? (meta?.sessions?.[0]?.location || getWorkLocationForDate(workLocations, s.id, effectiveDate, true)) : null);
    if (loc === 'Office') officeSignInCount++;
    if (loc === 'Home') homeSignInCount++;

    const checkedOut = Boolean(
      log &&
      !isPresent &&
      (log.checkOutTime ||
        log.totalMinutes > 0 ||
        (meta?.sessions?.length ?? 0) > 0 ||
        meta?.systemLogout)
    );
    if (checkedOut && !isPresent) {
      staffNeedingPermission.push({
        user: s,
        statusLabel: meta?.systemLogout ? 'System Logout' : 'Checked Out'
      });
    }
  });

  const todayTasks = deliverables.filter(d => d.date === today);
  const completedTasksCount = todayTasks.filter(d => d.progress >= 100).length;
  const inProgressTasksCount = todayTasks.filter(d => d.progress < 100).length;

  // Filtered staff list based on search
  const filteredStaff = staffList.filter(s => {
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    return s.name.toLowerCase().includes(q) ||
           s.role.toLowerCase().includes(q) ||
           s.id.toLowerCase().includes(q);
  });

  return (
    <div className="flex flex-col gap-6">
      {/* Boss Top Operations Console Card */}
      <section className="glass-panel rounded-3xl p-5 sm:p-6 flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                Director Live Operations Console
              </h2>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                <i className="fa-solid fa-earth-asia text-emerald-600 text-[10px]"></i>
                Studio Date: {formatDateEnglish(new Date())} (BDT)
              </span>
            </div>
            <p className="text-xs sm:text-sm font-semibold text-slate-500 mt-0.5">
              Real-time global attendance radar, workflow monitoring &amp; confidential task delegation.
            </p>
          </div>
          <div className="flex items-center gap-2.5 flex-wrap">
            {onRefreshLive && (
              <button
                type="button"
                onClick={handleRefreshClick}
                disabled={isRefreshing}
                title="Sync latest live attendance & deliverables now"
                className="px-3.5 py-2.5 rounded-full bg-white/90 border border-slate-200/90 text-xs font-bold text-slate-700 hover:bg-emerald-50 hover:text-emerald-700 hover:border-emerald-200 transition-all shadow-sm flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
              >
                <i className={`fa-solid fa-arrows-rotate text-emerald-600 text-xs ${isRefreshing ? 'animate-spin' : ''}`}></i>
                <span>Refresh Live</span>
              </button>
            )}
            <button
              onClick={onOpenTeamIdsModal}
              className="px-4 py-2.5 rounded-full bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-all shadow-sm flex items-center gap-2 cursor-pointer"
            >
              <i className="fa-solid fa-id-card-clip text-rose-400 text-xs"></i> Team IDs &amp; Access
            </button>
            <button
              onClick={onOpenDownloadModal}
              className="px-4 py-2.5 rounded-full bg-white/90 border border-slate-200/90 text-xs font-bold text-slate-700 hover:bg-slate-50 transition-all shadow-sm flex items-center gap-2 cursor-pointer"
            >
              <i className="fa-solid fa-file-arrow-down text-rose-500 text-xs"></i> Download Report
            </button>
            <button
              onClick={onOpenAssignModal}
              className="px-5 py-2.5 rounded-full bg-gradient-to-r from-rose-500 to-rose-600 text-white text-xs font-bold hover:shadow-lg hover:shadow-rose-500/30 transition-all flex items-center gap-2 cursor-pointer"
            >
              <i className="fa-solid fa-paper-plane text-xs"></i> Assign Job Directive
            </button>
          </div>
        </div>

        {/* 4 Boss Metric Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 sm:gap-4 pt-1">
          <div className="stat-card rounded-2xl p-4">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">TEAM CREATIVES</span>
            <div className="text-xl sm:text-2xl font-extrabold text-slate-900 mt-1">
              {staffList.length} Staff
            </div>
          </div>
          <div className="stat-card rounded-2xl p-4">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-400">CURRENTLY ON DUTY</span>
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

        {/* Quick Boss Permission Bar for Checked-Out / System-Logged-Out Employees */}
        {staffNeedingPermission.length > 0 && (
          <div className="rounded-2xl bg-amber-50/90 border border-amber-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs font-bold text-amber-900">
              <span className="w-7 h-7 rounded-xl bg-amber-100 border border-amber-300 text-amber-700 flex items-center justify-center flex-shrink-0">
                <i className="fa-solid fa-unlock-keyhole text-xs"></i>
              </span>
              <span>Boss Re-Check-In Permission ({staffNeedingPermission.length}):</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {staffNeedingPermission.map(({ user, statusLabel }) => (
                <button
                  key={user.id}
                  type="button"
                  onClick={() => onToggleReCheckInPermission(user.id, true)}
                  title={`Grant Boss permission to resume ${user.name}'s active shift`}
                  className="px-3.5 py-1.5 rounded-full bg-amber-600 hover:bg-emerald-600 text-white text-[11px] font-bold shadow-xs transition-colors flex items-center gap-1.5 cursor-pointer"
                >
                  <i className="fa-solid fa-key text-[10px]"></i>
                  <span>Give Permission: {user.name}</span>
                  <span className="text-[10px] opacity-85">({statusLabel})</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Weekly 7-Day Attendance Heatmap & Trend Chart */}
      <WeeklyHeatmapChart
        users={users}
        attendanceLogs={attendanceLogs}
        deliverables={deliverables}
        onInspectUser={onInspectUser}
      />

      {/* Team Attendance & Live Deliverable Progress Table with SHIFT TIME Column */}
      <section className="glass-panel rounded-3xl p-6 sm:p-7 overflow-hidden">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
          <div>
            <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
              Team Attendance &amp; Live Deliverable Progress
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Real-time check-in logs, check-out status, and task velocity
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
                <th className="py-3.5 px-4 font-bold text-center">PRESENCE STATUS</th>
                <th className="py-3.5 px-4 font-bold text-center">WORK LOCATION</th>
                <th className="py-3.5 px-4 font-bold text-center">CHECK IN</th>
                <th className="py-3.5 px-4 font-bold text-center">CHECK OUT</th>
                <th className="py-3.5 px-4 font-bold text-center">SHIFT TIME</th>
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
                  const log = findActiveOrTodayLog(attendanceLogs, staff.id, today);
                  const effectiveDate = log?.date || today;
                  const isPresent = Boolean(log?.isCheckedIn);
                  const dayMeta = getDayAttendanceMeta(attendanceMeta, staff.id, effectiveDate);
                  const todayLoc =
                    getWorkLocationForDate(workLocations, staff.id, effectiveDate, false) ||
                    (log ? (dayMeta?.sessions?.[0]?.location || getWorkLocationForDate(workLocations, staff.id, effectiveDate, true)) : null);
                  const latestRecord = workLocations.latestByEmp?.[staff.id];
                  const loginTimeToday =
                    latestRecord && (latestRecord.date === today || latestRecord.date === effectiveDate)
                      ? latestRecord.loginTime
                      : null;

                  const hasCheckedOutToday = Boolean(
                    log &&
                    !isPresent &&
                    (log.checkOutTime ||
                      log.totalMinutes > 0 ||
                      (dayMeta?.sessions?.length ?? 0) > 0 ||
                      dayMeta?.systemLogout)
                  );
                  const isSystemLogout = Boolean(dayMeta?.systemLogout && !isPresent);
                  const needsBossUnlock = Boolean(hasCheckedOutToday && !isPresent);
                  const isReCheckInAllowed = Boolean(dayMeta?.reCheckInAllowed);
                  const sessionCount = dayMeta?.sessions?.length || 0;

                  const checkIn =
                    dayMeta?.sessions && dayMeta.sessions.length > 0
                      ? dayMeta.sessions[0].checkInTime
                      : (log?.checkInTime || '--:--');
                  const checkOut = log?.checkOutTime || '--:--';

                  let shiftTimeText = '--';
                  if (isPresent && log?.checkInTimestamp) {
                    const priorMins = log.totalMinutes || 0;
                    const diffMs = Math.max(0, Date.now() - log.checkInTimestamp);
                    const mins = priorMins + Math.floor(diffMs / 60000);
                    const hrs = Math.floor(mins / 60);
                    const remM = mins % 60;
                    shiftTimeText = hrs > 0 ? `${hrs}h ${String(remM).padStart(2, '0')}m live` : `${remM}m live`;
                  } else if (log && log.totalMinutes > 0) {
                    const hrs = Math.floor(log.totalMinutes / 60);
                    const remM = log.totalMinutes % 60;
                    shiftTimeText = hrs > 0 ? `${hrs}h ${String(remM).padStart(2, '0')}m` : `${remM}m`;
                  }

                  const staffTasks = deliverables.filter(d => d.empId === staff.id);
                  const compTasks = staffTasks.filter(d => d.progress >= 100).length;
                  const totalTasks = staffTasks.length;
                  const avgVelocity = totalTasks > 0
                    ? Math.round(staffTasks.reduce((acc, t) => acc + t.progress, 0) / totalTasks)
                    : 0;

                  return (
                    <tr key={staff.id} className="hover:bg-white/70 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-3">
                          <div className="w-9 h-9 rounded-full bg-slate-900 text-white font-bold flex items-center justify-center text-xs shadow-sm flex-shrink-0">
                            {staff.name.charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <div className="font-bold text-slate-900 text-xs sm:text-sm">{staff.name}</div>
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
                          <div className="flex flex-col items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-300">
                              <i className="fa-solid fa-power-off text-[10px]"></i> System Logout
                            </span>
                            <button
                              type="button"
                              onClick={() => onToggleReCheckInPermission(staff.id, true)}
                              className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500 hover:bg-emerald-600 text-white transition-colors cursor-pointer inline-flex items-center gap-1 shadow-xs"
                            >
                              <i className="fa-solid fa-unlock-keyhole text-[9px]"></i>
                              <span>Give Permission</span>
                            </button>
                          </div>
                        ) : hasCheckedOutToday ? (
                          <div className="flex flex-col items-center gap-1.5">
                            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200">
                              <i className="fa-regular fa-circle-check text-[10px]"></i> Checked Out
                            </span>
                            <button
                              type="button"
                              onClick={() => onToggleReCheckInPermission(staff.id, true)}
                              className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-amber-500 hover:bg-emerald-600 text-white transition-colors cursor-pointer inline-flex items-center gap-1 shadow-xs"
                            >
                              <i className="fa-solid fa-unlock-keyhole text-[9px]"></i>
                              <span>Give Permission</span>
                            </button>
                          </div>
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
                        <div className="font-mono font-bold text-xs text-slate-700">{checkOut}</div>
                        {isSystemLogout && (
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[9px] font-extrabold uppercase bg-rose-50 text-rose-600 border border-rose-200">
                            System Logout
                          </span>
                        )}
                      </td>
                      <td
                        className={`py-3.5 px-4 text-center font-mono font-bold text-xs ${
                          isPresent ? 'text-rose-600' : 'text-slate-700'
                        }`}
                      >
                        <div>{shiftTimeText}</div>
                        {sessionCount > 1 && (
                          <span className="inline-block mt-0.5 px-2 py-0.5 rounded-full text-[9px] font-sans font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            {sessionCount} sessions
                          </span>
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
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end gap-1.5 flex-wrap">
                          {needsBossUnlock && (
                            <button
                              type="button"
                              onClick={() => onToggleReCheckInPermission(staff.id, true)}
                              title="Grant Boss permission — immediately restores employee to Checked In status and continues adding today's shift time"
                              className="px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all cursor-pointer flex items-center gap-1 bg-amber-50 text-amber-800 border-amber-300 hover:bg-emerald-600 hover:text-white hover:border-transparent"
                            >
                              <i className="fa-solid fa-unlock-keyhole text-[10px]"></i>
                              <span>Give Permission</span>
                            </button>
                          )}
                          <button
                            onClick={() => onInspectUser(staff)}
                            className="px-3.5 py-1.5 rounded-full text-xs font-bold text-rose-600 hover:text-white hover:bg-rose-600 border border-rose-200 hover:border-transparent transition-all shadow-xs cursor-pointer"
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
    </div>
  );
};
