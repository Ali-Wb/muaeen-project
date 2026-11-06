import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TopicNode } from '@muaeen/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Icon } from '../components/ui/Icon';
import { PriorityPicker } from './PriorityPicker';

/**
 * The course's topic tree (FR-59): chapters open and close, each topic shows
 * whether it has been studied (FR-75), and chapters count their studied topics.
 */
export function TopicTree({
  topics,
  selectedId,
  onSelect,
  workspaceId,
  readOnly = false,
}: {
  topics: TopicNode[];
  selectedId: string | null;
  onSelect(id: string): void;
  workspaceId: string;
  readOnly?: boolean;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  // FR-55: a topic's priority from the tree; the plan is then offered for regeneration.
  const changed = () => {
    void queryClient.invalidateQueries({ queryKey: ['study', workspaceId] });
    void queryClient.invalidateQueries({ queryKey: ['plan', workspaceId] });
  };
  const children = useMemo(() => {
    // Only topics with material are studied (G5, FR-19): a topic left without material, and a chapter with
    // nothing studied under it, are not shown.
    const kids = new Map<string | null, TopicNode[]>();
    for (const x of topics) kids.set(x.parentId, [...(kids.get(x.parentId) ?? []), x]);
    const visible = (n: TopicNode): boolean => n.hasContent || (kids.get(n.id) ?? []).some(visible);
    const shown = topics.filter(visible);
    const ids = new Set(shown.map((x) => x.id));
    const m = new Map<string | null, TopicNode[]>();
    for (const x of shown) {
      const parent = x.parentId && ids.has(x.parentId) ? x.parentId : null;
      m.set(parent, [...(m.get(parent) ?? []), x]);
    }
    return m;
  }, [topics]);
  const parentOf = useMemo(() => new Map(topics.map((x) => [x.id, x.parentId])), [topics]);
  const [closed, setClosed] = useState<Set<string>>(new Set());

  // The selected topic's chapters are always open.
  const openPath = new Set<string>();
  for (let p = selectedId ? parentOf.get(selectedId) : null; p; p = parentOf.get(p) ?? null) openPath.add(p);

  const leaves = (id: string): TopicNode[] => (children.get(id) ?? []).flatMap((c) => (children.has(c.id) ? leaves(c.id) : c.priority === 'excluded' ? [] : [c]));

  function render(list: TopicNode[], depth: number) {
    return (
      <ul className={depth ? 'tree-group' : 'tree'} role={depth ? 'group' : undefined}>
        {list.map((node) => {
          const kids = children.get(node.id);
          if (kids) {
            const open = openPath.has(node.id) || !closed.has(node.id);
            const all = leaves(node.id);
            const done = all.filter((l) => l.completed).length;
            return (
              <li key={node.id} className="tree-row">
                <button
                  type="button"
                  className="tree-chapter"
                  aria-expanded={open}
                  onClick={() =>
                    setClosed((s) => {
                      const n = new Set(s);
                      if (open) n.add(node.id);
                      else n.delete(node.id);
                      return n;
                    })
                  }
                >
                  <span className="tree-chevron" aria-hidden="true">
                    <Icon name="chevron" size={14} />
                  </span>
                  <span className="tree-label">
                    <bdi>{node.title}</bdi>
                  </span>
                  {all.length > 0 && (
                    <span className="tree-count" aria-label={t('tree.studiedOf', { done, total: all.length })}>
                      {done}/{all.length}
                    </span>
                  )}
                </button>
                {!readOnly && <PriorityPicker topic={node} disabled={false} onChanged={changed} compact />}
                {open && render(kids, depth + 1)}
              </li>
            );
          }
          const selected = node.id === selectedId;
          const excluded = node.priority === 'excluded';
          return (
            <li key={node.id} className="tree-row">
              <button
                type="button"
                className={`tree-topic${selected ? ' tree-topic-selected' : ''}${excluded ? ' tree-topic-excluded' : ''}`}
                aria-current={selected ? 'page' : undefined}
                onClick={() => onSelect(node.id)}
              >
                <span className={`tree-mark${node.completed ? ' tree-mark-done' : ''}`} aria-hidden="true">
                  {node.completed && <Icon name="check" size={10} />}
                </span>
                <span className="tree-label">
                  <bdi>{node.title}</bdi>
                </span>
                <span className="visually-hidden">
                  {node.completed ? t('tree.studied') : ''}
                  {excluded ? ` ${t('tree.excluded')}` : ''}
                </span>
                {excluded && (
                  <span className="tree-note" aria-hidden="true">
                    {t('tree.excludedShort')}
                  </span>
                )}
                {node.priority === 'high' && (
                  <span className="tree-note tree-note-priority">
                    <span aria-hidden="true">{t('tree.priorityShort')}</span>
                    <span className="visually-hidden">{t('tree.priority')}</span>
                  </span>
                )}
              </button>
              {!readOnly && <PriorityPicker topic={node} disabled={false} onChanged={changed} compact />}
            </li>
          );
        })}
      </ul>
    );
  }

  return render(children.get(null) ?? [], 0);
}
