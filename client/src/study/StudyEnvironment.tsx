import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { MaterialLocation } from '@muaeen/shared';
import { useAuth } from '../auth/AuthProvider';
import { useLanguageSync, useProfile } from '../auth/useProfile';
import { AppShell } from '../components/AppShell';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { GlossaryProvider } from '../components/text/GlossaryContext';
import { Button } from '../components/ui/Button';
import { Dialog } from '../components/ui/Dialog';
import { Icon } from '../components/ui/Icon';
import { Notice } from '../components/ui/Notice';
import { Wordmark } from '../components/Wordmark';
import { NotFoundPage } from '../pages/NotFoundPage';
import { ApiError, api } from '../services/apiClient';
import { CourseSetup } from './CourseSetup';
import { SelectionExplain } from './SelectionExplain';
import { StatusBar } from './StatusBar';
import { TopicTree } from './TopicTree';
import { TopicView, TABS, type Tab } from './TopicView';
import type { ExplainRequestState } from './tabs/PassageExplanations';
import { TutorPanel } from './TutorPanel';
import { LiveRecorder } from './LiveRecorder';
import { TranscriptView } from './TranscriptView';
import { PlanView } from './PlanView';
import '../styles/study.css';

type Region = 'tree' | 'main' | 'tutor';
const LAST_TOPIC = (id: string) => `muaeen.lastTopic.${id}`;

/**
 * The study environment (Arch §4.2, Requirements §1.3): an editor-like screen
 * with the topic tree on one side, the topic's content in tabs in the middle
 * and the tutor on the other side, over a status bar. On a phone the three
 * become one region at a time with a bar to move between them (NFR-21).
 * A course that has not been built yet opens on its setup (NFR-23).
 */
