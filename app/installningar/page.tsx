'use client';

import { useEffect, useState } from 'react';
import { getWeekType } from '@/lib/calculations/time-utils';
import { scheduledShiftFor } from '@/lib/schedule/rotation';
import DatePicker from '@/components/DatePicker';
import TimePicker from '@/components/TimePicker';

import PageHeader from '@/components/ui/PageHeader';
import Collapsible from '@/components/ui/Collapsible';
import CalendarConnect from '@/components/settings/CalendarConnect';
const contractOptions = [
  { value: '16ar', label: '16 år (101,48 kr/h)' },
  { value: '17ar', label: '17 år (103,95 kr/h)' },
  { value: '18ar', label: '18 år (155,51 kr/h)' },
  { value: '19ar', label: '19 år (157,44 kr/h)' },
  { value: '1ar_erf', label: '1 års erfarenhet (160,95 kr/h)' },
  { value: '2ar', label: '2 års erfarenhet (162,98 kr/h)' },
  { value: '3plus', label: '3+ års erfarenhet (165,84 kr/h)' },
];

const dayNames = ['Måndag', 'Tisdag', 'Onsdag', 'Torsdag', 'Fredag', 'Lördag', 'Söndag'];

interface Template {
  id: number;
  name: string;
  startTime: string;
  endTime: string;
  breakMinutes: number;
}

interface ScheduleEntry {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  breakMinutes: number;
}

function emptyWeek(): ScheduleEntry[] {
  return Array.from({ length: 7 }, (_, i) => ({ dayOfWeek: i, startTime: '', endTime: '', breakMinutes: 0 }));
}

const monthNames = ['Januari','Februari','Mars','April','Maj','Juni','Juli','Augusti','September','Oktober','November','December'];

const WEEK_COLORS: Record<'A' | 'B' | 'C' | 'D', { bg: string; border: string; text: string; badge: string }> = {
  A: { bg: 'bg-blue-100',   border: 'border-blue-300',   text: 'text-blue-700',   badge: 'bg-blue-300 border-blue-400' },
  B: { bg: 'bg-purple-100', border: 'border-purple-300', text: 'text-purple-700', badge: 'bg-purple-300 border-purple-400' },
  C: { bg: 'bg-teal-100',   border: 'border-teal-300',   text: 'text-teal-700',   badge: 'bg-teal-300 border-teal-400' },
  D: { bg: 'bg-amber-100',  border: 'border-amber-300',  text: 'text-amber-700',  badge: 'bg-amber-300 border-amber-400' },
};

