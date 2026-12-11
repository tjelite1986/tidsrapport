import { createHash } from 'crypto';
import { scheduledShiftFor, type Rotation, type ShiftTemplate } from '../schedule/rotation';
import {
  addDays,
  compactDate,
  formatUtcStamp,
  isValidDate,
  isValidTime,
  stockholmToUtcMs,
} from './stockholm-time';

// Builds the events of one user's calendar feed from rows the caller has already read
// (Calendar Connect 2.2, phase B). Pure: no DB, no clock — `today` comes in.
//
// UID scheme (supplementary requirement 1):
//   day-<ns>-<YYYYMMDD>   the date's primary work shift: the lowest-id work entry on the
//                         date, or the rotation projection when the date has no entry.
//                         A projected shift that is later logged or imported keeps its UID,
//                         so the subscribed calendar updates the event in place instead of
//                         deleting one and creating another.
//   te-<ns>-<entryId>     every further work entry on the same date (split day)
//   vac-<ns>-<YYYYMMDD>   a run of consecutive vacation days, keyed by its first date
//   ev-<ns>-<id>-<YYYYMMDD>  one occurrence of a personal calendar event
// <ns> is a random per-feed namespace (not the user or feed id), kept across link regeneration.

export const UID_DOMAIN = 'tidrapport.mecloud.win';
export const MAX_PAST_DAYS = 90;
export const MAX_FUTURE_DAYS = 365;
export const SUMMARY_MAX = 200;
export const DESCRIPTION_MAX = 1000;
export const DEFAULT_SHIFT_TITLE = 'Arbetspass';

export interface FeedEntry {
  id: number;
  date: string;
  startTime: string | null;
  endTime: string | null;
  hours: number;
  breakMinutes: number | null;
  breakPeriods: string | null; // JSON [{start,end}]
  entryType: string; // 'work' | 'sick' | 'vab'; only 'work' is exported, all types block projection
  description: string | null;
  synced: boolean; // has a schedule_sync_items link (iPool import)
  // Departments as the import recorded them (schedule_sync_items.description). The entry's own
  // description is user-editable, so it is only ever exported as a note.
  department?: string | null;
}

export interface FeedCalendarEvent {
  id: number;
  date: string; // this occurrence
  startTime: string | null;
  endTime: string | null;
  title: string;
  note: string | null;
}

export interface FeedPreferences {
  pastDays: number;
  futureDays: number;
  includeRotation: boolean;
  includeVacation: boolean;
  includeCalendarEvents: boolean;
  includeBreaks: boolean;
  includeNotes: boolean;
  showDepartment: boolean;
  shiftTitle: string | null;
}

export const DEFAULT_PREFERENCES: FeedPreferences = {
  pastDays: 30,
  futureDays: 90,
  includeRotation: true,
  includeVacation: false,
  includeCalendarEvents: false,
  includeBreaks: false,
  includeNotes: false,
  showDepartment: false,
  shiftTitle: null,
};

export interface FeedInput {
  uidNamespace: string;
  today: string; // Stockholm local date
  preferences: FeedPreferences;
  entries: FeedEntry[];
  vacationDates: string[]; // not clipped to the window, so a run keeps its first date as UID
  calendarEvents: FeedCalendarEvent[];
  rotation: Rotation<ShiftTemplate>;
}

export type FeedTime = { kind: 'date'; value: string } | { kind: 'utc'; value: string };

export interface FeedEvent {
  uid: string;
  start: FeedTime;
  end: FeedTime | null; // null = no DTEND (an event with only a start time)
  summary: string;
  description: string | null;
}

export function feedWindow(today: string, prefs: Pick<FeedPreferences, 'pastDays' | 'futureDays'>) {
  const past = clampInt(prefs.pastDays, 0, MAX_PAST_DAYS);
  const future = clampInt(prefs.futureDays, 0, MAX_FUTURE_DAYS);
  return { from: addDays(today, -past), to: addDays(today, future) };
}

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

/** One line of user text: control characters and line breaks become spaces, runs collapse. */
export function cleanText(text: string | null | undefined, max: number): string {
  if (!text) return '';
  // eslint-disable-next-line no-control-regex
  const flat = text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
  return [...flat].slice(0, max).join('');
}

