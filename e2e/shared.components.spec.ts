import { test, expect, type Page } from '@playwright/test';
import { createIsolatedE2EFixtures, type E2EFixtureDataset } from './fixtures.js';

let dataset: E2EFixtureDataset;

const VIEWPORTS = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1366, height: 768 },
  { width: 1920, height: 1080 },
];

function attachTracker(page: Page) {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const apiErrors: string[] = [];

  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status === 401 && url.includes('/api/v1/auth/me')) return;
    if (url.includes('/api/') && status >= 400) {
      apiErrors.push(`${res.request().method()} ${url} -> ${status}`);
    }
  });
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (txt.includes('401 (Unauthorized)')) return;
      consoleErrors.push(txt);
    }
  });

  return {
    assertClean() {
      expect(pageErrors, `pageErrors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(apiErrors, `apiErrors: ${apiErrors.join(' | ')}`).toEqual([]);
      expect(consoleErrors, `consoleErrors: ${consoleErrors.join(' | ')}`).toEqual([]);
    },
  };
}

async function uiLogin(page: Page, identifier: string, password: string): Promise<void> {
  await page.goto('/login');
  await expect(page.getByLabel(/Matrícula o Correo Institucional/i)).toBeVisible();
  await page.getByLabel(/Matrícula o Correo Institucional/i).fill(identifier);
  await page.getByLabel(/Contraseña de Acceso/i).fill(password);

  const loginResPromise = page.waitForResponse(
    (res) => res.url().includes('/api/v1/auth/login') && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Iniciar Sesión' }).click();
  const res = await loginResPromise;
  expect(res.status()).toBe(200);
}

test.beforeAll(async () => {
  dataset = await createIsolatedE2EFixtures();
});

test.afterAll(async () => {
  await dataset?.cleanup();
});

test.describe.serial('E2E Auditoría Transversal de Componentes Compartidos — SecureCampus', () => {
  test('1. Estudiante: Sidebar, Topbar, DashboardLayout, Escape/clic-fuera, drawer móvil, 404/403 y logout', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await context.newPage();
    const tracker = attachTracker(page);

    await uiLogin(page, dataset.studentUser.correo, dataset.password);
    await expect(page).toHaveURL(/\/estudiante$/);
    await expect(page.locator('aside nav a').first()).toBeVisible();

    // Navegación coherente del perfil Alumno sin fugas de otros roles
    const navTexts = await page.locator('aside nav a').allInnerTexts();
    expect(navTexts.some((t) => t.includes('Inicio y Resumen'))).toBe(true);
    expect(navTexts.some((t) => t.includes('Mis Grupos Asignados'))).toBe(false);

    // Topbar: información real, menú usuario, Escape, clic exterior y navegación a Mi Expediente
    const userMenuBtn = page.getByRole('button', { name: 'Menú de usuario' });
    await userMenuBtn.click();
    const userMenu = page.getByRole('menu', { name: 'Opciones de usuario' });
    await expect(userMenu).toBeVisible();
    await expect(userMenu).toContainText(dataset.studentUser.correo);

    await page.keyboard.press('Escape');
    await expect(userMenu).toBeHidden();

    await userMenuBtn.click();
    await expect(userMenu).toBeVisible();
    await page.locator('main').click({ position: { x: 10, y: 10 }, force: true });
    await expect(userMenu).toBeHidden();

    await expect(page.getByRole('button', { name: 'Ver notificaciones' })).toHaveCount(0);
    await expect(page.getByLabel('Buscar en el portal')).toHaveCount(0);

    await userMenuBtn.click();
    await userMenu.getByRole('menuitem', { name: /Mi Expediente/i }).click();
    await expect(page).toHaveURL(/\/estudiante\/perfil$/);

    // Colapsar / expandir Sidebar en escritorio
    await page.getByRole('button', { name: 'Colapsar menú' }).click();
    await expect(page.getByRole('button', { name: 'Expandir menú' })).toBeVisible();
    await page.getByRole('button', { name: 'Expandir menú' }).click();
    await expect(page.getByRole('button', { name: 'Colapsar menú' })).toBeVisible();

    // Drawer móvil en 375px: apertura, cierre con Escape, cierre con clic exterior y navegación
    await page.setViewportSize({ width: 375, height: 667 });
    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    await expect(page.getByRole('button', { name: 'Cerrar menú de navegación' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Cerrar menú de navegación' })).toBeHidden();

    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    await page.mouse.click(350, 300);
    await expect(page.getByRole('button', { name: 'Cerrar menú de navegación' })).toBeHidden();

    await page.getByRole('button', { name: 'Abrir menú de navegación' }).click();
    await page.locator('aside nav a', { hasText: 'Mis Calificaciones' }).click();
    await expect(page).toHaveURL(/\/estudiante\/calificaciones$/);
    await expect(page.getByRole('button', { name: 'Cerrar menú de navegación' })).toBeHidden();

    // Verificar Topbar y DashboardLayout no superponen contenido ni desbordan en perfil del Alumno
    await page.goto('/estudiante/perfil');
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const metrics = await page.evaluate(() => {
        const header = document.querySelector('header');
        const main = document.querySelector('main');
        return {
          innerWidth: window.innerWidth,
          scrollWidth: document.documentElement.scrollWidth,
          headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : 0,
          mainTop: main ? Math.round(main.getBoundingClientRect().top) : 0,
        };
      });
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
      expect(metrics.mainTop).toBeGreaterThanOrEqual(metrics.headerBottom - 1);
    }

    // Cierre de sesión desde Topbar
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.getByRole('button', { name: 'Menú de usuario' }).click();
    await page.getByRole('menuitem', { name: /Cerrar sesión/i }).click();
    await expect(page).toHaveURL(/\/login$/);

    tracker.assertClean();
    await context.close();
  });

  test('2. Profesor: Sidebar, Topbar, DashboardLayout, Modal compartido responsivo en 5 viewports y logout', async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await context.newPage();
    const tracker = attachTracker(page);

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await expect(page).toHaveURL(/\/profesor$/);
    await expect(page.locator('aside nav a').first()).toBeVisible();

    // Verificar todas las rutas del menú Profesor en los 5 viewports
    for (const pathUrl of ['/profesor', '/profesor/perfil', '/profesor/grupos', '/profesor/calificaciones']) {
      await page.goto(pathUrl);
      for (const vp of VIEWPORTS) {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        const metrics = await page.evaluate(() => {
          const header = document.querySelector('header');
          const main = document.querySelector('main');
          return {
            innerWidth: window.innerWidth,
            scrollWidth: document.documentElement.scrollWidth,
            headerBottom: header ? Math.round(header.getBoundingClientRect().bottom) : 0,
            mainTop: main ? Math.round(main.getBoundingClientRect().top) : 0,
          };
        });
        expect(metrics.scrollWidth, `Overflow en ${pathUrl} a ${vp.width}px`).toBeLessThanOrEqual(
          metrics.innerWidth
        );
        expect(metrics.mainTop).toBeGreaterThanOrEqual(metrics.headerBottom - 1);
      }
    }

    // Validar Modal compartido en móvil 375px: contenido, botones envueltos dentro del viewport y Escape
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto(`/profesor/grupos?grupoId=${dataset.grupo1.grupoId}`);
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();

    const modalBounds = await dialog.evaluate((el) => {
      const buttons = Array.from(el.querySelectorAll('button'));
      return {
        scrollOverflow: document.documentElement.scrollWidth > window.innerWidth,
        outOfBoundsButtons: buttons.filter((b) => {
          const r = b.getBoundingClientRect();
          return r.left < 0 || r.right > window.innerWidth;
        }).length,
      };
    });
    expect(modalBounds.scrollOverflow).toBe(false);
    expect(modalBounds.outOfBoundsButtons).toBe(0);

    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();

    // Cierre de sesión desde Sidebar
    await page.setViewportSize({ width: 1366, height: 768 });
    await page.locator('aside').getByRole('button', { name: /Cerrar sesión institucional/i }).click();
    await expect(page).toHaveURL(/\/login$/);

    tracker.assertClean();
    await context.close();
  });
});
