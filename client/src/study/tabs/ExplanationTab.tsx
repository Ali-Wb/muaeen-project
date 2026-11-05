import { useTranslation } from 'react-i18next';
import type { TopicDetail } from '@muaeen/shared';
import { RichTextView } from '../../components/text/RichTextView';
import { PassageExplanations, type ExplainRequestState } from './PassageExplanations';

/**
 * Explanation tab (FR-29, FR-27 layout): the topic's summary in simplified
 * Arabic and in English side by side, then its key concepts with both
 * explanations. Generated text only through the RichText renderer.
 */
export function ExplanationTab({ topic, request }: { topic: TopicDetail; request: ExplainRequestState | null }) {
  const { t } = useTranslation();
  const passages = <PassageExplanations workspaceId={topic.workspaceId} topicId={topic.id} request={request} />;
  if (!topic.summaryAr && !topic.summaryEn) {
    return (
      <div className="explanation">
        {passages}
        <p className="tab-empty">{t('explanation.empty')}</p>
      </div>
    );
  }
  return (
    <div className="explanation">
      {passages}
      <section aria-labelledby="summary-title">
        <h3 id="summary-title" className="tab-section-title">
          {t('explanation.summary')}
        </h3>
        <div className="side-by-side">
          <div className="side" lang="ar" dir="rtl">
            <p className="side-label">{t('explanation.simplifiedAr')}</p>
            {topic.summaryAr ? <RichTextView blocks={topic.summaryAr} /> : <p className="tab-empty">—</p>}
          </div>
          <div className="side" lang="en" dir="ltr">
            <p className="side-label">{t('explanation.english')}</p>
            {topic.summaryEn ? <RichTextView blocks={topic.summaryEn} /> : <p className="tab-empty">—</p>}
          </div>
        </div>
      </section>
      {topic.keyConcepts.length > 0 && (
        <section aria-labelledby="concepts-title">
          <h3 id="concepts-title" className="tab-section-title">
            {t('explanation.keyConcepts')}
          </h3>
          <dl className="concepts">
            {topic.keyConcepts.map((k, i) => (
              <div key={i} className="concept">
                <dt className="concept-term">
                  <bdi lang="ar">{k.term}</bdi>
                </dt>
                <dd className="concept-side">
                  <RichTextView blocks={k.simplifiedAr} compact />
                </dd>
                <dd className="concept-side">
                  <RichTextView blocks={k.en} compact />
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}