export function StudyEnvironment() {
  const { id = '', topicId, recordingId } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  useLanguageSync();
  const setup = location.pathname.endsWith('/setup');
  const recording = location.pathname.endsWith('/record');
  const planPage = location.pathname.endsWith('/plan');
  // Pages of the course that are not a topic: the recorder, a transcript (FR-20..FR-26) and the plan (Arch §4.2).
  const side = recording || planPage || !!recordingId;
  const [region, setRegion] = useState<Region>('main');
  const [explainRequest, setExplainRequest] = useState<ExplainRequestState | null>(null);

  const ws = useQuery({ queryKey: ['workspace', id], queryFn: () => api.workspace(id), retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 1 });
  const env = useQuery({
    queryKey: ['study', id],
    queryFn: () => api.study(id),
    enabled: ws.isSuccess,
    // While the course is being built, new topics appear as soon as they are stored.
    refetchInterval: ws.data?.status === 'processing' ? 5000 : false,
  });
  const topic = useQuery({ queryKey: ['topic', topicId], queryFn: () => api.topic(topicId!), enabled: !!topicId, retry: (n, err) => !(err instanceof ApiError && err.status === 404) && n < 1 });

  const topics = useMemo(() => env.data?.topics ?? [], [env.data]);
  const built = topics.length > 0;

  // Open the topic the student had open last, or the first one, when the course opens.
  useEffect(() => {
    if (setup || side || topicId || !env.data || !built) return;
    let last: string | null = null;
    try {
      last = localStorage.getItem(LAST_TOPIC(id));
    } catch {
      last = null;
    }
    const target = topics.find((x) => x.id === last && x.hasContent) ?? topics.find((x) => x.hasContent) ?? topics[0]!;
    void navigate(`/workspaces/${id}/topics/${target.id}`, { replace: true });
  }, [setup, side, topicId, env.data, built, topics, id, navigate]);

  useEffect(() => {
    if (!topicId) return;
    try {
      localStorage.setItem(LAST_TOPIC(id), topicId);
    } catch {
      // Remembering the last topic is a convenience only.
    }
  }, [id, topicId]);

  const tab: Tab = (TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as Tab) : 'source';
  const focus = params.get('at');

  const selectTopic = useCallback(
    (tid: string) => {
      void navigate(`/workspaces/${id}/topics/${tid}${tab !== 'source' ? `?tab=${tab}` : ''}`);
      setRegion('main');
    },
    [id, navigate, tab],
  );
  const openLocation = useCallback(
    (loc: MaterialLocation, tid: string | null) => {
      // A place in a recording plays the audio from that time (FR-24).
      if (loc.kind === 'time' && loc.recordingId) {
        void navigate(`/workspaces/${id}/recordings/${loc.recordingId}?t=${loc.value}`);
        setRegion('main');
        return;
      }
      const target = tid ?? topicId;
      if (!target) return;
      void navigate(`/workspaces/${id}/topics/${target}?tab=source&at=${loc.documentId ?? loc.recordingId}:${loc.kind}:${loc.value}`);
      setRegion('main');
    },
    [id, topicId, navigate],
  );
  const fileNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of topic.data?.sources ?? []) m.set(s.documentId ?? s.recordingId ?? '', s.fileName);
    for (const g of env.data?.glossary ?? []) if (g.location?.fileName) m.set(g.location.documentId ?? g.location.recordingId ?? '', g.location.fileName);
    return m;
  }, [topic.data, env.data]);
  // FR-28: a selected passage is explained in the Explanation tab, beside the original (FR-31).
  const explain = useCallback(
    (p: string, chunkId: string | null) => {
      // In a transcript the explanation opens over it; its topic is found from its chunk on the server.
      if (recordingId) return setExplainRequest({ key: Date.now(), passage: p, chunkId, topicId: null });
      if (!topicId) return;
      setExplainRequest({ key: Date.now(), passage: p, chunkId, topicId });
      setParams({ tab: 'explanation' });
      setRegion('main');
    },
    [topicId, recordingId, setParams],
  );

  if (ws.isError && ws.error instanceof ApiError && ws.error.status === 404) {
    return (
      <AppShell>
        <NotFoundPage />
      </AppShell>
    );
  }

  const w = ws.data;
  const loading = ws.isPending || (ws.isSuccess && env.isPending);
  let main;
  if (ws.isError || env.isError) main = <Notice tone="error">{t('errors.internal')}</Notice>;
  else if (loading || !w) main = <ContentSkeleton />;
  else if (recording) main = <LiveRecorder workspaceId={id} />;
  else if (planPage) main = <PlanView workspace={w} topics={topics} progress={built ? (env.data?.progress ?? null) : null} />;
  else if (recordingId)
    main = (
      <TranscriptView
        workspaceId={id}
        recordingId={recordingId}
        startAt={params.get('t') !== null && Number.isFinite(Number(params.get('t'))) ? Number(params.get('t')) : null}
        explainRequest={explainRequest?.topicId === null ? explainRequest : null}
        onCloseExplain={() => setExplainRequest(null)}
      />
    );
  else if (setup || !built) main = <CourseSetup workspace={w} firstRun={!built} />;
  else if (topic.isError) main = <Notice tone="error">{t(topic.error instanceof ApiError && topic.error.status === 404 ? 'study.topicMissing' : 'errors.internal')}</Notice>;
  else if (!topic.data) main = <ContentSkeleton />;
  else main = <TopicView workspaceId={id} topic={topic.data} topics={topics} glossary={env.data!.glossary} tab={tab} focus={focus} explainRequest={explainRequest} onTab={(k) => setParams(k === 'source' ? {} : { tab: k })} />;

  return (
    <GlossaryProvider glossary={env.data?.glossary ?? []} openLocation={openLocation} fileNames={fileNames}>
      <div className="study" data-region={region}>
        <header className="study-bar">
          <Wordmark />
          <nav className="study-crumbs" aria-label={t('study.breadcrumb')}>
            <Link to="/" className="crumb">
              {t('nav.courses')}
            </Link>
            <Icon name="chevron" size={12} />
            <h1 className="study-course" title={w?.courseTitle}>
              <Link to={`/workspaces/${id}`} className="crumb-current">
                {w?.courseTitle ?? ' '}
              </Link>
            </h1>
          </nav>
          <div className="study-actions">
            {!w?.archived && (
              <Link to={`/workspaces/${id}/record`} className="button button-ghost study-record-link" aria-current={recording ? 'page' : undefined}>
                <Icon name="mic" size={14} />
                <span>{t('record.short')}</span>
              </Link>
            )}
            {built && (
              <Link to={`/workspaces/${id}/plan`} className="button button-ghost study-plan-link" aria-current={planPage ? 'page' : undefined}>
                <Icon name="calendar" size={14} />
                <span>{t('planView.short')}</span>
              </Link>
            )}
            {built && (
              <Link to={setup || side ? `/workspaces/${id}` : `/workspaces/${id}/setup`} className="button button-ghost study-setup-link" aria-current={setup ? 'page' : undefined}>
                <Icon name={setup || side ? 'back' : 'sliders'} size={14} />
                <span>{setup || side ? t('study.backToStudy') : t('study.setup')}</span>
              </Link>
            )}
            <span className="study-lang">
              <LanguageSwitch />
            </span>
            <StudyMenu />
          </div>
        </header>

        <div className="study-body">
          <nav className="study-tree" aria-label={t('study.topics')}>
            <div className="pane-head">
              <h2 className="pane-title">{t('study.topics')}</h2>
              {built && <span className="pane-count num">{topics.filter((x) => x.hasContent && x.priority !== 'excluded').length}</span>}
            </div>
            <div className="pane-scroll">
              {loading ? (
                <TreeSkeleton />
              ) : built ? (
                <TopicTree topics={topics} selectedId={setup || side ? null : (topicId ?? null)} onSelect={selectTopic} workspaceId={id} readOnly={!!w?.archived} />
              ) : (
                <p className="pane-empty">{w?.status === 'processing' ? t('study.treeBuilding') : t('study.treeEmpty')}</p>
              )}
            </div>
          </nav>

          <main className="study-main" id="main">
            <div className="study-main-inner">{main}</div>
          </main>

          <aside className="study-tutor" aria-label={t('tutor.title')}>
            <TutorPanel workspaceId={id} topic={!setup && !side && topic.data ? { id: topic.data.id, title: topic.data.title } : null} onOpenLocation={openLocation} />
          </aside>
        </div>

        <StatusBar progress={built ? (env.data?.progress ?? null) : null} planHref={built ? `/workspaces/${id}/plan` : null} />

        <nav className="study-switch" aria-label={t('study.regions')}>
          {(['tree', 'main', 'tutor'] as const).map((r) => (
            <button key={r} type="button" className="study-switch-item" aria-pressed={region === r} onClick={() => setRegion(r)}>
              <Icon name={r === 'tree' ? 'list' : r === 'main' ? 'text' : 'chat'} size={18} />
              <span>{t(`study.region.${r}`)}</span>
            </button>
          ))}
        </nav>
        <SelectionExplain onExplain={explain} />
      </div>
    </GlossaryProvider>
  );
}

