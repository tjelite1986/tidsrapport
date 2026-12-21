'use client';

import PageHeader from '@/components/ui/PageHeader';
import { Fragment, useEffect, useState } from 'react';
import TotalSummaryCard from '@/components/salary/TotalSummaryCard';
import VacationPayTracker from '@/components/salary/VacationPayTracker';
import { generatePayslipPDF, type PayslipDocumentData } from '@/lib/pdf/payslip-generator';

interface DayDetail {
  date: string;
  hours: number;
  basePay: number;
  obResult: { totalOBAmount: number; segments: { hours: number; obPercent: number; obAmount: number }[] } | null;
  overtimePay: number;
  overtimeType: string;
  sickPay: number;
  entryType: string;
  hourlyRate?: number;
  rateOverridden?: boolean;
}

interface OBBreakdownItem {
  percent: number;
  hours: number;
  amount: number;
}

interface SalaryData {
  user: { id: number; name: string; salaryType: string };
  month: string;
  settings: {
    workplaceType: string;
    contractLevel: string;
    taxRate: number;
    vacationPayRate: number;
    vacationPayMode: string;
    taxMode?: string;
    taxTable?: number | null;
  };
  days: DayDetail[];
  totalHours: number;
  workHours: number;
  sickDays: number;
  basePay: number;
  totalOB: number;
  obBreakdown: OBBreakdownItem[];
  overtidMertid: number;
  overtidEnkel: number;
  overtidKvalificerad: number;
  totalOvertimePay: number;
  sickPay: number;
  grossBeforeVacation: number;
  vacationPay: number;
  vacationDaysPay: number;
  vacationDaysCount: number;
  grossPay: number;
  tax: number;
  netPay: number;
  hourlyRate: number;
}

