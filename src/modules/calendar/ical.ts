/**
 * A minimal iCalendar (RFC 5545) writer for the personal calendar feed (ADR-117). Hand-written
 * rather than a dependency: the feed has two kinds of event, and a repeating
 * date is written out once for each day it falls on.
 */

export type CalendarEvent =
  | {
      uid: string;
      kind: 'all_day';
      /** YYYY-MM-DD, the day in the business's timezone. */
      date: string;
      /** The last day, when it covers more than one. */
      endDate?: string;
      summary: string;
      location?: string;
      description?: string;
      url?: string;
    }
  | {
      uid: string;
      kind: 'timed';
      start: Date;
      end: Date;
      summary: string;
      location?: string;
      description?: string;
      url?: string;
    };

/** Text values escape backslash, semicolon, comma and line breaks (RFC 5545 §3.3.11). */
export function escapeText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

const encoder = new TextEncoder();

/**
 * Lines longer than 75 octets are folded: a CRLF and a space before the rest (§3.1), never inside
 * a multi-byte character.
 */
export function foldLine(line: string): string {
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const width = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (size + width > limit) {
      parts.push(current);
      current = '';
      size = 0;
    }
    current += char;
    size += width;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

function stamp(date: Date): string {
  return date
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}/, '');
}

function dayAfter(date: string): string {
  const next = new Date(`${date}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString().slice(0, 10).replace(/-/g, '');
}

export function buildCalendar(input: {
  name: string;
  events: CalendarEvent[];
  now?: Date;
}): string {
  const now = stamp(input.now ?? new Date());
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Meroidea//Calendar feed//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(input.name)}`,
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const event of input.events) {
    lines.push('BEGIN:VEVENT', `UID:${event.uid}`, `DTSTAMP:${now}`);
    if (event.kind === 'all_day') {
      lines.push(
        `DTSTART;VALUE=DATE:${event.date.replace(/-/g, '')}`,
        `DTEND;VALUE=DATE:${dayAfter(event.endDate ?? event.date)}`,
        'TRANSP:TRANSPARENT',
      );
    } else {
      lines.push(`DTSTART:${stamp(event.start)}`);
      // One moment has no end: the standard wants an end to be later than its start.
      if (event.end > event.start) lines.push(`DTEND:${stamp(event.end)}`);
    }
    lines.push(`SUMMARY:${escapeText(event.summary)}`);
    if (event.location) lines.push(`LOCATION:${escapeText(event.location)}`);
    if (event.description) lines.push(`DESCRIPTION:${escapeText(event.description)}`);
    if (event.url) lines.push(`URL:${event.url}`);
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(foldLine).join('\r\n')}\r\n`;
}
