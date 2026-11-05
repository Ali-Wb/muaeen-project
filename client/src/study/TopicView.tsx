import { useRef, type KeyboardEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { GlossaryEntry, StudyEnvironment, TopicDetail, TopicNode } from '@muaeen/shared';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { useToast } from '../components/ui/Toast';
import { api } from '../services/apiClient';
import { ExplanationTab } from './tabs/ExplanationTab';
import type { ExplainRequestState } from './tabs/PassageExplanations';
import { GlossaryTab } from './tabs/GlossaryTab';
import { PracticeTab } from './tabs/PracticeTab';
import { ResourcesTab } from './tabs/ResourcesTab';
import { SourceTab } from './tabs/SourceTab';

export const TABS = ['source', 'explanation', 'resources', 'practice', 'glossary'] as const;
export type Tab = (typeof TABS)[number];

/**
 * One topic in the content panel (Arch §4.2): its title and place in the
 * tree, the studied mark (FR-74), and the tabs Source, Explanation,
 * Resources, Practice and Glossary.
 */
export function TopicView({
  workspaceId,
  topic,
  topics,
  glossary,
  tab,
  focus,
  explainRequest,
  onTab,
}: {
  workspaceId: string;
  topic: TopicDetail;
  topics: TopicNode[];
  glossary: GlossaryEntry[];
  tab: Tab;
  focus: string | null;
  explainRequest: ExplainRequestState | null;
  onTab(tab: Tab): void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const chapter = topics.find((x) => x.id === topic.parentId);
  const minutes = topic.estimatedMinutes;
  const files = topic.sources.length;

  const mark = useMutation({
    mutationFn: (completed: boolean) => api.setTopicCompleted(topic.id, completed),
    onSuccess: ({ completed }) => {
      queryClient.setQueryData<TopicDetail>(['topic', topic.id], (old) => (old ? { ...old, completed } : old));
      queryClient.setQueryData<StudyEnvironment>(['study', workspaceId], (old) =>
        old
          ? {
              ...old,
              topics: old.topics.map((x) => (x.id === topic.id ? { ...x, completed } : x)),
              progress: { ...old.progress, completedTopics: old.progress.completedTopics + (completed ? 1 : -1) },
            }
          : old,
      );
      void queryClient.invalidateQueries({ queryKey: ['study', workspaceId] });
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
    },
    onError: () => toast.show(t('errors.internal'), 'error'),
  });

  const counts: Partial<Record<Tab, number>> = {
    resources: topic.resources.length,
    glossary: glossary.filter((g) => g.topicId === topic.id).length,
  };

  // Arrow keys move between tabs (WAI-ARIA tabs pattern).
  function onKey(e: KeyboardEvent, i: number) {
    const rtl = document.documentElement.dir === 'rtl';
    const step = e.key === 'ArrowRight' ? (rtl ? -1 : 1) : e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : 0;
    if (!step) return;
    e.preventDefault();
    const next = (i + step + TABS.length) % TABS.length;
    onTab(TABS[next]!);
    tabRefs.current[next]?.focus();
  }

  return (
    <article className="topic" aria-labelledby="topic-title">
      <header className="topic-head">
        <div className="topic-heading">
          {chapter && (
            <p className="topic-chapter">
              <bdi>{chapter.title}</bdi>
            </p>
          )}
          <h2 id="topic-title" className="topic-title">
            <bdi>{topic.title}</bdi>
          </h2>
          <p className="topic-meta">
            {minutes ? <span className="num">{t('topic.minutes', { count: minutes })}</span> : null}
            {files ? <span>{t('topic.files', { count: files })}</span> : null}
            {topic.priority === 'high' && <span>{t('topic.priority')}</span>}
            {topic.priority === 'excluded' && <span>{t('topic.excluded')}</span>}
          </p>
        </div>
        <Button
          variant={topic.completed ? 'secondary' : 'primary'}
          className="topic-done"
          icon={<Icon name="check" size={14} />}
          aria-pressed={topic.completed}
          loading={mark.isPending}
          onClick={() => mark.mutate(!topic.completed)}
        >
          {topic.completed ? t('topic.studied') : t('topic.markStudied')}
        </Button>
      </header>

      <div className="tabs" role="tablist" aria-label={t('topic.tabs')}>
        {TABS.map((key, i) => (
          <button
            key={key}
            ref={(el) => {
              tabRefs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`tab-${key}`}
            aria-selected={tab === key}
            aria-controls={`panel-${key}`}
            tabIndex={tab === key ? 0 : -1}
            className="tab"
            onClick={() => onTab(key)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {t(`topic.tab.${key}`)}
            {counts[key] !== undefined && <span className="tab-count num">{counts[key]}</span>}
          </button>
        ))}
      </div>

      <div className="tab-panel" role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`}>
        {tab === 'source' && <SourceTab topic={topic} focus={focus} />}
        {tab === 'explanation' && <ExplanationTab topic={topic} request={explainRequest} />}
        {tab === 'resources' && <ResourcesTab topic={topic} />}
        {tab === 'practice' && <PracticeTab topic={topic} />}
        {tab === 'glossary' && <GlossaryTab workspaceId={workspaceId} glossary={glossary} topics={topics} topicId={topic.id} />}
      </div>
    </article>
  );
}
