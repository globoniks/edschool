import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus } from 'lucide-react';
import api from '../lib/api';
import { useToast } from './ToastProvider';
import { FormField, Input, Select } from './FormField';
import Modal from './Modal';
import TemporaryPasswordDialog, { type IssuedLogin } from './TemporaryPasswordDialog';

const EMPTY = { firstName: '', lastName: '', email: '', role: 'SUB_ADMIN' };

/** Adds an office account. Teachers, parents and drivers get theirs with their own record. */
export default function CreateAccount() {
  const queryClient = useQueryClient();
  const { showError } = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY);
  const [issuedLogin, setIssuedLogin] = useState<IssuedLogin | null>(null);

  const close = () => {
    setOpen(false);
    setForm(EMPTY);
  };

  const mutation = useMutation({
    mutationFn: () =>
      api
        .post('/auth/register', {
          email: form.email,
          role: form.role,
          profile: { firstName: form.firstName, lastName: form.lastName },
        })
        .then((res) => res.data),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      close();
      setIssuedLogin({ loginEmail: data.user.email, temporaryPassword: data.temporaryPassword });
    },
    onError: (err: any) => showError(err?.message || 'Failed to create the account'),
  });

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className="btn btn-primary inline-flex items-center gap-2 text-sm">
        <UserPlus className="w-4 h-4" />
        Add office account
      </button>
      {open && (
        <Modal title="Add office account" onClose={close}>
          <p className="text-sm text-gray-600 mb-4">
            Teachers, parents and drivers get their login from the Teachers, Students and Drivers pages.
          </p>
          <form onSubmit={(e) => { e.preventDefault(); mutation.mutate(); }}>
            <FormField label="First name" required>
              <Input required value={form.firstName} onChange={(e) => setForm({ ...form, firstName: e.target.value })} />
            </FormField>
            <FormField label="Last name" required>
              <Input required value={form.lastName} onChange={(e) => setForm({ ...form, lastName: e.target.value })} />
            </FormField>
            <FormField label="Email" required>
              <Input type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
            </FormField>
            <FormField
              label="Role"
              hint={form.role === 'SUB_ADMIN' ? 'Has no access until you assign tags to the account' : 'Full access to this school'}
            >
              <Select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="SUB_ADMIN">Sub-admin</option>
                <option value="SCHOOL_ADMIN">School admin</option>
              </Select>
            </FormField>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={close} className="btn btn-secondary">Cancel</button>
              <button type="submit" disabled={mutation.isPending} className="btn btn-primary">
                {mutation.isPending ? 'Creating…' : 'Create account'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      <TemporaryPasswordDialog login={issuedLogin} onClose={() => setIssuedLogin(null)} />
    </>
  );
}
