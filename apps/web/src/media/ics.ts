const textEncoder = new TextEncoder();

export function escapeIcsText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/\r\n|\r|\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function formatUtcIcsTimestamp(epochMs: number): string {
  const d = new Date(epochMs);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return `${yyyy}${mm}${dd}T${hh}${min}${ss}Z`;
}

/**
 * Folds an iCalendar content line per RFC 5545 Section 3.1 (max 75 octets per line,
 * CRLF + single SPACE continuation) without splitting multi-byte UTF-8 codepoints.
 */
export function foldIcsLine(line: string): string {
  if (textEncoder.encode(line).length <= 75) {
    return line;
  }

  const lines: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (const ch of line) {
    const chBytes = textEncoder.encode(ch).length;
    if (currentBytes + chBytes > 75) {
      lines.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current.length > 0) {
    lines.push(current);
  }
  return lines.join('\r\n');
}

export interface CapsuleIcsInput {
  capsuleId: string;
  title: string;
  unlockAt: number;
  capsuleUrl: string;
  personalSaveLink?: string;
}

export function buildCapsuleIcs(input: CapsuleIcsInput): string {
  const dtStamp = formatUtcIcsTimestamp(Date.now());
  const dtStart = formatUtcIcsTimestamp(input.unlockAt);
  const dtEnd = formatUtcIcsTimestamp(input.unlockAt + 3600_000);

  const summary = `Open Festive Capsule: ${escapeIcsText(input.title)}`;
  const descriptionParts = [
    `Time to open ${input.title}!`,
    `Capsule room: ${input.capsuleUrl}`,
    ...(input.personalSaveLink
      ? [`Your Personal Save Link (keep private): ${input.personalSaveLink}`]
      : []),
  ];
  const description = escapeIcsText(descriptionParts.join('\n\n'));

  const rawLines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Festive Time Capsule//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:capsule-${input.capsuleId}@festive-time-capsule`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART:${dtStart}`,
    `DTEND:${dtEnd}`,
    `SUMMARY:${summary}`,
    `DESCRIPTION:${description}`,
    `URL:${input.capsuleUrl}`,
    'BEGIN:VALARM',
    'TRIGGER:-PT15M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${summary}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ];

  return `${rawLines.map(foldIcsLine).join('\r\n')}\r\n`;
}

export function downloadCapsuleIcs(input: CapsuleIcsInput): void {
  const ics = buildCapsuleIcs(input);
  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `festive-capsule-${input.capsuleId}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 45_000);
}
