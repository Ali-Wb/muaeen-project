import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useTranslation } from 'react-i18next';
import { LanguageSwitch } from '../components/LanguageSwitch';
import { Wordmark } from '../components/Wordmark';
import '../styles/landing.css';

/**
 * The public page a signed-out visitor sees at "/": what Mu'een is for (Requirements §1.2,
 * the four difficulties), the sacred-text safeguards (FR-45–FR-50, NFR-36) and the way in
 * (sign-up and sign-in, FR-1). Every string comes from the localisation files (FR-7, NFR-19).
 */
export function LandingPage() {
  const { t } = useTranslation();
  const root = useReveal();

  useEffect(() => {
    const previous = document.title;
    document.title = t('landing.title');
    return () => {
      document.title = previous;
    };
  }, [t]);

  return (
    <div className="landing" ref={root}>
      <header className="l-bar">
        <Wordmark />
        <nav className="l-links" aria-label={t('landing.nav.label')}>
          <a href="#how">{t('landing.nav.how')}</a>
          <a href="#trust">{t('landing.nav.safeguards')}</a>
          <Link to="/sign-in">{t('landing.nav.signIn')}</Link>
        </nav>
        <div className="l-bar-end">
          <LanguageSwitch />
          <Link to="/sign-up" className="l-button l-button-solid l-bar-start">
            {t('landing.nav.start')}
          </Link>
        </div>
      </header>

      <main>
        <section className="l-hero" aria-labelledby="l-hero-title">
          <h1 id="l-hero-title" className="l-hero-title" aria-label={t('landing.hero.title')}>
            <span className="l-hero-line" aria-hidden="true">
              {t('landing.hero.lineOneA')}{' '}
              <span className="l-slot" data-reveal="shutter">
                <img src="/landing/slot.jpg" width={1140} height={480} alt="" />
              </span>{' '}
              {t('landing.hero.lineOneB')}
            </span>{' '}
            <span className="l-hero-line" aria-hidden="true">
              {t('landing.hero.lineTwo')}
            </span>
          </h1>
          <div className="l-hero-foot">
            <p className="l-hero-text" data-reveal>
              {t('landing.hero.text')}
            </p>
            <div className="l-hero-actions" data-reveal>
              <Link to="/sign-up" className="l-button l-button-solid">
                {t('landing.hero.start')}
              </Link>
              <Link to="/sign-in" className="l-textlink">
                {t('landing.hero.signIn')}
              </Link>
            </div>
          </div>
        </section>

        <figure className="l-band" data-reveal>
          <img src="/landing/bukhari-pages.jpg" width={1920} height={1352} alt={t('landing.band.alt')} loading="lazy" />
          <figcaption>{t('landing.band.caption')}</figcaption>
        </figure>

        <section className="l-features" aria-labelledby="l-features-title">
          <h2 id="l-features-title" className="l-features-title" data-reveal>
            {t('landing.features.title')}
          </h2>

          <article className="l-row" data-reveal>
            <div className="l-row-text">
              <h3>{t('landing.features.reading.title')}</h3>
              <p>{t('landing.features.reading.text')}</p>
            </div>
            <div className="l-row-media l-row-media-wide">
              <PassageDemo />
            </div>
          </article>

          <article className="l-row" data-reveal>
            <div className="l-row-text">
              <h3>{t('landing.features.lectures.title')}</h3>
              <p>{t('landing.features.lectures.text')}</p>
            </div>
            <div className="l-row-media l-row-media-mid">
              <TranscriptFragment />
            </div>
          </article>

          <article className="l-row" data-reveal>
            <div className="l-row-text">
              <h3>{t('landing.features.terms.title')}</h3>
              <p>{t('landing.features.terms.text')}</p>
            </div>
            <figure className="l-row-media l-row-media-photo">
              <img src="/landing/qamus.jpg" width={1400} height={1071} alt={t('landing.features.terms.alt')} loading="lazy" />
              <figcaption>{t('landing.features.terms.caption')}</figcaption>
            </figure>
          </article>

          <article className="l-row" data-reveal>
            <div className="l-row-text">
              <h3>{t('landing.features.writing.title')}</h3>
              <p>{t('landing.features.writing.text')}</p>
            </div>
            <figure className="l-row-media l-row-media-strip">
              <img src="/landing/pen-box.jpg" width={1600} height={416} alt={t('landing.features.writing.alt')} loading="lazy" />
              <figcaption>{t('landing.features.writing.caption')}</figcaption>
            </figure>
          </article>
        </section>

        <section id="how" className="l-how" aria-labelledby="l-how-title">
          <ol className="l-stairs">
            {(['one', 'two', 'three', 'four'] as const).map((k, i) => (
              <li key={k} className={`l-stair l-stair-${i + 1}`} data-reveal>
                {i === 0 ? (
                  <h2 id="l-how-title" className="l-stair-title">
                    {t(`landing.how.${k}.title`)}
                  </h2>
                ) : (
                  <p className="l-stair-title">{t(`landing.how.${k}.title`)}</p>
                )}
                <p className="l-stair-text">{t(`landing.how.${k}.text`)}</p>
              </li>
            ))}
          </ol>
        </section>

        <section id="trust" className="l-trust" aria-labelledby="l-trust-title">
          <dl className="l-facts" data-reveal>
            {(['verses', 'rulings', 'answers'] as const).map((k) => (
              <div key={k}>
                <dt>{t(`landing.trust.facts.${k}.label`)}</dt>
                <dd>{t(`landing.trust.facts.${k}.value`)}</dd>
              </div>
            ))}
          </dl>
          <div className="l-trust-body">
            <h2 id="l-trust-title" className="l-trust-title" data-reveal>
              {t('landing.trust.title')}
            </h2>
            <p className="l-trust-text" data-reveal>
              <img src="/landing/bukhari-complete.jpg" width={1400} height={971} alt={t('landing.trust.alt')} loading="lazy" className="l-dropcap" />
              {t('landing.trust.one')}
            </p>
            <p className="l-trust-text l-trust-second" data-reveal>
              {t('landing.trust.two')}
            </p>
          </div>
        </section>

        <section className="l-cta" aria-labelledby="l-cta-title">
          <h2 id="l-cta-title" className="l-cta-title">
            <span className="l-cta-line">{t('landing.cta.lineOne')}</span>{' '}
            <span className="l-cta-line l-cta-line-end">{t('landing.cta.lineTwo')}</span>
          </h2>
          <div className="l-cta-choice" data-reveal>
            <div className="l-cta-row">
              <Link to="/sign-up" className="l-button l-button-light">
                {t('landing.cta.start')}
              </Link>
              <span className="l-cta-or">{t('landing.cta.or')}</span>
              <Link to="/sign-in" className="l-button l-button-outline">
                {t('landing.cta.signIn')}
              </Link>
            </div>
            <p className="l-cta-note">{t('landing.cta.note')}</p>
          </div>
        </section>
      </main>

      <footer className="l-footer">
        <div className="l-footer-top">
          <div className="l-footer-invite">
            <p className="l-footer-line">{t('landing.footer.invite')}</p>
            <Link to="/sign-up" className="l-button l-button-solid">
              {t('landing.footer.start')}
            </Link>
          </div>
          <ul className="l-footer-links">
            <li>
              <Link to="/sign-in">{t('landing.footer.signIn')}</Link>
            </li>
            <li>
              <a href="#how">{t('landing.footer.how')}</a>
            </li>
            <li>
              <a href="#trust">{t('landing.nav.safeguards')}</a>
            </li>
          </ul>
        </div>
        <div className="l-footer-legal">
          <p>{t('disclaimer.studyAid')}</p>
          <p>{t('landing.footer.credits')}</p>
        </div>
        <p className="l-footer-name" aria-hidden="true">
          {t('landing.footer.wordmark')}
        </p>
      </footer>
    </div>
  );
}

