import { useMemo, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { GLOSSARY_NOTE_MAX, GLOSSARY_TERM_MAX, normaliseArabic, type GlossaryEntry, type RichText, type TopicNode } from '@muaeen/shared';
import { useGlossary } from '../../components/text/GlossaryContext';
import { locationLabel } from '../../components/text/location';
import { RichTextView } from '../../components/text/RichTextView';
import { Button } from '../../components/ui/Button';
import { Dialog } from '../../components/ui/Dialog';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { TextField } from '../../components/ui/TextField';
import { useToast } from '../../components/ui/Toast';
import { ApiError, api } from '../../services/apiClient';

const plain = (r: RichText | null) => (r ?? []).map((b) => ('text' in b ? b.text : '')).join(' ');

/**
 * Glossary tab (FR-34, FR-35, FR-37): the course glossary, searchable (Arabic
 * search ignores tashkeel) and viewable by topic. Each entry gives the term,
 * its simplified-Arabic and English explanations and where it appears, with a
 * link to that place in the Source tab. Terms the student added are marked.
 */
export function GlossaryTab({ workspaceId, glossary, topics, topicId }: { workspaceId: string; glossary: GlossaryEntry[]; topics: TopicNode[]; topicId: string }) {
  const { t } = useTranslation();
  const g = useGlossary();
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<'topic' | 'course'>('topic');
  const [adding, setAdding] = useState(false);

  const titleOf = useMemo(() => new Map(topics.map((x) => [x.id, x.title])), [topics]);
  const order = useMemo(() => new Map(topics.map((x, i) => [x.id, i])), [topics]);
  const filtered = useMemo(() => {
    const q = query.trim();
    const qAr = normaliseArabic(q);
    const qEn = q.toLowerCase();
    return glossary.filter((e) => {
      if (scope === 'topic' && e.topicId !== topicId) return false;
      if (!q) return true;
      if (qAr && (normaliseArabic(e.term).includes(qAr) || normaliseArabic(plain(e.simplifiedAr)).includes(qAr))) return true;
      return !qAr && (e.term.toLowerCase().includes(qEn) || plain(e.english).toLowerCase().includes(qEn));
    });
  }, [glossary, query, scope, topicId]);

  // The whole course is shown topic by topic, in the order of the tree (FR-35).
  const groups = useMemo(() => {
    const m = new Map<string, GlossaryEntry[]>();
    for (const e of filtered) m.set(e.topicId ?? '', [...(m.get(e.topicId ?? '') ?? []), e]);
    return [...m.entries()].sort((a, b) => (order.get(a[0]) ?? 1e9) - (order.get(b[0]) ?? 1e9));
  }, [filtered, order]);

  return (
    <div className="glossary">
      <div className="glossary-tools">
        <div className="search-field">
          <Icon name="search" size={14} />
          <label className="visually-hidden" htmlFor="glossary-search">
            {t('glossary.search')}
          </label>
          <input id="glossary-search" type="search" value={query} placeholder={t('glossary.search')} onChange={(e) => setQuery(e.target.value)} dir="auto" />
        </div>
        <div className="segmented segmented-small" role="radiogroup" aria-label={t('glossary.scope')}>
          {(['topic', 'course'] as const).map((s) => (
            <label key={s} className="segment">
              <input type="radio" name="glossary-scope" checked={scope === s} onChange={() => setScope(s)} />
              <span>{t(`glossary.scope_${s}`)}</span>
            </label>
          ))}
        </div>
        <Button variant="secondary" icon={<Icon name="plus" size={14} />} onClick={() => setAdding(true)}>
          {t('glossary.add')}
        </Button>
      </div>
      <p className="glossary-count" aria-live="polite">
        {t('glossary.count', { count: filtered.length })}
      </p>

      {filtered.length === 0 ? (
        <p className="tab-empty">{query ? t('glossary.noMatch') : scope === 'topic' ? t('glossary.emptyTopic') : t('glossary.empty')}</p>
      ) : (
        groups.map(([tid, entries]) => (
          <section key={tid || 'none'} className="glossary-group" aria-label={scope === 'course' ? titleOf.get(tid) ?? t('glossary.noTopic') : undefined}>
            {scope === 'course' && (
              <h3 className="tab-section-title" dir="auto">
                {titleOf.get(tid) ?? t('glossary.noTopic')}
              </h3>
            )}
            <ul className="glossary-list">
              {entries.map((e) => (
                <li key={e.id} className="glossary-entry">
                  <div className="glossary-term-row">
                    <span className="glossary-term" lang="ar" dir="rtl">
                      {e.term}
                    </span>
                    {e.isManual && <span className="pill">{t('glossary.manual')}</span>}
                  </div>
                  <div className="glossary-sides">
                    <div className="glossary-side">{e.simplifiedAr ? <RichTextView blocks={e.simplifiedAr} compact plain /> : <span className="dash">—</span>}</div>
                    <div className="glossary-side">{e.english ? <RichTextView blocks={e.english} compact plain /> : <span className="dash">—</span>}</div>
                  </div>
                  {e.location && (
                    <p className="glossary-place">
                      {g?.openLocation ? (
                        <button type="button" className="link-button" onClick={() => g.openLocation!(e.location!, e.topicId)}>
                          <Icon name="text" size={12} />
                          <bdi>{locationLabel(e.location, t)}</bdi>
                        </button>
                      ) : (
                        <bdi>{locationLabel(e.location, t)}</bdi>
                      )}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
      <AddTermDialog open={adding} onClose={() => setAdding(false)} workspaceId={workspaceId} topicId={topicId} topicTitle={titleOf.get(topicId) ?? ''} />
    </div>
  );
}

/** FR-37, G8: the student adds a term, with optional own notes in simplified Arabic and English. */
function AddTermDialog({ open, onClose, workspaceId, topicId, topicTitle }: { open: boolean; onClose(): void; workspaceId: string; topicId: string; topicTitle: string }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [term, setTerm] = useState('');
  const [notesAr, setNotesAr] = useState('');
  const [notesEn, setNotesEn] = useState('');
  const [linkTopic, setLinkTopic] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const add = useMutation({
    mutationFn: () => api.addTerm(workspaceId, { term, topicId: linkTopic ? topicId : null, notesAr, notesEn }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['study', workspaceId] });
      toast.show(t('glossary.added'));
      setTerm('');
      setNotesAr('');
      setNotesEn('');
      onClose();
    },
    onError: (err) => setError(t(err instanceof ApiError && err.code === 'duplicate_term' ? 'glossary.duplicate' : err instanceof ApiError && err.code === 'network' ? 'errors.network' : 'errors.internal')),
  });
  function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!term.trim()) return setError(t('glossary.termRequired'));
    add.mutate();
  }
  return (
    <Dialog open={open} onClose={onClose} title={t('glossary.addTitle')}>
      <form className="form" onSubmit={submit} noValidate>
        <TextField label={t('glossary.term')} value={term} maxLength={GLOSSARY_TERM_MAX} onChange={(e) => setTerm(e.target.value)} dir="auto" autoFocus />
        <div className="field">
          <label htmlFor="term-notes-ar">
            {t('glossary.notesAr')} <span className="optional">{t('common.optional')}</span>
          </label>
          <textarea id="term-notes-ar" rows={2} dir="rtl" lang="ar" maxLength={GLOSSARY_NOTE_MAX} value={notesAr} onChange={(e) => setNotesAr(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="term-notes-en">
            {t('glossary.notesEn')} <span className="optional">{t('common.optional')}</span>
          </label>
          <textarea id="term-notes-en" rows={2} dir="ltr" lang="en" maxLength={GLOSSARY_NOTE_MAX} value={notesEn} onChange={(e) => setNotesEn(e.target.value)} />
        </div>
        <label className="check-row">
          <input type="checkbox" checked={linkTopic} onChange={(e) => setLinkTopic(e.target.checked)} />
          <span>
            {t('glossary.linkTopic')} <bdi>{topicTitle}</bdi>
          </span>
        </label>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="form-actions">
          <Button variant="secondary" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" variant="primary" loading={add.isPending}>
            {t('glossary.addSave')}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
