import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { MessageSquare, Plus, Reply } from 'lucide-react';
import { clsx } from 'clsx';
import { useToast } from '../components/ToastProvider';
import { usePermissions } from '../hooks/usePermissions';
import { FormField, Input, Select, Textarea } from '../components/FormField';
import EmptyState from '../components/EmptyState';
import LoadingSpinner from '../components/LoadingSpinner';
import Modal from '../components/Modal';

interface Person { id: string; name: string; role: string }
interface Message {
  id: string;
  subject: string | null;
  content: string;
  isRead: boolean;
  createdAt: string;
  sender: Person | null;
  receiver: Person | null;
}

const EMPTY_FORM = { receiverId: '', classId: '', subject: '', content: '' };

export default function Messages() {
  const queryClient = useQueryClient();
  const { showSuccess, showError } = useToast();
  const { role } = usePermissions();
  // Families and drivers write to staff only, so "send to a class" is not offered to them.
  const isStaff = role !== 'PARENT' && role !== 'DRIVER';
  const [composeOpen, setComposeOpen] = useState(false);
  const [sendToClassMode, setSendToClassMode] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [box, setBox] = useState<'received' | 'sent'>('received');
  const [openId, setOpenId] = useState<string | null>(null);

  const { data: messages, isLoading, error } = useQuery<Message[]>({
    queryKey: ['messages', box],
    queryFn: () => api.get(`/messages?type=${box}`).then((res) => res.data),
    refetchInterval: 60_000,
    staleTime: 15_000,
  });

  const { data: recipients = [], isLoading: recipientsLoading } = useQuery<{ userId: string; label: string }[]>({
    queryKey: ['messages-recipients'],
    queryFn: () => api.get('/messages/recipients').then((res) => res.data),
    enabled: composeOpen,
  });

  const { data: recipientClasses = [], isLoading: classesLoading } = useQuery<{ id: string; name: string; section: string | null }[]>({
    queryKey: ['messages-recipient-classes'],
    queryFn: () => api.get('/messages/recipient-classes').then((res) => res.data),
    enabled: composeOpen && sendToClassMode,
  });

  const closeCompose = () => {
    setComposeOpen(false);
    setSendToClassMode(false);
    setForm(EMPTY_FORM);
  };

  const sendMutation = useMutation({
    mutationFn: (): Promise<{ data: { message?: string } }> => {
      const text = { subject: form.subject || undefined, content: form.content };
      return sendToClassMode
        ? api.post('/messages/send-to-class', { classId: form.classId, ...text })
        : api.post('/messages', { receiverId: form.receiverId, ...text });
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['messages'] });
      showSuccess((sendToClassMode && res.data.message) || 'Message sent');
      closeCompose();
    },
    onError: (err: any) => showError(err?.message || 'Failed to send message'),
  });

  const readMutation = useMutation({
    mutationFn: (id: string) => api.patch(`/messages/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['messages'] }),
  });

  const toggle = (message: Message) => {
    const opening = openId !== message.id;
    setOpenId(opening ? message.id : null);
    if (opening && box === 'received' && !message.isRead) readMutation.mutate(message.id);
  };

  const reply = (message: Message) => {
    setSendToClassMode(false);
    setForm({
      ...EMPTY_FORM,
      receiverId: message.sender?.id ?? '',
      subject: message.subject ? `Re: ${message.subject.replace(/^(re:\s*)+/i, '')}` : '',
    });
    setComposeOpen(true);
  };

  return (
    <div className="pb-20 md:pb-0">
      <div className="mb-6 sm:mb-8 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">Messages</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-2">
            {isStaff ? 'Communicate with colleagues and parents' : 'Communicate with the school'}
          </p>
        </div>
        <button onClick={() => setComposeOpen(true)} className="btn btn-primary flex items-center justify-center gap-2 w-full sm:w-auto">
          <Plus className="w-5 h-5" />
          New message
        </button>
      </div>

      <div className="flex gap-2 mb-4" role="group" aria-label="Mailbox">
        {([['received', 'Inbox'], ['sent', 'Sent']] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={box === value}
            onClick={() => { setBox(value); setOpenId(null); }}
            className={clsx('px-4 py-2 rounded-lg text-sm font-medium', box === value ? 'bg-primary-600 text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200')}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="card">
        {isLoading ? (
          <div className="flex justify-center py-12"><LoadingSpinner /></div>
        ) : error ? (
          <p role="alert" className="text-red-700 text-center py-12">{error.message}</p>
        ) : !messages?.length ? (
          <EmptyState
            icon={<MessageSquare className="w-16 h-16 text-gray-400" />}
            title={box === 'sent' ? 'No sent messages' : 'No messages'}
            description={box === 'sent' ? 'Messages you send appear here' : 'Messages sent to you appear here'}
          />
        ) : (
          <ul className="divide-y divide-gray-200">
            {messages.map((m) => {
              const other = box === 'sent' ? m.receiver : m.sender;
              const unread = box === 'received' && !m.isRead;
              const open = openId === m.id;
              return (
                <li key={m.id}>
                  <button type="button" onClick={() => toggle(m)} aria-expanded={open} className="w-full text-left py-4 hover:bg-gray-50">
                    <div className="flex items-start justify-between gap-3">
                      <p className={clsx('text-sm', unread ? 'font-bold text-gray-900' : 'text-gray-700')}>
                        {box === 'sent' ? 'To ' : ''}{other?.name ?? 'Former user'}
                      </p>
                      <span className="text-xs text-gray-500 whitespace-nowrap">
                        {new Date(m.createdAt).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </div>
                    <p className={clsx('mt-0.5', unread && 'font-semibold')}>
                      {m.subject || 'No subject'}
                      {unread && <span className="badge bg-blue-100 text-blue-800 ml-2">New</span>}
                    </p>
                    <p className={clsx('text-sm text-gray-600 mt-1 break-words', open ? 'whitespace-pre-wrap' : 'line-clamp-1')}>{m.content}</p>
                  </button>
                  {open && box === 'received' && m.sender && (
                    <button type="button" onClick={() => reply(m)} className="btn btn-secondary text-sm inline-flex items-center gap-2 mb-4">
                      <Reply className="w-4 h-4" />
                      Reply
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {composeOpen && (
        <Modal title="New message" onClose={closeCompose}>
          <form onSubmit={(e) => { e.preventDefault(); sendMutation.mutate(); }}>
            {isStaff && (
              <label className="flex items-center gap-2 mb-4 text-sm font-medium text-gray-700">
                <input
                  type="checkbox"
                  checked={sendToClassMode}
                  onChange={(e) => setSendToClassMode(e.target.checked)}
                  className="rounded border-gray-300 text-primary-600 focus:ring-primary-500"
                />
                Send to all parents of a class
              </label>
            )}
            {sendToClassMode ? (
              <FormField label="Class" required hint={!classesLoading && !recipientClasses.length ? 'No classes available for you to message.' : undefined}>
                <Select required value={form.classId} onChange={(e) => setForm({ ...form, classId: e.target.value })}>
                  <option value="">Select class</option>
                  {recipientClasses.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}{c.section ? ` - ${c.section}` : ''}</option>
                  ))}
                </Select>
              </FormField>
            ) : (
              <FormField label="To" required hint={!recipientsLoading && !recipients.length ? 'No recipients available.' : undefined}>
                <Select required value={form.receiverId} onChange={(e) => setForm({ ...form, receiverId: e.target.value })}>
                  <option value="">{recipientsLoading ? 'Loading…' : 'Select recipient'}</option>
                  {recipients.map((r) => <option key={r.userId} value={r.userId}>{r.label}</option>)}
                </Select>
              </FormField>
            )}
            <FormField label="Subject">
              <Input value={form.subject} onChange={(e) => setForm({ ...form, subject: e.target.value })} placeholder="Optional" />
            </FormField>
            <FormField label="Message" required>
              <Textarea required rows={5} maxLength={10000} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} />
            </FormField>
            <div className="flex justify-end gap-3">
              <button type="button" onClick={closeCompose} className="btn btn-secondary">Cancel</button>
              <button type="submit" disabled={sendMutation.isPending} className="btn btn-primary">
                {sendMutation.isPending ? 'Sending…' : 'Send'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