function ScheduleMonthPreview({
  referenceDate,
  scheduleA,
  scheduleB,
  scheduleC,
  scheduleD,
  weekCount,
}: {
  referenceDate: string;
  scheduleA: ScheduleEntry[];
  scheduleB: ScheduleEntry[];
  scheduleC: ScheduleEntry[];
  scheduleD: ScheduleEntry[];
  weekCount: 2 | 4;
}) {
  const [previewDate, setPreviewDate] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const { year, month } = previewDate;
  const firstDay = new Date(year, month, 1);
  const lastDay = new Date(year, month + 1, 0);
  const firstWeekday = firstDay.getDay() === 0 ? 6 : firstDay.getDay() - 1;

  const schedules = { A: scheduleA, B: scheduleB, C: scheduleC, D: scheduleD };

  const days: { date: string; weekType: 'A' | 'B' | 'C' | 'D'; entry: ScheduleEntry | null; beforeStart: boolean }[] = [];
  for (let d = 1; d <= lastDay.getDate(); d++) {
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    const beforeStart = dateStr < referenceDate;
    const wt = getWeekType(dateStr, referenceDate, weekCount);
    const entry = scheduledShiftFor(dateStr, { ...schedules, referenceDate, weekCount });
    days.push({ date: dateStr, weekType: wt, entry, beforeStart });
  }

  const visibleWeeks = weekCount === 4 ? (['A', 'B', 'C', 'D'] as const) : (['A', 'B'] as const);

  return (
    <div className="mt-6 border border-blue-200 rounded-lg p-4 bg-blue-50">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-semibold text-blue-800">Månadspreview</h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPreviewDate(({ year, month }) => month === 0 ? { year: year - 1, month: 11 } : { year, month: month - 1 })}
            className="px-2 py-0.5 rounded text-blue-700 hover:bg-blue-100 text-lg font-bold"
          >
            ‹
          </button>
          <span className="text-sm font-medium text-blue-800 w-36 text-center">{monthNames[month]} {year}</span>
          <button
            type="button"
            onClick={() => setPreviewDate(({ year, month }) => month === 11 ? { year: year + 1, month: 0 } : { year, month: month + 1 })}
            className="px-2 py-0.5 rounded text-blue-700 hover:bg-blue-100 text-lg font-bold"
          >
            ›
          </button>
        </div>
      </div>

      <div className="grid grid-cols-7 gap-1 mb-1">
        {['Mån','Tis','Ons','Tor','Fre','Lör','Sön'].map((d) => (
          <div key={d} className="text-center text-xs font-medium text-gray-500 py-1">{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: firstWeekday }, (_, i) => <div key={`empty-${i}`} />)}
        {days.map(({ date, weekType, entry, beforeStart }) => {
          const dayNum = parseInt(date.split('-')[2]);
          const c = beforeStart
            ? { bg: 'bg-gray-50', border: 'border-gray-200', text: 'text-gray-400', badge: '' }
            : WEEK_COLORS[weekType];
          return (
            <div
              key={date}
              className={`rounded p-1 text-center min-h-[52px] flex flex-col items-center justify-start border ${c.bg} ${c.border}`}
            >
              <div className="flex items-center gap-0.5">
                <span className={`text-xs font-medium ${beforeStart ? 'text-gray-400' : 'text-gray-700'}`}>{dayNum}</span>
                {!beforeStart && <span className={`text-xs font-bold ${c.text}`}>{weekType}</span>}
              </div>
              {beforeStart ? (
                <span className="text-xs text-gray-300 mt-0.5">—</span>
              ) : entry ? (
                <span className="text-xs text-gray-600 leading-tight mt-0.5">{entry.startTime}–{entry.endTime}</span>
              ) : (
                <span className="text-xs text-gray-400 mt-0.5">Ledigt</span>
              )}
            </div>
          );
        })}
      </div>

      <div className="flex flex-wrap gap-3 mt-3">
        {visibleWeeks.map((w) => (
          <div key={w} className="flex items-center gap-1.5">
            <div className={`w-3 h-3 rounded border ${WEEK_COLORS[w].badge}`} />
            <span className="text-xs text-gray-600">Vecka {w}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

interface BreakRule { minHours: number; breakMinutes: number; }

export default function InstallningarPage() {
  const [departments, setDepartments] = useState<string[]>([]);
  const [newDepartment, setNewDepartment] = useState('');
  const [deleteAllConfirm, setDeleteAllConfirm] = useState(false);
  const [deleteAllDone, setDeleteAllDone] = useState(false);
  const [autoBreakRules, setAutoBreakRules] = useState<BreakRule[]>([]);
  const [rateHistory, setRateHistory] = useState<{ effectiveFrom: string; hourlyRate: number | null; note: string }[]>([]);
  const [settings, setSettings] = useState({
    workplaceType: 'none',
    contractLevel: '3plus',
    taxRate: 30,
    vacationPayRate: 12,
    vacationPayMode: 'included',
    workingHoursPerMonth: 160,
    autoBreakCalc: true,
    employeeName: '',
    employerName: '',
    defaultStartTime: '',
    defaultEndTime: '',
    calendarViewDefault: 'week',
    taxMode: 'percentage' as string,
    taxTable: null as number | null,
    municipality: '' as string,
    salaryMode: 'contract' as string,
    customHourlyRate: null as number | null,
    fixedMonthlySalary: null as number | null,
    employeeNumber: '',
    employerOrgNumber: '',
    employerAddress: '',
    employerZipCity: '',
    employeeAddress: '',
    employeeZipCity: '',
    bankAccount: '',
    paydayDay: 25,
    payslipMessage: '',
    employerFeeRate: 31.42,
  });
  const [municipalities, setMunicipalities] = useState<{ name: string; taxRate: number; tableNumber: number }[]>([]);
  const [municipalitySearch, setMunicipalitySearch] = useState('');
  // The confirmation names what was saved: settings and the weekly schedule save separately.
  const [saved, setSaved] = useState<string | null>(null);
  const [saveError, setSaveError] = useState('');
  const [templates, setTemplates] = useState<Template[]>([]);
  const [newTemplate, setNewTemplate] = useState({ name: '', startTime: '08:00', endTime: '17:00', breakMinutes: 60 });
  const [scheduleA, setScheduleA] = useState<ScheduleEntry[]>(emptyWeek());
  const [scheduleB, setScheduleB] = useState<ScheduleEntry[]>(emptyWeek());
  const [scheduleC, setScheduleC] = useState<ScheduleEntry[]>(emptyWeek());
  const [scheduleD, setScheduleD] = useState<ScheduleEntry[]>(emptyWeek());
  const [referenceDate, setReferenceDate] = useState<string>('');
  const [weekCount, setWeekCount] = useState<2 | 4>(2);
  const [activeScheduleTab, setActiveScheduleTab] = useState<'A' | 'B' | 'C' | 'D'>('A');

  useEffect(() => {
    fetch('/api/settings').then((r) => r.json()).then((data) => {
      setSettings({
        workplaceType: data.workplaceType || 'none',
        contractLevel: data.contractLevel || '3plus',
        taxRate: data.taxRate ?? 30,
        vacationPayRate: data.vacationPayRate ?? 12,
        vacationPayMode: data.vacationPayMode || 'included',
        workingHoursPerMonth: data.workingHoursPerMonth ?? 160,
        autoBreakCalc: data.autoBreakCalc ?? true,
        employeeName: data.employeeName || '',
        employerName: data.employerName || '',
        defaultStartTime: data.defaultStartTime || '',
        defaultEndTime: data.defaultEndTime || '',
        calendarViewDefault: data.calendarViewDefault || 'week',
        taxMode: data.taxMode || 'percentage',
        taxTable: data.taxTable ?? null,
        municipality: data.municipality || '',
        salaryMode: data.salaryMode || 'contract',
        customHourlyRate: data.customHourlyRate ?? null,
        fixedMonthlySalary: data.fixedMonthlySalary ?? null,
        employeeNumber: data.employeeNumber || '',
        employerOrgNumber: data.employerOrgNumber || '',
        employerAddress: data.employerAddress || '',
        employerZipCity: data.employerZipCity || '',
        employeeAddress: data.employeeAddress || '',
        employeeZipCity: data.employeeZipCity || '',
        bankAccount: data.bankAccount || '',
        paydayDay: data.paydayDay ?? 25,
        payslipMessage: data.payslipMessage || '',
        employerFeeRate: data.employerFeeRate ?? 31.42,
      });
      if (data.municipality) setMunicipalitySearch(data.municipality);
      try { setDepartments(JSON.parse(data.departments || '[]')); } catch { setDepartments([]); }
      try { setAutoBreakRules(JSON.parse(data.autoBreakRules || '[]')); } catch { setAutoBreakRules([]); }
      try {
        const rh = JSON.parse(data.hourlyRateHistory || '[]');
        setRateHistory(Array.isArray(rh) ? rh.map((r: any) => ({ effectiveFrom: r.effectiveFrom, hourlyRate: r.hourlyRate, note: r.note ?? '' })) : []);
      } catch { setRateHistory([]); }
    });
    fetch('/api/municipalities').then((r) => r.json()).then(setMunicipalities);
    fetch('/api/templates').then((r) => r.json()).then(setTemplates);
    fetch('/api/schedule').then((r) => r.json()).then((data) => {
      setScheduleA(data.scheduleA || emptyWeek());
      setScheduleB(data.scheduleB || emptyWeek());
      setScheduleC(data.scheduleC || emptyWeek());
      setScheduleD(data.scheduleD || emptyWeek());
      setReferenceDate(data.referenceDate || '');
      setWeekCount(data.weekCount === 4 ? 4 : 2);
    });
  }, []);

  async function saveSettings() {
    setSaveError('');
    const incompleteRateRows = rateHistory.filter((r) => !r.effectiveFrom || typeof r.hourlyRate !== 'number').length;
    if (incompleteRateRows > 0) {
      setSaveError(`${incompleteRateRows} rad(er) i lönehistoriken saknar datum eller timlön — fyll i eller ta bort dem innan du sparar.`);
      return;
    }
    const res = await fetch('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...settings,
        departments: JSON.stringify(departments),
        autoBreakRules: JSON.stringify(autoBreakRules),
        hourlyRateHistory: JSON.stringify(
          rateHistory
            .filter((r) => r.effectiveFrom && typeof r.hourlyRate === 'number')
            .map((r) => ({ effectiveFrom: r.effectiveFrom, hourlyRate: r.hourlyRate as number, note: r.note?.trim() || undefined })),
        ),
      }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setSaveError(err.error || 'Kunde inte spara inställningarna');
      return;
    }
    setSaved('Inställningarna sparades.');
    setTimeout(() => setSaved(null), 2000);
  }

  function addDepartment() {
    const trimmed = newDepartment.trim();
    if (!trimmed || departments.includes(trimmed)) return;
    setDepartments([...departments, trimmed]);
    setNewDepartment('');
  }

  function removeDepartment(name: string) {
    setDepartments(departments.filter((d) => d !== name));
  }

  function addRatePeriod() {
    setRateHistory([...rateHistory, { effectiveFrom: '', hourlyRate: null, note: '' }]);
  }

  function updateRatePeriod(index: number, patch: Partial<{ effectiveFrom: string; hourlyRate: number | null; note: string }>) {
    setRateHistory(rateHistory.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  }

  function removeRatePeriod(index: number) {
    setRateHistory(rateHistory.filter((_, i) => i !== index));
  }

  async function addTemplate() {
    if (!newTemplate.name || !newTemplate.startTime || !newTemplate.endTime) return;
    const res = await fetch('/api/templates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newTemplate),
    });
    if (res.ok) {
      const t = await res.json();
      setTemplates([...templates, t]);
      setNewTemplate({ name: '', startTime: '08:00', endTime: '17:00', breakMinutes: 60 });
    }
  }

  async function deleteTemplate(id: number) {
    await fetch(`/api/templates?id=${id}`, { method: 'DELETE' });
    setTemplates(templates.filter((t) => t.id !== id));
  }

  async function deleteAllEntries() {
    await fetch('/api/time-entries?all=true', { method: 'DELETE' });
    setDeleteAllConfirm(false);
    setDeleteAllDone(true);
    setTimeout(() => setDeleteAllDone(false), 4000);
  }

  async function saveSchedule() {
    setSaveError('');
    const res = await fetch('/api/schedule', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scheduleA, scheduleB, scheduleC, scheduleD, referenceDate: referenceDate || null, weekCount }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      setSaveError(err.error || 'Kunde inte spara schemat');
      return;
    }
    setSaved('Veckoschemat sparades.');
    setTimeout(() => setSaved(null), 2000);
  }

  function updateScheduleDay(weekType: 'A' | 'B' | 'C' | 'D', index: number, field: string, value: string | number) {
    const setters = { A: setScheduleA, B: setScheduleB, C: setScheduleC, D: setScheduleD };
    const current = { A: scheduleA, B: scheduleB, C: scheduleC, D: scheduleD }[weekType];
    const updated = [...current];
    updated[index] = { ...updated[index], [field]: value };
    setters[weekType](updated);
  }

  return (
    <div>
      <PageHeader title="Inställningar" />

      {saveError && (
        <div className="bg-red-50 text-red-700 p-3 rounded mb-4 text-sm">{saveError}</div>
      )}
      {saved && (
        <div className="bg-green-50 text-green-700 p-3 rounded mb-4 text-sm">{saved}</div>
      )}

      {/* Personal info */}
      <Collapsible title="Personuppgifter" description="Namn och arbetsgivare" defaultOpen className="mb-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Anställd (namn)</label>
            <input
              type="text"
              value={settings.employeeName}
              onChange={(e) => setSettings({ ...settings, employeeName: e.target.value })}
              placeholder="Ditt namn (visas på lönebesked)"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Arbetsgivare</label>
            <input
              type="text"
              value={settings.employerName}
              onChange={(e) => setSettings({ ...settings, employerName: e.target.value })}
              placeholder="Företagsnamn (visas på lönebesked)"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </Collapsible>

      {/* Payslip header/footer data */}
      <Collapsible title="Uppgifter på lönebeskedet" className="mb-4">
        <p className="text-sm text-gray-500 mb-4">
          Fylls i på det lönebesked som exporteras från Lön-sidan. Påverkar inte löneberäkningen.
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Anställningsnummer</label>
            <input
              type="text"
              value={settings.employeeNumber}
              onChange={(e) => setSettings({ ...settings, employeeNumber: e.target.value })}
              placeholder="t.ex. 62290"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Organisationsnummer</label>
            <input
              type="text"
              value={settings.employerOrgNumber}
              onChange={(e) => setSettings({ ...settings, employerOrgNumber: e.target.value })}
              placeholder="t.ex. 556297-3320"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Din adress</label>
            <input
              type="text"
              value={settings.employeeAddress}
              onChange={(e) => setSettings({ ...settings, employeeAddress: e.target.value })}
              placeholder="Gatuadress"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Ditt postnr och ort</label>
            <input
              type="text"
              value={settings.employeeZipCity}
              onChange={(e) => setSettings({ ...settings, employeeZipCity: e.target.value })}
              placeholder="t.ex. 462 50 Vänersborg"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Arbetsgivarens adress</label>
            <input
              type="text"
              value={settings.employerAddress}
              onChange={(e) => setSettings({ ...settings, employerAddress: e.target.value })}
              placeholder="Gatuadress"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Arbetsgivarens postnr och ort</label>
            <input
              type="text"
              value={settings.employerZipCity}
              onChange={(e) => setSettings({ ...settings, employerZipCity: e.target.value })}
              placeholder="t.ex. 433 33 Partille"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Bankkontonummer</label>
            <input
              type="text"
              value={settings.bankAccount}
              onChange={(e) => setSettings({ ...settings, bankAccount: e.target.value })}
              placeholder="Clearing-kontonummer"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Utbetalningsdag</label>
            <input
              type="number"
              min={1}
              max={31}
              value={settings.paydayDay}
              onChange={(e) => setSettings({ ...settings, paydayDay: parseInt(e.target.value) || 25 })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="text-xs text-gray-500 mt-1">Dag i utbetalningsmånaden. Kortare månader kapas till sista dagen.</p>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Arbetsgivaravgift (%)</label>
            <input
              type="number"
              step="0.01"
              min={0}
              max={100}
              value={settings.employerFeeRate}
              onChange={(e) => setSettings({ ...settings, employerFeeRate: parseFloat(e.target.value) || 0 })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="text-xs text-gray-500 mt-1">Visas som &quot;Månadens sociala avgifter&quot;. Standard 31,42 %.</p>
          </div>
          <div className="col-span-1 md:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-1">Meddelande</label>
            <textarea
              rows={3}
              value={settings.payslipMessage}
              onChange={(e) => setSettings({ ...settings, payslipMessage: e.target.value })}
              placeholder="Text som skrivs ut under lönespecifikationens rader"
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </Collapsible>

      {/* Salary settings */}
      <Collapsible title="Löne- och OB-inställningar" description="Lönetyp, timlön, OB, skatt och raster" className="mb-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">

          {/* Lönetyp-väljare */}
          <div className="col-span-1 md:col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-2">Lönetyp</label>
            <div className="flex flex-col sm:flex-row gap-2">
              {[
                { value: 'contract', label: 'Avtalsenlig timlön', desc: 'Timlön enligt Handels avtalsnivå' },
                { value: 'hourly',   label: 'Individuell timlön', desc: 'Ange din timlön manuellt i kr/h' },
                { value: 'fixed_plus', label: 'Fast lön + tillägg', desc: 'Fast månadslön, OB och övertid ovanpå' },
              ].map((opt) => (
                <label
                  key={opt.value}
                  className={`flex-1 border rounded-lg p-3 cursor-pointer transition-colors ${
                    settings.salaryMode === opt.value
                      ? 'border-blue-500 bg-blue-50'
                      : 'border-gray-200 hover:border-gray-300 bg-white'
                  }`}
                >
                  <input
                    type="radio"
                    name="salaryMode"
                    value={opt.value}
                    checked={settings.salaryMode === opt.value}
                    onChange={(e) => setSettings({ ...settings, salaryMode: e.target.value })}
                    className="sr-only"
                  />
                  <div className="text-sm font-medium text-gray-800">{opt.label}</div>
                  <div className="text-xs text-gray-500 mt-0.5">{opt.desc}</div>
                </label>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Arbetsplatstyp</label>
            <select
              value={settings.workplaceType}
              onChange={(e) => setSettings({ ...settings, workplaceType: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="none">Ingen OB</option>
              <option value="butik">Butik</option>
              <option value="lager">Lager</option>
            </select>
          </div>

          {settings.salaryMode === 'contract' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Avtalsnivå</label>
              <select
                value={settings.contractLevel}
                onChange={(e) => setSettings({ ...settings, contractLevel: e.target.value })}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              >
                {contractOptions.map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
            </div>
          )}

          {settings.salaryMode === 'hourly' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Timlön (kr/h)</label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={settings.customHourlyRate ?? ''}
                onChange={(e) => setSettings({ ...settings, customHourlyRate: parseFloat(e.target.value) || null })}
                placeholder="T.ex. 175.50"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">
                Används om ingen datumstyrd lönehistorik finns nedan.
              </p>

              <div className="mt-4 border-t border-gray-200 pt-4">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-sm font-medium text-gray-700">Lönehistorik (datumstyrd)</label>
                  <button
                    type="button"
                    onClick={addRatePeriod}
                    className="min-h-[44px] px-2 -mx-2 text-sm text-blue-600 hover:text-blue-700 font-medium"
                  >
                    + Lägg till period
                  </button>
                </div>
                <p className="text-xs text-gray-500 mb-3">
                  Ange timlönen som gäller från ett visst datum. Varje arbetspass beräknas med den lön som gällde just det datumet — perfekt för avtalshöjningar och höjd branschvana mitt i en period. Den senaste perioden vars datum är passerat används.
                </p>

                {rateHistory.length === 0 && (
                  <p className="text-xs text-gray-400 italic">Ingen lönehistorik — den fasta timlönen ovan används.</p>
                )}

                <div className="space-y-2">
                  {rateHistory.map((row, i) => (
                    <div key={i} className="flex flex-wrap items-end gap-2 bg-gray-50 rounded-md p-2">
                      <div>
                        <label className="block text-xs text-gray-500 mb-0.5">Gäller från</label>
                        <input
                          type="date"
                          value={row.effectiveFrom}
                          onChange={(e) => updateRatePeriod(i, { effectiveFrom: e.target.value })}
                          className="px-2 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div className="w-28">
                        <label className="block text-xs text-gray-500 mb-0.5">Timlön (kr/h)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.hourlyRate ?? ''}
                          onChange={(e) => updateRatePeriod(i, { hourlyRate: e.target.value === '' ? null : parseFloat(e.target.value) })}
                          placeholder="t.ex. 175.64"
                          className="w-full px-2 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <div className="flex-1 min-w-[8rem]">
                        <label className="block text-xs text-gray-500 mb-0.5">Notering (valfri)</label>
                        <input
                          type="text"
                          value={row.note}
                          onChange={(e) => updateRatePeriod(i, { note: e.target.value })}
                          placeholder="t.ex. avtalshöjning"
                          className="w-full px-2 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeRatePeriod(i)}
                        className="min-h-[44px] px-3 text-sm text-red-600 hover:text-red-700"
                        aria-label="Ta bort period"
                      >
                        Ta bort
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {settings.salaryMode !== 'hourly' && rateHistory.length > 0 && (
            <div className="bg-amber-50 text-amber-800 p-3 rounded text-sm">
              Du har {rateHistory.length} period(er) datumstyrd lönehistorik som fortfarande styr
              timlönen i beräkningarna, även i detta löneläge. Byt till &quot;Egen timlön&quot; för att se
              eller ta bort den.
            </div>
          )}

          {settings.salaryMode === 'fixed_plus' && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Fast månadslön (kr)</label>
              <input
                type="number"
                min="0"
                step="1"
                value={settings.fixedMonthlySalary ?? ''}
                onChange={(e) => setSettings({ ...settings, fixedMonthlySalary: parseFloat(e.target.value) || null })}
                placeholder="T.ex. 28000"
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              <p className="text-xs text-gray-500 mt-1">OB-tillägg och övertid beräknas ovanpå månadslönen.</p>
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Skattemetod</label>
            <select
              value={settings.taxMode}
              onChange={(e) => setSettings({ ...settings, taxMode: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="percentage">Procentsats</option>
              <option value="table">Skattetabell (Skatteverket 2026)</option>
            </select>
          </div>
          {settings.taxMode === 'percentage' ? (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Skattesats (%)</label>
              <input
                type="number"
                min="0"
                max="100"
                value={settings.taxRate}
                onChange={(e) => setSettings({ ...settings, taxRate: parseFloat(e.target.value) || 0 })}
                className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          ) : (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Kommun</label>
              <div className="relative">
                <input
                  type="text"
                  value={municipalitySearch}
                  onChange={(e) => {
                    setMunicipalitySearch(e.target.value);
                  }}
                  placeholder="Sök kommun..."
                  className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {municipalitySearch && !settings.municipality && (
                  <div className="absolute z-10 w-full mt-1 bg-white border border-gray-300 rounded-md shadow-lg max-h-48 overflow-y-auto">
                    {municipalities
                      .filter((m) => m.name.toLowerCase().includes(municipalitySearch.toLowerCase()))
                      .slice(0, 10)
                      .map((m) => (
                        <button
                          key={m.name}
                          type="button"
                          className="w-full text-left px-3 py-2 hover:bg-blue-50 text-sm"
                          onClick={() => {
                            setSettings({ ...settings, municipality: m.name, taxTable: m.tableNumber });
                            setMunicipalitySearch(m.name);
                          }}
                        >
                          {m.name} — {m.taxRate}% (tabell {m.tableNumber})
                        </button>
                      ))}
                  </div>
                )}
              </div>
              {settings.municipality && (
                <div className="mt-2 flex items-center gap-2">
                  <span className="text-sm text-green-700 bg-green-50 px-2 py-1 rounded">
                    Tabell {settings.taxTable} ({settings.municipality})
                  </span>
                  <button
                    type="button"
                    className="text-xs text-red-600 hover:underline"
                    onClick={() => {
                      setSettings({ ...settings, municipality: '', taxTable: null });
                      setMunicipalitySearch('');
                    }}
                  >
                    Rensa
                  </button>
                </div>
              )}
              {!settings.municipality && (
                <div className="mt-2">
                  <label className="block text-xs text-gray-500 mb-1">Eller ange tabellnummer manuellt (29-42)</label>
                  <input
                    type="number"
                    min="29"
                    max="42"
                    value={settings.taxTable ?? ''}
                    onChange={(e) => setSettings({ ...settings, taxTable: parseInt(e.target.value) || null })}
                    className="w-24 px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                  />
                </div>
              )}
            </div>
          )}
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Semesterersättning (%)</label>
            <input
              type="number"
              min="0"
              max="100"
              value={settings.vacationPayRate}
              onChange={(e) => setSettings({ ...settings, vacationPayRate: parseFloat(e.target.value) || 0 })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Semesterersättning</label>
            <select
              value={settings.vacationPayMode}
              onChange={(e) => setSettings({ ...settings, vacationPayMode: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="included">Inkluderad i timlön</option>
              <option value="separate">Separat ackumulering</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Arbetstimmar/månad</label>
            <input
              type="number"
              value={settings.workingHoursPerMonth}
              onChange={(e) => setSettings({ ...settings, workingHoursPerMonth: parseFloat(e.target.value) || 160 })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div className="flex items-center gap-2 pt-6">
            <input
              type="checkbox"
              id="autoBreak"
              checked={settings.autoBreakCalc}
              onChange={(e) => setSettings({ ...settings, autoBreakCalc: e.target.checked })}
              className="rounded"
            />
            <label htmlFor="autoBreak" className="text-sm text-gray-700">Automatisk rastberäkning</label>
          </div>

          {settings.autoBreakCalc && (
            <div className="col-span-1 md:col-span-2 mt-2">
              <label className="block text-sm font-medium text-gray-700 mb-1">Rastgränser</label>
              <p className="text-xs text-gray-400 mb-2">Pass som är minst X timmar får automatiskt Y minuters rast. Lägg till flera regler – den längsta matchande gäller.</p>
              {autoBreakRules.length > 0 && (
                <div className="space-y-1.5 mb-2">
                  {autoBreakRules.map((rule, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <input
                        type="number"
                        min="0"
                        step="5"
                        value={rule.breakMinutes}
                        onChange={(e) => {
                          const next = [...autoBreakRules];
                          next[i] = { ...next[i], breakMinutes: parseInt(e.target.value) || 0 };
                          setAutoBreakRules(next);
                        }}
                        className="w-16 px-2 py-1.5 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <span className="text-sm text-gray-500">min vid</span>
                      <input
                        type="number"
                        min="0"
                        step="0.5"
                        value={rule.minHours}
                        onChange={(e) => {
                          const next = [...autoBreakRules];
                          next[i] = { ...next[i], minHours: parseFloat(e.target.value) || 0 };
                          setAutoBreakRules(next);
                        }}
                        className="w-16 px-2 py-1.5 border border-gray-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                      <span className="text-sm text-gray-500">h</span>
                      <button
                        type="button"
                        onClick={() => setAutoBreakRules(autoBreakRules.filter((_, j) => j !== i))}
                        className="text-red-400 hover:text-red-600 text-lg leading-none ml-1"
                        title="Ta bort"
                      >
                        &times;
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {autoBreakRules.length === 0 && (
                <p className="text-xs text-gray-400 italic mb-2">Inga regler – standardvärden används (4h→15min, 6h→30min, 8h→60min).</p>
              )}
              <button
                type="button"
                onClick={() => setAutoBreakRules([...autoBreakRules, { minHours: 6, breakMinutes: 30 }])}
                className="text-sm text-blue-600 hover:underline"
              >
                + Lägg till regel
              </button>
            </div>
          )}
        </div>
      </Collapsible>

      {/* Calendar & Default times */}
      <Collapsible title="Kalender- och tidspreferenser" description="Standardvy och arbetstider" className="mb-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Standardvy (kalender)</label>
            <select
              value={settings.calendarViewDefault}
              onChange={(e) => setSettings({ ...settings, calendarViewDefault: e.target.value })}
              className="w-full px-3 py-2 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="week">Vecka</option>
              <option value="month">Månad</option>
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Standard starttid</label>
            <TimePicker
              value={settings.defaultStartTime}
              onChange={(v) => setSettings({ ...settings, defaultStartTime: v })}
              className="w-full px-3 py-2 min-h-[44px] border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1">Standard sluttid</label>
            <TimePicker
              value={settings.defaultEndTime}
              onChange={(v) => setSettings({ ...settings, defaultEndTime: v })}
              className="w-full px-3 py-2 min-h-[44px] border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>
        </div>
      </Collapsible>

      {/* Departments */}
      <Collapsible title="Avdelningar" className="mb-4">
        <p className="text-sm text-gray-500 mb-4">Avdelningar du kan logga per arbetspass (t.ex. Kassa, Varuplock).</p>
        {departments.length > 0 && (
          <div className="flex flex-wrap gap-2 mb-4">
            {departments.map((d) => (
              <span key={d} className="flex items-center gap-1 bg-blue-50 text-blue-800 text-sm px-3 py-1 rounded-full border border-blue-200">
                {d}
                <button
                  type="button"
                  onClick={() => removeDepartment(d)}
                  className="-my-2 -mr-2 ml-0.5 min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-full text-blue-400 hover:text-red-500 leading-none"
                  title="Ta bort"
                  aria-label={`Ta bort avdelningen ${d}`}
                >
                  &times;
                </button>
              </span>
            ))}
          </div>
        )}
        <div className="flex gap-2">
          <input
            type="text"
            value={newDepartment}
            onChange={(e) => setNewDepartment(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDepartment(); } }}
            placeholder="Ny avdelning..."
            className="px-3 py-2 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
          <button
            type="button"
            onClick={addDepartment}
            className="bg-green-600 text-white px-3 py-2 min-h-[44px] rounded-md text-sm hover:bg-green-700"
          >
            Lägg till
          </button>
        </div>
      </Collapsible>

      {/* Save all settings: sticky above the mobile tab bar while the sections it saves are on screen */}
      <div className="sticky z-30 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] 2xl:bottom-4 mb-6 mt-2">
        {/* One compact row on phones: the long help text only shows from sm up, status messages always. */}
        <div className="surface !rounded-xl px-3 py-2 sm:py-3 sm:px-4 flex items-center gap-x-3 sm:gap-x-4 bg-white/95 backdrop-blur">
          <button onClick={saveSettings} className="btn btn-primary btn-3d shrink-0 px-4 sm:px-6">
            Spara alla inställningar
          </button>
          <p className="text-xs text-slate-500 flex-1 min-w-0 line-clamp-2" role="status" aria-live="polite">
            {saveError ? (
              <span className="text-red-600">{saveError}</span>
            ) : saved ? (
              <span className="text-green-700 font-medium">{saved}</span>
            ) : (
              <span className="hidden sm:inline">Sparar personuppgifter, lönebesked, lön, kalender och avdelningar. Mallar och veckoschema sparas var för sig.</span>
            )}
          </p>
        </div>
      </div>

      {/* Templates */}
      <Collapsible title="Arbetsmallar" description="Snabbval för vanliga pass" className="mb-4">
        {templates.length > 0 && (
          <div className="mb-4 space-y-2">
            {templates.map((t) => (
              <div key={t.id} className="flex items-center justify-between p-3 bg-gray-50 rounded min-w-0 flex-wrap gap-2">
                <span>
                  <strong>{t.name}</strong> — {t.startTime}-{t.endTime} ({t.breakMinutes}m rast)
                </span>
                <button onClick={() => deleteTemplate(t.id)} className="text-red-600 hover:underline text-sm">
                  Ta bort
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
          <div>
            <label className="block text-xs text-gray-500 mb-1">Namn</label>
            <input
              type="text"
              value={newTemplate.name}
              onChange={(e) => setNewTemplate({ ...newTemplate, name: e.target.value })}
              placeholder="T.ex. Morgonpass"
              className="w-full px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Start</label>
            <TimePicker
              value={newTemplate.startTime}
              onChange={(v) => setNewTemplate({ ...newTemplate, startTime: v })}
              className="w-full px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Slut</label>
            <TimePicker
              value={newTemplate.endTime}
              onChange={(v) => setNewTemplate({ ...newTemplate, endTime: v })}
              className="w-full px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
            />
          </div>
          <div>
            <label className="block text-xs text-gray-500 mb-1">Rast (min)</label>
            <input
              type="number"
              value={newTemplate.breakMinutes}
              onChange={(e) => setNewTemplate({ ...newTemplate, breakMinutes: parseInt(e.target.value) || 0 })}
              className="w-full px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
            />
          </div>
          <button onClick={addTemplate} className="bg-green-600 text-white px-3 py-1.5 min-h-[44px] rounded text-sm hover:bg-green-700">
            Lägg till
          </button>
        </div>
      </Collapsible>

      {/* Weekly schedule */}
      <Collapsible title="Veckoschema" className="mb-4">
        <p className="text-sm text-gray-500 mb-4">Ställ in standardtider per veckodag. Stöd för roterande A/B-schema.</p>

        {/* Referensvecka + rotationslängd */}
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <label className="block text-sm font-medium text-blue-800 mb-1">Referensdatum (Vecka A börjar)</label>
              <DatePicker
                value={referenceDate}
                onChange={setReferenceDate}
                className="px-2 py-1.5 border border-blue-300 rounded text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-blue-800 mb-1">Rotationslängd</label>
              <div className="flex rounded overflow-hidden border border-blue-300">
                <button
                  type="button"
                  onClick={() => { setWeekCount(2); if (['C','D'].includes(activeScheduleTab)) setActiveScheduleTab('A'); }}
                  className={`px-3 py-1.5 min-h-[44px] text-sm font-medium transition-colors ${weekCount === 2 ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 hover:bg-blue-100'}`}
                >
                  2 veckor (A/B)
                </button>
                <button
                  type="button"
                  onClick={() => setWeekCount(4)}
                  className={`px-3 py-1.5 min-h-[44px] text-sm font-medium transition-colors ${weekCount === 4 ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 hover:bg-blue-100'}`}
                >
                  4 veckor (A/B/C/D)
                </button>
              </div>
            </div>
            {referenceDate && (
              <div className="flex items-center gap-2 mt-3 self-end">
                <span className="text-xs bg-blue-600 text-white px-2 py-0.5 rounded-full font-medium">Rotation aktiverad</span>
                <button
                  type="button"
                  onClick={() => { setReferenceDate(''); setActiveScheduleTab('A'); }}
                  className="text-xs text-red-600 hover:underline"
                >
                  Rensa
                </button>
              </div>
            )}
          </div>
          {!referenceDate && (
            <p className="text-xs text-blue-600 mt-2">Ange ett referensdatum för att aktivera roterande schema. Utan referensdatum används alltid Vecka A.</p>
          )}
        </div>

        {/* Veckoflikar */}
        {(() => {
          const tabs: { key: 'A' | 'B' | 'C' | 'D'; activeBorder: string; activeBg: string; activeText: string }[] = [
            { key: 'A', activeBorder: 'border-blue-600',   activeBg: 'bg-blue-50',   activeText: 'text-blue-700' },
            { key: 'B', activeBorder: 'border-purple-600', activeBg: 'bg-purple-50', activeText: 'text-purple-700' },
            { key: 'C', activeBorder: 'border-teal-600',   activeBg: 'bg-teal-50',   activeText: 'text-teal-700' },
            { key: 'D', activeBorder: 'border-amber-600',  activeBg: 'bg-amber-50',  activeText: 'text-amber-700' },
          ];
          const visibleTabs = weekCount === 4 ? tabs : tabs.slice(0, 2);
          return (
            <div className="flex gap-2 mb-4">
              {visibleTabs.map(({ key, activeBorder, activeBg, activeText }) => {
                const isActive = activeScheduleTab === key;
                const isDisabled = !referenceDate && key !== 'A';
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => !isDisabled && setActiveScheduleTab(key)}
                    disabled={isDisabled}
                    title={isDisabled ? 'Ange referensdatum för att aktivera' : ''}
                    className={`px-4 py-2 rounded-t-md text-sm font-medium border-b-2 transition-colors ${
                      isActive
                        ? `${activeBorder} ${activeText} ${activeBg}`
                        : isDisabled
                        ? 'border-transparent text-gray-300 cursor-not-allowed'
                        : 'border-transparent text-gray-500 hover:text-gray-700'
                    }`}
                  >
                    Vecka {key}
                  </button>
                );
              })}
            </div>
          );
        })()}

        {/* Schema-grid */}
        {(() => {
          const schedules = { A: scheduleA, B: scheduleB, C: scheduleC, D: scheduleD };
          const currentSchedule = schedules[activeScheduleTab];
          return (
            <div className="space-y-2">
              {currentSchedule.map((day, i) => (
                <div key={i} className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-center">
                  <span className="text-sm font-medium">{dayNames[i]}</span>
                  <TimePicker
                    value={day.startTime}
                    onChange={(v) => updateScheduleDay(activeScheduleTab, i, 'startTime', v)}
                    placeholder="Start"
                    className="px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
                  />
                  <TimePicker
                    value={day.endTime}
                    onChange={(v) => updateScheduleDay(activeScheduleTab, i, 'endTime', v)}
                    placeholder="Slut"
                    className="px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
                  />
                  <input
                    type="number"
                    value={day.breakMinutes || ''}
                    onChange={(e) => updateScheduleDay(activeScheduleTab, i, 'breakMinutes', parseInt(e.target.value) || 0)}
                    placeholder="Rast (min)"
                    className="px-2 py-1.5 min-h-[44px] border border-gray-300 rounded text-sm"
                  />
                </div>
              ))}
            </div>
          );
        })()}

        <button onClick={saveSchedule} className="mt-4 btn-3d bg-blue-600 text-white px-4 py-2 min-h-[44px] rounded-md hover:bg-blue-700">
          Spara veckoschema
        </button>

        {referenceDate && (
          <ScheduleMonthPreview
            referenceDate={referenceDate}
            scheduleA={scheduleA}
            scheduleB={scheduleB}
            scheduleC={scheduleC}
            scheduleD={scheduleD}
            weekCount={weekCount}
          />
        )}
      </Collapsible>

      <Collapsible title="Kalenderprenumeration" description="Visa dina arbetspass i Google, Apple eller Outlook" className="mb-4">
        <CalendarConnect />
      </Collapsible>

      {/* Danger zone */}
      <Collapsible title="Farlig zon" description="Permanenta åtgärder som inte kan ångras" tone="danger" className="mt-6">

        {deleteAllDone && (
          <div className="bg-green-50 text-green-700 p-3 rounded mb-4 text-sm">Alla tidsregistreringar raderades.</div>
        )}

        {deleteAllConfirm ? (
          <div className="border border-red-300 rounded-lg p-4 bg-red-50">
            <p className="text-sm text-red-800 font-medium mb-1">Radera alla dina tidsregistreringar?</p>
            <p className="text-xs text-red-600 mb-3">Detta raderar permanent alla dina inregistrerade tider. Åtgärden kan inte ångras.</p>
            <div className="flex gap-2">
              <button
                onClick={deleteAllEntries}
                className="bg-red-600 text-white px-4 py-2 rounded-md text-sm font-medium hover:bg-red-700 transition"
              >
                Ja, radera allt
              </button>
              <button
                onClick={() => setDeleteAllConfirm(false)}
                className="border border-gray-300 text-gray-700 px-4 py-2 rounded-md text-sm hover:bg-gray-50 transition"
              >
                Avbryt
              </button>
            </div>
          </div>
        ) : (
          <button
            onClick={() => setDeleteAllConfirm(true)}
            className="border border-red-300 text-red-600 px-4 py-2 min-h-[44px] rounded-md text-sm font-medium hover:bg-red-50 transition"
          >
            Radera alla mina tidsregistreringar
          </button>
        )}
      </Collapsible>
    </div>
  );
}
