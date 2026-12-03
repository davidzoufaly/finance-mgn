import type { ReactNode } from 'react';

interface PageHeaderProps {
  title: string;
  kicker?: string;
  actions?: ReactNode;
}

export function PageHeader({ title, kicker, actions }: PageHeaderProps) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        {kicker && <p className="mb-1 text-xs font-medium text-muted-foreground">{kicker}</p>}
        <h1 className="text-3xl font-bold tracking-tight">{title}</h1>
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}