type Tab = 'original' | 'simplified' | 'english';
type TermKey = 'musnad' | 'isnad' | 'adl' | 'dabit' | 'shadh' | 'muallal';

/**
 * The page's one live thing: a real definition from the hadith sciences, shown the way the
 * study environment shows a passage — original, simplified Arabic, English (FR-27, FR-31) —
 * with its technical terms tappable (FR-33).
 */
function PassageDemo() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>('original');
  const [term, setTerm] = useState<TermKey | null>(null);
  const tabs: Tab[] = ['original', 'simplified', 'english'];

  // "[musnad]" in the passage marks where a tappable term sits.
  const parts = t('landing.demo.passage').split(/\[(\w+)\]/u);
  const passage: ReactNode[] = parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const key = part as TermKey;
    return (
      <button
        key={key}
        type="button"
        className="l-term"
        aria-expanded={term === key}
        aria-controls="l-term-card"
        onClick={() => setTerm(term === key ? null : key)}
      >
        {t(`landing.demo.termsAr.${key}.word`)}
      </button>
    );
  });

  return (
    <div className="l-demo" data-ui>
      <div className="l-demo-head">
        <p className="l-demo-label">{t('landing.demo.label')}</p>
        <div className="l-demo-tabs" role="tablist" aria-label={t('landing.demo.label')}>
          {tabs.map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              id={`l-tab-${k}`}
              aria-selected={tab === k}
              aria-controls="l-demo-panel"
              className="l-demo-tab"
              onClick={() => setTab(k)}
              lang={k === 'english' ? 'en' : undefined}
            >
              {t(`landing.demo.tabs.${k}`)}
            </button>
          ))}
        </div>
      </div>
      <div id="l-demo-panel" role="tabpanel" aria-labelledby={`l-tab-${tab}`} className="l-demo-panel">
        {tab === 'english' ? (
          <p className="l-demo-en" lang="en" dir="ltr">
            {t('landing.demo.english')}
          </p>
        ) : (
          <p className="l-demo-ar" lang="ar" dir="rtl">
            {tab === 'original' ? passage : t('landing.demo.simplified')}
          </p>
        )}
        <p className="l-demo-source">
          {t('landing.demo.source')}
          {tab === 'original' && !term && <span className="l-demo-hint"> · {t('landing.demo.hint')}</span>}
        </p>
      </div>
      {tab === 'original' && term && (
        <div id="l-term-card" className="l-term-card" role="region" aria-live="polite" aria-label={t(`landing.demo.termsEn.${term}.name`)}>
          <div className="l-term-card-head">
            <p className="l-term-word" lang="ar" dir="rtl">
              {t(`landing.demo.termsAr.${term}.word`)}
            </p>
            <button type="button" className="l-term-close" onClick={() => setTerm(null)}>
              {t('landing.demo.close')}
            </button>
          </div>
          <p className="l-term-simple" lang="ar" dir="rtl">
            {t(`landing.demo.termsAr.${term}.simple`)}
          </p>
          <p className="l-term-en" lang="en" dir="ltr">
            <b>{t(`landing.demo.termsEn.${term}.name`)}</b> — {t(`landing.demo.termsEn.${term}.text`)}
          </p>
        </div>
      )}
    </div>
  );
}

