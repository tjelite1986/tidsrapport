'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { FeedPreferences } from '@/lib/calendar-feed/events';
import type { SettingsState } from '@/lib/calendar-feed/settings-api';

// Calendar Connect 2.2, phase D: the "Kalenderprenumeration" section on /installningar.
//
// The link key is a credential. It lives only in this component's React state: it is never
// written to localStorage/sessionStorage, never put in a page URL, never logged, and the
// service worker skips /api/. The masked link is the default; "Visa länk" reveals it and
// "Kopiera länk" copies it without revealing it.

const PAST_CHOICES = [7, 30, 90] as const;
const FUTURE_CHOICES = [30, 90, 180, 365] as const;
const NAME_MAX = 60;
const MASK = '••••••••••••';
// Boss-mandated wording (order 16b) for accounts not on CALENDAR_LINK_USER_IDS.
const UNAVAILABLE_TEXT = 'Kalenderprenumeration är ännu inte tillgänglig för ditt konto.';

type Draft = { calendarName: string; preferences: FeedPreferences };
type Notice = { tone: 'info' | 'success' | 'error'; text: string };
type Confirm = null | 'regenerate' | 'revoke';

type ApiResult =
  | { ok: true; state: SettingsState }
  | { ok: false; kind: 'session' | 'conflict' | 'invalid' | 'unavailable' | 'misconfigured' | 'network' | 'server'; state?: SettingsState };

const MESSAGES: Record<Exclude<ApiResult, { ok: true }>['kind'], string> = {
  session: 'Din session har gått ut. Logga in igen för att ändra kalenderprenumerationen.',
  conflict:
    'Kalenderprenumerationen ändrades nyss i en annan flik eller på en annan enhet. Vi har hämtat det senaste läget och tagit bort dina osparade ändringar – gör om dem och spara igen.',
  invalid: 'Något av värdena kunde inte sparas. Kontrollera fälten och försök igen.',
  unavailable: UNAVAILABLE_TEXT,
  misconfigured: 'Kalenderlänkar kan inte skapas just nu på grund av ett serverfel. Kontakta administratören.',
  network: 'Kunde inte nå servern. Kontrollera anslutningen och försök igen.',
  server: 'Något gick fel på servern. Försök igen om en stund.',
};

async function api(method: string, body?: unknown): Promise<ApiResult> {
  let res: Response;
  try {
    res = await fetch('/api/calendar-feed', {
      method,
      credentials: 'same-origin',
      cache: 'no-store',
      // The API never redirects; a redirect is middleware sending an expired session to /login.
      // Following it would land on a login page (or another origin), so stop and report it.
      redirect: 'manual',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, kind: 'network' };
  }
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) return { ok: false, kind: 'session' };
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  if (res.status === 401 || (res.ok && !isJson)) return { ok: false, kind: 'session' };
  let data: { state?: SettingsState; error?: string } = {};
  try {
    data = await res.json();
  } catch {
    return { ok: false, kind: 'server' };
  }
  if (res.ok && data.state) return { ok: true, state: data.state };
  if (res.status === 409) return { ok: false, kind: 'conflict', state: data.state };
  if (res.status === 400) return { ok: false, kind: 'invalid' };
  if (res.status === 403 && data.state) return { ok: false, kind: 'unavailable', state: data.state };
  if (data.error === 'server_misconfigured') return { ok: false, kind: 'misconfigured' };
  return { ok: false, kind: 'server' };
}