export default function LonPage() {
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const [salary, setSalary] = useState<SalaryData | null>(null);
  const [salaryLoading, setSalaryLoading] = useState(true);
  const [salaryError, setSalaryError] = useState('');
  const [expandedDay, setExpandedDay] = useState<string | null>(null);
  const [includeVacation, setIncludeVacation] = useState(false);
  const [vacationRefreshKey, setVacationRefreshKey] = useState(0);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState('');

  useEffect(() => {
    fetchSalary();
    fetchInclusion();
  }, [month]);

  function getWorkMonth(paymentMonth: string): string {
    const [year, mon] = paymentMonth.split('-').map(Number);
    const d = new Date(year, mon - 2, 1); // month - 1 for 0-index, then - 1 more for previous
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  }

  async function fetchInclusion() {
    const workMonth = getWorkMonth(month);
    const res = await fetch(`/api/vacation-pay-inclusion?month=${workMonth}`);
    if (res.ok) {
      const data = await res.json();
      setIncludeVacation(data.includeInSalary ?? false);
    }
  }

  async function fetchSalary() {
    const workMonth = getWorkMonth(month);
    setSalaryLoading(true);
    setSalaryError('');
    try {
      // /api/salary is always scoped to the session user — admins cannot view
      // other users' pay, so no user selector is offered
      const res = await fetch(`/api/salary?month=${workMonth}`);
      if (!res.ok) throw new Error('fetch failed');
      setSalary(await res.json());
    } catch {
      setSalaryError('Kunde inte hämta löneberäkningen. Kontrollera anslutningen och försök igen.');
    } finally {
      setSalaryLoading(false);
    }
  }

  async function handleToggleVacation() {
    const workMonth = getWorkMonth(month);
    const newValue = !includeVacation;
    setIncludeVacation(newValue);
    await fetch('/api/vacation-pay-inclusion', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ month: workMonth, includeInSalary: newValue }),
    });
    // Hämta om lönedata och semesterpott med ny inställning
    fetchSalary();
    setVacationRefreshKey((k) => k + 1);
  }

  function formatCurrency(amount: number) {
    return new Intl.NumberFormat('sv-SE', { style: 'currency', currency: 'SEK' }).format(amount);
  }

  async function exportPDF() {
    // The slip's header, vacation balances and accumulated columns need more
    // than the month's own calculation, so it is assembled server side.
    setPdfError('');
    setPdfBusy(true);
    try {
      const res = await fetch(`/api/salary/payslip?month=${month}`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setPdfError(body.error || 'Kunde inte hämta lönebeskedet');
        return;
      }
      const payslip: PayslipDocumentData = await res.json();
      generatePayslipPDF(payslip).save(`lonebesked-${month}.pdf`);
    } catch {
      setPdfError('Kunde inte hämta lönebeskedet');
    } finally {
      setPdfBusy(false);
    }
  }

  return (
    <div>
      <PageHeader title="Löneberäkning" />

      <div className="bg-white p-4 sm:p-6 rounded-xl card-3d border border-gray-100 mb-6">
        <div className="flex flex-wrap gap-4">
          <div>
            <label htmlFor="payout-month" className="block text-sm font-medium text-gray-700 mb-1">Utbetalningsmånad</label>
            <input
              id="payout-month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mt-3">
          <p className="text-sm text-gray-500">
            Visar lön för arbetsperiod <strong>{getWorkMonth(month)}</strong>, utbetalas i slutet av <strong>{month}</strong>.
          </p>
          <button
            onClick={fetchSalary}
            className="self-start text-sm text-blue-600 hover:underline flex items-center gap-1"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
            </svg>
            Uppdatera
          </button>
        </div>
      </div>

      {!salary && salaryLoading && (
        <p role="status" className="text-sm text-gray-500">Hämtar löneberäkningen…</p>
      )}
      {!salary && !salaryLoading && salaryError && (
        <div role="alert" className="bg-white p-4 sm:p-6 rounded-xl card-3d border border-red-100">
          <p className="text-sm text-red-700">{salaryError}</p>
          <button
            onClick={fetchSalary}
            className="mt-3 min-h-[44px] px-4 py-2 rounded-lg bg-blue-600 text-white text-sm font-medium hover:bg-blue-700"
          >
            Försök igen
          </button>
        </div>
      )}

      {salary && (
        <div className={`space-y-6 ${salaryLoading ? 'opacity-60' : ''}`} aria-busy={salaryLoading}>
          {/* PDF Export */}
          <div className="flex flex-col sm:flex-row sm:justify-end gap-2">
            {pdfError && <p role="alert" className="text-sm text-red-600 sm:self-center">{pdfError}</p>}
            <button
              onClick={exportPDF}
              disabled={pdfBusy}
              className="bg-white border border-gray-300 text-gray-700 px-4 py-2.5 sm:py-2 rounded-lg hover:bg-gray-50 disabled:opacity-60 text-sm font-medium flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              {pdfBusy ? 'Skapar lönebesked…' : 'Exportera lönebesked (PDF)'}
            </button>
          </div>

          {/* New Summary Card */}
          <TotalSummaryCard
            salary={salary}
            month={getWorkMonth(month)}
            userName={salary.user.name}
            includeVacation={includeVacation}
            onToggleVacation={handleToggleVacation}
          />

          {/* Vacation Pay Tracker */}
          <VacationPayTracker refreshKey={vacationRefreshKey} />

          {/* Daily breakdown */}
          {salary.days.length > 0 && (
            <div className="bg-white p-4 sm:p-6 rounded-xl card-3d border border-gray-100">
              <h2 className="text-lg font-semibold mb-4">Daglig uppdelning</h2>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="bg-gray-50">
                    <tr>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Datum</th>
                      <th className="px-3 py-2 text-left text-xs font-medium text-gray-500 uppercase">Typ</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Timmar</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase hidden sm:table-cell">Grundlön</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase hidden sm:table-cell">OB</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Övertid</th>
                      <th className="px-3 py-2 text-right text-xs font-medium text-gray-500 uppercase">Totalt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {salary.days.map((day, dayIndex) => {
                      const dayTotal = day.basePay + (day.obResult?.totalOBAmount ?? 0) + day.overtimePay + day.sickPay;
                      const rowKey = `${day.date}-${dayIndex}`; // a split day has two entries on one date
                      const expanded = expandedDay === rowKey;
                      const obSegments = (day.obResult?.segments ?? []).filter((seg) => seg.obAmount > 0);
                      return (
                        <Fragment key={rowKey}>
                        <tr
                          className="cursor-pointer hover:bg-gray-50"
                          onClick={() => setExpandedDay(expanded ? null : rowKey)}
                        >
                          <td className="px-3 py-2">
                            <button
                              type="button"
                              aria-expanded={expanded}
                              aria-label={`${expanded ? 'Dölj' : 'Visa'} detaljer för ${day.date}`}
                              className="inline-flex items-center gap-1 min-h-[44px] sm:min-h-0"
                              onClick={(e) => {
                                e.stopPropagation();
                                setExpandedDay(expanded ? null : rowKey);
                              }}
                            >
                              <span aria-hidden="true" className={`inline-block transition-transform ${expanded ? 'rotate-90' : ''}`}>›</span>
                              {day.date}
                            </button>
                          </td>
                          <td className="px-3 py-2">
                            <span className={`text-xs px-1.5 py-0.5 rounded ${
                              day.entryType === 'sick' ? 'bg-red-100 text-red-700' :
                              day.entryType === 'vab' ? 'bg-orange-100 text-orange-700' :
                              'bg-green-100 text-green-700'
                            }`}>
                              {day.entryType === 'sick' ? 'Sjuk' : day.entryType === 'vab' ? 'VAB' : 'Arbete'}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-right">{day.hours.toFixed(2)}h</td>
                          <td className="px-3 py-2 text-right hidden sm:table-cell">{formatCurrency(day.basePay)}</td>
                          <td className="px-3 py-2 text-right hidden sm:table-cell">
                            {day.obResult && day.obResult.totalOBAmount > 0
                              ? formatCurrency(day.obResult.totalOBAmount)
                              : '-'}
                          </td>
                          <td className="px-3 py-2 text-right">
                            {day.overtimePay > 0 ? formatCurrency(day.overtimePay) : '-'}
                          </td>
                          <td className="px-3 py-2 text-right font-medium">{formatCurrency(dayTotal)}</td>
                        </tr>
                        {expanded && (
                          <tr className="bg-gray-50">
                            <td colSpan={7} className="px-3 py-3">
                              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-2 text-sm">
                                <div>
                                  <dt className="text-gray-500">Timmar</dt>
                                  <dd>{day.hours.toFixed(2)}h</dd>
                                </div>
                                {day.hourlyRate !== undefined && (
                                  <div>
                                    <dt className="text-gray-500">Timlön{day.rateOverridden ? ' (egen för passet)' : ''}</dt>
                                    <dd>{formatCurrency(day.hourlyRate)}</dd>
                                  </div>
                                )}
                                <div>
                                  <dt className="text-gray-500">Grundlön</dt>
                                  <dd>{formatCurrency(day.basePay)}</dd>
                                </div>
                                {day.sickPay > 0 && (
                                  <div>
                                    <dt className="text-gray-500">Sjuklön</dt>
                                    <dd>{formatCurrency(day.sickPay)}</dd>
                                  </div>
                                )}
                                {day.overtimePay > 0 && (
                                  <div>
                                    <dt className="text-gray-500">Övertid</dt>
                                    <dd>{formatCurrency(day.overtimePay)}</dd>
                                  </div>
                                )}
                                {obSegments.map((seg, i) => (
                                  <div key={i}>
                                    <dt className="text-gray-500">OB {seg.obPercent}%</dt>
                                    <dd>{seg.hours.toFixed(2)}h · {formatCurrency(seg.obAmount)}</dd>
                                  </div>
                                ))}
                                <div>
                                  <dt className="text-gray-500">Totalt</dt>
                                  <dd className="font-medium">{formatCurrency(dayTotal)}</dd>
                                </div>
                              </dl>
                            </td>
                          </tr>
                        )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
