import { createHash } from 'crypto';
import { compactDate } from './stockholm-time';
import { cleanText, isValidEnd, type FeedEvent, type ItemState } from './events';

// RFC 5545 serializer for the subscription feed (Calendar Connect 2.2, phase B). Pure.
// Timed events are written in UTC ('Z'), so no VTIMEZONE is needed; all-day events use VALUE=DATE.
//
// Stability (supplementary requirement 4): nothing in the output depends on the time of the
// request. DTSTAMP is the item's LAST-MODIFIED, so the same content gives a byte-identical
// body and therefore the same ETag.

export const PRODID = '-//Tidsrapport//Calendar Connect 2.2//SV';
export const DEFAULT_CALENDAR_NAME = 'Tidsrapport – Arbetspass';
const MAX_OCTETS = 75;

export interface IcsEvent extends FeedEvent {
  state: ItemState;
}

export interface IcsCalendar {
  name: string | null;
  events: IcsEvent[];
}

/** TEXT value escaping (RFC 5545 §3.3.11). CR is dropped; LF becomes \n. */
export function escapeText(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\n/g, '\\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '');
}

/**
 * Folds one content line into lines of at most 75 octets (RFC 5545 §3.1). Continuation lines
 * start with a space, which counts toward their 75. Splits only between code points, so a
 * multi-byte UTF-8 sequence (å, ä, ö, emoji) is never cut.
 */
export function foldLine(line: string): string {
  const out: string[] = [];
  let current = '';
  let octets = 0;
  for (const ch of line) {
    const size = Buffer.byteLength(ch, 'utf8');
    if (octets + size > MAX_OCTETS) {
      out.push(current);
      current = ' ';
      octets = 1;
    }
    current += ch;
    octets += size;
  }
  out.push(current);
  return out.join('\r\n');
}

function timeProp(name: string, t: FeedEvent['start']): string {
  return t.kind === 'date' ? `${name};VALUE=DATE:${compactDate(t.value)}` : `${name}:${t.value}`;
}

export function buildIcs(calendar: IcsCalendar): string {
  const name = cleanText(calendar.name, 100) || DEFAULT_CALENDAR_NAME;
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `PRODID:${PRODID}`,
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeText(name)}`,
    'X-WR-TIMEZONE:Europe/Stockholm',
    'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
    'X-PUBLISHED-TTL:PT1H',
  ];
  for (const e of calendar.events) {
    lines.push(
      'BEGIN:VEVENT',
      `UID:${e.uid}`,
      `DTSTAMP:${e.state.lastModified}`,
      `LAST-MODIFIED:${e.state.lastModified}`,
      `SEQUENCE:${e.state.sequence}`,
      timeProp('DTSTART', e.start),
    );
    // Never write an interval that ends at or before it starts, whatever the event source.
    if (isValidEnd(e.start, e.end)) lines.push(timeProp('DTEND', e.end));
    lines.push(`SUMMARY:${escapeText(e.summary)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    lines.push('TRANSP:OPAQUE', 'STATUS:CONFIRMED', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(foldLine).join('\r\n') + '\r\n';
}

/** Strong ETag over the exact body bytes. */
export function icsEtag(body: string): string {
  return `"${createHash('sha256').update(body, 'utf8').digest('base64url').slice(0, 32)}"`;
}

/** True when an If-None-Match header matches the ETag (list, weak prefix and * accepted). */
export function etagMatches(ifNoneMatch: string | null | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  return ifNoneMatch.split(',').map((s) => s.trim().replace(/^W\//, '')).some((s) => s === '*' || s === etag);
}