function draftOf(s: SettingsState): Draft {
  return {
    calendarName: s.calendarName ?? '',
    preferences: { ...s.preferences, shiftTitle: s.preferences.shiftTitle ?? '' },
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 'YYYY-MM-DD' as a Swedish date, built from local components (never toISOString). */
function formatDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('sv-SE', { day: 'numeric', month: 'long', year: 'numeric' });
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
  tone = 'blue',
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  tone?: 'blue' | 'teal';
}) {
  const id = useId();
  const on = tone === 'teal' ? 'bg-teal-600' : 'bg-blue-600';
  return (
    <label htmlFor={id} className="flex items-center justify-between gap-3 min-h-[44px] py-2 cursor-pointer">
      <span className="min-w-0">
        <span className="block text-sm font-medium text-gray-800">{label}</span>
        {hint && <span className="block text-xs text-gray-500">{hint}</span>}
      </span>
      <span className="relative inline-flex shrink-0 items-center">
        <input id={id} type="checkbox" role="switch" className="peer sr-only" checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span
          aria-hidden="true"
          className={`h-7 w-12 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-blue-500 peer-focus-visible:ring-offset-2 ${checked ? on : 'bg-gray-300 dark:bg-white/20'}`}
        />
        <span aria-hidden="true" className={`pointer-events-none absolute left-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
      </span>
    </label>
  );
}

function Segmented<T extends number>({
  label,
  value,
  choices,
  format,
  onChange,
}: {
  label: string;
  value: T;
  choices: readonly T[];
  format: (v: T) => string;
  onChange: (v: T) => void;
}) {
  return (
    <div role="group" aria-label={label}>
      <span className="block text-sm font-medium text-gray-800 mb-1">{label}</span>
      <div className="grid rounded-lg overflow-hidden border border-blue-300" style={{ gridTemplateColumns: `repeat(${choices.length}, minmax(0, 1fr))` }}>
        {choices.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={value === c}
            onClick={() => onChange(c)}
            className={`min-h-[44px] px-1 text-sm font-medium transition-colors ${value === c ? 'bg-blue-600 text-white' : 'bg-white text-blue-700 hover:bg-blue-50'}`}
          >
            {format(c)}
          </button>
        ))}
      </div>
    </div>
  );
}

function ConfirmDialog({
  kind,
  busy,
  onConfirm,
  onCancel,
}: {
  kind: Exclude<Confirm, null>;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const textId = useId();
  useEffect(() => {
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const regenerate = kind === 'regenerate';
  // Portal to <body>: the settings sections animate in with a transform (page-stagger), which
  // would make a fixed overlay inside them cover only the section.
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={onCancel}>
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={textId}
        className="card-3d w-full max-w-md rounded-xl border border-gray-200 bg-white p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id={titleId} className="text-lg font-semibold text-gray-900">
          {regenerate ? 'Skapa ny länk?' : 'Stäng av prenumerationen?'}
        </h3>
        <p id={textId} className="mt-2 text-sm text-gray-600">
          {regenerate
            ? 'Den gamla länken slutar fungera direkt. Du måste lägga till den nya i din kalenderapp.'
            : 'Länken slutar fungera direkt och dina pass försvinner ur kalenderappen vid nästa hämtning. Du kan aktivera igen senare och får då en ny länk.'}
        </p>
        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            ref={cancelRef}
            type="button"
            onClick={onCancel}
            className="min-h-[44px] rounded-lg border border-gray-300 px-4 text-sm font-medium text-gray-700 hover:bg-gray-50"
          >
            Avbryt
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[44px] rounded-lg px-4 text-sm font-semibold text-white disabled:opacity-60 ${regenerate ? 'btn-3d bg-blue-600 hover:bg-blue-700' : 'bg-red-600 hover:bg-red-700'}`}
          >
            {regenerate ? 'Ja, skapa ny länk' : 'Ja, stäng av'}
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

const INSTRUCTIONS: { id: string; title: string; steps: string[]; note?: string }[] = [
  {
    id: 'google',
    title: 'Google Kalender',
    steps: [
      'Öppna calendar.google.com i en webbläsare (det går inte i mobilappen).',
      'Klicka på plustecknet vid ”Andra kalendrar” och välj ”Från URL”.',
      'Klistra in länken och klicka på ”Lägg till kalender”.',
    ],
    note: 'Android-appen kan inte lägga till kalendrar från en länk, men kalendern syns i appen när den väl är tillagd på webben.',
  },
  {
    id: 'apple',
    title: 'Apple Kalender',
    steps: [
      'iPhone/iPad: tryck på ”Öppna i Apple Kalender” ovan, eller gå till Inställningar → Kalender → Konton → Lägg till konto → Annat → Lägg till prenumererad kalender och klistra in länken.',
      'Mac: öppna Kalender och välj Arkiv → Ny kalenderprenumeration, klistra in länken.',
    ],
  },
  {
    id: 'outlook',
    title: 'Outlook',
    steps: [
      'Öppna Outlook på webben (outlook.com eller Microsoft 365).',
      'Gå till kalendern, välj ”Lägg till kalender” → ”Prenumerera från webben”.',
      'Klistra in länken, ge kalendern ett namn och välj ”Importera”.',
    ],
  },
];

export default function CalendarConnect() {
  const [state, setState] = useState<SettingsState | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [confirm, setConfirm] = useState<Confirm>(null);
  const [origin, setOrigin] = useState('');
  const [insecure, setInsecure] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);

  const apply = useCallback((s: SettingsState, resetDraft: boolean) => {
    setState(s);
    if (resetDraft) setDraft(draftOf(s));
  }, []);

  // A new link (or none) is hidden again.
  const linkPath = state?.linkPath ?? null;
  useEffect(() => setRevealed(false), [linkPath]);

  const closeConfirm = useCallback(() => setConfirm(null), []);

  const load = useCallback(async () => {
    setLoadError(null);
    const r = await api('GET');
    if (r.ok) apply(r.state, true);
    else setLoadError(MESSAGES[r.kind]);
  }, [apply]);

  useEffect(() => {
    // The link is a bearer secret: only build it where the page itself is HTTPS (or loopback).
    setOrigin(window.isSecureContext ? window.location.origin : '');
    setInsecure(!window.isSecureContext);
    load();
  }, [load]);

  const fail = (r: Exclude<ApiResult, { ok: true }>) => {
    // A conflict hands back the live state. Drop the stale draft too: saving it again would
    // silently undo whatever the other tab changed.
    if (r.state) apply(r.state, true);
    setNotice({ tone: 'error', text: MESSAGES[r.kind] });
  };

  async function mutate(method: string, body: Record<string, unknown>, success: string, resetDraft = false) {
    if (!state) return;
    setBusy(true);
    setNotice(null);
    const r = await api(method, { ...body, revision: state.revision });
    setBusy(false);
    setConfirm(null);
    if (r.ok) {
      apply(r.state, resetDraft);
      setNotice({ tone: 'success', text: success });
    } else {
      fail(r);
    }
  }

  const fullUrl = state?.linkPath && origin ? `${origin}${state.linkPath}` : null;
  // Short on purpose: a long masked URL gets cut off on a phone and then looks like a real one.
  const maskedUrl = `${MASK}  (dold)`;

  async function copyLink() {
    if (!fullUrl) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
      await navigator.clipboard.writeText(fullUrl);
      setNotice({ tone: 'success', text: 'Länken kopierad.' });
    } catch {
      // Fallback: show the link selected so the user can copy it by hand.
      setRevealed(true);
      requestAnimationFrame(() => linkRef.current?.select());
      setNotice({ tone: 'info', text: 'Kunde inte kopiera automatiskt. Länken är markerad – kopiera den manuellt.' });
    }
  }

  function openInApple() {
    if (!fullUrl) return;
    window.location.href = fullUrl.replace(/^https?:/, 'webcal:');
  }

  if (!state || !draft) {
    return (
      <div aria-live="polite">
        {loadError ? (
          <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <p>{loadError}</p>
            <button type="button" onClick={load} className="mt-2 min-h-[44px] font-medium text-red-700 underline">
              Försök igen
            </button>
          </div>
        ) : (
          <p className="text-sm text-gray-500">Laddar…</p>
        )}
      </div>
    );
  }

  const dirty = !sameDraft(draft, draftOf(state));
  const prefs = draft.preferences;
  const setPref = <K extends keyof FeedPreferences>(k: K, v: FeedPreferences[K]) =>
    setDraft((d) => (d ? { ...d, preferences: { ...d.preferences, [k]: v } } : d));
  const titlePreview = `${(prefs.shiftTitle ?? '').trim() || 'Arbetspass'}${prefs.showDepartment ? ' – Kassa' : ''}`;

  const savePrefs = () => {
    if (!draft) return;
    const shiftTitle = (draft.preferences.shiftTitle ?? '').trim();
    const calendarName = draft.calendarName.trim();
    mutate(
      'PUT',
      { calendarName: calendarName || null, preferences: { ...draft.preferences, shiftTitle: shiftTitle || null } },
      'Inställningarna sparades. Kalenderappen visar ändringarna vid nästa hämtning.',
      true
    );
  };

  const noticeBox = notice && (
    <div
      className={`rounded-lg border p-3 text-sm ${
        notice.tone === 'error'
          ? 'border-red-200 bg-red-50 text-red-700'
          : notice.tone === 'success'
            ? 'border-green-200 bg-green-50 text-green-700'
            : 'border-blue-200 bg-blue-50 text-blue-800'
      }`}
    >
      {notice.text}
      {notice.text === MESSAGES.session && (
        <a href="/login" className="ml-1 inline-flex min-h-[44px] items-center font-medium underline">
          Logga in
        </a>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <div aria-live="polite" role="status">
        {noticeBox}
      </div>

      {!state.enabled ? (
        <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
          <p className="text-sm text-gray-700">
            Med en personlig länk kan Google Kalender, Apple Kalender eller Outlook visa dina arbetspass. Länken är hemlig – den som har
            den kan se ditt schema.
          </p>
          {!state.linksAvailable && (
            <p id="calendar-feed-unavailable" className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {UNAVAILABLE_TEXT}
            </p>
          )}
          <button
            type="button"
            disabled={busy || !state.linksAvailable}
            aria-describedby={state.linksAvailable ? undefined : 'calendar-feed-unavailable'}
            onClick={() => mutate('POST', { action: 'enable' }, 'Kalenderprenumerationen är aktiverad. Lägg till länken i din kalenderapp.')}
            className="btn-3d mt-3 w-full sm:w-auto min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            Aktivera kalenderprenumeration
          </button>
        </div>
      ) : (
        <>
          {/* 1. Status */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="rounded-full bg-green-100 px-2.5 py-0.5 text-xs font-semibold text-green-700">Aktiv</span>
            <span className="text-sm text-gray-600">
              {state.lastFetchedOn ? `Senast hämtad: ${formatDay(state.lastFetchedOn)}` : 'Inte hämtad än'}
            </span>
          </div>

          {!state.linksAvailable && (
            <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
              {UNAVAILABLE_TEXT} Länken fungerar inte just nu, men du kan stänga av prenumerationen.
            </p>
          )}

          {/* 2. Link card */}
          {state.linkStatus === 'unreadable' ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
              <p className="font-semibold">Länken kan inte visas längre</p>
              <p className="mt-1">
                Serverns säkerhetsnyckel har bytts, så den sparade länken går inte att visa eller kopiera. Din kalenderapp kan fortfarande
                hämta med den gamla länken. Skapa en ny länk om du behöver lägga till kalendern igen – den gamla slutar då fungera.
              </p>
              <button
                type="button"
                disabled={busy || !state.linksAvailable}
                onClick={() => setConfirm('regenerate')}
                className="btn-3d mt-3 w-full sm:w-auto min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60"
              >
                Skapa ny länk
              </button>
            </div>
          ) : (
            <div className="card-3d rounded-lg border border-gray-200 bg-white p-4">
              <label className="block text-sm font-medium text-gray-800 mb-1" htmlFor="calendar-feed-link">
                Din kalenderlänk
              </label>
              <input
                id="calendar-feed-link"
                ref={linkRef}
                readOnly
                value={revealed && fullUrl ? fullUrl : maskedUrl}
                aria-describedby="calendar-feed-link-hint"
                autoComplete="off"
                spellCheck={false}
                className="w-full min-w-0 min-h-[44px] rounded-md border border-gray-300 bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700"
              />
              <p id="calendar-feed-link-hint" className="mt-1 text-xs text-gray-500">
                Dela inte länken – den som har den kan se ditt schema.
              </p>
              {(insecure || state?.linkWithheld) && (
                <p role="alert" className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  Sidan är inte öppnad över en säker anslutning (HTTPS), så länken visas inte här. Öppna appen via HTTPS för att kopiera den.
                </p>
              )}
              <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                <button
                  type="button"
                  onClick={() => setRevealed((v) => !v)}
                  disabled={!fullUrl}
                  aria-controls="calendar-feed-link"
                  aria-pressed={revealed}
                  className="min-h-[44px] rounded-lg border border-blue-300 px-3 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {revealed ? 'Dölj länk' : 'Visa länk'}
                </button>
                <button
                  type="button"
                  onClick={copyLink}
                  disabled={!fullUrl}
                  className="btn-3d min-h-[44px] rounded-lg bg-blue-600 px-3 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Kopiera länk
                </button>
                <button
                  type="button"
                  onClick={openInApple}
                  disabled={!fullUrl}
                  className="min-h-[44px] rounded-lg border border-blue-300 px-3 text-sm font-medium text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Öppna i Apple Kalender
                </button>
              </div>
              {/* 3. Regenerate */}
              <button
                type="button"
                disabled={busy || !state.linksAvailable}
                onClick={() => setConfirm('regenerate')}
                className="mt-3 min-h-[44px] text-sm font-medium text-blue-700 underline-offset-2 hover:underline disabled:opacity-60"
              >
                Skapa ny länk
              </button>
            </div>
          )}

          {/* 7. Refresh notice */}
          <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800">
            Det är kalenderappen som bestämmer hur ofta den hämtar. Google kan ta upp till ett dygn; ändringar syns här direkt men i kalendern
            först vid nästa hämtning.
          </div>
        </>
      )}

      {/* 4–5. Content and period */}
      <div className="rounded-lg border border-gray-200 p-4">
        <h3 className="text-sm font-semibold text-gray-900">Innehåll i kalendern</h3>
        <div className="mt-3 space-y-3">
          <div>
            <label htmlFor="calendar-feed-shift-title" className="block text-sm font-medium text-gray-800 mb-1">
              Namn på arbetspass
            </label>
            <input
              id="calendar-feed-shift-title"
              type="text"
              maxLength={NAME_MAX}
              placeholder="Arbetspass"
              value={prefs.shiftTitle ?? ''}
              onChange={(e) => setPref('shiftTitle', e.target.value)}
              className="w-full min-h-[44px] rounded-md border border-gray-300 px-3 text-sm"
            />
            <p className="mt-1 text-xs text-gray-500">Så här ser det ut: {titlePreview}</p>
          </div>
          <div>
            <label htmlFor="calendar-feed-name" className="block text-sm font-medium text-gray-800 mb-1">
              Kalenderns namn
            </label>
            <input
              id="calendar-feed-name"
              type="text"
              maxLength={NAME_MAX}
              placeholder="Tidsrapport – Arbetspass"
              value={draft.calendarName}
              onChange={(e) => setDraft({ ...draft, calendarName: e.target.value })}
              className="w-full min-h-[44px] rounded-md border border-gray-300 px-3 text-sm"
            />
          </div>
        </div>

        <div className="mt-2 divide-y divide-gray-100 dark:divide-white/10">
          <Toggle
            label="Ta med schemalagda pass från veckoschemat"
            hint="Från idag, på dagar utan registrerat pass eller semester."
            checked={prefs.includeRotation}
            onChange={(v) => setPref('includeRotation', v)}
          />
          <Toggle label="Visa avdelning" checked={prefs.showDepartment} onChange={(v) => setPref('showDepartment', v)} />
          <Toggle label="Semester" checked={prefs.includeVacation} onChange={(v) => setPref('includeVacation', v)} tone="teal" />
          <Toggle label="Egna händelser" checked={prefs.includeCalendarEvents} onChange={(v) => setPref('includeCalendarEvents', v)} />
          <Toggle label="Rastinformation" checked={prefs.includeBreaks} onChange={(v) => setPref('includeBreaks', v)} />
          <Toggle label="Anteckningar" checked={prefs.includeNotes} onChange={(v) => setPref('includeNotes', v)} />
        </div>
        <p className="mt-2 text-xs text-gray-500">Sjukdom och VAB exporteras aldrig.</p>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Segmented label="Bakåt" value={prefs.pastDays} choices={PAST_CHOICES as readonly number[]} format={(v) => `${v} d`} onChange={(v) => setPref('pastDays', v)} />
          <Segmented label="Framåt" value={prefs.futureDays} choices={FUTURE_CHOICES as readonly number[]} format={(v) => `${v} d`} onChange={(v) => setPref('futureDays', v)} />
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:items-center">
          <button
            type="button"
            disabled={!dirty || busy}
            onClick={savePrefs}
            className="btn-3d min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Spara
          </button>
          {dirty && (
            <button
              type="button"
              onClick={() => setDraft(draftOf(state))}
              className="min-h-[44px] rounded-lg border border-gray-300 px-4 text-sm text-gray-700 hover:bg-gray-50"
            >
              Ångra ändringar
            </button>
          )}
        </div>
      </div>

      {/* 6. Instructions */}
      <div className="rounded-lg border border-gray-200">
        <h3 className="px-4 pt-4 text-sm font-semibold text-gray-900">Lägg till i din kalenderapp</h3>
        <div className="mt-2 divide-y divide-gray-100 dark:divide-white/10">
          {INSTRUCTIONS.map((ins) => (
            <details key={ins.id} className="group px-4">
              <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between text-sm font-medium text-gray-800">
                {ins.title}
                <span aria-hidden="true" className="text-gray-400 transition-transform group-open:rotate-180">
                  ▾
                </span>
              </summary>
              <ol className="list-decimal space-y-1 pb-3 pl-5 text-sm text-gray-600">
                {ins.steps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              {ins.note && <p className="pb-3 text-xs text-gray-500">{ins.note}</p>}
            </details>
          ))}
        </div>
      </div>

      {/* 8. Revoke */}
      {state.enabled && (
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirm('revoke')}
          className="w-full sm:w-auto min-h-[44px] rounded-lg border border-red-300 px-4 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-60"
        >
          Stäng av prenumeration
        </button>
      )}

      {confirm && (
        <ConfirmDialog
          kind={confirm}
          busy={busy}
          onCancel={closeConfirm}
          onConfirm={() =>
            confirm === 'regenerate'
              ? mutate('POST', { action: 'regenerate' }, 'En ny länk är skapad. Lägg till den i din kalenderapp – den gamla fungerar inte längre.')
              : mutate('DELETE', {}, 'Kalenderprenumerationen är avstängd och länken fungerar inte längre.')
          }
        />
      )}
    </div>
  );
}
