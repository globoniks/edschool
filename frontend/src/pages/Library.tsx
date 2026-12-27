import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import api from '../lib/api';
import ConfirmDialog from '../components/ConfirmDialog';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import StudentPicker, { type PickedStudent } from '../components/StudentPicker';
import { FormActions, ListState, PageHeader, Tabs } from '../components/OpsPage';
import { FormField, Input, Select } from '../components/FormField';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { refreshQueries } from '../utils/refreshQueries';
import { className } from '../utils/className';
import { formatDay, formatRupees, todayISO } from '../utils/dates';

interface Book {
  id: string; title: string; author: string | null; isbn: string | null;
  category: string | null; shelf: string | null; totalCopies: number; available: number;
}
interface Loan {
  id: string; issuedAt: string; dueDate: string; returnedAt: string | null; fine: number;
  book: { title: string };
  student: { firstName: string; lastName: string; admissionNumber: string; class: { name: string; section: string | null } | null } | null;
  teacher: { firstName: string; lastName: string; employeeId: string } | null;
}
interface Paging { page: number; limit: number; total: number; pages: number }
type Tab = 'books' | 'open' | 'overdue' | 'returned';

const DAY = 86_400_000;
const daysLate = (loan: Loan) =>
  Math.max(0, Math.round((Date.parse(todayISO()) - Date.parse(loan.dueDate.slice(0, 10))) / DAY));
const borrower = (loan: Loan) =>
  loan.student
    ? `${loan.student.firstName} ${loan.student.lastName} (${className(loan.student.class)})`
    : `${loan.teacher?.firstName} ${loan.teacher?.lastName} (staff)`;

