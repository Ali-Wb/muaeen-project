import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../components/ui/Button';
import { Icon } from '../components/ui/Icon';
import { useToast } from '../components/ui/Toast';
import { downloadExport } from '../services/apiClient';

/**
 * FR-78: the study plan as a PDF (in the interface language) or as an
 * iCalendar file with one event per session.
 */
export function ExportPlan({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [busy, setBusy] = useState<'pdf' | 'ics' | null>(null);
  async function get(format: 'pdf' | 'ics') {
    setBusy(format);
    try {
      const { blob, fileName } = await downloadExport(workspaceId, format, i18n.resolvedLanguage === 'ar' ? 'ar' : 'en');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      toast.show(t('export.failed'), 'error');
    } finally {
      setBusy(null);
    }
  }
  return (
    <section className="panel" aria-labelledby="export-title">
      <h3 id="export-title" className="panel-title">
        {t('export.title')}
      </h3>
      <p className="field-hint">{t('export.hint')}</p>
      <div className="export-actions">
        <Button variant="secondary" icon={<Icon name="external" />} loading={busy === 'pdf'} onClick={() => void get('pdf')}>
          {t('export.pdf')}
        </Button>
        <Button variant="secondary" icon={<Icon name="calendar" />} loading={busy === 'ics'} onClick={() => void get('ics')}>
          {t('export.ics')}
        </Button>
      </div>
    </section>
  );
}
