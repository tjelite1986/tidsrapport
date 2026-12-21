'use client';

import { useMemo } from 'react';
import { getWeekNumber } from '@/lib/calculations/time-utils';
import { scheduledShiftFor } from '@/lib/schedule/rotation';
import { getHolidays } from '@/lib/calculations/holidays';

interface CalendarEntry {
  id: number;
  date: string;
  hours: number;
  startTime: string | null;
  endTime: string | null;
  entryType: string;
  projectName: string;
  pay?: { grossPay: number } | null;
}

interface ScheduleEntry {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  breakMinutes: number;
}

interface VacationDay {
  date: string;
  dailyPay: number;
  note: string | null;
}

interface CalendarEvent {
  id: number;
  date: string;
  startTime: string | null;
  endTime: string | null;
  title: string;
  note: string | null;
  recurrence?: string;
}

interface Props {
  year: number;
  month: number; // 0-indexed
  entries: CalendarEntry[];
  vacationDays?: VacationDay[];
  events?: CalendarEvent[];
  onEventClick?: (event: CalendarEvent) => void;
  onDayClick: (date: string, entries: CalendarEntry[]) => void;
  onEntryClick: (entry: CalendarEntry) => void;
  onPrev: () => void;
  onNext: () => void;
  scheduleA?: ScheduleEntry[];
  scheduleB?: ScheduleEntry[];
  scheduleC?: ScheduleEntry[];
  scheduleD?: ScheduleEntry[];
  referenceDate?: string | null;
  weekCount?: 2 | 4;
  /** A day to point out, e.g. the one a notice links to */
  highlightDate?: string | null;
  /**
   * The month's gross from the shared salary computation (calendar-data
   * `months`), identical to /lon. Falls back to summing entry gross when
   * not provided.
   */
  monthGrossPay?: number | null;
  /**
   * Paid semesterersättning included in monthGrossPay (calendar-data
   * `months[].vacationPayPaid`). Shown as a separate "varav" row so the
   * ~12% inside the gross total is visible without double-counting it.
   */
  monthVacationPayPaid?: number | null;
}

const dayHeaders = ['Mån', 'Tis', 'Ons', 'Tor', 'Fre', 'Lör', 'Sön'];
const monthNames = ['Januari', 'Februari', 'Mars', 'April', 'Maj', 'Juni', 'Juli', 'Augusti', 'September', 'Oktober', 'November', 'December'];

function formatCurrency(amount: number) {
  return new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK', maximumFractionDigits: 0 }).format(amount);
}

