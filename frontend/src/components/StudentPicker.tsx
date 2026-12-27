import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import api from '../lib/api';
import { className } from '../utils/className';

export interface PickedStudent {
  id: string;
  firstName: string;
  lastName: string;
  admissionNumber: string;
  class?: { name: string; section: string | null } | null;
  parents?: { parentId: string; relationship: string; parent: { firstName: string; lastName: string; phone: string } }[];
}

/** Finds one active student by name or admission number, without loading the whole school. */
export default function StudentPicker({
  value,
  onChange,
  id,
}: {
  value: PickedStudent | null;
  onChange: (student: PickedStudent | null) => void;
  id?: string;
}) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');

  useEffect(() => {
    const timer = setTimeout(() => setSearch(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text]);

  const { data, isFetching, isError } = useQuery<PickedStudent[]>({
    queryKey: ['student-picker', search],
    queryFn: () =>
      api.get('/students', { params: { search, status: 'active', limit: 8 } }).then((res) => res.data.students),
    enabled: !value && search.length >= 2,
  });

  if (value) {
    return (
      <div className="flex items-center justify-between gap-2 border border-gray-300 rounded-lg px-4 py-2">
        <span className="text-sm">
          <strong>{value.firstName} {value.lastName}</strong>{' '}
          <span className="text-gray-500">{value.admissionNumber} · {className(value.class)}</span>
        </span>
        <button type="button" aria-label="Choose another student" onClick={() => onChange(null)} className="text-gray-400 hover:text-gray-600">
          <X className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div>
      <input
        id={id}
        className="input"
        aria-label="Find a student"
        placeholder="Type a name or admission number"
        autoComplete="off"
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      {search.length >= 2 && (
        <ul className="mt-1 border border-gray-200 rounded-lg divide-y divide-gray-100 max-h-56 overflow-y-auto">
          {data?.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => onChange(s)} className="w-full text-left px-4 py-2 text-sm hover:bg-gray-50">
                <strong>{s.firstName} {s.lastName}</strong>{' '}
                <span className="text-gray-500">{s.admissionNumber} · {className(s.class)}</span>
              </button>
            </li>
          ))}
          {!data?.length && (
            <li className="px-4 py-2 text-sm text-gray-500">
              {isError ? 'Could not search. Try again.' : isFetching ? 'Searching...' : 'No active student matches'}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
