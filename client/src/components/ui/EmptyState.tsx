import type { ReactNode } from 'react';

/** An empty block keeps its frame and says, in one sentence, what will appear and how. */
export function EmptyState({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <h2>{title}</h2>
      <p>{children}</p>
      {action}
    </div>
  );
}
