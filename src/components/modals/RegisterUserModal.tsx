import React, { useMemo, useState } from 'react';
import { User } from '../../types.ts';

interface RegisterUserModalProps {
  users: User[];
  onClose: () => void;
  onRegister: (newUser: User) => boolean;
  onUpdatePassword: (userId: string, newPassword: string) => void;
  onDeleteUser: (userId: string) => void;
}

function generateNextEmpId(users: User[]): string {
  const nums = users
    .map((u) => {
      const m = u.id.match(/EMP-(\d+)/i);
      return m ? parseInt(m[1], 10) : 0;
    })
    .filter((n) => n > 0);
  const maxNum = nums.length > 0 ? Math.max(...nums) : 100;
  return `EMP-${maxNum + 1}`;
}

function generatePin(): string {
  return String(Math.floor(1000 + Math.random() * 9000));
}

export const RegisterUserModal: React.FC<RegisterUserModalProps> = ({
  users,
  onClose,
  onRegister,
  onUpdatePassword,
  onDeleteUser
}) => {
  const staffList = useMemo(() => users.filter((u) => !u.isBoss), [users]);

  const [empId, setEmpId] = useState(() => generateNextEmpId(users));
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [password, setPassword] = useState(() => generatePin());
  const [errorMsg, setErrorMsg] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  // Inline password edit state
  const [editingPassId, setEditingPassId] = useState<string | null>(null);
  const [draftPass, setDraftPass] = useState('');

  // Inline delete confirm state
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const portalUrl = 'https://fzbd001.github.io/nandonportalv01/';

  const filteredStaff = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return staffList;
    return staffList.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.role.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
    );
  }, [staffList, searchQuery]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = empId.trim().toUpperCase();
    if (!cleanId || !name.trim() || !role.trim() || !password.trim()) return;

    if (users.some((u) => u.id.toLowerCase() === cleanId.toLowerCase())) {
      setErrorMsg('This Employee ID already exists. Please choose a unique ID.');
      return;
    }

    const newUser: User = {
      id: cleanId,
      name: name.trim(),
      role: role.trim(),
      isBoss: false,
      password: password.trim()
    };

    const success = onRegister(newUser);
    if (success) {
      setName('');
      setRole('');
      setEmpId(generateNextEmpId([...users, newUser]));
      setPassword(generatePin());
      setErrorMsg('');
    }
  };

  const handleCopyInvite = async (staff: User) => {
    const inviteText = [
      `NANDAN Studio Portal Access`,
      `Name: ${staff.name} (${staff.role})`,
      `Portal Link: ${portalUrl}`,
      `Employee ID: ${staff.id}`,
      `Password: ${staff.password}`
    ].join('\n');

    try {
      await navigator.clipboard.writeText(inviteText);
      setCopiedId(staff.id);
      setTimeout(() => setCopiedId((prev) => (prev === staff.id ? null : prev)), 2200);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCopyAll = async () => {
    if (staffList.length === 0) return;
    const allText = [
      `NANDAN Studio Team Credentials`,
      `Portal Link: ${portalUrl}`,
      ``,
      ...staffList.map(
        (s, idx) => `${idx + 1}. ${s.name} (${s.role}) — ID: ${s.id} | Pass: ${s.password}`
      )
    ].join('\n');

    try {
      await navigator.clipboard.writeText(allText);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2200);
    } catch {
      // ignore
    }
  };

  const handleSavePassword = (userId: string) => {
    const cleaned = draftPass.trim();
    if (!cleaned) return;
    onUpdatePassword(userId, cleaned);
    setEditingPassId(null);
    setDraftPass('');
  };

  return (
    <div
      className="fixed inset-0 modal-backdrop flex items-center justify-center p-3 sm:p-5 z-50 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="bg-white max-w-4xl w-full rounded-3xl shadow-2xl border border-slate-200/90 flex flex-col max-h-[90vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200/80 flex items-center justify-between gap-4 flex-shrink-0 bg-white">
          <div className="min-w-0">
            <h3 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight truncate">
              Team IDs &amp; Access Credentials
            </h3>
            <p className="text-xs text-slate-500 font-medium mt-0.5">
              Create new employee accounts, update passwords, and copy login details in one place.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-slate-50 hover:bg-slate-100 border border-slate-200/80 text-slate-400 hover:text-slate-700 flex items-center justify-center transition-colors cursor-pointer flex-shrink-0"
            title="Close"
          >
            <i className="fa-solid fa-xmark text-sm"></i>
          </button>
        </div>

        {/* Create New Employee Strip (Fixed, Compact, 4-Column Aligned) */}
        <form
          onSubmit={handleSubmit}
          className="px-6 py-4 bg-slate-50/80 border-b border-slate-200/80 flex-shrink-0"
        >
          <div className="flex items-center justify-between gap-3 mb-2.5">
            <span className="text-xs font-bold text-slate-800 flex items-center gap-2">
              <i className="fa-solid fa-user-plus text-rose-500 text-[11px]"></i>
              <span>Add New Employee Account</span>
            </span>
            {errorMsg && (
              <span className="text-xs font-semibold text-rose-600">
                {errorMsg}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 items-end">
            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Employee ID
              </label>
              <input
                type="text"
                required
                value={empId}
                onChange={(e) => {
                  setEmpId(e.target.value);
                  setErrorMsg('');
                }}
                placeholder="EMP-105"
                className="w-full h-9 bg-white border border-slate-200 rounded-xl px-3 text-xs font-mono font-bold text-slate-900 uppercase focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Tanvir Hasan"
                className="w-full h-9 bg-white border border-slate-200 rounded-xl px-3 text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
              />
            </div>

            <div className="lg:col-span-3">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Designation
              </label>
              <input
                type="text"
                required
                value={role}
                onChange={(e) => setRole(e.target.value)}
                placeholder="e.g. Senior Video Editor"
                className="w-full h-9 bg-white border border-slate-200 rounded-xl px-3 text-xs font-semibold text-slate-900 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-[11px] font-semibold text-slate-500 mb-1">
                Password
              </label>
              <div className="relative">
                <input
                  type="text"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="4829"
                  className="w-full h-9 bg-white border border-slate-200 rounded-xl pl-3 pr-8 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400"
                />
                <button
                  type="button"
                  onClick={() => setPassword(generatePin())}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-rose-600 text-xs cursor-pointer transition-colors"
                  title="Generate random 4-digit PIN"
                >
                  <i className="fa-solid fa-dice"></i>
                </button>
              </div>
            </div>

            <div className="lg:col-span-2">
              <button
                type="submit"
                className="w-full h-9 px-3.5 rounded-xl bg-gradient-to-r from-rose-600 to-rose-500 hover:from-rose-700 hover:to-rose-600 active:scale-[0.98] text-white text-xs font-bold shadow-sm shadow-rose-500/20 flex items-center justify-center gap-1.5 cursor-pointer transition-all whitespace-nowrap"
              >
                <i className="fa-solid fa-plus text-[11px]"></i>
                <span>Save ID</span>
              </button>
            </div>
          </div>
        </form>

        {/* Directory Toolbar */}
        <div className="px-6 py-3 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3 bg-white flex-shrink-0">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
            <span>Employee Directory</span>
            <span className="text-slate-300">·</span>
            <span className="font-mono tabular-nums text-slate-500 font-semibold">
              {filteredStaff.length} of {staffList.length}
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="relative">
              <i className="fa-solid fa-magnifying-glass text-[11px] text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"></i>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or ID..."
                className="w-44 sm:w-52 h-8 bg-slate-50 border border-slate-200/90 rounded-lg pl-8 pr-3 text-xs font-medium text-slate-700 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-rose-500/20 focus:border-rose-300 transition-all"
              />
            </div>

            {staffList.length > 0 && (
              <button
                type="button"
                onClick={handleCopyAll}
                className={`h-8 px-3 rounded-lg border text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap ${
                  copiedAll
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                }`}
              >
                <i className={`fa-solid ${copiedAll ? 'fa-check text-emerald-600' : 'fa-copy text-rose-500'} text-[11px]`}></i>
                <span>{copiedAll ? 'Copied All' : 'Copy All'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Clean Aligned Credentials Table */}
        <div className="overflow-y-auto flex-1 min-h-0 bg-white">
          {filteredStaff.length === 0 ? (
            <div className="py-12 px-6 text-center text-slate-400 text-xs font-semibold">
              {staffList.length === 0
                ? 'No employees registered yet. Add an account above to get started.'
                : `No employee matches "${searchQuery}".`}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 z-10 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200/80">
                  <tr className="text-[11px] font-bold text-slate-500">
                    <th className="py-2.5 pl-6 pr-3 w-[34%]">Employee</th>
                    <th className="py-2.5 px-3 w-[20%]">Employee ID</th>
                    <th className="py-2.5 px-3 w-[22%]">Password</th>
                    <th className="py-2.5 pl-3 pr-6 text-right w-[24%]">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredStaff.map((staff) => {
                    const isEditingPass = editingPassId === staff.id;
                    const isConfirmingDelete = confirmDeleteId === staff.id;
                    const isCopied = copiedId === staff.id;

                    return (
                      <React.Fragment key={staff.id}>
                        <tr className="hover:bg-slate-50/70 transition-colors">
                          {/* Employee Name & Role */}
                          <td className="py-3 pl-6 pr-3">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="w-8 h-8 rounded-full bg-slate-900 text-white font-bold text-xs flex items-center justify-center flex-shrink-0">
                                {(staff.name || '?').charAt(0).toUpperCase()}
                              </div>
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 text-[13px] leading-tight truncate">
                                  {staff.name}
                                </div>
                                <div className="text-[11px] font-medium text-slate-500 truncate mt-0.5">
                                  {staff.role}
                                </div>
                              </div>
                            </div>
                          </td>

                          {/* Employee ID */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span className="font-mono tabular-nums font-bold text-slate-800 text-xs">
                              {staff.id}
                            </span>
                          </td>

                          {/* Password */}
                          <td className="py-3 px-3 whitespace-nowrap">
                            <span className="font-mono tabular-nums font-bold text-rose-600 text-xs">
                              {staff.password}
                            </span>
                          </td>

                          {/* Single-Line Right-Aligned Actions */}
                          <td className="py-3 pl-3 pr-6 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCopyInvite(staff)}
                                className={`h-8 px-3 rounded-lg text-[11px] font-bold border inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                                  isCopied
                                    ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                    : 'bg-white hover:bg-slate-50 border-slate-200 text-slate-700'
                                }`}
                                title="Copy login invite with link, ID & password"
                              >
                                <i className={`fa-solid ${isCopied ? 'fa-check' : 'fa-copy'} text-[10px]`}></i>
                                <span>{isCopied ? 'Copied' : 'Copy Invite'}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmDeleteId(null);
                                  if (isEditingPass) {
                                    setEditingPassId(null);
                                  } else {
                                    setEditingPassId(staff.id);
                                    setDraftPass(staff.password);
                                  }
                                }}
                                className={`w-8 h-8 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
                                  isEditingPass
                                    ? 'bg-amber-500 border-amber-500 text-white'
                                    : 'bg-amber-50/80 hover:bg-amber-100 border-amber-200/80 text-amber-600'
                                }`}
                                title="Change Password"
                              >
                                <i className="fa-solid fa-key text-[11px]"></i>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPassId(null);
                                  setConfirmDeleteId(isConfirmingDelete ? null : staff.id);
                                }}
                                className={`w-8 h-8 rounded-lg border inline-flex items-center justify-center transition-colors cursor-pointer ${
                                  isConfirmingDelete
                                    ? 'bg-rose-600 border-rose-600 text-white'
                                    : 'bg-rose-50/80 hover:bg-rose-100 border-rose-200/80 text-rose-600'
                                }`}
                                title="Delete Employee"
                              >
                                <i className="fa-solid fa-trash-can text-[11px]"></i>
                              </button>
                            </div>
                          </td>
                        </tr>

                        {/* Inline Password Reset Drawer Row */}
                        {isEditingPass && (
                          <tr className="bg-amber-50/40">
                            <td colSpan={4} className="py-2.5 px-6">
                              <div className="flex flex-wrap items-center justify-between gap-2.5">
                                <span className="text-xs font-semibold text-slate-700">
                                  New password for <strong>{staff.name}</strong> ({staff.id}):
                                </span>
                                <div className="flex items-center gap-2">
                                  <input
                                    type="text"
                                    value={draftPass}
                                    onChange={(e) => setDraftPass(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        handleSavePassword(staff.id);
                                      } else if (e.key === 'Escape') {
                                        setEditingPassId(null);
                                      }
                                    }}
                                    placeholder="Enter new password..."
                                    className="w-48 h-8 bg-white border border-amber-300 rounded-lg px-3 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-amber-400/30"
                                  />
                                  <button
                                    type="button"
                                    onClick={() => handleSavePassword(staff.id)}
                                    disabled={!draftPass.trim()}
                                    className="h-8 px-3.5 rounded-lg bg-slate-900 hover:bg-emerald-600 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
                                  >
                                    Save
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingPassId(null)}
                                    className="h-8 px-3 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold cursor-pointer whitespace-nowrap"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}

                        {/* Inline Delete Confirmation Drawer Row */}
                        {isConfirmingDelete && (
                          <tr className="bg-rose-50/50">
                            <td colSpan={4} className="py-2.5 px-6">
                              <div className="flex flex-wrap items-center justify-between gap-2.5">
                                <span className="text-xs font-bold text-rose-700">
                                  Delete {staff.name} ({staff.id}) permanently?
                                </span>
                                <div className="flex items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onDeleteUser(staff.id);
                                      setConfirmDeleteId(null);
                                    }}
                                    className="h-8 px-3.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold cursor-pointer transition-colors whitespace-nowrap"
                                  >
                                    Delete Permanently
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDeleteId(null)}
                                    className="h-8 px-3 rounded-lg bg-white border border-slate-200 hover:bg-slate-50 text-slate-600 text-xs font-bold cursor-pointer whitespace-nowrap"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Clean Footer */}
        <div className="px-6 py-3.5 border-t border-slate-200/80 bg-slate-50/60 flex items-center justify-between gap-3 flex-shrink-0">
          <span className="text-xs font-medium text-slate-500">
            Total Active Accounts: <strong className="font-mono tabular-nums text-slate-800">{staffList.length}</strong>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-6 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold shadow-xs cursor-pointer transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
