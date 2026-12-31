// Smoke test: the app opens, a new athlete can sign up, and every tab opens without errors, as Pro and as Free.
// Runs the preview build (accounts saved in the browser), so it needs no server or Supabase.
import { expect, test, type Page } from '@playwright/test';

const PROFILE = {
  version: 1,
  goal: 'strength',
  level: 'advanced',
  levelSource: 'picked',
  skills: [],
  equipment: ['bar'],
  trainingDays: [0, 2, 4],
  sessionMin: 60,
  startDate: '2026-11-02',
  age: 30,
  weightKg: 70,
  injuries: [],
  reminders: false,
  reminderTime: '19:00',
  updatedAt: 'x',
};

// Three weeks of workouts, getting a little better each time, so History has charts and personal bests.
function workouts() {
  const DAY = 86_400_000;
  return Array.from({ length: 9 }, (_, i) => {
    const start = Date.now() - (i * 2 + 1) * DAY;
    return {
      id: `w${i}`,
      routineName: 'Lunes · Fuerza',
      totalBlocks: 1,
      startedAt: start,
      finishedAt: start + 50 * 60_000,
      // 4 sets of 2 minutes with 90 s rests, then the rest of the session
      timeline: [0, 1, 2, 3].flatMap((n) => [
        { t: n * 210, k: 'work', b: 0, n: n + 1 },
        { t: n * 210 + 120, k: 'rest', b: 0, n: n + 1 },
      ]),
      blocks: [
        {
          blockId: 'b1',
          title: 'Fuerza',
          format: 'sets',
          status: 'done',
          durationSec: 900,
          entries: [
            { exerciseId: 'ex_pull', rounds: 4, reps: 12 - i },
            { exerciseId: 'ex_fondos', rounds: 4, reps: 15 - i },
          ],
        },
      ],
    };
  });
}

/** Signs in a preview athlete (Pro or Free) with the app in `language`. */
async function signIn(page: Page, opts: { plan: 'pro' | 'free'; language: 'en' | 'es'; extra?: Record<string, string>; data?: Record<string, unknown>; noAge?: boolean }) {
  await page.goto('/');
  await page.evaluate(({ plan, language, profile, workouts, extra, data, noAge }) => {
    localStorage.clear();
    localStorage.setItem('sadbarz:preview-accounts', JSON.stringify({ 'athlete@example.com': { id: 'u1', name: 'Alex', hash: 'x', plan, profile } }));
    localStorage.setItem('sadbarz:preview-session', 'athlete@example.com');
    if (!noAge) localStorage.setItem('sadbarz:age-check', JSON.stringify({ version: 1, birthYear: 1995, birthMonth: 3, answeredAt: 'x', termsVersion: 1 }));
    const settings = { language, ...((data?.settings as object) ?? {}) };
    localStorage.setItem('sadbarz:v1:u1', JSON.stringify({ workouts, ...data, settings }));
    for (const [k, v] of Object.entries(extra ?? {})) localStorage.setItem(k, v);
  }, { ...opts, data: opts.data ?? {}, profile: PROFILE, workouts: workouts() });
  await page.reload();
}

/** Fails the test on any page error or console error. */
function watchErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // A failed request is reported below with its address, which says more than the console's message.
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
  });
  return errors;
}

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });

/** Answers the age question (in Spanish) with March of `year`. */
async function answerAge(page: Page, year: number) {
  await expect(page.getByText('¿Cuándo naciste?', { exact: true })).toBeVisible();
  await page.getByText('Mes', { exact: true }).last().click();
  await page.getByText('Marzo', { exact: true }).click();
  await page.getByText('Año', { exact: true }).last().click();
  await page.getByText(String(year), { exact: true }).click();
  await page.getByRole('checkbox').click();
  await page.getByText('Continuar', { exact: true }).click();
}

/** A new phone in Spanish, at the age question. */
async function freshInSpanish(page: Page) {
  await page.goto('/');
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.getByText('Español', { exact: true }).click();
  await page.getByText('Continuar', { exact: true }).click();
}

