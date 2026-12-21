// Validation for PUT /api/settings. PATCH already capped the two fields it
// accepts, but PUT stored almost anything: negative rates, a working-hours
// divisor of 0, unknown enum values the pay calculation then silently
// treats as a default, and non-string JSON fields that made the DB bind
// throw. Pure and tested; returns an error message or null.
import { isValidTime } from '@/lib/time-entries/validate-input';

const ENUMS: Record<string, string[]> = {
  workplaceType: ['butik', 'lager', 'none'],
  contractLevel: ['16ar', '17ar', '18ar', '19ar', '1ar_erf', '2ar', '3plus'],
  vacationPayMode: ['included', 'separate'],
  calendarViewDefault: ['week', 'month'],
  taxMode: ['percentage', 'table'],
  salaryMode: ['contract', 'hourly', 'fixed_plus'],
};

// field -> [min, max]; null is allowed (clears the value) for nullable fields
const NUMBERS: Record<string, { min: number; max: number; nullable: boolean; integer?: boolean }> = {
  taxRate: { min: 0, max: 100, nullable: false },
  vacationPayRate: { min: 0, max: 100, nullable: false },
  workingHoursPerMonth: { min: 1, max: 744, nullable: false },
  customHourlyRate: { min: 0, max: 100000, nullable: true },
  fixedMonthlySalary: { min: 0, max: 10000000, nullable: true },
  vacationDaysPerYear: { min: 0, max: 365, nullable: false, integer: true },
  vacationDailyRate: { min: 0, max: 100000, nullable: true },
  taxTable: { min: 29, max: 42, nullable: true, integer: true },
};

function parseJsonArray(value: unknown): unknown[] | null {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string') return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function validateSettingsInput(body: any): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Ogiltiga inställningar';

  for (const [field, allowed] of Object.entries(ENUMS)) {
    if (body[field] !== undefined && !allowed.includes(body[field])) {
      return `Ogiltigt värde för ${field}`;
    }
  }

  for (const [field, { min, max, nullable, integer }] of Object.entries(NUMBERS)) {
    const value = body[field];
    if (value === undefined) continue;
    if (value === null) {
      if (!nullable) return `${field} får inte vara tomt`;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) {
      return `${field} måste vara mellan ${min} och ${max}`;
    }
    if (integer && !Number.isInteger(value)) return `${field} måste vara ett heltal`;
  }

  for (const field of ['defaultStartTime', 'defaultEndTime']) {
    const value = body[field];
    if (value !== undefined && value !== null && value !== '' && !isValidTime(value)) {
      return `Ogiltig tid för ${field} (HH:MM)`;
    }
  }

  if (body.departments !== undefined) {
    const departments = parseJsonArray(body.departments);
    if (!departments || departments.length > 100 || departments.some((d) => typeof d !== 'string' || d.length > 100)) {
      return 'Ogiltiga avdelningar';
    }
  }

  if (body.autoBreakRules !== undefined) {
    const rules = parseJsonArray(body.autoBreakRules);
    if (
      !rules ||
      rules.length > 20 ||
      rules.some(
        (r: any) =>
          !r ||
          typeof r.minHours !== 'number' ||
          !Number.isFinite(r.minHours) ||
          r.minHours < 0 ||
          r.minHours > 24 ||
          typeof r.breakMinutes !== 'number' ||
          !Number.isFinite(r.breakMinutes) ||
          r.breakMinutes < 0 ||
          r.breakMinutes > 24 * 60
      )
    ) {
      return 'Ogiltiga rastregler';
    }
  }

  return null;
}
