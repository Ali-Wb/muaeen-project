import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { GlossaryEntry } from '@muaeen/shared';
import { useGlossary } from './GlossaryContext';
import { locationLabel } from './location';
import { RichTextView } from './RichTextView';

const WIDTH = 320;
const MARGIN = 12;

/**
 * FR-33: a term's short explanation in simplified Arabic and English, shown on
 * hover (desktop) or tap (phone) from data already on the page (NFR-5).
 */
export function TermPopover({ entry, anchor, pinned }: { entry: GlossaryEntry; anchor: HTMLElement; pinned: boolean }) {
  const { t } = useTranslation();
  const g = useGlossary()!;
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number; above: boolean } | null>(null);

  useLayoutEffect(() => {
    function place() {
      const r = anchor.getBoundingClientRect();
      const h = ref.current?.offsetHeight ?? 160;
      const width = Math.min(WIDTH, window.innerWidth - 2 * MARGIN);
      const left = Math.min(Math.max(MARGIN, r.left + r.width / 2 - width / 2), window.innerWidth - width - MARGIN);
      const above = r.bottom + 8 + h > window.innerHeight - MARGIN && r.top - 8 - h > MARGIN;
      setPos({ top: above ? r.top - 8 - h : r.bottom + 8, left, above });
    }
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, entry.id]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        g.close();
        anchor.focus();
      }
    }
    function onDown(e: PointerEvent) {
      const target = e.target as Node;
      if (!ref.current?.contains(target) && !anchor.contains(target)) g.close();
    }
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [anchor, g]);

  const place = entry.location ? locationLabel(entry.location, t) : null;
  return createPortal(
    <div
      ref={ref}
      id={`term-popover-${entry.id}`}
      className={`term-popover${pos?.above ? ' term-popover-above' : ''}`}
      role={pinned ? 'dialog' : 'tooltip'}
      aria-label={pinned ? entry.term : undefined}
      style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, width: Math.min(WIDTH, window.innerWidth - 2 * MARGIN) }}
      onPointerEnter={g.keepOpen}
      onPointerLeave={g.closeSoon}
    >
      <p className="term-popover-term" lang="ar" dir="rtl">
        {entry.term}
      </p>
      {entry.simplifiedAr && (
        <div className="term-popover-part">
          <RichTextView blocks={entry.simplifiedAr} compact plain />
        </div>
      )}
      {entry.english && (
        <div className="term-popover-part">
          <RichTextView blocks={entry.english} compact plain />
        </div>
      )}
      {!entry.simplifiedAr && !entry.english && <p className="field-hint">{t('glossary.noNotes')}</p>}
      {(place || entry.isManual) && (
        <p className="term-popover-meta">
          {entry.isManual && <span className="pill">{t('glossary.manual')}</span>}
          {place && entry.location && g.openLocation ? (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                g.openLocation!(entry.location!, entry.topicId);
                g.close();
              }}
            >
              <bdi>{place}</bdi>
            </button>
          ) : (
            place && <bdi>{place}</bdi>
          )}
        </p>
      )}
    </div>,
    document.body,
  );
}
