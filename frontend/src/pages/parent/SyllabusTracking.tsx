import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BookOpen, CheckCircle2, Circle, School } from 'lucide-react';
import { clsx } from 'clsx';
import api from '../../lib/api';
import LoadingSpinner from '../../components/LoadingSpinner';
import EmptyState from '../../components/EmptyState';

export default function ParentSyllabusTracking() {
  const [studentId, setStudentId] = useState<string | null>(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['syllabus-tracking', studentId],
    queryFn: () => api.get('/syllabus/tracking', { params: { studentId: studentId ?? undefined } }).then((res) => res.data),
    placeholderData: (previous) => previous,
  });

  if (isLoading) {
    return <div className="flex items-center justify-center min-h-[400px]"><LoadingSpinner size="lg" /></div>;
  }

  return (
    <div className="pb-20 md:pb-0">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">Syllabus Tracking</h1>
        <p className="text-sm text-gray-600 mt-1">Chapters covered so far in each subject</p>
      </div>

      {data?.students?.length > 1 && (
        <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Child">
          {data.students.map((s: any) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={s.id === data.studentId}
              onClick={() => setStudentId(s.id)}
              className={clsx('px-3 py-1.5 rounded-lg text-sm font-medium', s.id === data.studentId ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')}
            >
              {s.firstName} {s.lastName}
            </button>
          ))}
        </div>
      )}

      {error ? (
        <p role="alert" className="card text-red-700">{error.message}</p>
      ) : data?.subjects?.length ? (
        <div className="space-y-4">
          {data.subjects.map((subject: any) => (
            <details key={subject.id} className="card">
              <summary className="cursor-pointer list-none">
                <div className="flex items-center justify-between mb-3">
                  <h2 className="font-semibold text-lg flex items-center gap-3">
                    <BookOpen className="w-5 h-5 text-primary-600" />
                    {subject.name}
                  </h2>
                  <span className="text-sm font-medium text-gray-600">{subject.completionPercentage}%</span>
                </div>
                <div className="w-full bg-gray-200 rounded-full h-2 mb-2">
                  <div className="bg-primary-600 h-2 rounded-full" style={{ width: `${subject.completionPercentage}%` }} />
                </div>
                <p className="text-xs text-gray-600">
                  {subject.completedChapters} of {subject.totalChapters} chapters covered
                </p>
              </summary>
              <ul className="mt-4 space-y-2 text-sm">
                {subject.chapters?.map((c: any) => (
                  <li key={c.id} className="flex items-center gap-2">
                    {c.completedAt
                      ? <CheckCircle2 aria-label="Covered" className="w-4 h-4 text-green-600 shrink-0" />
                      : <Circle aria-label="Not covered yet" className="w-4 h-4 text-gray-300 shrink-0" />}
                    {c.title}
                  </li>
                ))}
              </ul>
            </details>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<School className="w-16 h-16 text-gray-400" />}
          title="No syllabus yet"
          description="Progress appears here once the school has added the chapters"
        />
      )}
    </div>
  );
}
