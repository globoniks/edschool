import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import api from '../lib/api';
import { Check, X, Clock, UserCheck, Save, CheckCircle2 } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { usePermissions } from '../hooks/usePermissions';
import { useToast } from '../components/ToastProvider';
import LoadingSpinner from '../components/LoadingSpinner';
import { clsx } from 'clsx';
import { formatDay, todayISO } from '../utils/dates';

type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'LATE' | 'EXCUSED';

interface Student {
  id: string;
  admissionNumber: string;
  firstName: string;
  lastName: string;
  class?: {
    name: string;
    section?: string;
  };
}

interface AttendanceRecord {
  id: string;
  studentId: string;
  student: Student;
  date: string;
  status: AttendanceStatus;
  remarks?: string;
}

const STATUS_BUTTONS: { value: AttendanceStatus; label: string; Icon: typeof Check; active: string }[] = [
  { value: 'PRESENT', label: 'Present', Icon: Check, active: 'bg-green-700 text-white border-green-700' },
  { value: 'ABSENT', label: 'Absent', Icon: X, active: 'bg-red-600 text-white border-red-600' },
  { value: 'LATE', label: 'Late', Icon: Clock, active: 'bg-yellow-100 text-yellow-900 border-yellow-500' },
  { value: 'EXCUSED', label: 'Excused', Icon: UserCheck, active: 'bg-blue-100 text-blue-900 border-blue-500' },
];

