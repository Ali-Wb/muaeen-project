import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { termPatterns, type GlossaryEntry, type MaterialLocation, type TermPattern } from '@muaeen/shared';
import { TermPopover } from './TermPopover';

/**
 * The course glossary for the text renderers (FR-33): the entries, the
 * patterns that find them in Arabic text, the one open term popover, and the
 * study environment's actions (open a place in the source, explain a passage).
 * All from data already loaded with the course, so a popover opens without a
 * server round-trip (NFR-5).
 */
interface Actions {
  /** Show this place of the material in the Source tab. */
  openLocation?(location: MaterialLocation, topicId: string | null): void;
  /** File names by document or recording id, for quote captions. */
  fileNames?: Map<string, string>;
}

interface GlossaryState extends Actions {
  entries: Map<string, GlossaryEntry>;
  patterns: TermPattern[];
  open(id: string, anchor: HTMLElement, pinned: boolean): void;
  closeSoon(): void;
  keepOpen(): void;
  close(): void;
  openId: string | null;
}

const Ctx = createContext<GlossaryState | null>(null);

/** The hover delay before a popover closes (one popover on the page at a time). */
let hoverTimer: number | undefined;

export function useGlossary(): GlossaryState | null {
  return useContext(Ctx);
}

export function GlossaryProvider({ glossary, children, openLocation, fileNames }: { glossary: GlossaryEntry[]; children: ReactNode } & Actions) {
  const [popover, setPopover] = useState<{ id: string; anchor: HTMLElement; pinned: boolean } | null>(null);
  const entries = useMemo(() => new Map(glossary.map((g) => [g.id, g])), [glossary]);
  const patterns = useMemo(() => termPatterns(glossary), [glossary]);

  const keepOpen = useCallback(() => window.clearTimeout(hoverTimer), []);
  const close = useCallback(() => {
    window.clearTimeout(hoverTimer);
    setPopover(null);
  }, []);
  const closeSoon = useCallback(() => {
    window.clearTimeout(hoverTimer);
    // A pinned popover (opened by tap, click or keyboard) stays until dismissed.
    hoverTimer = window.setTimeout(() => setPopover((p) => (p?.pinned ? p : null)), 180);
  }, []);
  const open = useCallback((id: string, anchor: HTMLElement, pinned: boolean) => {
    window.clearTimeout(hoverTimer);
    setPopover((p) => (p && p.anchor === anchor && p.pinned && pinned ? null : { id, anchor, pinned: pinned || (p?.anchor === anchor && p.pinned) }));
  }, []);

  const value = useMemo<GlossaryState>(
    () => ({ entries, patterns, open, close, closeSoon, keepOpen, openId: popover?.id ?? null, openLocation, fileNames }),
    [entries, patterns, open, close, closeSoon, keepOpen, popover?.id, openLocation, fileNames],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      {popover && entries.get(popover.id) && <TermPopover entry={entries.get(popover.id)!} anchor={popover.anchor} pinned={popover.pinned} />}
    </Ctx.Provider>
  );
}
