import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import api from '../lib/api';
import { useToast } from './ToastProvider';
import { FormField, Input } from './FormField';
import ConfirmDialog from './ConfirmDialog';
import TemporaryPasswordDialog, { type IssuedLogin } from './TemporaryPasswordDialog';

const EMPTY = { firstName: '', lastName: '', phone: '', email: '', relationship: '', createLogin: true };

/** A student's parents: list, add (optionally with a login), and unlink. */
export default function ParentLinks({ student }: { student: any }) {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [removing, setRemoving] = useState<{ id: string; name: string } | null>(null);
  const [issuedLogin, setIssuedLogin] = useState<IssuedLogin | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['student', student.id] });

  const addMutation = useMutation({
    mutationFn: () => api.post('/parents', { ...form, studentId: student.id }).then((res) => res.data),
    onSuccess: (data) => {
      refresh();
      setAdding(false);
      setForm(EMPTY);
      showSuccess(
        data.alreadyExisted
          ? `${data.firstName} ${data.lastName} was already registered with this phone number and is now linked`
          : 'Parent added'
      );
      if (data.temporaryPassword) setIssuedLogin(data);
    },
    onError: (err: any) => showError(err?.message || 'Failed to add the parent'),
  });

  const removeMutation = useMutation({
    mutationFn: (parentId: string) => api.delete('/parents/link-student', { data: { parentId, studentId: student.id } }),
    onSuccess: () => {
      refresh();
      setRemoving(null);
      showSuccess('Parent unlinked');
    },
    onError: (err: any) => showError(err?.message || 'Failed to unlink the parent'),
  });

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <h4 className="font-medium text-gray-900">Parents / guardians</h4>
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className="text-sm text-primary-600 hover:text-primary-700 font-medium inline-flex items-center gap-1">
            <Plus className="w-4 h-4" />
            Add parent
          </button>
        )}
      </div>

      {student.parents?.length > 0 ? (
        <ul className="text-sm divide-y divide-gray-100">
          {student.parents.map((link: any) => {
            const name = `${link.parent?.firstName} ${link.parent?.lastName}`;
            return (
              <li key={link.parentId} className="py-2 flex items-center justify-between gap-3">
                <span>
                  <span className="font-medium text-gray-900">{name}</span>
                  <span className="text-gray-600">
                    {link.relationship && `, ${link.relationship}`}
                    {link.parent?.phone && ` · ${link.parent.phone}`}
                    {link.parent?.email && ` · ${link.parent.email}`}
                  </span>
                </span>
                <button type="button" onClick={() => setRemoving({ id: link.parentId, name })} className="text-red-600 hover:text-red-700">
                  Unlink
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        !adding && <p className="text-sm text-gray-600">No parent linked yet.</p>
      )}

      {adding && (
        <form onSubmit={(e) => { e.preventDefault(); addMutation.mutate(); }} className="mt-3 p-4 bg-gray-50 rounded-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4">
            <FormField label="First name" required>
              <Input required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            </FormField>
            <FormField label="Last name" required>
              <Input required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            </FormField>
            <FormField label="Phone" required hint="A parent already registered with this number is linked instead of added again">
              <Input type="tel" required minLength={5} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
            </FormField>
            <FormField label="Email" required={form.createLogin}>
              <Input type="email" required={form.createLogin} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </FormField>
            <FormField label="Relationship">
              <Input placeholder="Mother, father, guardian" value={form.relationship} onChange={(e) => setForm({ ...form, relationship: e.target.value })} />
            </FormField>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700 mb-4">
            <input type="checkbox" checked={form.createLogin} onChange={(e) => setForm({ ...form, createLogin: e.target.checked })} className="rounded border-gray-300" />
            Create a parent login
          </label>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => { setAdding(false); setForm(EMPTY); }} className="btn btn-secondary text-sm">Cancel</button>
            <button type="submit" disabled={addMutation.isPending} className="btn btn-primary text-sm">
              {addMutation.isPending ? 'Adding…' : 'Add parent'}
            </button>
          </div>
        </form>
      )}

      <ConfirmDialog
        isOpen={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={() => removing && removeMutation.mutate(removing.id)}
        title="Unlink parent"
        message={`${removing?.name} will no longer see ${student.firstName}'s information.`}
        confirmText="Unlink"
        isLoading={removeMutation.isPending}
      />
      <TemporaryPasswordDialog login={issuedLogin} onClose={() => setIssuedLogin(null)} />
    </div>
  );
}