/** The menu: courses, about, language and the account (one sheet on every width). */
function StudyMenu() {
  const { t } = useTranslation();
  const { signOut } = useAuth();
  const profile = useProfile();
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="icon-button" aria-label={t('nav.openMenu')} aria-expanded={open} onClick={() => setOpen(true)}>
        <Icon name="menu" size={18} />
      </button>
      <Dialog open={open} onClose={() => setOpen(false)} title={t('nav.menu')} variant="sheet">
        <nav aria-label={t('nav.label')}>
          <ul className="nav-list">
            <li>
              <Link to="/" className="nav-item" onClick={() => setOpen(false)}>
                <Icon name="book" />
                <span>{t('nav.courses')}</span>
              </Link>
            </li>
            <li>
              <Link to="/about" className="nav-item" onClick={() => setOpen(false)}>
                <Icon name="info" />
                <span>{t('nav.about')}</span>
              </Link>
            </li>
            <li>
              <Link to="/account" className="nav-item" onClick={() => setOpen(false)}>
                <Icon name="user" />
                <span>{t('nav.account')}</span>
              </Link>
            </li>
          </ul>
        </nav>
        <div className="account">
          <p className="account-email" dir="ltr">
            {profile.data?.email ?? ' '}
          </p>
          <LanguageSwitch block />
          <Button variant="ghost" block icon={<Icon name="logout" />} onClick={() => void signOut()}>
            {t('account.signOut')}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

/** Loading (house rule): the final layout with grey bars where the text will be. */
function ContentSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="skeleton" aria-busy="true" aria-label={t('common.loading')}>
      <span className="skeleton-bar" style={{ inlineSize: '28%', blockSize: 12 }} />
      <span className="skeleton-bar" style={{ inlineSize: '56%', blockSize: 28 }} />
      <span className="skeleton-bar" style={{ inlineSize: '100%', blockSize: 1, marginBlock: 16 }} />
      {[92, 100, 86, 97, 64].map((w, i) => (
        <span key={i} className="skeleton-bar" style={{ inlineSize: `${w}%`, blockSize: 18 }} />
      ))}
    </div>
  );
}

function TreeSkeleton() {
  return (
    <div className="skeleton" aria-hidden="true">
      {[70, 84, 60, 78, 66, 88].map((w, i) => (
        <span key={i} className="skeleton-bar" style={{ inlineSize: `${w}%`, blockSize: 14 }} />
      ))}
    </div>
  );
}
