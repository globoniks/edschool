export const className = (c?: { name: string; section: string | null } | null): string =>
  c ? [c.name, c.section].filter(Boolean).join(' - ') : 'No class';
