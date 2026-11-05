import { useTranslation } from 'react-i18next';
import type { TopicDetail, TopicResource } from '@muaeen/shared';
import { Icon } from '../../components/ui/Icon';

const videoId = (url: string) => /[?&]v=([\w-]{6,})/u.exec(url)?.[1] ?? /youtu\.be\/([\w-]{6,})/u.exec(url)?.[1] ?? null;
const siteOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./u, '');
  } catch {
    return url;
  }
};

/**
 * Resources tab (FR-64, FR-65): videos and written references for the topic,
 * most relevant first, each labelled with its language. Stored when the
 * course was built; nothing is searched when the tab opens.
 */
export function ResourcesTab({ topic }: { topic: TopicDetail }) {
  const { t } = useTranslation();
  const videos = topic.resources.filter((r) => r.kind === 'video');
  const articles = topic.resources.filter((r) => r.kind === 'article');
  if (!topic.resources.length) return <p className="tab-empty">{t('resources.empty')}</p>;
  return (
    <div className="resources">
      {videos.length > 0 && (
        <section aria-labelledby="videos-title">
          <h3 id="videos-title" className="tab-section-title">
            {t('resources.videos')} <span className="count num">{videos.length}</span>
          </h3>
          <ul className="resource-list">
            {videos.map((r) => (
              <Resource key={r.id} r={r} />
            ))}
          </ul>
        </section>
      )}
      {articles.length > 0 && (
        <section aria-labelledby="articles-title">
          <h3 id="articles-title" className="tab-section-title">
            {t('resources.articles')} <span className="count num">{articles.length}</span>
          </h3>
          <ul className="resource-list">
            {articles.map((r) => (
              <Resource key={r.id} r={r} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Resource({ r }: { r: TopicResource }) {
  const { t } = useTranslation();
  const id = r.kind === 'video' ? videoId(r.url) : null;
  return (
    <li>
      <a className={`resource resource-${r.kind}`} href={r.url} target="_blank" rel="noopener noreferrer">
        {r.kind === 'video' && (
          <span className="resource-thumb" aria-hidden="true">
            {id ? (
              <img
                src={`https://i.ytimg.com/vi/${id}/mqdefault.jpg`}
                alt=""
                loading="lazy"
                width={160}
                height={90}
                onError={(e) => {
                  // No thumbnail (removed or private video): the plain tile with the play mark stays.
                  e.currentTarget.style.display = 'none';
                }}
              />
            ) : null}
            <span className="resource-play">
              <Icon name="play" size={14} />
            </span>
          </span>
        )}
        <span className="resource-text">
          <span className="resource-title" dir="auto">
            {r.title}
          </span>
          <span className="resource-meta">
            <span className="pill" lang={r.language}>
              {t(`resources.lang.${r.language}`)}
            </span>
            <span>{r.kind === 'video' ? 'YouTube' : siteOf(r.url)}</span>
            <Icon name="external" size={12} />
            <span className="visually-hidden">{t('resources.opensNew')}</span>
          </span>
        </span>
      </a>
    </li>
  );
}
