import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';

/**
 * FR-28: select any passage of Arabic text (`data-explainable`) and ask for its
 * explanation. A small button appears next to the selection; the request goes
 * to the tutor panel (the explanation itself is built in Phase 6).
 */
export function SelectionExplain({ onExplain }: { onExplain(passage: string, chunkId: string | null): void }) {
  const { t } = useTranslation();
  const [at, setAt] = useState<{ top: number; left: number; text: string; chunkId: string | null } | null>(null);

  useEffect(() => {
    let timer: number | undefined;
    function update() {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const sel = window.getSelection();
        // The passage as the material has it: without the verse references the page adds beside quoted verses.
        let text = '';
        if (sel && sel.rangeCount) {
          const frag = sel.getRangeAt(0).cloneContents();
          frag.querySelectorAll('.sacred-ref').forEach((e) => e.remove());
          text = (frag.textContent ?? '').replace(/[ \t]+/gu, ' ').trim();
        }
        if (!sel || sel.isCollapsed || text.length < 2 || sel.rangeCount === 0) return setAt(null);
        const node = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
        if (!node?.closest('[data-explainable]')) return setAt(null);
        const r = sel.getRangeAt(0).getBoundingClientRect();
        const width = 180;
        const touch = window.matchMedia('(pointer: coarse)').matches;
        // On a touch screen the system's own selection menu sits above the text: go below it.
        const top = touch || r.top < 56 ? r.bottom + 10 : r.top - 46;
        // The chunk the passage is in: a Source-tab chunk, or a transcript segment's chunk.
        const chunk = node.closest('[id^="chunk-"]');
        const segment = node.closest<HTMLElement>('[data-chunk-id]');
        const chunkId = chunk ? chunk.id.slice(6) : segment?.dataset.chunkId || null;
        setAt({ top, left: Math.min(Math.max(8, r.left + r.width / 2 - width / 2), window.innerWidth - width - 8), text: text.slice(0, 4000), chunkId });
      }, 150);
    }
    const hide = () => setAt(null);
    document.addEventListener('selectionchange', update);
    window.addEventListener('scroll', hide, true);
    return () => {
      document.removeEventListener('selectionchange', update);
      window.removeEventListener('scroll', hide, true);
      window.clearTimeout(timer);
    };
  }, []);

  if (!at) return null;
  return createPortal(
    <button
      type="button"
      className="explain-button"
      style={{ top: at.top, left: at.left }}
      onPointerDown={(e) => e.preventDefault() /* keep the selection */}
      onClick={() => {
        onExplain(at.text, at.chunkId);
        window.getSelection()?.removeAllRanges();
        setAt(null);
      }}
    >
      {t('study.explainSelection')}
    </button>,
    document.body,
  );
}
