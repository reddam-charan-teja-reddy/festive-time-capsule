import { describe, expect, it } from 'vitest';
import { buildCapsuleIcs, foldIcsLine } from '../src/media/ics.js';

describe('RFC 5545 .ics Calendar Builder', () => {
  it('folds lines strictly at <= 75 UTF-8 octets without splitting multi-byte chars', () => {
    const longLine = `DESCRIPTION:${'🎉'.repeat(30)} Sharma, Family; Back\\slash`;
    const folded = foldIcsLine(longLine);
    const parts = folded.split('\r\n');
    expect(parts.length).toBeGreaterThan(1);
    for (let i = 0; i < parts.length; i += 1) {
      const byteLen = new TextEncoder().encode(parts[i]!).length;
      expect(byteLen).toBeLessThanOrEqual(75);
      if (i > 0) {
        expect(parts[i]!.startsWith(' ')).toBe(true);
      }
      // Verify no broken UTF-16 surrogates
      expect(parts[i]!).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
    }
  });

  it('generates valid CRLF .ics with UTC DTSTART/DTEND, escaped delimiters, VALARM -PT15M, and Personal Save Link', () => {
    const unlockAt = Date.UTC(2027, 11, 25, 14, 30, 0);
    const ics = buildCapsuleIcs({
      capsuleId: 'cap-123',
      title: 'Sharma, Family; Winter\\2027\nReveal',
      unlockAt,
      capsuleUrl: 'https://d123.cloudfront.net/c/sharma-2027',
      personalSaveLink: 'https://d123.cloudfront.net/c/sharma-2027?key=SecretSaveTok99',
    });

    // Must use CRLF exclusively (no bare LF)
    expect(ics.includes('\r\n')).toBe(true);
    expect(ics.replace(/\r\n/g, '').includes('\n')).toBe(false);

    // Unfold for content assertions
    const unfolded = ics.replace(/\r\n /g, '');
    expect(unfolded).toContain('BEGIN:VCALENDAR\r\n');
    expect(unfolded).toContain('END:VCALENDAR\r\n');
    expect(unfolded).toContain('DTSTART:20271225T143000Z\r\n');
    expect(unfolded).toContain('DTEND:20271225T153000Z\r\n');
    expect(unfolded).toContain('SUMMARY:Open Festive Capsule: Sharma\\, Family\\; Winter\\\\2027\\nReveal');
    expect(unfolded).toContain('BEGIN:VALARM\r\n');
    expect(unfolded).toContain('TRIGGER:-PT15M\r\n');
    expect(unfolded).toContain('ACTION:DISPLAY\r\n');
    expect(unfolded).toContain('https://d123.cloudfront.net/c/sharma-2027?key=SecretSaveTok99');
  });
});
