import { useState } from 'react';
import { Copy } from 'lucide-react';
import { useToast } from './ToastProvider';

export interface IssuedLogin {
  loginEmail: string;
  temporaryPassword: string;
}

/** Shows a one-time password. The server only ever returns it once, so closing this loses it. */
export default function TemporaryPasswordDialog({
  login,
  onClose,
}: {
  login: IssuedLogin | null;
  onClose: () => void;
}) {
  const { showError } = useToast();
  const [copied, setCopied] = useState(false);
  if (!login) return null;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(login.temporaryPassword);
      setCopied(true);
    } catch {
      showError('Could not copy — please select and copy the password manually.');
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/50">
      <div role="dialog" aria-modal="true" aria-labelledby="temp-password-title" className="bg-white rounded-lg shadow-xl max-w-md w-full p-6">
        <h2 id="temp-password-title" className="text-lg font-semibold mb-1">Temporary password</h2>
        <p className="text-sm text-gray-600 mb-4">
          Sign-in email: <span className="font-medium break-all">{login.loginEmail}</span>. This password is
          shown only once. Copy it now and hand it over securely; a new one must be chosen at first sign-in.
        </p>
        <div className="flex items-center gap-2 mb-4">
          <code className="flex-1 px-3 py-2.5 bg-gray-100 rounded-lg font-mono text-base tracking-wide break-all">
            {login.temporaryPassword}
          </code>
          <button type="button" onClick={copy} className="btn btn-secondary shrink-0 inline-flex items-center gap-1 text-sm">
            <Copy className="w-4 h-4" />
            {copied ? 'Copied' : 'Copy'}
          </button>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              setCopied(false);
              onClose();
            }}
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
