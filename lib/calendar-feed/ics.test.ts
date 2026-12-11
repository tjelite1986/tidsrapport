import { describe, expect, it } from 'vitest';
import { parseIcsSchedule } from '../schedule-import/ics';
import { DEFAULT_PREFERENCES, buildFeedEvents, eventContentHash, nextItemState, type FeedEvent } from './events';
import { buildIcs, escapeText, etagMatches, foldLine, icsEtag, type IcsEvent } from './ics';

const STAMP = '20261211T090000Z';
const withState = (events: FeedEvent[]): IcsEvent[] =>
  events.map((e) => ({ ...e, state: nextItemState(null, eventContentHash(e), STAMP) }));

function sampleEvents(): IcsEvent[] {
  return withState(
    buildFeedEvents({
      uidNamespace: 'a1b2c3d4e5f6',
      today: '2026-12-11',
      preferences: { ...DEFAULT_PREFERENCES, includeVacation: true, includeBreaks: true, includeNotes: true, showDepartment: true },
      entries: [
        { id: 1, date: '2026-12-14', startTime: '08:00', endTime: '17:00', hours: 8, breakMinutes: 60, breakPeriods: null, entryType: 'work', description: 'Kundservice, Kassa', synced: true, department: 'Kundservice, Kassa' },
        { id: 2, date: '2026-12-15', startTime: '22:00', endTime: '06:00', hours: 7.5, breakMinutes: 30, breakPeriods: null, entryType: 'work', description: 'Öppna; stäng, kolla larm\\kod\nRad två 😀', synced: false },
        { id: 3, date: '2026-12-16', startTime: null, endTime: null, hours: 4, breakMinutes: 0, breakPeriods: null, entryType: 'work', description: null, synced: false },
      ],
      vacationDates: ['2026-12-28', '2026-12-29'],
      calendarEvents: [],
      rotation: { A: null },
    }),
  );
}

const unfold = (body: string) => body.replace(/\r\n[ \t]/g, '');

describe('text escaping', () => {
  it('escapes backslash, semicolon, comma and newline; drops CR and control characters', () => {
    expect(escapeText('a\\b;c,d\ne')).toBe('a\\\\b\\;c\\,d\\ne');
    expect(escapeText('x\r\ny\rz')).toBe('x\\ny\\nz');
    expect(escapeText('bell\u0007tab\tok')).toBe('belltab\tok');
  });
});

describe('line folding', () => {
  const octets = (s: string) => Buffer.byteLength(s, 'utf8');

  it('short lines are untouched', () => {
    expect(foldLine('SUMMARY:kort')).toBe('SUMMARY:kort');
    expect(foldLine('X'.repeat(75))).toBe('X'.repeat(75));
  });

  it('every physical line is at most 75 octets and unfolding restores the line', () => {
    for (const text of ['A'.repeat(300), 'å'.repeat(200), 'ä😀ö'.repeat(60), 'x' + '😀'.repeat(80)]) {
      const line = `DESCRIPTION:${text}`;
      const folded = foldLine(line);
      for (const physical of folded.split('\r\n')) {
        expect(octets(physical)).toBeLessThanOrEqual(75);
        // A physical line must be valid UTF-8 on its own: no half of an emoji's surrogate pair.
        expect(Buffer.from(physical, 'utf8').toString('utf8')).toBe(physical);
        expect(physical).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/);
      }
      expect(folded.replace(/\r\n /g, '')).toBe(line);
    }
  });

  it('never splits a multi-byte character', () => {
    const folded = foldLine('SUMMARY:' + 'ö'.repeat(100));
    for (const physical of folded.split('\r\n')) {
      expect(Buffer.from(physical, 'utf8').toString('utf8')).toBe(physical);
      expect(physical).not.toContain('�');
    }
    // 'SUMMARY:' is 8 octets, then 33 'ö' = 66 -> 74; a 34th would make 76.
    expect(folded.split('\r\n')[0]).toBe('SUMMARY:' + 'ö'.repeat(33));
  });
});

