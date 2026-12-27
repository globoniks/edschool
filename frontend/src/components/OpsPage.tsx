import { ReactNode } from 'react';
import { clsx } from 'clsx';
import EmptyState from './EmptyState';
import LoadingSpinner from './LoadingSpinner';

/** Title, one line of explanation and the page's main action. */
export function PageHeader({ title, subtitle, action }: { title: string; subtitle: string; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-gray-900">{title}</h1>
        <p className="text-sm sm:text-base text-gray-600 mt-2">{subtitle}</p>
      </div>
      {action}
    </div>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2 mb-4">
      {tabs.map((tab) => (
        <button
          key={tab.value}
          type="button"
          aria-pressed={value === tab.value}
          onClick={() => onChange(tab.value)}
          className={clsx(
            'px-3 py-2 rounded-lg text-sm font-medium border transition-colors',
            value === tab.value
              ? 'bg-brand-900 text-white border-brand-900'
              : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
          )}
        >
          {tab.label}
          {tab.count !== undefined && <span className="ml-2 opacity-70">{tab.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Loading, failure and nothing-here, before the list itself. */
export function ListState({
  query,
  isEmpty,
  empty,
  children,
}: {
  query: { isLoading: boolean; isError: boolean; error: Error | null };
  isEmpty: boolean;
  empty: { title: string; description?: string };
  children: ReactNode;
}) {
  if (query.isLoading) {
    return <div className="flex justify-center py-12"><LoadingSpinner /></div>;
  }
  if (query.isError) {
    return <EmptyState variant="error" size="sm" title="Could not load this list" description={query.error?.message} />;
  }
  if (isEmpty) return <EmptyState variant="no-data" size="sm" {...empty} />;
  return <>{children}</>;
}

export function FormActions({ busy, label, onCancel, disabled }: { busy: boolean; label: string; onCancel: () => void; disabled?: boolean }) {
  return (
    <div className="flex gap-2 justify-end pt-2">
      <button type="button" onClick={onCancel} className="btn btn-secondary">Cancel</button>
      <button type="submit" disabled={busy || disabled} className="btn btn-primary">{busy ? 'Saving...' : label}</button>
    </div>
  );
}
