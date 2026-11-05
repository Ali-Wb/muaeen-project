import type { TFunction } from 'i18next';
import type { MaterialLocation } from '@muaeen/shared';

/** "page 3", "slides 2–3", "12:05" — a place in the material (FR-16, FR-34). */
export function placeLabel(loc: Pick<MaterialLocation, 'kind' | 'value' | 'to'>, t: TFunction): string {
  if (loc.kind === 'time') {
    const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    return loc.to !== undefined ? `${clock(loc.value)}–${clock(loc.to)}` : clock(loc.value);
  }
  return loc.to !== undefined && loc.to !== loc.value ? t(`place.${loc.kind}Range`, { from: loc.value, to: loc.to }) : t(`place.${loc.kind}`, { n: loc.value });
}

/** "lecture.pdf · page 3". */
export function locationLabel(loc: MaterialLocation, t: TFunction): string {
  const place = placeLabel(loc, t);
  return loc.fileName ? `${loc.fileName} · ${place}` : place;
}