interface Line {
  time: string;
  text: string;
  low?: boolean;
}

/** A piece of a lecture transcript as the transcript view shows it: timed lines, one flagged uncertain (FR-23, FR-26). */
function TranscriptFragment() {
  const { t } = useTranslation();
  const lines = t('landing.demo.transcript', { returnObjects: true }) as Line[];
  return (
    <div className="l-transcript" data-ui>
      <div className="l-transcript-head">
        <p>{t('landing.transcriptUi.title')}</p>
        <span className="l-live">{t('landing.transcriptUi.live')}</span>
      </div>
      <ul>
        {lines.map((l) => (
          <li key={l.time} className={l.low ? 'is-low' : undefined}>
            <span className="l-time" dir="ltr">
              {l.time}
            </span>
            <span lang="ar" dir="rtl" className="l-line">
              {l.text}
            </span>
            {l.low && <span className="l-low">{t('landing.transcriptUi.low')}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Parts marked data-reveal rise in once as they enter the screen; without IntersectionObserver they are simply shown. */
function useReveal() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const items = Array.from(el.querySelectorAll<HTMLElement>('[data-reveal]'));
    el.classList.add('is-armed');
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          e.target.classList.add('is-in');
          io.unobserve(e.target);
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    );
    items.forEach((item) => io.observe(item));
    return () => io.disconnect();
  }, []);
  return ref;
}