describe('buildIcs', () => {
  const body = buildIcs({ name: null, events: sampleEvents() });

  it('uses CRLF everywhere, ends with CRLF, and every line is at most 75 octets', () => {
    expect(body.endsWith('\r\n')).toBe(true);
    expect(body.replace(/\r\n/g, '')).not.toMatch(/[\r\n]/);
    for (const line of body.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
  });

  it('has the required calendar and event properties', () => {
    const lines = unfold(body).split('\r\n');
    expect(lines.slice(0, 9)).toEqual([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Tidsrapport//Calendar Connect 2.2//SV',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:Tidsrapport – Arbetspass',
      'X-WR-TIMEZONE:Europe/Stockholm',
      'REFRESH-INTERVAL;VALUE=DURATION:PT1H',
      'X-PUBLISHED-TTL:PT1H',
    ]);
    const blocks = unfold(body).split('BEGIN:VEVENT\r\n').slice(1);
    expect(blocks).toHaveLength(4);
    for (const b of blocks) {
      for (const prop of ['UID:', 'DTSTAMP:', 'LAST-MODIFIED:', 'SEQUENCE:', 'DTSTART', 'SUMMARY:', 'END:VEVENT']) {
        expect(b).toContain(prop);
      }
    }
    expect(body).not.toContain('VTIMEZONE');
  });

  it('writes timed events in UTC and all-day events as VALUE=DATE with exclusive end', () => {
    const u = unfold(body);
    expect(u).toContain('DTSTART:20261214T070000Z\r\nDTEND:20261214T160000Z');
    expect(u).toContain('DTSTART:20261215T210000Z\r\nDTEND:20261216T050000Z');
    expect(u).toContain('DTSTART;VALUE=DATE:20261216\r\nDTEND;VALUE=DATE:20261217');
    expect(u).toContain('DTSTART;VALUE=DATE:20261228\r\nDTEND;VALUE=DATE:20261230');
  });

  it('escapes user text and keeps it on its own property', () => {
    const u = unfold(body);
    expect(u).toContain('SUMMARY:Arbetspass – Kundservice\\, Kassa');
    expect(u).toContain('DESCRIPTION:Rast 30 min\\nÖppna\\; stäng\\, kolla larm\\\\kod\\nRad två 😀');
  });

  it('cleans the calendar name', () => {
    const named = unfold(buildIcs({ name: 'Mitt jobb\r\nX-EVIL:1', events: [] }));
    expect(named).toContain('X-WR-CALNAME:Mitt jobb X-EVIL:1\r\n');
    expect(named).not.toMatch(/\r\nX-EVIL/);
  });

  it('round-trips through the app\'s own ICS parser', () => {
    const parsed = parseIcsSchedule(body);
    expect(parsed.calendarName).toBe('Tidsrapport – Arbetspass');
    expect(parsed.shifts.map((s) => [s.date, s.startTime, s.endTime, s.uid])).toEqual([
      ['2026-12-14', '08:00', '17:00', 'day-a1b2c3d4e5f6-20261214@tidrapport.mecloud.win'],
      ['2026-12-15', '22:00', '06:00', 'day-a1b2c3d4e5f6-20261215@tidrapport.mecloud.win'],
    ]);
    expect(parsed.shifts[0].summary).toBe('Arbetspass – Kundservice, Kassa');
  });

  it('an empty calendar is still valid', () => {
    expect(buildIcs({ name: 'Tom', events: [] })).toMatch(/^BEGIN:VCALENDAR\r\n[\s\S]*END:VCALENDAR\r\n$/);
  });
});

describe('buildIcs interval guard', () => {
  const base: FeedEvent = { uid: 'guard@test', start: { kind: 'utc', value: '20260329T013000Z' }, end: null, summary: 'x', description: null };
  const dtend = (end: FeedEvent['end'], start: FeedEvent['start'] = base.start) =>
    buildIcs({ name: null, events: withState([{ ...base, start, end }]) }).split('\r\n').filter((l) => l.startsWith('DTEND'));

  it('never writes DTEND at or before DTSTART, or of another value type', () => {
    expect(dtend({ kind: 'utc', value: '20260329T010000Z' })).toEqual([]); // before
    expect(dtend({ kind: 'utc', value: '20260329T013000Z' })).toEqual([]); // equal
    expect(dtend({ kind: 'date', value: '2026-03-30' })).toEqual([]); // mixed types
    expect(dtend({ kind: 'date', value: '2026-03-29' }, { kind: 'date', value: '2026-03-29' })).toEqual([]);
  });

  it('keeps a valid DTEND', () => {
    expect(dtend({ kind: 'utc', value: '20260329T020000Z' })).toEqual(['DTEND:20260329T020000Z']);
    expect(dtend({ kind: 'date', value: '2026-03-30' }, { kind: 'date', value: '2026-03-29' })).toEqual(['DTEND;VALUE=DATE:20260330']);
  });
});

describe('req 4: stable output and ETag', () => {
  it('the same content gives a byte-identical body and ETag on every generation', () => {
    const a = buildIcs({ name: null, events: sampleEvents() });
    const b = buildIcs({ name: null, events: sampleEvents() });
    expect(b).toBe(a);
    expect(icsEtag(b)).toBe(icsEtag(a));
  });

  it('DTSTAMP equals LAST-MODIFIED, so nothing time-of-request leaks into the body', () => {
    const u = unfold(buildIcs({ name: null, events: sampleEvents() }));
    const stamps = [...u.matchAll(/DTSTAMP:(\S+)\r\nLAST-MODIFIED:(\S+)/g)];
    expect(stamps.length).toBe(4);
    for (const m of stamps) expect(m[1]).toBe(m[2]);
  });

  it('a changed event changes the body and ETag; SEQUENCE advances only for that event', () => {
    const events = sampleEvents();
    const before = buildIcs({ name: null, events });
    const edited = events.map((e, i) => {
      if (i !== 0) return e;
      const next = { ...e, end: { kind: 'utc' as const, value: '20261214T170000Z' } };
      return { ...next, state: nextItemState(e.state, eventContentHash(next), '20261212T080000Z') };
    });
    const after = buildIcs({ name: null, events: edited });
    expect(icsEtag(after)).not.toBe(icsEtag(before));
    expect(unfold(after).match(/SEQUENCE:\d+/g)).toEqual(['SEQUENCE:1', 'SEQUENCE:0', 'SEQUENCE:0', 'SEQUENCE:0']);
    expect(unfold(after)).toContain('DTSTAMP:20261212T080000Z\r\nLAST-MODIFIED:20261212T080000Z\r\nSEQUENCE:1');
  });

  it('If-None-Match matching', () => {
    const tag = icsEtag('x');
    expect(tag).toMatch(/^"[A-Za-z0-9_-]{32}"$/);
    expect(etagMatches(tag, tag)).toBe(true);
    expect(etagMatches(`"other", W/${tag}`, tag)).toBe(true);
    expect(etagMatches('*', tag)).toBe(true);
    expect(etagMatches('"other"', tag)).toBe(false);
    expect(etagMatches(null, tag)).toBe(false);
  });
});