test('a new athlete picks Spanish on a US phone, signs up and finishes the questions in Spanish', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('/');
  // US phone (the tests run as en-US): English is on top and picked.
  await expect(page.getByText('Choose your language', { exact: true })).toBeVisible();
  const options = page.getByRole('radio');
  await expect(options.first()).toContainText('English');
  await expect(options.first()).toBeChecked();
  await page.getByText('Español', { exact: true }).click();
  await expect(page.getByText('Elige tu idioma', { exact: true })).toBeVisible();
  await page.getByText('Continuar', { exact: true }).click();
  await answerAge(page, 1995);

  await page.getByText('Crear cuenta', { exact: true }).first().click();
  await page.getByPlaceholder('Cómo te llamamos').fill('Alex');
  await page.getByPlaceholder('tu@correo.com').fill('alex@example.com');
  await page.locator('input[type=password]').fill('secret123');
  await page.getByText('Crear cuenta', { exact: true }).last().click();

  await expect(page.getByText('Paso 1 de 4')).toBeVisible();
  await page.getByText('Fuerza', { exact: true }).first().click();
  await page.getByText('Continuar', { exact: true }).click();
  await expect(page.getByText('Paso 2 de 4')).toBeVisible();
  await page.getByText('Continuar', { exact: true }).click();
  await expect(page.getByText('Paso 3 de 4')).toBeVisible();
  await page.getByText('Barra de dominadas', { exact: true }).click();
  await page.getByText('Continuar', { exact: true }).click();
  await expect(page.getByText('Paso 4 de 4')).toBeVisible();
  for (const day of ['Lunes', 'Miércoles', 'Viernes']) await page.getByRole('checkbox', { name: day }).click();
  await page.getByText('Continuar', { exact: true }).click();
  await expect(page.getByText('Revisa tus respuestas')).toBeVisible();
  await page.getByText('Guardar y empezar', { exact: true }).click();

  await expect(tab(page, 'Inicio')).toBeVisible();
  // The age answer went to the account too.
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sadbarz:preview-accounts') ?? '{}')['alex@example.com']?.ageCheck);
  expect(saved).toMatchObject({ birthYear: 1995, birthMonth: 3, termsVersion: 1 });
  expect(errors).toEqual([]);
});

test('under 13 can not sign up, and going back does not open the question again', async ({ page }) => {
  const errors = watchErrors(page);
  await freshInSpanish(page);
  await answerAge(page, new Date().getFullYear() - 10);
  await expect(page.getByText('Todavía no puedes usar SadBarz', { exact: true })).toBeVisible();
  await expect(page.getByText('Crear cuenta', { exact: true })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText('Todavía no puedes usar SadBarz', { exact: true })).toBeVisible();
  await expect(page.getByText('¿Cuándo naciste?', { exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('13 to 17 needs a parent or guardian to accept before signing up, and the acceptance is kept', async ({ page }) => {
  const errors = watchErrors(page);
  await freshInSpanish(page);
  await answerAge(page, new Date().getFullYear() - 15);
  await expect(page.getByText('Tu mamá, papá o tutor tiene que aceptar', { exact: true })).toBeVisible();
  await page.getByText('Aceptar y continuar', { exact: true }).click();
  await expect(page.getByText('Escribe el nombre completo de la madre, padre o tutor.')).toBeVisible();
  const fields = page.locator('input');
  await fields.nth(0).fill('María López');
  await fields.nth(1).fill('Maria@Example.com');
  await page.getByText('Aceptar y continuar', { exact: true }).click();
  await expect(page.getByText('Marca la casilla para aceptar.')).toBeVisible();
  await page.getByRole('checkbox').click();
  await page.getByText('Aceptar y continuar', { exact: true }).click();
  await expect(page.getByText('Crear cuenta', { exact: true })).toBeVisible();

  const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('sadbarz:age-check') ?? 'null'));
  expect(kept.guardian).toMatchObject({ name: 'María López', email: 'maria@example.com', termsVersion: 1 });
  await page.reload();
  await expect(page.getByText('Crear cuenta', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('an account that signed in before the age was asked gets the question once', async ({ page }) => {
  const errors = watchErrors(page);
  // Signed in already, with no age on the phone or the account.
  await signIn(page, { plan: 'free', language: 'es', noAge: true });
  await answerAge(page, 1990);
  await expect(tab(page, 'Inicio')).toBeVisible();
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sadbarz:preview-accounts') ?? '{}')['athlete@example.com']?.ageCheck);
  expect(saved).toMatchObject({ birthYear: 1990, birthMonth: 3 });
  await page.reload();
  await expect(tab(page, 'Inicio')).toBeVisible();
  expect(errors).toEqual([]);
});

test.describe('on a Mexican phone', () => {
  test.use({ locale: 'es-MX' });

  test('Spanish is offered first, and the choice is kept', async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto('/');
    await expect(page.getByText('Elige tu idioma', { exact: true })).toBeVisible();
    const options = page.getByRole('radio');
    await expect(options.first()).toContainText('Español');
    await expect(options.first()).toBeChecked();
    await page.getByText('Continuar', { exact: true }).click();
    await expect(page.getByText('¿Cuándo naciste?', { exact: true })).toBeVisible();

    await page.reload();
    await expect(page.getByText('¿Cuándo naciste?', { exact: true })).toBeVisible();
    await expect(page.getByText('Elige tu idioma', { exact: true })).toHaveCount(0);
    expect(errors).toEqual([]);
  });
});

test('Pro: every tab opens, with the full history and Health', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'en' });

  await expect(tab(page, 'Home')).toBeVisible();
  for (const name of ['Routines', 'Coach', 'Timers']) {
    await tab(page, name).click();
    await expect(tab(page, name)).toHaveAttribute('aria-selected', 'true');
  }

  await tab(page, 'Coach').click();
  await expect(page.getByText('Your coach, whenever you need it', { exact: true })).toHaveCount(0);

  await tab(page, 'History').click();
  await expect(page.getByText('Progress by week', { exact: true })).toBeVisible();
  await expect(page.getByText('Personal bests', { exact: true })).toBeVisible();

  await tab(page, 'Health').click();
  await expect(page.getByText('Connect your watch', { exact: true })).toBeVisible();
  await expect(page.getByText('Your recovery, in numbers', { exact: true })).toHaveCount(0);

  expect(errors).toEqual([]);
});

test('Free: Coach, History and Health show what Pro adds', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'free', language: 'en' });

  await tab(page, 'Coach').click();
  await expect(page.getByText('Your coach, whenever you need it', { exact: true })).toBeVisible();

  await tab(page, 'History').click();
  await expect(page.getByText('With Pro: full history, personal bests and charts.')).toBeVisible();
  await expect(page.getByText('Progress by week', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Personal bests', { exact: true })).toHaveCount(0);

  await tab(page, 'Health').click();
  await expect(page.getByText('Your recovery, in numbers', { exact: true })).toBeVisible();

  expect(errors).toEqual([]);
});

test('an admin viewing the app as Free gets what Free gets', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'en' }); // preview accounts are admins
  await page.getByRole('button', { name: 'View the app as' }).click();

  for (const [name, promo] of [
    ['Coach', 'Your coach, whenever you need it'],
    ['Health', 'Your recovery, in numbers'],
    ['History', 'With Pro: full history, personal bests and charts.'],
  ]) {
    await tab(page, name).click();
    await expect(page.getByText(promo, { exact: true })).toBeVisible();
  }
  expect(errors).toEqual([]);
});

