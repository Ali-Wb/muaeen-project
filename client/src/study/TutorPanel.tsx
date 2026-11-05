import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/Button';

/**
 * The tutor's place in the study environment (Arch §4.2). The tutor itself
 * (FR-66..FR-71) and the explanation of a selected passage (FR-28) come in the
 * next phase; until then this panel says what it will do and keeps the passage
 * the student selected.
 */
export function TutorPanel({ passage, onClearPassage }: { passage: string | null; onClearPassage(): void }) {
  const { t } = useTranslation();
  return (
    <section className="tutor" aria-labelledby="tutor-title">
      <header className="tutor-head">
        <h2 id="tutor-title" className="pane-title">
          {t('tutor.title')}
        </h2>
        <span className="pill">{t('tutor.soon')}</span>
      </header>
      <div className="tutor-body">
        <p>{t('tutor.what')}</p>
        <ul className="tutor-rules">
          <li>{t('tutor.ruleMaterial')}</li>
          <li>{t('tutor.ruleCite')}</li>
          <li>{t('tutor.ruleRulings')}</li>
        </ul>
        {passage && (
          <figure className="tutor-passage">
            <figcaption className="tutor-passage-label">{t('tutor.selected')}</figcaption>
            <blockquote lang="ar" dir="rtl" className="arabic-text">
              {passage}
            </blockquote>
            <p className="field-hint">{t('tutor.selectedNote')}</p>
            <Button variant="ghost" onClick={onClearPassage}>
              {t('tutor.clear')}
            </Button>
          </figure>
        )}
      </div>
      <div className="tutor-composer">
        <label className="visually-hidden" htmlFor="tutor-input">
          {t('tutor.ask')}
        </label>
        <textarea id="tutor-input" rows={2} disabled placeholder={t('tutor.ask')} aria-describedby="tutor-unavailable" />
        <p id="tutor-unavailable" className="field-hint">
          {t('tutor.unavailable')}
        </p>
      </div>
    </section>
  );
}
