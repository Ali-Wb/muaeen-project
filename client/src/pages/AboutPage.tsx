import { useTranslation } from 'react-i18next';

/**
 * About Mu'een: what it is (NFR-36), recording permission (NFR-35), and the
 * attribution the Tanzil licence requires for the Quran text (DECISIONS.md D2).
 */
export function AboutPage() {
  const { t } = useTranslation();
  return (
    <div className="prose">
      <h1>{t('about.title')}</h1>
      <p className="lead">{t('about.lead')}</p>

      <section aria-labelledby="about-aid">
        <h2 id="about-aid">{t('about.aidTitle')}</h2>
        <p>{t('disclaimer.studyAid')}</p>
        <p>{t('about.rulings')}</p>
      </section>

      <section aria-labelledby="about-recording">
        <h2 id="about-recording">{t('about.recordingTitle')}</h2>
        <p>{t('disclaimer.recording')}</p>
      </section>

      <section aria-labelledby="about-quran">
        <h2 id="about-quran">{t('about.quranTitle')}</h2>
        <p>{t('about.quranText')}</p>
        <p>
          {t('about.quranSource')}{' '}
          <a href="https://tanzil.net" target="_blank" rel="noreferrer" lang="en" dir="ltr">
            Tanzil Project — tanzil.net
          </a>
          {t('about.quranLicence')}
        </p>
      </section>
    </div>
  );
}
