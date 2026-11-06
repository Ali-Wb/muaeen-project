import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { MAX_HOURS_PER_DAY, WEEKDAYS, type Depth, type LearningStyle, type StudyConfig } from '@muaeen/shared';
import { todayIso, weekdayName } from '../../lib/format';
import { ApiError, api } from '../../services/apiClient';
import { Button } from '../ui/Button';
import { Notice } from '../ui/Notice';
import { LoadingState } from '../ui/Spinner';
import { useToast } from '../ui/Toast';

const DEPTHS: Depth[] = ['quick_review', 'standard', 'deep'];
const STYLES: LearningStyle[] = ['video', 'reading', 'practice'];

/** Study settings (FR-51..FR-54). One Save for the panel; the server validates again (NFR-18). */
export function StudySettingsForm({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const config = useQuery({ queryKey: ['config', workspaceId], queryFn: () => api.studyConfig(workspaceId) });
  if (config.isPending) return <LoadingState label={t('common.loading')} />;
  if (config.isError) return <Notice tone="error">{t('errors.internal')}</Notice>;
  return <SettingsFields key={workspaceId} workspaceId={workspaceId} initial={config.data} />;
}

function SettingsFields({ workspaceId, initial }: { workspaceId: string; initial: StudyConfig }) {
  const { t } = useTranslation();
  const toast = useToast();
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<StudyConfig>(initial);
  const [dateError, setDateError] = useState<string>();
  const [hoursError, setHoursError] = useState<string>();

  const save = useMutation({
    mutationFn: (body: StudyConfig) => api.saveStudyConfig(workspaceId, body),
    onSuccess: (saved) => {
      setDraft(saved);
      void queryClient.invalidateQueries({ queryKey: ['workspaces'] });
      void queryClient.invalidateQueries({ queryKey: ['workspace', workspaceId] });
      // FR-56: a plan made with the old settings is offered for regeneration.
      void queryClient.invalidateQueries({ queryKey: ['plan', workspaceId] });
      queryClient.setQueryData(['config', workspaceId], saved);
      toast.show(t('settings.saved'));
    },
    onError: (err) => {
      if (err instanceof ApiError && err.message === 'exam_date_in_past') setDateError(t('settings.examDatePast'));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    const date = draft.examDate && draft.examDate < todayIso() ? t('settings.examDatePast') : undefined;
    const badHours = WEEKDAYS.some((d) => {
      const h = draft.hoursPerWeekday[d];
      return !Number.isFinite(h) || h < 0 || h > MAX_HOURS_PER_DAY || Math.round(h * 2) !== h * 2;
    });
    setDateError(date);
    setHoursError(badHours ? t('settings.hoursInvalid', { max: MAX_HOURS_PER_DAY }) : undefined);
    if (date || badHours) return;
    save.mutate(draft);
  }

  const total = WEEKDAYS.reduce((sum, d) => sum + (draft.hoursPerWeekday[d] || 0), 0);
  const genericError = save.isError && !(save.error instanceof ApiError && save.error.message === 'exam_date_in_past');

  return (
    <form className="form settings-form" onSubmit={submit} noValidate>
      {genericError && <Notice tone="error">{t(`errors.${save.error instanceof ApiError && save.error.code === 'network' ? 'network' : 'internal'}`)}</Notice>}

      <div className="field">
        <label htmlFor="exam-date">{t('settings.examDate')}</label>
        <input
          id="exam-date"
          type="date"
          min={todayIso()}
          value={draft.examDate ?? ''}
          aria-invalid={dateError ? true : undefined}
          aria-describedby={dateError ? 'exam-date-error' : undefined}
          onChange={(e) => {
            setDateError(undefined);
            setDraft({ ...draft, examDate: e.target.value || null });
          }}
        />
        {dateError && (
          <p className="field-error" id="exam-date-error">
            {dateError}
          </p>
        )}
      </div>

      <fieldset className="fieldset">
        <legend>{t('settings.hours')}</legend>
        <p className="field-hint" id="hours-hint">
          {t('settings.hoursHint', { max: MAX_HOURS_PER_DAY })}
        </p>
        <div className="hours-grid">
          {WEEKDAYS.map((day) => (
            <label key={day} className="hours-cell">
              <span>{weekdayName(day)}</span>
              <input
                type="number"
                inputMode="decimal"
                min={0}
                max={MAX_HOURS_PER_DAY}
                step={0.5}
                dir="ltr"
                aria-describedby="hours-hint"
                value={Number.isFinite(draft.hoursPerWeekday[day]) ? draft.hoursPerWeekday[day] : ''}
                onChange={(e) => {
                  setHoursError(undefined);
                  setDraft({ ...draft, hoursPerWeekday: { ...draft.hoursPerWeekday, [day]: e.target.value === '' ? 0 : Number(e.target.value) } });
                }}
              />
            </label>
          ))}
        </div>
        <p className="hours-total num">{t('settings.hoursTotal', { hours: total })}</p>
        {hoursError && <p className="field-error">{hoursError}</p>}
      </fieldset>

      <fieldset className="fieldset">
        <legend>{t('settings.depth')}</legend>
        <div className="segmented">
          {DEPTHS.map((d) => (
            <label key={d} className="segment">
              <input type="radio" name="depth" value={d} checked={draft.depth === d} onChange={() => setDraft({ ...draft, depth: d })} />
              <span>{t(`settings.depthOption.${d}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="fieldset">
        <legend>{t('settings.style')}</legend>
        <div className="segmented">
          {STYLES.map((s) => (
            <label key={s} className="segment">
              <input type="radio" name="style" value={s} checked={draft.learningStyle === s} onChange={() => setDraft({ ...draft, learningStyle: s })} />
              <span>{t(`settings.styleOption.${s}`)}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="form-actions">
        <Button type="submit" variant="primary" loading={save.isPending}>
          {t('settings.save')}
        </Button>
      </div>
    </form>
  );
}
