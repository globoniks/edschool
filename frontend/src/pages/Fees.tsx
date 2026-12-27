import { useCallback, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { Plus, X, Download } from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { usePermissions } from '../hooks/usePermissions';
import { useToast } from '../components/ToastProvider';
import LoadingSpinner from '../components/LoadingSpinner';
import { saveFile } from '../utils/saveFile';
import { Navigate } from 'react-router-dom';
import { clsx } from 'clsx';
import Modal from '../components/Modal';
import Pagination from '../components/Pagination';
import SearchBar from '../components/SearchBar';
import { FormField, Input, Select } from '../components/FormField';
import { formatDay, formatRupees, todayISO } from '../utils/dates';

const STATUS: Record<string, { label: string; badge: string }> = {
  PENDING: { label: 'Unpaid', badge: 'bg-yellow-100 text-yellow-800' },
  PARTIAL: { label: 'Part paid', badge: 'bg-orange-100 text-orange-800' },
  PAID: { label: 'Paid', badge: 'bg-green-100 text-green-800' },
  FAILED: { label: 'Failed', badge: 'bg-red-100 text-red-800' },
};
const METHODS = ['Cash', 'UPI', 'Net Banking', 'Card', 'Cheque'];
const EMPTY_RECEIPT = { receive: '', paymentDate: '', paymentMethod: 'Cash', transactionId: '' };


export default function Fees() {
  const { user } = useAuthStore();
  const { canManageFees } = usePermissions();
  const [isFeeStructureModalOpen, setIsFeeStructureModalOpen] = useState(false);
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState(false);
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();

  const [feeStructureData, setFeeStructureData] = useState({
    name: '',
    type: 'TUITION' as 'TUITION' | 'TRANSPORT' | 'HOSTEL' | 'LIBRARY' | 'LAB' | 'SPORTS' | 'OTHER',
    amount: '',
    classId: '',
    billingCycle: 'MONTHLY' as 'MONTHLY' | 'QUARTERLY' | 'YEARLY' | 'ONE_TIME',
    dueDate: 5,
  });

  const [paymentData, setPaymentData] = useState({
    studentId: '',
    feeStructureId: '',
    amount: '',
    discount: '',
    scholarship: '',
    dueDate: '',
    remarks: '',
  });
  const [paymentStudentSearch, setPaymentStudentSearch] = useState('');

  const { data: feeStructures } = useQuery({
    queryKey: ['fee-structures'],
    queryFn: () => api.get('/fees/structures').then((res) => res.data),
  });

  const isParent = user?.role === 'PARENT';
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [receiptFor, setReceiptFor] = useState<any>(null);
  const [receipt, setReceipt] = useState(EMPTY_RECEIPT);

  const { data: chargesPage, isLoading: chargesLoading, error: chargesError } = useQuery({
    queryKey: ['payments', search, status, page],
    queryFn: () =>
      api
        .get('/fees/payments', { params: { page, limit: 20, search: search || undefined, status: status || undefined } })
        .then((res) => res.data),
    enabled: !isParent,
  });
  const charges: any[] = chargesPage?.payments ?? [];

  const refreshMoney = () => {
    for (const key of ['payments', 'fee-stats', 'dashboard-overview']) {
      queryClient.invalidateQueries({ queryKey: [key] });
    }
  };

  const onSearch = useCallback((query: string) => {
    setSearch(query);
    setPage(1);
  }, []);

  const receiveMutation = useMutation({
    mutationFn: () =>
      api.patch(`/fees/payments/${receiptFor.id}`, {
        receive: parseFloat(receipt.receive),
        paymentDate: receipt.paymentDate,
        paymentMethod: receipt.paymentMethod,
        transactionId: receipt.transactionId,
      }),
    onSuccess: () => {
      refreshMoney();
      setReceiptFor(null);
      showSuccess('Payment recorded');
    },
    onError: (error: any) => showError(error?.message || 'Failed to record the payment'),
  });

  const { data: students } = useQuery({
    queryKey: ['students-for-payment', isPaymentModalOpen],
    queryFn: () => api.get('/students?limit=6000&status=active').then((res) => res.data),
    enabled: isPaymentModalOpen,
  });

  const paymentStudentList = (students as any)?.students ?? [];
  const filteredPaymentStudents = paymentStudentSearch.trim()
    ? paymentStudentList.filter(
        (s: any) =>
          `${s.firstName} ${s.lastName}`.toLowerCase().includes(paymentStudentSearch.toLowerCase()) ||
          (s.admissionNumber || '').toLowerCase().includes(paymentStudentSearch.toLowerCase())
      )
    : paymentStudentList;

  const { data: classes } = useQuery({
    queryKey: ['classes'],
    queryFn: () => api.get('/academic/classes').then((res) => res.data),
  });

  const createFeeStructureMutation = useMutation({
    mutationFn: (data: any) => api.post('/fees/structures', data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['fee-structures'] });
      setIsFeeStructureModalOpen(false);
      setFeeStructureData({
        name: '',
        type: 'TUITION',
        amount: '',
        classId: '',
        billingCycle: 'MONTHLY',
        dueDate: 5,
      });
      showSuccess('Fee structure created successfully');
    },
    onError: (error: any) => {
      showError(error?.message || 'Failed to create fee structure');
    },
  });

  const createPaymentMutation = useMutation({
    mutationFn: (data: any) => api.post('/fees/payments', data),
    onSuccess: () => {
      refreshMoney();
      setIsPaymentModalOpen(false);
      setPaymentStudentSearch('');
      setPaymentData({
        studentId: '',
        feeStructureId: '',
        amount: '',
        discount: '',
        scholarship: '',
        dueDate: '',
        remarks: '',
      });
      showSuccess('Charge added');
    },
    onError: (error: any) => {
      showError(error?.message || 'Failed to add the charge');
    },
  });

  const handleFeeStructureSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createFeeStructureMutation.mutate({
      ...feeStructureData,
      amount: parseFloat(feeStructureData.amount),
      classId: feeStructureData.classId || undefined,
    });
  };

  const handlePaymentSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createPaymentMutation.mutate({
      ...paymentData,
      amount: parseFloat(paymentData.amount),
      discount: parseFloat(paymentData.discount) || 0,
      scholarship: parseFloat(paymentData.scholarship) || 0,
      dueDate: paymentData.dueDate,
    });
  };

  // Parents have their own page, with dues and history per child.
  if (isParent) return <Navigate to="/app/parent/fees" replace />;

  return (
    <div>
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 sm:mb-8">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Fees Management</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-2">
            Fee structures, charges and payments received
          </p>
        </div>
        {canManageFees() && (
          <div className="flex flex-col sm:flex-row gap-2 sm:gap-3">
            <button
              onClick={async () => {
                try {
                  const response = await api.get('/export/fees?format=csv', {
                    responseType: 'blob',
                  });
                  await saveFile(new Blob([response.data]), `fee_payments_${Date.now()}.csv`);
                  showSuccess('Fee payments exported successfully');
                } catch (error: any) {
                  showError(error?.message || 'Failed to export fee payments');
                }
              }}
              className="btn btn-secondary flex items-center justify-center w-full sm:w-auto"
            >
              <Download className="w-5 h-5 mr-2" />
              Export CSV
            </button>
            <button
              onClick={() => setIsFeeStructureModalOpen(true)}
              className="btn btn-primary flex items-center justify-center w-full sm:w-auto"
            >
              <Plus className="w-5 h-5 mr-2" />
              Add Fee Structure
            </button>
            <button
              onClick={() => setIsPaymentModalOpen(true)}
              className="btn btn-secondary flex items-center justify-center w-full sm:w-auto"
            >
              <Plus className="w-5 h-5 mr-2" />
              Add Charge
            </button>
          </div>
        )}
      </div>

      <div className="card mb-6">
        <h2 className="text-xl font-semibold mb-4">Fee structures</h2>
        {!feeStructures?.length ? (
          <p className="text-sm text-gray-600">None yet. Add one before charging students.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {feeStructures.map((fee: any) => (
              <div key={fee.id} className="border border-gray-200 rounded-lg p-4 flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium">{fee.name}</p>
                  <p className="text-sm text-gray-600 capitalize">
                    {fee.type.toLowerCase()} · {fee.billingCycle.replace(/_/g, ' ').toLowerCase()}
                  </p>
                </div>
                <p className="text-lg font-bold whitespace-nowrap">{formatRupees(fee.amount)}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="text-xl font-semibold mb-4">Charges and payments</h2>
        <div className="flex flex-col sm:flex-row gap-3 mb-4">
          <SearchBar className="flex-1" placeholder="Search by student name or admission number" onSearch={onSearch} />
          <select aria-label="Payment status" className="input sm:w-44" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
            <option value="">All statuses</option>
            {['PENDING', 'PARTIAL', 'PAID'].map((s) => <option key={s} value={s}>{STATUS[s].label}</option>)}
          </select>
        </div>

        {chargesLoading ? (
          <div className="flex justify-center py-12"><LoadingSpinner /></div>
        ) : chargesError ? (
          <p role="alert" className="text-red-700 py-8 text-center">{chargesError.message}</p>
        ) : charges.length === 0 ? (
          <p className="text-gray-500 py-8 text-center">{search || status ? 'Nothing matches.' : 'No charges yet.'}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-gray-200 text-left text-gray-600">
                  <th className="py-2 pr-4 font-medium">Student</th>
                  <th className="py-2 pr-4 font-medium">Fee</th>
                  <th className="py-2 pr-4 font-medium">Due date</th>
                  <th className="py-2 pr-4 font-medium text-right">Charged</th>
                  <th className="py-2 pr-4 font-medium text-right">Received</th>
                  <th className="py-2 pr-4 font-medium text-right">Balance</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {charges.map((c) => {
                  const balance = Math.max(0, Math.round((c.finalAmount - c.amountPaid) * 100) / 100);
                  const overdue = balance > 0 && c.dueDate.slice(0, 10) < todayISO();
                  return (
                    <tr key={c.id}>
                      <td className="py-3 pr-4">
                        <span className="font-medium">{c.student?.firstName} {c.student?.lastName}</span>
                        <span className="block text-xs text-gray-500">{c.student?.admissionNumber}</span>
                      </td>
                      <td className="py-3 pr-4">{c.feeStructure?.name}</td>
                      <td className={clsx('py-3 pr-4 whitespace-nowrap', overdue && 'text-red-700 font-medium')}>
                        {formatDay(c.dueDate)}{overdue && ' (overdue)'}
                      </td>
                      <td className="py-3 pr-4 text-right whitespace-nowrap">{formatRupees(c.finalAmount)}</td>
                      <td className="py-3 pr-4 text-right whitespace-nowrap">{formatRupees(c.amountPaid)}</td>
                      <td className="py-3 pr-4 text-right whitespace-nowrap font-medium">{formatRupees(balance)}</td>
                      <td className="py-3 pr-4"><span className={`badge whitespace-nowrap ${STATUS[c.status]?.badge}`}>{STATUS[c.status]?.label ?? c.status}</span></td>
                      <td className="py-3 text-right">
                        {canManageFees() && balance > 0 && (
                          <button
                            type="button"
                            className="btn btn-secondary text-sm whitespace-nowrap"
                            onClick={() => {
                              setReceiptFor({ ...c, balance });
                              setReceipt({ ...EMPTY_RECEIPT, receive: String(balance), paymentDate: todayISO() });
                            }}
                          >
                            Record payment
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {chargesPage?.pagination && (
          <Pagination
            currentPage={page}
            totalPages={chargesPage.pagination.pages}
            onPageChange={setPage}
            totalItems={chargesPage.pagination.total}
            itemsPerPage={chargesPage.pagination.limit}
          />
        )}
      </div>

      {receiptFor && (
        <Modal title="Record payment" onClose={() => setReceiptFor(null)}>
          <p className="text-sm text-gray-600 mb-4">
            {receiptFor.student?.firstName} {receiptFor.student?.lastName}, {receiptFor.feeStructure?.name}.
            Outstanding: <strong>{formatRupees(receiptFor.balance)}</strong>
          </p>
          <form onSubmit={(e) => { e.preventDefault(); receiveMutation.mutate(); }}>
            <FormField label="Amount received (₹)" required>
              <Input type="number" required min="0.01" step="0.01" max={receiptFor.balance} value={receipt.receive} onChange={(e) => setReceipt({ ...receipt, receive: e.target.value })} />
            </FormField>
            <FormField label="Received on" required>
              <Input type="date" required max={todayISO()} value={receipt.paymentDate} onChange={(e) => setReceipt({ ...receipt, paymentDate: e.target.value })} />
            </FormField>
            <FormField label="Method">
              <Select value={receipt.paymentMethod} onChange={(e) => setReceipt({ ...receipt, paymentMethod: e.target.value })}>
                {METHODS.map((m) => <option key={m}>{m}</option>)}
              </Select>
            </FormField>
            <FormField label="Transaction or cheque number">
              <Input value={receipt.transactionId} onChange={(e) => setReceipt({ ...receipt, transactionId: e.target.value })} />
            </FormField>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setReceiptFor(null)} className="btn btn-secondary">Cancel</button>
              <button type="submit" disabled={receiveMutation.isPending} className="btn btn-primary">
                {receiveMutation.isPending ? 'Saving…' : 'Record payment'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Create Fee Structure Modal */}
      {isFeeStructureModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md max-h-[95vh] sm:max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-gray-200">
              <h2 className="text-xl font-semibold text-gray-900">Create Fee Structure</h2>
              <button
                onClick={() => setIsFeeStructureModalOpen(false)}
                className="text-gray-400 hover:text-gray-500"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <form onSubmit={handleFeeStructureSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Name *</label>
                <input
                  type="text"
                  required
                  className="input"
                  value={feeStructureData.name}
                  onChange={(e) => setFeeStructureData({ ...feeStructureData, name: e.target.value })}
                  placeholder="e.g., Tuition Fee"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Type *</label>
                  <select
                    required
                    className="input"
                    value={feeStructureData.type}
                    onChange={(e) =>
                      setFeeStructureData({ ...feeStructureData, type: e.target.value as any })
                    }
                  >
                    <option value="TUITION">Tuition</option>
                    <option value="TRANSPORT">Transport</option>
                    <option value="HOSTEL">Hostel</option>
                    <option value="LIBRARY">Library</option>
                    <option value="LAB">Lab</option>
                    <option value="SPORTS">Sports</option>
                    <option value="OTHER">Other</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Amount *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    className="input"
                    value={feeStructureData.amount}
                    onChange={(e) =>
                      setFeeStructureData({ ...feeStructureData, amount: e.target.value })
                    }
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Class</label>
                <select
                  className="input"
                  value={feeStructureData.classId}
                  onChange={(e) =>
                    setFeeStructureData({ ...feeStructureData, classId: e.target.value })
                  }
                >
                  <option value="">All Classes</option>
                  {classes?.map((cls: any) => (
                    <option key={cls.id} value={cls.id}>
                      {cls.name} {cls.section ? `- ${cls.section}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Billing Cycle *
                  </label>
                  <select
                    required
                    className="input"
                    value={feeStructureData.billingCycle}
                    onChange={(e) =>
                      setFeeStructureData({ ...feeStructureData, billingCycle: e.target.value as any })
                    }
                  >
                    <option value="MONTHLY">Monthly</option>
                    <option value="QUARTERLY">Quarterly</option>
                    <option value="YEARLY">Yearly</option>
                    <option value="ONE_TIME">One Time</option>
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">
                    Due Date (Day) *
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    max="31"
                    className="input"
                    value={feeStructureData.dueDate}
                    onChange={(e) =>
                      setFeeStructureData({ ...feeStructureData, dueDate: parseInt(e.target.value) })
                    }
                  />
                </div>
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => setIsFeeStructureModalOpen(false)}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createFeeStructureMutation.isPending}
                  className="btn btn-primary"
                >
                  {createFeeStructureMutation.isPending ? 'Creating...' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Payment Modal */}
      {isPaymentModalOpen && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-2 sm:p-4">
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md max-h-[95vh] sm:max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-6 border-b border-gray-200">
              <h2 className="text-xl font-semibold text-gray-900">Add charge</h2>
              <button
                onClick={() => { setPaymentStudentSearch(''); setIsPaymentModalOpen(false); }}
                className="text-gray-400 hover:text-gray-500"
              >
                <X className="w-6 h-6" />
              </button>
            </div>

            <form onSubmit={handlePaymentSubmit} className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1" htmlFor="charge-student">Student *</label>
                <input
                  type="text"
                  className="input mb-2"
                  placeholder="Search by name or admission number..."
                  value={paymentStudentSearch}
                  onChange={(e) => setPaymentStudentSearch(e.target.value)}
                />
                <select
                  id="charge-student"
                  required
                  className="input"
                  value={paymentData.studentId}
                  onChange={(e) => setPaymentData({ ...paymentData, studentId: e.target.value })}
                >
                  <option value="">Select Student ({filteredPaymentStudents.length} available)</option>
                  {filteredPaymentStudents.map((student: any) => (
                    <option key={student.id} value={student.id}>
                      {student.firstName} {student.lastName} ({student.admissionNumber})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">
                  Fee Structure *
                </label>
                <select
                  required
                  className="input"
                  value={paymentData.feeStructureId}
                  onChange={(e) =>
                    setPaymentData({
                      ...paymentData,
                      feeStructureId: e.target.value,
                      amount: String(feeStructures?.find((fee: any) => fee.id === e.target.value)?.amount ?? paymentData.amount),
                    })
                  }
                >
                  <option value="">Select Fee Structure</option>
                  {feeStructures?.map((fee: any) => (
                    <option key={fee.id} value={fee.id}>
                      {fee.name} - ₹{fee.amount}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Amount *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    className="input"
                    value={paymentData.amount}
                    onChange={(e) => setPaymentData({ ...paymentData, amount: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Due Date *</label>
                  <input
                    type="date"
                    required
                    className="input"
                    value={paymentData.dueDate}
                    onChange={(e) => setPaymentData({ ...paymentData, dueDate: e.target.value })}
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Discount</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="input"
                    value={paymentData.discount}
                    onChange={(e) => setPaymentData({ ...paymentData, discount: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1">Scholarship</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    className="input"
                    value={paymentData.scholarship}
                    onChange={(e) =>
                      setPaymentData({ ...paymentData, scholarship: e.target.value })
                    }
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1">Remarks</label>
                <textarea
                  className="input"
                  rows={3}
                  value={paymentData.remarks}
                  onChange={(e) => setPaymentData({ ...paymentData, remarks: e.target.value })}
                />
              </div>

              <div className="flex justify-end gap-3 pt-4">
                <button
                  type="button"
                  onClick={() => { setPaymentStudentSearch(''); setIsPaymentModalOpen(false); }}
                  className="btn btn-secondary"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createPaymentMutation.isPending}
                  className="btn btn-primary"
                >
                  {createPaymentMutation.isPending ? 'Adding...' : 'Add charge'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