export default function CalendarMonthView({
  year, month, entries, vacationDays = [], events = [], onEventClick, onDayClick, onEntryClick, onPrev, onNext,
  scheduleA, scheduleB, scheduleC, scheduleD, referenceDate, weekCount, highlightDate, monthGrossPay, monthVacationPayPaid,
}: Props) {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const holidayMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const h of getHolidays(year)) {
      if (!h.halfDay) map.set(h.date, h.name);
    }
    return map;
  }, [year]);

  // Build calendar grid
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const startDow = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1; // 0=Mon

  const weeks: (string | null)[][] = [];
  let currentWeek: (string | null)[] = new Array(startDow).fill(null);

  for (let day = 1; day <= lastDay.getDate(); day++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    currentWeek.push(dateStr);
    if (currentWeek.length === 7) {
      weeks.push(currentWeek);
      currentWeek = [];
    }
  }
  if (currentWeek.length > 0) {
    while (currentWeek.length < 7) currentWeek.push(null);
    weeks.push(currentWeek);
  }

  function getScheduledEntry(dateStr: string): ScheduleEntry | null {
    return scheduledShiftFor(dateStr, { A: scheduleA, B: scheduleB, C: scheduleC, D: scheduleD, referenceDate, weekCount });
  }

  const totalHours = entries.reduce((sum, e) => sum + e.hours, 0);
  const totalPay = monthGrossPay ?? entries.reduce((sum, e) => sum + (e.pay?.grossPay ?? 0), 0);

  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-3">
        <button onClick={onPrev} aria-label="Föregående månad" className="text-blue-600 hover:underline text-sm shrink-0">&larr;<span className="hidden sm:inline"> Föregående</span></button>
        <span className="text-base sm:text-lg font-semibold text-center">{monthNames[month]} {year}</span>
        <button onClick={onNext} aria-label="Nästa månad" className="text-blue-600 hover:underline text-sm shrink-0"><span className="hidden sm:inline">Nästa </span>&rarr;</button>
      </div>

      {/* Narrow week-number column on phones so all seven days fit without scrolling */}
      <div className="border rounded-lg overflow-hidden">
        {/* Header */}
        <div className="grid grid-cols-[1.25rem_repeat(7,minmax(0,1fr))] sm:grid-cols-8 bg-gray-100 border-b">
          <div className="py-2 sm:p-2 text-xs font-medium text-gray-500 text-center">V</div>
          {dayHeaders.map((d) => (
            <div key={d} className="py-2 sm:p-2 text-[11px] sm:text-xs font-medium text-gray-500 text-center">{d}</div>
          ))}
        </div>

        {/* Weeks */}
        {weeks.map((week, wi) => {
          const firstDateInWeek = week.find((d) => d !== null);
          const weekNum = firstDateInWeek ? getWeekNumber(new Date(firstDateInWeek + 'T12:00:00')) : '';

          return (
            <div key={wi} className="grid grid-cols-[1.25rem_repeat(7,minmax(0,1fr))] sm:grid-cols-8 border-b last:border-b-0">
              <div className="sm:p-1 text-[10px] sm:text-xs text-gray-400 text-center flex items-start justify-center pt-2">{weekNum}</div>
              {week.map((dateStr, di) => {
                if (!dateStr) return <div key={di} className="p-1 bg-gray-50 min-h-[60px]" />;

                const dayEntries = entries.filter((e) => e.date === dateStr);
                const dayTotal = dayEntries.reduce((sum, e) => sum + e.hours, 0);
                const dayPay = dayEntries.reduce((sum, e) => sum + (e.pay?.grossPay ?? 0), 0);
                const isToday = dateStr === today;
                const holidayName = holidayMap.get(dateStr) ?? null;
                const isHoliday = holidayName !== null;
                const isSunday = di === 6 || isHoliday;
                const isSaturday = di === 5 && !isHoliday;
                const dayNum = parseInt(dateStr.slice(8));
                const schedEntry = getScheduledEntry(dateStr);
                const hasScheduleOnly = dayTotal === 0 && schedEntry !== null;
                const hasSick = dayEntries.some((e) => e.entryType === 'sick');
                const hasVab = dayEntries.some((e) => e.entryType === 'vab');
                const vacDay = vacationDays.find((v) => v.date === dateStr);
                const dayEvents = events.filter((ev) => ev.date === dateStr);

                return (
                  <div
                    key={di}
                    id={`cal-day-${dateStr}`}
                    onClick={() => onDayClick(dateStr, dayEntries)}
                    className={`p-0.5 sm:p-1 min-h-[60px] min-w-0 overflow-hidden cursor-pointer border-l transition-colors ${
                      isToday ? 'bg-indigo-50' :
                      hasSick ? 'bg-red-100' :
                      hasVab ? 'bg-orange-100' :
                      isSunday ? 'bg-pink-50/50' :
                      isSaturday ? 'bg-purple-50/50' :
                      hasScheduleOnly ? 'hover:bg-gray-100' :
                      'hover:bg-gray-50'
                    }${dateStr === highlightDate ? ' relative ring-2 ring-inset ring-amber-400' : ''}`}
                  >
                    <div className={`text-xs font-medium mb-0.5 ${
                      isToday ? 'bg-indigo-600 text-white rounded-full w-5 h-5 flex items-center justify-center' :
                      isSunday ? 'text-pink-600' :
                      isSaturday ? 'text-purple-600' :
                      'text-gray-700'
                    }`}>{dayNum}</div>

                    {holidayName && (
                      <div className="text-[8px] text-pink-600 font-medium leading-tight break-words" title={holidayName}>
                        {holidayName}
                      </div>
                    )}

                    {vacDay && (
                      <div className="mt-0.5 bg-teal-100 border border-teal-300 rounded px-1 py-0.5">
                        <div className="text-[8px] text-teal-700 font-semibold leading-none">Semester</div>
                        {vacDay.dailyPay > 0 && (
                          <div className="text-[8px] text-teal-600 leading-tight">{Math.round(vacDay.dailyPay).toLocaleString('sv-SE')} kr</div>
                        )}
                      </div>
                    )}

                    {dayEntries.length > 0 && (
                      <div className="space-y-0.5">
                        {dayEntries.slice(0, 2).map((entry) => (
                          <div
                            key={entry.id}
                            onClick={(e) => { e.stopPropagation(); onEntryClick(entry); }}
                            className="cursor-pointer hover:bg-white/60 rounded px-0.5"
                          >
                            {entry.startTime && entry.endTime && (
                              <div className={`text-[9px] font-medium leading-[1.1] ${
                                isToday ? 'text-indigo-700' :
                                isSunday ? 'text-pink-700' :
                                isSaturday ? 'text-purple-700' :
                                'text-gray-700'
                              }`}>
                                <div>{entry.startTime}</div>
                                <div>–{entry.endTime}</div>
                              </div>
                            )}
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className={`text-[9px] font-bold ${
                                isToday ? 'text-indigo-600' :
                                isSunday ? 'text-pink-600' :
                                isSaturday ? 'text-purple-600' :
                                'text-blue-600'
                              }`}>{entry.hours.toFixed(2)}h</span>
                              {(entry.pay?.grossPay ?? 0) > 0 && (
                                <span className="text-[8px] text-green-700">
                                  {Math.round(entry.pay!.grossPay).toLocaleString('sv-SE')} kr
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                        {dayEntries.length > 2 && (
                          <div className="text-[8px] text-gray-400 pl-0.5">+{dayEntries.length - 2} till</div>
                        )}
                        {dayEntries.length > 1 && (
                          <div className="text-[8px] text-gray-500 border-t border-gray-100 pt-0.5 pl-0.5">
                            <span className="font-medium">{dayTotal.toFixed(2)}h</span>
                            {dayPay > 0 && <span className="text-green-700 ml-1">{Math.round(dayPay).toLocaleString('sv-SE')} kr</span>}
                          </div>
                        )}
                      </div>
                    )}

                    {dayEvents.length > 0 && (
                      <div className="mt-0.5 space-y-0.5">
                        {dayEvents.map((ev) => (
                          <div
                            key={ev.id}
                            onClick={(e) => { e.stopPropagation(); onEventClick?.(ev); }}
                            title={ev.title}
                            className="text-[8px] leading-tight px-0.5 rounded bg-sky-100 border border-sky-300 text-sky-800 hover:bg-sky-200 cursor-pointer truncate"
                          >
                            {ev.recurrence && ev.recurrence !== 'none' ? '↻' : ''}{ev.startTime ? `${ev.startTime} ` : ''}{ev.title}
                          </div>
                        ))}
                      </div>
                    )}

                    {hasScheduleOnly && (
                      <div className="mt-0.5 border border-dashed border-gray-300 rounded px-1 py-0.5 bg-white/60">
                        <div className="text-[8px] text-gray-400 leading-none">Schema</div>
                        <div className="text-[9px] text-gray-500 font-medium leading-tight">{schedEntry!.startTime}–{schedEntry!.endTime}</div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 mt-3 text-sm text-gray-600 bg-gray-50 rounded-lg p-3">
        <span>Totalt: <strong className="text-blue-600">{totalHours.toFixed(2)}h</strong></span>
        <span>{entries.length} registreringar</span>
        {totalPay > 0 && <span>Brutto: <strong className="text-green-600">{formatCurrency(totalPay)}</strong></span>}
        {(monthVacationPayPaid ?? 0) > 0 && (
          <span className="w-full text-xs text-gray-500">
            varav semesterersättning: {formatCurrency(monthVacationPayPaid!)} (ingår i bruttobeloppet)
          </span>
        )}
      </div>
    </div>
  );
}
