import { test, expect, type Page } from '@playwright/test';
import { createIsolatedE2EFixtures, type E2EFixtureDataset } from './fixtures.js';

let dataset: E2EFixtureDataset;

interface RuntimeTracker {
  assertClean: () => void;
}

function attachTracker(page: Page): RuntimeTracker {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const unexpectedApiErrors: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status === 401 && url.includes('/api/v1/auth/me')) return;
    if (url.includes('/api/') && status >= 400) {
      unexpectedApiErrors.push(`${res.request().method()} ${url} -> ${status}`);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (text.includes('401 (Unauthorized)')) return;
      consoleErrors.push(text);
    }
  });

  return {
    assertClean() {
      expect(pageErrors, `Page errors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(unexpectedApiErrors, `API errors: ${unexpectedApiErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toEqual([]);
    },
  };
}

async function uiLogin(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto('/login');
  await expect(page.getByLabel(/Matrícula o Correo Institucional/i)).toBeVisible();
  await page.getByLabel(/Matrícula o Correo Institucional/i).fill(identifier);
  await page.getByLabel(/Contraseña de Acceso/i).fill(password);

  const loginResponsePromise = page.waitForResponse(
    (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  const res = await loginResponsePromise;
  expect(res.status()).toBe(200);
}

test.beforeAll(async () => {
  dataset = await createIsolatedE2EFixtures();
});

test.afterAll(async () => {
  await dataset?.cleanup();
});

test.describe.serial('E2E Enrutamiento Global y Página 404 — SecureCampus', () => {
  test('1. Rutas públicas válidas, rutas protegidas sin sesión y 404 no autenticado (recarga + historial)', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachTracker(page);

    // 1. Ruta pública válida /login
    await page.goto('/login');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: /Acceso Institucional/i })).toBeVisible();

    // 2. Rutas protegidas (y subrutas desconocidas de módulo) sin autenticación redirigen a /login sin bypass
    await page.goto('/profesor/grupos');
    await expect(page).toHaveURL(/\/login\?returnUrl=/);

    await page.goto('/estudiante/no-existe');
    await expect(page).toHaveURL(/\/login\?returnUrl=/);

    // 3. Ruta global completamente inexistente sin sesión -> muestra 404 sin ciclo hacia /login
    await page.goto('/ruta-completamente-inexistente');
    await expect(page).toHaveURL(/\/ruta-completamente-inexistente$/);
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible();
    await expect(page.getByText('/ruta-completamente-inexistente')).toBeVisible();
    await expect(page.getByTestId('not-found-home-action')).toHaveText(/Ir a Inicio de Sesión/);

    // 4. Recarga (F5) estando en 404 conserva la página 404
    await page.reload();
    await expect(page).toHaveURL(/\/ruta-completamente-inexistente$/);
    await expect(page.getByTestId('not-found-page')).toBeVisible();

    // 5. Historial Atrás / Adelante coherente desde /login <-> 404
    await page.goto('/login');
    await page.goto('/otra-ruta-desconocida');
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(/\/login$/);
    await page.goForward();
    await expect(page).toHaveURL(/\/otra-ruta-desconocida$/);
    await expect(page.getByTestId('not-found-page')).toBeVisible();

    // 6. Acción de regreso lleva a /login
    await page.getByTestId('not-found-home-action').click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { name: /Acceso Institucional/i })).toBeVisible();

    tracker.assertClean();
    await context.close();
  });

  test('2. Profesor autenticado: rutas válidas, 404 dentro y fuera de módulo, recarga, RBAC 403 e historial', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachTracker(page);

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await expect(page).toHaveURL(/\/profesor$/);

    // Ruta válida del módulo Profesor sigue funcionando
    await page.goto('/profesor/grupos');
    await expect(page.getByText(dataset.grupo1.materiaNombre)).toBeVisible();

    // Subruta inexistente dentro de /profesor muestra 404 embebido con Sidebar y botón al Portal Docente
    await page.goto('/profesor/seccion-inexistente');
    await expect(page).toHaveURL(/\/profesor\/seccion-inexistente$/);
    await expect(page.locator('aside')).toBeVisible();
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Página no encontrada' })).toBeVisible();
    await expect(page.getByTestId('not-found-home-action')).toHaveText(/Ir al Portal Docente/);

    // Recarga F5 en 404 dentro del módulo mantiene 404 y layout
    await page.reload();
    await expect(page).toHaveURL(/\/profesor\/seccion-inexistente$/);
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await expect(page.locator('aside')).toBeVisible();

    // Atrás regresa a Grupos; Adelante vuelve a 404; click en acción regresa a /profesor
    await page.goBack();
    await expect(page).toHaveURL(/\/profesor\/grupos$/);
    await expect(page.getByText(dataset.grupo1.materiaNombre)).toBeVisible();
    await page.goForward();
    await expect(page).toHaveURL(/\/profesor\/seccion-inexistente$/);
    await expect(page.getByTestId('not-found-page')).toBeVisible();

    await page.getByTestId('not-found-home-action').click();
    await expect(page).toHaveURL(/\/profesor$/);

    // Ruta global inexistente autenticado como profesor dirige al Portal Docente
    await page.goto('/pagina-externa-inexistente');
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await expect(page.getByTestId('not-found-home-action')).toHaveText(/Ir al Portal Docente/);
    await page.getByTestId('not-found-home-action').click();
    await expect(page).toHaveURL(/\/profesor$/);

    // Protección RBAC 403 intacta: un PROFESOR en ruta de otro rol (válida o inexistente) recibe 403, no 404
    await page.goto('/estudiante/no-existe');
    await expect(page.getByRole('heading', { name: /Acceso Restringido \(403\)/i })).toBeVisible();

    tracker.assertClean();
    await context.close();
  });

  test('3. Estudiante autenticado: ruta válida, 404 en /estudiante/*, RBAC 403 y retorno a /estudiante', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachTracker(page);

    await uiLogin(page, dataset.studentUser.correo, dataset.password);
    await expect(page).toHaveURL(/\/estudiante$/);

    // Ruta válida alumno
    await page.goto('/estudiante/perfil');
    await expect(page).toHaveURL(/\/estudiante\/perfil$/);

    // Subruta inexistente dentro de /estudiante -> 404 embebido con retorno al Portal del Alumno
    await page.goto('/estudiante/horario-no-existe');
    await expect(page.getByTestId('not-found-page')).toBeVisible();
    await expect(page.locator('aside')).toBeVisible();
    await expect(page.getByTestId('not-found-home-action')).toHaveText(/Ir al Portal del Alumno/);

    // RBAC 403 preservado si alumno intenta entrar a /profesor/inexistente
    await page.goto('/profesor/inexistente');
    await expect(page.getByRole('heading', { name: /Acceso Restringido \(403\)/i })).toBeVisible();

    // Regreso mediante acción de 404 global
    await page.goto('/no-existe-alumno');
    await expect(page.getByTestId('not-found-home-action')).toHaveText(/Ir al Portal del Alumno/);
    await page.getByTestId('not-found-home-action').click();
    await expect(page).toHaveURL(/\/estudiante$/);

    tracker.assertClean();
    await context.close();
  });

  test('4. Validación responsiva de la página 404 en 375px, 390px, 768px, 1366px y 1920px', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachTracker(page);

    const viewports = [
      { width: 375, height: 667 },
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1366, height: 768 },
      { width: 1920, height: 1080 },
    ];

    // 404 global con ruta larga (sin sesión)
    await page.goto('/ruta-inexistente-muy-extensa-para-validar-responsividad-sin-desbordamiento-horizontal');
    await expect(page.getByTestId('not-found-page')).toBeVisible();

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const metrics = await page.evaluate(() => {
        const btn = document.querySelector('[data-testid="not-found-home-action"]');
        const btnRect = btn ? btn.getBoundingClientRect() : null;
        return {
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          btnRight: btnRect ? Math.round(btnRect.right) : 0,
        };
      });
      expect(metrics.scrollWidth, `Overflow global 404 en ${vp.width}px`).toBeLessThanOrEqual(
        metrics.innerWidth
      );
      expect(metrics.btnRight, `Botón excede viewport en ${vp.width}px`).toBeLessThanOrEqual(
        vp.width
      );
    }

    // 404 embebido autenticado (Profesor) en los 5 viewports
    await page.setViewportSize({ width: 1366, height: 768 });
    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await page.goto('/profesor/ruta-interna-larga-de-prueba-responsiva-en-modulo');
    await expect(page.getByTestId('not-found-page')).toBeVisible();

    for (const vp of viewports) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const metrics = await page.evaluate(() => ({
        innerWidth: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
      }));
      expect(metrics.scrollWidth, `Overflow embebido 404 en ${vp.width}px`).toBeLessThanOrEqual(
        metrics.innerWidth
      );
    }

    tracker.assertClean();
    await context.close();
  });
});