test('Spanish: the tabs are in Spanish', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'es' });
  for (const name of ['Inicio', 'Rutinas', 'Coach', 'Salud', 'Timers', 'Historial']) await expect(tab(page, name)).toBeVisible();
  expect(errors).toEqual([]);
});

test("a coach plan written in Spanish reads in English when the app is in English", async ({ page }) => {
  const errors = watchErrors(page);
  const monday = new Date();
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  const day = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const block = { id: 'b1', title: 'Calentamiento', format: 'circuit', items: [{ id: 'i1', exerciseId: 'ex_push', reps: 10, note: 'con calma' }], rows: [], intervalSec: 60, rounds: 2, perRound: 'all', workSec: 20, restSec: 10 };
  const plan = {
    id: 'p1',
    weeks: 4,
    startDate: day(monday),
    language: 'es',
    progression: 'Sube una repetición por semana.',
    days: [0, 2, 4].map((n) => ({ day: n, routine: { id: `plan_p1_${n}`, name: 'Lunes · Fuerza con lastre', blocks: [block], createdAt: 1, updatedAt: 1 } })),
  };
  const translations = { 'Lunes · Fuerza con lastre': 'Monday · Weighted strength', Calentamiento: 'Warm up', 'con calma': 'easy pace', 'Sube una repetición por semana.': 'Add one rep a week.' };
  await signIn(page, {
    plan: 'pro',
    language: 'en',
    extra: { 'sadbarz:preview-plan': JSON.stringify(plan), 'sadbarz:tr:en': JSON.stringify(translations) },
  });

  await tab(page, 'Routines').click();
  await expect(page.getByText(/Weighted strength/).first()).toBeVisible();
  await expect(page.getByText(/Fuerza con lastre/)).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('a workout saves when each set and rest happened', async ({ page }) => {
  const errors = watchErrors(page);
  // One block of 2 sets with a 2 second rest, and no get-ready countdown, so it runs in a few seconds.
  const routine = {
    id: 'r1',
    name: 'Timeline test',
    blocks: [{ id: 'b1', title: 'Pull', format: 'sets', items: [], rows: [{ id: 'row1', sets: 2, restSec: 2, items: [{ id: 'i1', exerciseId: 'ex_pull', reps: 5 }] }], intervalSec: 60, rounds: 1, perRound: 'all', workSec: 20, restSec: 10 }],
    createdAt: 1,
    updatedAt: 1,
  };
  await signIn(page, { plan: 'pro', language: 'en', data: { routines: [routine], settings: { leadInSec: 0, autoStartNext: false } } });

  await tab(page, 'Routines').click();
  await page.getByText('Timeline test').first().click();
  await page.getByText('Start workout', { exact: true }).click();
  // Each part lasts a moment, like a real one: parts under half a second are dropped as flickers.
  const moment = () => page.waitForTimeout(800);
  await moment();
  await page.getByText('▶ Start', { exact: true }).click();
  await moment();
  await page.getByText('Set done', { exact: true }).click();
  await expect(page.getByText('Set done', { exact: true })).toBeVisible({ timeout: 6000 }); // the rest ends, set 2
  await moment();
  await page.getByText('Set done', { exact: true }).click();
  await moment();
  await page.getByText('✓ Done', { exact: true }).click();
  await page.getByText('Save workout', { exact: true }).click();
  await expect(tab(page, 'History')).toBeVisible();

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sadbarz:v1:u1')!).workouts.find((w: { routineName: string }) => w.routineName === 'Timeline test'));
  const parts = saved.timeline.map((m: { k: string; b?: number; n?: number }) => [m.k, m.b, m.n]);
  expect(parts).toEqual([
    ['idle', undefined, undefined],
    ['work', 0, 1],
    ['rest', 0, 1],
    ['work', 0, 2],
    ['idle', undefined, undefined],
  ]);
  const times = saved.timeline.map((m: { t: number }) => m.t);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(times[3] - times[2]).toBeGreaterThanOrEqual(1.9); // the 2 second rest
  expect(errors).toEqual([]);
});

test("Pro: a workout's page shows its heart rate, lined up with the sets and rests", async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'en' });
  await tab(page, 'History').click();
  await page.getByText('Lunes · Fuerza').first().click();
  await expect(page.getByText('♥ Heart rate')).toBeVisible();
  await expect(page.getByText(/^Peak: \d+ bpm in Fuerza, set \d$/)).toBeVisible();
  await expect(page.getByText('Time in each zone')).toBeVisible();
  // the best, average and lowest recovery (with where each happened), one row per rest, and the trend
  await expect(page.getByText('Best', { exact: true })).toBeVisible();
  await expect(page.getByText('Lowest', { exact: true })).toBeVisible();
  await expect(page.getByText(/^\d+ rests$/)).toBeVisible();
  await expect(page.getByText(/^Fuerza, set [1-4]$/)).toHaveCount(6); // 4 rows, plus where the best and lowest were
  await expect(page.getByText(/^First rest −\d+ bpm, last −\d+ bpm$/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('Spanish: the heart rate reads in Spanish, and Free athletes do not get it', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'es' });
  await tab(page, 'Historial').click();
  await page.getByText('Lunes · Fuerza').first().click();
  await expect(page.getByText('♥ Frecuencia cardiaca')).toBeVisible();
  await expect(page.getByText(/^Pico: \d+ lpm en Fuerza, serie \d$/)).toBeVisible();

  await signIn(page, { plan: 'free', language: 'es' });
  await tab(page, 'Historial').click();
  await page.getByText('Lunes · Fuerza').first().click();
  await expect(page.getByText('Eliminar', { exact: true })).toBeVisible();
  await expect(page.getByText('♥ Frecuencia cardiaca')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('an older workout without set and rest times shows its peak by the clock', async ({ page }) => {
  const errors = watchErrors(page);
  const start = Date.now() - 86_400_000;
  const old = {
    id: 'old1',
    routineName: 'Sin tiempos',
    totalBlocks: 1,
    startedAt: start,
    finishedAt: start + 30 * 60_000,
    blocks: [{ blockId: 'b1', title: 'Fuerza', format: 'sets', status: 'done', durationSec: 900, entries: [] }],
  };
  await signIn(page, { plan: 'pro', language: 'en', data: { workouts: [old] } });
  await tab(page, 'History').click();
  await page.getByText('Sin tiempos').first().click();
  await expect(page.getByText(/^Peak: \d+ bpm at \d+:\d\d$/)).toBeVisible();
  await expect(page.getByText(/from before SadBarz saved when each set and rest happened/)).toBeVisible();
  expect(errors).toEqual([]);
});

test('an athlete deletes their account from Settings, and it and its data are gone', async ({ page }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'es', extra: { 'sadbarz:coach-chat:u1': '[]', 'sadbarz:my-plan:u1': '{}' } });
  await page.getByLabel('Ajustes').first().click();
  await page.getByText('Eliminar mi cuenta', { exact: true }).click();
  await expect(page.getByText('Se borra tu cuenta de SadBarz y todo lo que guardaste en ella:')).toBeVisible();
  await expect(page.getByText(/no cancela la suscripción/)).toBeVisible();
  await page.getByText('Eliminar mi cuenta para siempre', { exact: true }).click();
  // One more question before anything is deleted.
  await expect(page.getByText('¿Eliminar la cuenta athlete@example.com y todo lo que tiene? No se puede deshacer.')).toBeVisible();
  await page.getByText('Eliminar', { exact: true }).last().click();

  // Back at the start (the age question), with nothing of the account left in the browser.
  await expect(page.getByText('¿Cuándo naciste?', { exact: true })).toBeVisible();
  const left = await page.evaluate(() => ({
    accounts: JSON.parse(localStorage.getItem('sadbarz:preview-accounts') ?? '{}'),
    keys: Object.keys(localStorage).filter((k) => k.includes('u1') || k === 'sadbarz:preview-session' || k === 'sadbarz:age-check'),
  }));
  expect(left).toEqual({ accounts: {}, keys: [] });
  expect(errors).toEqual([]);
});

test('without internet a bar says workouts are saved, the coach waits, and it clears when the connection is back', async ({ page, context }) => {
  const errors = watchErrors(page);
  await signIn(page, { plan: 'pro', language: 'es' });
  await expect(tab(page, 'Inicio')).toBeVisible();
  await expect(page.getByTestId('offline-bar')).toHaveCount(0);

  await context.setOffline(true);
  await expect(page.getByText('Sin conexión. Tus entrenamientos se guardan y se suben cuando vuelvas a tener internet.')).toBeVisible();
  // Training keeps working: the routines are right there.
  await tab(page, 'Rutinas').click();
  await expect(tab(page, 'Rutinas')).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('offline-bar')).toBeVisible();
  // The coach needs internet: it says so and can't send.
  await tab(page, 'Coach').click();
  await expect(page.getByTestId('needs-internet')).toBeVisible();
  await page.getByPlaceholder(/./).last().fill('Hola');
  await expect(page.getByRole('button', { name: 'Enviar', exact: true })).toBeDisabled();

  await context.setOffline(false);
  await expect(page.getByText('Subido', { exact: true })).toBeVisible();
  await expect(page.getByTestId('needs-internet')).toHaveCount(0);
  await expect(page.getByTestId('offline-bar')).toHaveCount(0, { timeout: 6000 });
  expect(errors).toEqual([]);
});