export default function Library() {
  const { canManageAcademic } = usePermissions();
  const allowed = canManageAcademic();
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [tab, setTab] = useState<Tab>('books');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Book | 'new' | null>(null);
  const [lending, setLending] = useState<Book | null>(null);
  const [returning, setReturning] = useState<Loan | null>(null);
  const [withdrawing, setWithdrawing] = useState<Book | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => { setSearch(text.trim()); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [text]);

  const books = useQuery<{ books: Book[]; pagination: Paging }>({
    queryKey: ['library', 'books', search, page],
    queryFn: () => api.get('/library/books', { params: { page, ...(search && { search }) } }).then((res) => res.data),
    enabled: allowed && tab === 'books',
    placeholderData: keepPreviousData,
  });
  const status = tab === 'books' ? 'open' : tab;
  const loans = useQuery<{ loans: Loan[]; counts: { open: number; overdue: number }; pagination: Paging }>({
    queryKey: ['library', 'loans', status, tab === 'books' ? 1 : page],
    queryFn: () => api.get('/library/loans', { params: { status, page: tab === 'books' ? 1 : page } }).then((res) => res.data),
    enabled: allowed,
    placeholderData: keepPreviousData,
  });
  const withdraw = useMutation({
    mutationFn: (id: string) => api.delete(`/library/books/${id}`),
    onSuccess: () => { void refreshQueries(queryClient, 'library'); showSuccess('Book withdrawn'); setWithdrawing(null); },
    onError: (err: Error) => { showError(err.message); setWithdrawing(null); },
  });

  if (!allowed) return <p className="text-gray-600">You do not have access to the library.</p>;
  const paging = tab === 'books' ? books.data?.pagination : loans.data?.pagination;

  return (
    <div>
      <PageHeader
        title="Library"
        subtitle="The catalogue, who has what, and what is late"
        action={
          <button type="button" onClick={() => setEditing('new')} className="btn btn-primary flex items-center gap-2"><Plus className="w-5 h-5" /> Add book</button>
        }
      />
      <Tabs
        value={tab}
        onChange={(value) => { setTab(value); setPage(1); }}
        tabs={[
          { value: 'books', label: 'Catalogue' },
          { value: 'open', label: 'On loan', count: loans.data?.counts.open },
          { value: 'overdue', label: 'Overdue', count: loans.data?.counts.overdue },
          { value: 'returned', label: 'Returned' },
        ]}
      />
      {tab === 'books' ? (
        <>
          <Input className="mb-4" aria-label="Search books" placeholder="Search by title, author, ISBN or category" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="card">
            <ListState query={books} isEmpty={!books.data?.books.length} empty={{ title: search ? 'No book matches' : 'No books yet' }}>
              <ul className="divide-y divide-gray-100">
                {books.data?.books.map((b) => (
                  <li key={b.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <p className="font-medium text-gray-900">{b.title}</p>
                      <p className="text-sm text-gray-600">{[b.author, b.category, b.shelf && `Shelf ${b.shelf}`].filter(Boolean).join(' · ') || 'No details'}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`badge ${b.available > 0 ? 'bg-green-100 text-green-800' : 'bg-gray-200 text-gray-700'}`}>{b.available} of {b.totalCopies} in</span>
                      <button type="button" disabled={b.available < 1} onClick={() => setLending(b)} className="btn btn-primary text-sm">Lend</button>
                      <button type="button" onClick={() => setEditing(b)} className="btn btn-secondary text-sm">Edit</button>
                      <button type="button" onClick={() => setWithdrawing(b)} className="btn btn-secondary text-sm text-red-600">Withdraw</button>
                    </div>
                  </li>
                ))}
              </ul>
            </ListState>
          </div>
        </>
      ) : (
        <div className="card">
          <ListState query={loans} isEmpty={!loans.data?.loans.length} empty={{ title: tab === 'overdue' ? 'Nothing is overdue' : 'No loans here' }}>
            <ul className="divide-y divide-gray-100">
              {loans.data?.loans.map((l) => (
                <li key={l.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <p className="font-medium text-gray-900">{l.book.title}</p>
                    <p className="text-sm text-gray-600">{borrower(l)}</p>
                  </div>
                  <div className="flex items-center gap-3 text-sm">
                    {l.returnedAt ? (
                      <span className="text-gray-500">Returned {new Date(l.returnedAt).toLocaleDateString()}{l.fine > 0 && ` · fine ${formatRupees(l.fine)}`}</span>
                    ) : (
                      <>
                        <span className={daysLate(l) ? 'text-red-600 font-medium' : 'text-gray-500'}>
                          Due {formatDay(l.dueDate)}{daysLate(l) > 0 && ` · ${daysLate(l)} day${daysLate(l) === 1 ? '' : 's'} late`}
                        </span>
                        <button type="button" onClick={() => setReturning(l)} className="btn btn-primary text-sm">Return</button>
                      </>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          </ListState>
        </div>
      )}
      {paging && <Pagination currentPage={page} totalPages={paging.pages} totalItems={paging.total} itemsPerPage={paging.limit} onPageChange={setPage} />}
      {editing && <BookForm book={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {lending && <Lend book={lending} onClose={() => setLending(null)} />}
      {returning && <ReturnBook loan={returning} onClose={() => setReturning(null)} />}
      <ConfirmDialog
        isOpen={withdrawing !== null}
        onClose={() => setWithdrawing(null)}
        onConfirm={() => withdrawing && withdraw.mutate(withdrawing.id)}
        title="Withdraw this book?"
        message={`${withdrawing?.title} leaves the catalogue. Its past loans stay on record.`}
        confirmText="Withdraw"
        isLoading={withdraw.isPending}
      />
    </div>
  );
}

function useSave(message: string, onClose: () => void) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  return {
    onSuccess: () => { void refreshQueries(queryClient, 'library'); showSuccess(message); onClose(); },
    onError: (err: Error) => showError(err.message),
  };
}

function BookForm({ book, onClose }: { book: Book | null; onClose: () => void }) {
  const [form, setForm] = useState({
    title: book?.title ?? '', author: book?.author ?? '', isbn: book?.isbn ?? '',
    category: book?.category ?? '', shelf: book?.shelf ?? '', totalCopies: String(book?.totalCopies ?? 1),
  });
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, totalCopies: Number(form.totalCopies) };
      return book ? api.patch(`/library/books/${book.id}`, body) : api.post('/library/books', body);
    },
    ...useSave(book ? 'Book updated' : 'Book added', onClose),
  });
  return (
    <Modal title={book ? 'Edit book' : 'Add book'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
        <FormField label="Title" required><Input required value={form.title} onChange={set('title')} /></FormField>
        <FormField label="Author"><Input value={form.author} onChange={set('author')} /></FormField>
        <div className="grid grid-cols-2 gap-x-4">
          <FormField label="ISBN"><Input value={form.isbn} onChange={set('isbn')} /></FormField>
          <FormField label="Category"><Input value={form.category} onChange={set('category')} /></FormField>
          <FormField label="Shelf"><Input value={form.shelf} onChange={set('shelf')} /></FormField>
          <FormField label="Copies" required><Input required type="number" min={1} max={10000} step={1} value={form.totalCopies} onChange={set('totalCopies')} /></FormField>
        </div>
        <FormActions busy={save.isPending} label="Save" onCancel={onClose} />
      </form>
    </Modal>
  );
}

function Lend({ book, onClose }: { book: Book; onClose: () => void }) {
  const [to, setTo] = useState<'student' | 'teacher'>('student');
  const [student, setStudent] = useState<PickedStudent | null>(null);
  const [teacherId, setTeacherId] = useState('');
  const [dueDate, setDueDate] = useState(todayISO(new Date(Date.now() + 14 * DAY)));
  const { data: teachers = [] } = useQuery<{ id: string; firstName: string; lastName: string; isActive?: boolean }[]>({
    queryKey: ['library-teachers'],
    queryFn: () => api.get('/teachers').then((res) => (Array.isArray(res.data) ? res.data : res.data.teachers)),
    enabled: to === 'teacher',
  });
  const lend = useMutation({
    mutationFn: () => api.post('/library/loans', { bookId: book.id, dueDate, ...(to === 'student' ? { studentId: student!.id } : { teacherId }) }),
    ...useSave('Book lent', onClose),
  });
  return (
    <Modal title={`Lend ${book.title}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); lend.mutate(); }}>
        <Tabs value={to} onChange={setTo} tabs={[{ value: 'student', label: 'Student' }, { value: 'teacher', label: 'Teacher' }]} />
        <FormField label="Borrower" required>
          {to === 'student' ? (
            <StudentPicker value={student} onChange={setStudent} />
          ) : (
            <Select required aria-label="Teacher" value={teacherId} onChange={(e) => setTeacherId(e.target.value)}>
              <option value="">Choose a teacher</option>
              {teachers.filter((t) => t.isActive !== false).map((t) => <option key={t.id} value={t.id}>{t.firstName} {t.lastName}</option>)}
            </Select>
          )}
        </FormField>
        <FormField label="Due back" required><Input required type="date" min={todayISO()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} /></FormField>
        <FormActions busy={lend.isPending} disabled={to === 'student' ? !student : !teacherId} label="Lend" onCancel={onClose} />
      </form>
    </Modal>
  );
}

function ReturnBook({ loan, onClose }: { loan: Loan; onClose: () => void }) {
  const [fine, setFine] = useState('0');
  const late = daysLate(loan);
  const giveBack = useMutation({
    mutationFn: () => api.post(`/library/loans/${loan.id}/return`, { fine: Number(fine) || 0 }),
    ...useSave('Book returned', onClose),
  });
  return (
    <Modal title={`Return ${loan.book.title}`} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); giveBack.mutate(); }}>
        <p className="text-sm text-gray-600 mb-4">{borrower(loan)} · {late ? `${late} day${late === 1 ? '' : 's'} late` : 'on time'}</p>
        {late > 0 && (
          <FormField label="Fine (₹)" hint="Recorded on the loan only. It is not added to the student's fees.">
            <Input type="number" min={0} step="0.01" value={fine} onChange={(e) => setFine(e.target.value)} />
          </FormField>
        )}
        <FormActions busy={giveBack.isPending} label="Mark returned" onCancel={onClose} />
      </form>
    </Modal>
  );
}
