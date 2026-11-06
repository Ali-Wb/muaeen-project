import { describe, expect, it } from 'vitest';
import i18n from '../i18n';
import { placeLabel } from '../components/text/location';
import { clock, formatMinutes, formatSize } from './format';

describe('formatting', () => {
  it('shows an hour-long position as h:mm:ss, not as 75:00 (audit B-7)', () => {
    expect(clock(75)).toBe('1:15');
    expect(clock(4500)).toBe('1:15:00');
    expect(placeLabel({ kind: 'time', value: 4500, to: 4565 }, i18n.t)).toBe('1:15:00–1:16:05');
  });

  it('names sizes and durations in the interface language', async () => {
    await i18n.changeLanguage('en');
    expect(formatSize(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatMinutes(200)).toBe('3 h 20 min');
    await i18n.changeLanguage('ar');
    expect(formatSize(5 * 1024 * 1024)).toBe('5 ميغابايت');
    expect(formatSize(2048)).toBe('2 كيلوبايت');
    await i18n.changeLanguage('en');
  });
});