/** Multi-line user text: keeps line breaks (escaped later by the serializer), drops other controls. */
function cleanMultiline(text: string | null | undefined, max: number): string {
  if (!text) return '';
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    // eslint-disable-next-line no-control-regex
    .map((l) => l.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  return [...lines.join('\n')].slice(0, max).join('');
}

function makeUid(kind: string, ns: string, ...parts: (string | number)[]): string {
  return [kind, ns, ...parts].join('-') + '@' + UID_DOMAIN;
}

function timedSpan(date: string, start: string, end: string): { start: FeedTime; end: FeedTime | null } {
  // Same overnight rule as calculateWorkHours: end <= start ends on the next date.
  const endDate = end <= start ? addDays(date, 1) : date;
  const startMs = stockholmToUtcMs(date, start);
  const endMs = stockholmToUtcMs(endDate, end);
  return {
    start: { kind: 'utc', value: formatUtcStamp(startMs) },
    // A start inside the spring-forward gap lands past the gap and can pass a wall-clock end
    // (02:30-03:00 on the switch day). Such a span has no positive length: emit no DTEND,
    // which RFC 5545 reads as an instant, rather than a DTEND before DTSTART.
    end: endMs > startMs ? { kind: 'utc', value: formatUtcStamp(endMs) } : null,
  };
}

/** True when `end` may be written as DTEND for `start`: same value type and strictly later. */
export function isValidEnd(start: FeedTime, end: FeedTime | null): end is FeedTime {
  // Both value types are fixed-width strings ('YYYY-MM-DD', 'YYYYMMDDTHHMMSSZ'), so they order as text.
  return !!end && end.kind === start.kind && end.value > start.value;
}

function allDay(date: string, days = 1): { start: FeedTime; end: FeedTime } {
  return { start: { kind: 'date', value: date }, end: { kind: 'date', value: addDays(date, days) } };
}

function hoursLabel(hours: number): string {
  const rounded = Math.round(hours * 100) / 100;
  return String(rounded).replace('.', ',');
}

function breakLines(entry: { breakPeriods: string | null; breakMinutes: number | null }): string[] {
  if (entry.breakPeriods) {
    try {
      const parsed: unknown = JSON.parse(entry.breakPeriods);
      if (Array.isArray(parsed)) {
        const lines = parsed
          .filter((p): p is { start: string; end: string } =>
            !!p && typeof p.start === 'string' && typeof p.end === 'string' && isValidTime(p.start) && isValidTime(p.end))
          .map((p) => `Rast ${p.start}–${p.end}`);
        if (lines.length > 0) return lines;
      }
    } catch {
      // fall through to break_minutes
    }
  }
  const minutes = entry.breakMinutes ?? 0;
  return minutes > 0 ? [`Rast ${Math.round(minutes)} min`] : [];
}

function joinDescription(lines: string[]): string | null {
  const text = cleanMultiline(lines.join('\n'), DESCRIPTION_MAX);
  return text || null;
}

function hasTimes(e: { startTime: string | null; endTime: string | null }): e is { startTime: string; endTime: string } {
  return !!e.startTime && !!e.endTime && isValidTime(e.startTime) && isValidTime(e.endTime);
}

export function buildFeedEvents(input: FeedInput): FeedEvent[] {
  const { preferences: prefs, uidNamespace: ns, today } = input;
  if (!isValidDate(today)) throw new RangeError(`Invalid today: ${today}`);
  if (!/^[A-Za-z0-9_]{6,32}$/.test(ns)) throw new RangeError('Invalid UID namespace');
  const { from, to } = feedWindow(today, prefs);
  const inWindow = (d: string) => isValidDate(d) && d >= from && d <= to;
  const title = cleanText(prefs.shiftTitle, SUMMARY_MAX) || DEFAULT_SHIFT_TITLE;
  const events: FeedEvent[] = [];

  // Dates that block a projection: any entry type (sick and VAB included) and any vacation day.
  const blocked = new Set<string>();
  for (const e of input.entries) blocked.add(e.date);
  for (const d of input.vacationDates) blocked.add(d);

  // Work entries: collapse identical duplicates (lowest id wins), then group per date.
  const seen = new Map<string, FeedEntry>();
  for (const e of [...input.entries].sort((a, b) => a.id - b.id)) {
    if (e.entryType !== 'work' || !inWindow(e.date)) continue;
    const key = hasTimes(e) ? `${e.date}|${e.startTime}|${e.endTime}` : `${e.date}|h|${e.hours}`;
    if (!seen.has(key)) seen.set(key, e);
  }
  const primaryByDate = new Map<string, number>();
  for (const e of seen.values()) {
    const cur = primaryByDate.get(e.date);
    if (cur === undefined || e.id < cur) primaryByDate.set(e.date, e.id);
  }

  for (const e of seen.values()) {
    const eventUid = primaryByDate.get(e.date) === e.id
      ? makeUid('day', ns, compactDate(e.date))
      : makeUid('te', ns, e.id);
    const department = e.synced && prefs.showDepartment ? cleanText(e.department ?? '', SUMMARY_MAX) : '';
    const lines: string[] = [];
    if (prefs.includeBreaks) lines.push(...breakLines(e));
    // On an imported shift the description starts as the department text; only a user edit makes it a note.
    const note = e.description && !(e.synced && e.description === (e.department ?? null)) ? e.description : null;
    if (prefs.includeNotes && note) lines.push(note);

    if (hasTimes(e)) {
      events.push({
        uid: eventUid,
        ...timedSpan(e.date, e.startTime, e.endTime),
        summary: cleanText(department ? `${title} – ${department}` : title, SUMMARY_MAX),
        description: joinDescription(lines),
      });
    } else {
      const base = `${title} (${hoursLabel(e.hours)}h)`;
      events.push({
        uid: eventUid,
        ...allDay(e.date),
        summary: cleanText(department ? `${base} – ${department}` : base, SUMMARY_MAX),
        description: joinDescription(lines),
      });
    }
  }

  // Rotation projections: from today (never the past), only on dates nothing else claims,
  // and only with a reference date (scheduledShiftFor returns null without one).
  if (prefs.includeRotation) {
    for (let d = today > from ? today : from; d <= to; d = addDays(d, 1)) {
      if (blocked.has(d)) continue;
      const shift = scheduledShiftFor(d, input.rotation);
      if (!shift || !hasTimes(shift)) continue;
      events.push({
        uid: makeUid('day', ns, compactDate(d)),
        ...timedSpan(d, shift.startTime, shift.endTime),
        summary: title,
        description: prefs.includeBreaks ? joinDescription(breakLines({ breakPeriods: null, breakMinutes: shift.breakMinutes })) : null,
      });
    }
  }

  if (prefs.includeVacation) {
    const dates = [...new Set(input.vacationDates.filter(isValidDate))].sort();
    let i = 0;
    while (i < dates.length) {
      let j = i;
      while (j + 1 < dates.length && dates[j + 1] === addDays(dates[j], 1)) j++;
      const first = dates[i];
      const last = dates[j];
      if (last >= from && first <= to) {
        events.push({
          uid: makeUid('vac', ns, compactDate(first)),
          ...allDay(first, j - i + 1),
          summary: 'Semester',
          description: null,
        });
      }
      i = j + 1;
    }
  }

  if (prefs.includeCalendarEvents) {
    for (const ev of input.calendarEvents) {
      if (!inWindow(ev.date)) continue;
      const summary = cleanText(ev.title, SUMMARY_MAX) || 'Händelse';
      const description = prefs.includeNotes ? joinDescription(ev.note ? [ev.note] : []) : null;
      const eventUid = makeUid('ev', ns, ev.id, compactDate(ev.date));
      if (ev.startTime && isValidTime(ev.startTime)) {
        if (ev.endTime && isValidTime(ev.endTime)) {
          events.push({ uid: eventUid, ...timedSpan(ev.date, ev.startTime, ev.endTime), summary, description });
        } else {
          events.push({
            uid: eventUid,
            start: { kind: 'utc', value: formatUtcStamp(stockholmToUtcMs(ev.date, ev.startTime)) },
            end: null,
            summary,
            description,
          });
        }
      } else {
        events.push({ uid: eventUid, ...allDay(ev.date), summary, description });
      }
    }
  }

  return events.sort(compareEvents);
}

function sortKey(t: FeedTime): string {
  // All-day dates sort before timed events on the same date.
  return t.kind === 'date' ? `${compactDate(t.value)}T000000` : t.value.slice(0, 15);
}

function compareEvents(a: FeedEvent, b: FeedEvent): number {
  const ka = sortKey(a.start);
  const kb = sortKey(b.start);
  if (ka !== kb) return ka < kb ? -1 : 1;
  return a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0;
}

/** Hash of what a subscriber sees for one event (UID excluded). Drives SEQUENCE/LAST-MODIFIED. */
export function eventContentHash(e: FeedEvent): string {
  const payload = JSON.stringify([e.start, e.end, e.summary, e.description]);
  return createHash('sha256').update(payload, 'utf8').digest('hex');
}

export interface ItemState {
  hash: string;
  sequence: number;
  lastModified: string; // 'YYYYMMDDTHHMMSSZ'
}

/**
 * The stored state of one feed item after this generation. Unchanged content keeps the
 * previous state exactly (SEQUENCE, LAST-MODIFIED and therefore DTSTAMP and the ETag stay
 * put); changed content advances SEQUENCE by one and stamps `now`.
 */
export function nextItemState(prev: ItemState | null | undefined, hash: string, now: string): ItemState {
  if (!prev) return { hash, sequence: 0, lastModified: now };
  if (prev.hash === hash) return prev;
  return { hash, sequence: prev.sequence + 1, lastModified: now > prev.lastModified ? now : prev.lastModified };
}