test("the profile shows the top lifts, and a lift opens its history", async ({ page }) => {
  const errors = watchErrors(page);
  const records = [
    { id: 'r1', name: 'Fondos', exerciseId: 'ex_fondos', unit: 'kg', value: 100, reps: 1, date: '2026-10-25', updatedAt: 2 },
    { id: 'r0', name: 'Fondos', exerciseId: 'ex_fondos', unit: 'kg', value: 80, reps: 1, date: '2026-08-02', updatedAt: 1 },
    { id: 'r2', name: 'Pull ups', exerciseId: 'ex_pull', unit: 'kg', value: 70, reps: 1, date: '2026-10-25', updatedAt: 3 },
  ];
  await signIn(page, { plan: 'pro', language: 'en', data: { records } });
  await page.getByRole('button', { name: 'My profile' }).first().click();

  await expect(page.getByText('Top lifts', { exact: true })).toBeVisible();
  await expect(page.getByText('🏆 Best · Fondos')).toBeVisible();
  await expect(page.getByText('▲ 20 kg since your first mark')).toBeVisible();
  await expect(page.getByText('1.4× bodyweight · Oct 25')).toBeVisible();

  await page.getByText('🏆 Best · Fondos').click();
  await expect(page.getByText('History', { exact: true })).toBeVisible();
  await expect(page.getByText('+80 kg × 1', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Profile photo' }).click();
  await expect(page.getByText('Add photo', { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});
