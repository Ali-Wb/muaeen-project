import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { TopicNode, TopicPriority } from '@muaeen/shared';
import { Icon } from '../components/ui/Icon';
import { useToast } from '../components/ui/Toast';
import { api } from '../services/apiClient';

/** A topic's priority (FR-55): chips in the plan, a compact select in the topic tree. */
export function PriorityPicker({ topic, disabled, onChanged, compact = false }: { topic: TopicNode; disabled: boolean; onChanged(): void; compact?: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const set = useMutation({
    mutationFn: (priority: TopicPriority) => api.setTopicPriority(topic.id, priority),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['topic', topic.id] });
      onChanged();
    },
    onError: () => toast.show(t('errors.internal'), 'error'),
  });
  const value = set.isPending && set.variables ? set.variables : topic.priority;
  if (compact) {
    return (
      <label className="tree-priority" title={t('planView.priorityOf', { title: topic.title })}>
        <span className="visually-hidden">{t('planView.priorityOf', { title: topic.title })}</span>
        <Icon name="sliders" size={12} />
        <select value={value} disabled={disabled || set.isPending} onChange={(e) => set.mutate(e.target.value as TopicPriority)} onClick={(e) => e.stopPropagation()}>
          {(['high', 'normal', 'excluded'] as const).map((v) => (
            <option key={v} value={v}>
              {t(`planView.priority.${v}`)}
            </option>
          ))}
        </select>
      </label>
    );
  }
  return (
    <div className="priority-picker" role="radiogroup" aria-label={t('planView.priorityOf', { title: topic.title })}>
      {(['high', 'normal', 'excluded'] as const).map((v) => (
        <button key={v} type="button" role="radio" aria-checked={value === v} className="chip" disabled={disabled || set.isPending} onClick={() => value !== v && set.mutate(v)}>
          {t(`planView.priority.${v}`)}
        </button>
      ))}
    </div>
  );
}