export default function Attendance() {
  const { user } = useAuthStore();
  const { showSuccess, showError } = useToast();
  const [date, setDate] = useState(() => todayISO());
  const [searchParams] = useSearchParams();
  const [classId, setClassId] = useState(searchParams.get('classId') ?? '');
  const [attendanceStatuses, setAttendanceStatuses] = useState<Record<string, AttendanceStatus>>({});
  const [lastSaved, setLastSaved] = useState<Record<string, AttendanceStatus>>({});
  const [isSaving, setIsSaving] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const queryClient = useQueryClient();
  const { canMarkAttendance, canManageHR } = usePermissions();
  const [attendanceTab, setAttendanceTab] = useState<'students' | 'staff'>('students');
  const showStaffAttendance = user?.role === 'TEACHER' || canManageHR();

  const [staffDate, setStaffDate] = useState(() => todayISO());
  const [staffTeacherId, setStaffTeacherId] = useState('');
  const [staffStatus, setStaffStatus] = useState<AttendanceStatus>('PRESENT');

  const { data: teachersList } = useQuery({
    queryKey: ['teachers', 'all-active'],
    queryFn: () => api.get('/teachers?limit=500&status=active').then((res) => res.data),
    enabled: canManageHR() && attendanceTab === 'staff',
  });

  const { data: teacherAttendanceList } = useQuery({
    queryKey: ['attendance-teacher', staffDate, staffTeacherId, attendanceTab],
    queryFn: () => {
      const params = new URLSearchParams();
      params.set('startDate', staffDate);
      params.set('endDate', staffDate);
      if (staffTeacherId) params.set('teacherId', staffTeacherId);
      return api.get(`/attendance/teacher?${params}`).then((res) => res.data);
    },
    enabled: showStaffAttendance && attendanceTab === 'staff' && !!staffDate,
  });

  const { data: teacherStats } = useQuery({
    queryKey: ['attendance-teacher-stats', staffTeacherId, staffDate.slice(0, 7)],
    queryFn: () => {
      const [year, month] = staffDate.split('-').map(Number);
      return api.get(`/attendance/teacher/stats?month=${month}&year=${year}${staffTeacherId ? `&teacherId=${staffTeacherId}` : ''}`).then((res) => res.data);
    },
    enabled: showStaffAttendance && attendanceTab === 'staff' && !!staffDate,
  });

  const markTeacherAttendanceMutation = useMutation({
    mutationFn: (payload: { teacherId: string; date: string; status: string }) =>
      api.post('/attendance/teacher', payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['attendance-teacher'] });
      queryClient.invalidateQueries({ queryKey: ['attendance-teacher-stats'] });
      showSuccess('Staff attendance saved');
    },
    onError: (err: any) => {
      showError(err?.message || 'Failed to save');
    },
  });

  // Fetch classes
  const { data: classes } = useQuery({
    queryKey: ['classes'],
    queryFn: () => api.get('/academic/classes').then((res) => res.data),
  });

  // Fetch students for selected class
  const { data: studentsData, isLoading: studentsLoading } = useQuery({
    queryKey: ['students', 'class-roll', classId],
    queryFn: () => api.get(`/students?classId=${classId}&status=active&limit=500`).then((res) => res.data),
    enabled: !!classId && canMarkAttendance(),
  });

  // For parents, fetch attendance for all their children (no classId needed)
  // For teachers/admins, fetch by classId
  const isParent = user?.role === 'PARENT';
  const { data: existingAttendance, isFetching: isLoading } = useQuery<AttendanceRecord[]>({
    queryKey: ['attendance', date, classId, isParent],
    queryFn: () => {
      if (isParent) {
        // Parents: fetch attendance for all their children
        return api.get(`/attendance?date=${date}`).then((res) => res.data);
      } else {
        // Teachers/Admins: fetch by class
        return api.get(`/attendance?date=${date}&classId=${classId}`).then((res) => res.data);
      }
    },
    enabled: !!date && (isParent || !!classId),
  });

  // Update attendance statuses when existing attendance data changes
  useEffect(() => {
    if (existingAttendance && Array.isArray(existingAttendance)) {
      const statusMap: Record<string, AttendanceStatus> = {};
      existingAttendance.forEach((att) => {
        statusMap[att.studentId] = att.status;
      });
      setAttendanceStatuses(statusMap);
      setLastSaved(statusMap); // Initialize last saved state
      setHasUnsavedChanges(false);
    }
  }, [existingAttendance]);

  const students: Student[] = useMemo(
    () =>
      [...(studentsData?.students ?? [])].sort((x: Student, y: Student) =>
        `${x.firstName} ${x.lastName}`.localeCompare(`${y.firstName} ${y.lastName}`)
      ),
    [studentsData]
  );
  const unmarkedCount = students.filter((s) => !attendanceStatuses[s.id]).length;

  /**
   * Saves only what someone actually marked and has not been saved yet. A pupil
   * nobody has marked is unmarked, never absent: parents are notified of absences.
   */
  const save = useCallback(async (): Promise<boolean> => {
    const attendances = Object.entries(attendanceStatuses)
      .filter(([studentId, status]) => status !== lastSaved[studentId])
      .map(([studentId, status]) => ({ studentId, status }));
    if (!classId || !date || attendances.length === 0) {
      setHasUnsavedChanges(false);
      return true;
    }

    setIsSaving(true);
    try {
      await api.post('/attendance/bulk', { classId, date, attendances });
      const saved = Object.fromEntries(attendances.map((a) => [a.studentId, a.status]));
      setLastSaved((prev) => ({ ...prev, ...saved }));
      // Keep the cached day in step without refetching over marks made meanwhile.
      queryClient.invalidateQueries({ queryKey: ['attendance'], refetchType: 'none' });
      queryClient.invalidateQueries({ queryKey: ['dashboard-overview'] });
      queryClient.invalidateQueries({ queryKey: ['teacher-dashboard'] });
      return true;
    } catch (error: any) {
      showError(error.message || 'Failed to save attendance');
      return false;
    } finally {
      setIsSaving(false);
    }
  }, [attendanceStatuses, classId, date, lastSaved, queryClient, showError]);

  // Save two seconds after the last mark. Not retried on failure: the page keeps
  // saying "Unsaved changes" and the Save button stays available.
  useEffect(() => {
    if (!hasUnsavedChanges) return;
    const timer = setTimeout(async () => {
      await save();
    }, 2000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a finished save must not schedule another
  }, [attendanceStatuses, hasUnsavedChanges]);

  // Leaving the page inside those two seconds must not lose the marks.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => () => void saveRef.current(), []);

  // What is on screen differs from what the server has.
  useEffect(() => {
    setHasUnsavedChanges(
      Object.entries(attendanceStatuses).some(([id, status]) => status !== lastSaved[id])
    );
  }, [attendanceStatuses, lastSaved]);

  /** Marks for one class and day must reach the server before the page moves to another. */
  const switchTo = async (change: () => void) => {
    if (hasUnsavedChanges && !(await save())) return;
    setAttendanceStatuses({});
    setLastSaved({});
    change();
  };

  const setStatus = (studentId: string, status: AttendanceStatus) =>
    setAttendanceStatuses((prev) => ({ ...prev, [studentId]: status }));

  const handleMarkRemainingPresent = () =>
    setAttendanceStatuses((prev) => ({
      ...Object.fromEntries(students.map((s) => [s.id, 'PRESENT' as AttendanceStatus])),
      ...prev,
    }));

  const handleManualSave = async () => {
    if (await save()) showSuccess('Attendance saved successfully');
  };

    const getStatusIcon = (status: AttendanceStatus) => {
    switch (status) {
      case 'PRESENT':
        return <Check className="w-5 h-5 text-green-600" />;
      case 'ABSENT':
        return <X className="w-5 h-5 text-red-600" />;
      case 'LATE':
        return <Clock className="w-5 h-5 text-yellow-600" />;
      case 'EXCUSED':
        return <UserCheck className="w-5 h-5 text-blue-600" />;
    }
  };

  const getStatusColor = (status: AttendanceStatus) => {
    switch (status) {
      case 'PRESENT':
        return 'bg-green-100 text-green-800 border-green-300';
      case 'ABSENT':
        return 'bg-red-100 text-red-800 border-red-300';
      case 'LATE':
        return 'bg-yellow-100 text-yellow-800 border-yellow-300';
      case 'EXCUSED':
        return 'bg-blue-100 text-blue-800 border-blue-300';
    }
  };

  return (
    <div>
      <div className="mb-6 sm:mb-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Attendance</h1>
            <p className="text-sm sm:text-base text-gray-600 mt-2">{canMarkAttendance() ? 'Mark and track student and staff attendance' : 'Attendance records'}</p>
          </div>
          {/* Save Status Indicator */}
          {canMarkAttendance() && classId && students.length > 0 && (
            <div className="flex items-center gap-2">
              {isSaving && (
                <div className="flex items-center gap-2 text-sm text-gray-600">
                  <LoadingSpinner size="sm" />
                  <span>Saving...</span>
                </div>
              )}
              {!isSaving && !hasUnsavedChanges && Object.keys(attendanceStatuses).length > 0 && (
                <div className="flex items-center gap-2 text-sm text-green-600">
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Saved</span>
                </div>
              )}
              {!isSaving && hasUnsavedChanges && (
                <div className="flex items-center gap-2 text-sm text-yellow-600">
                  <span>Unsaved changes</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {showStaffAttendance && (
        <div className="flex gap-2 mb-4 border-b border-gray-200">
          <button type="button" onClick={() => setAttendanceTab('students')} className={`px-4 py-2 font-medium text-sm ${attendanceTab === 'students' ? 'border-b-2 border-primary-600 text-primary-600' : 'text-gray-600'}`}>Student attendance</button>
          <button type="button" onClick={() => setAttendanceTab('staff')} className={`px-4 py-2 font-medium text-sm ${attendanceTab === 'staff' ? 'border-b-2 border-primary-600 text-primary-600' : 'text-gray-600'}`}>Staff / Teacher attendance</button>
        </div>
      )}

      {attendanceTab === 'students' && (
      <>
      <div className="card mb-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Date</label>
            <input
              type="date"
              value={date}
              max={todayISO()}
              aria-label="Attendance date"
              onChange={(e) => {
                const value = e.target.value;
                void switchTo(() => setDate(value));
              }}
              className="input"
            />
          </div>
          {!isParent && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Class</label>
              <select
                value={classId}
                aria-label="Class"
                onChange={(e) => {
                  const value = e.target.value;
                  void switchTo(() => setClassId(value));
                }}
                className="input"
              >
                <option value="">Select Class</option>
                {classes?.map((cls: any) => (
                  <option key={cls.id} value={cls.id}>
                    {cls.name} {cls.section ? `- ${cls.section}` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {!canMarkAttendance() ? (
        <div className="card">
          {isLoading ? (
            <div className="text-center py-12">
              <LoadingSpinner size="lg" />
            </div>
          ) : existingAttendance && existingAttendance.length > 0 ? (
            <div className="space-y-3">
              {existingAttendance.map((att: AttendanceRecord) => (
                <div
                  key={att.id}
                  className={clsx('border rounded-lg p-4', getStatusColor(att.status))}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      {getStatusIcon(att.status)}
                      <div>
                        <p className="font-medium">
                          {att.student.firstName} {att.student.lastName}
                        </p>
                        <p className="text-sm opacity-75">
                          {att.student.class ? `${att.student.class.name}${att.student.class.section ? ` ${att.student.class.section}` : ''}` : ''} • {formatDay(att.date)}
                        </p>
                      </div>
                    </div>
                    <span className="badge">{att.status}</span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-gray-500 text-center py-12">No attendance records found</p>
          )}
        </div>
      ) : (
        <>
          {isLoading || studentsLoading ? (
            <div className="text-center py-12">
              <LoadingSpinner size="lg" />
            </div>
          ) : classId && students.length > 0 ? (
            <>
              <div className="card mb-6">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
                  <div>
                    <h2 className="text-lg font-semibold">Mark Attendance</h2>
                    <p className={clsx('text-sm', unmarkedCount ? 'text-amber-700' : 'text-green-700')}>
                      {unmarkedCount ? `${unmarkedCount} of ${students.length} not marked yet` : `All ${students.length} marked`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleMarkRemainingPresent}
                      disabled={unmarkedCount === 0}
                      className="btn btn-secondary text-xs sm:text-sm flex items-center gap-2"
                    >
                      <Check className="w-4 h-4" />
                      Mark Rest Present
                    </button>
                    <button
                      onClick={handleManualSave}
                      disabled={isSaving || !hasUnsavedChanges}
                      className="btn btn-primary text-xs sm:text-sm flex items-center gap-2"
                    >
                      {isSaving ? (
                        <>
                          <LoadingSpinner size="sm" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          Save Now
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <div className="space-y-2">
                  {students.map((student: Student) => {
                    const status = attendanceStatuses[student.id];

                    return (
                      <div
                        key={student.id}
                        className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border border-gray-200 rounded-lg p-3 sm:p-4 hover:bg-gray-50 transition-colors"
                      >
                        <div className="flex items-center gap-3 flex-1 min-w-0">
                          <span className="text-xs sm:text-sm text-gray-600 w-16 sm:w-24 flex-shrink-0">
                            {student.admissionNumber}
                          </span>
                          <span className="font-medium text-sm sm:text-base truncate">
                            {student.firstName} {student.lastName}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-2" role="group" aria-label={`Attendance for ${student.firstName} ${student.lastName}`}>
                          {STATUS_BUTTONS.map(({ value, label, Icon, active }) => (
                            <button
                              key={value}
                              type="button"
                              aria-pressed={status === value}
                              onClick={() => setStatus(student.id, value)}
                              className={clsx(
                                'min-h-[2.5rem] px-3 py-2 rounded-lg text-sm font-medium flex items-center gap-1.5 border transition-colors',
                                status === value ? active : 'bg-white text-gray-700 border-gray-300 hover:bg-gray-100'
                              )}
                            >
                              <Icon className="w-4 h-4" />
                              {label}
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="mt-4 pt-4 border-t border-gray-200">
                  <p className="text-xs text-gray-500">
                    Marks save by themselves after two seconds. Pupils you have not marked are left unmarked, not absent.
                  </p>
                </div>
              </div>

            </>
          ) : classId ? (
            <div className="card">
              <p className="text-gray-500 text-center py-12">No students found in this class</p>
            </div>
          ) : (
            <div className="card">
              <p className="text-gray-500 text-center py-12">Select a class to mark attendance</p>
            </div>
          )}
        </>
      )}
      </>
      )}

      {attendanceTab === 'staff' && (
        <div className="card">
          <h2 className="text-lg font-semibold mb-4">Staff / Teacher attendance</h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Date</label>
              <input type="date" value={staffDate} onChange={(e) => setStaffDate(e.target.value)} className="input w-full" />
            </div>
            {canManageHR() && (
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Teacher</label>
                <select value={staffTeacherId} onChange={(e) => setStaffTeacherId(e.target.value)} className="input w-full">
                  <option value="">All</option>
                  {(teachersList as any)?.teachers?.map((t: any) => (
                    <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
          {teacherStats && (
            <div className="mb-4 p-3 bg-gray-50 rounded-lg text-sm">
              This month: Present {teacherStats.present}, Absent {teacherStats.absent}, Late {teacherStats.late} — {teacherStats.percentage}% present
            </div>
          )}
          {canManageHR() && (
            <div className="flex flex-wrap gap-2 mb-4 p-3 border rounded-lg">
              <span className="text-sm font-medium">Mark attendance:</span>
              <select value={staffTeacherId} onChange={(e) => setStaffTeacherId(e.target.value)} className="input text-sm w-auto">
                <option value="">Select teacher</option>
                {(teachersList as any)?.teachers?.map((t: any) => (
                  <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>
                ))}
              </select>
              <select value={staffStatus} onChange={(e) => setStaffStatus(e.target.value as AttendanceStatus)} className="input text-sm w-auto">
                <option value="PRESENT">Present</option>
                <option value="ABSENT">Absent</option>
                <option value="LATE">Late</option>
                <option value="EXCUSED">Excused</option>
              </select>
              <button
                type="button"
                disabled={!staffTeacherId || markTeacherAttendanceMutation.isPending}
                onClick={() => markTeacherAttendanceMutation.mutate({ teacherId: staffTeacherId, date: staffDate, status: staffStatus })}
                className="btn btn-primary text-sm"
              >
                {markTeacherAttendanceMutation.isPending ? 'Saving...' : 'Save'}
              </button>
            </div>
          )}
          <div className="space-y-2">
            {Array.isArray(teacherAttendanceList) && teacherAttendanceList.length > 0 ? (
              teacherAttendanceList.map((att: any) => (
                <div key={att.id} className={clsx('border rounded-lg p-3 flex items-center justify-between', getStatusColor(att.status))}>
                  <span className="font-medium">{att.teacher?.firstName} {att.teacher?.lastName}</span>
                  <span className="text-sm">{formatDay(att.date)} — {att.status}</span>
                </div>
              ))
            ) : (
              <p className="text-gray-500 text-sm py-4">No staff attendance records for this date.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
