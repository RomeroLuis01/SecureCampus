import { test, expect, type Page, type BrowserContext } from '@playwright/test';
import { createIsolatedE2EFixtures, type E2EFixtureDataset } from './fixtures.js';

let dataset: E2EFixtureDataset;

interface RuntimeErrorTracker {
  pageErrors: string[];
  unexpectedConsoleErrors: string[];
  allowExpectedNetworkErrorStatus: (enabled: boolean) => void;
  assertClean: () => void;
}

function attachRuntimeErrorTracker(page: Page): RuntimeErrorTracker {
  const pageErrors: string[] = [];
  const unexpectedConsoleErrors: string[] = [];
  const unexpectedApiErrors: string[] = [];
  let allowNetworkStatusErrors = false;
  let expectedAuthMe401Count = 0;

  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  page.on('response', (res) => {
    const url = res.url();
    const status = res.status();
    if (status === 401 && url.includes('/api/v1/auth/me')) {
      expectedAuthMe401Count += 1;
      return;
    }
    if (!allowNetworkStatusErrors && url.includes('/api/') && status >= 400) {
      unexpectedApiErrors.push(`${res.request().method()} ${url} -> ${status}`);
    }
  });

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      if (
        allowNetworkStatusErrors &&
        (text.includes('Failed to load resource') || text.includes('status of 4') || text.includes('status of 5'))
      ) {
        return;
      }
      if (expectedAuthMe401Count > 0 && text.includes('status of 401')) {
        expectedAuthMe401Count -= 1;
        return;
      }
      unexpectedConsoleErrors.push(text);
    }
  });

  return {
    pageErrors,
    unexpectedConsoleErrors,
    allowExpectedNetworkErrorStatus(enabled: boolean) {
      allowNetworkStatusErrors = enabled;
    },
    assertClean() {
      expect(pageErrors, `Uncaught pageerrors: ${pageErrors.join(' | ')}`).toEqual([]);
      expect(
        unexpectedApiErrors,
        `Unexpected API error responses: ${unexpectedApiErrors.join(' | ')}`
      ).toEqual([]);
      expect(
        unexpectedConsoleErrors,
        `Unexpected console.error messages: ${unexpectedConsoleErrors.join(' | ')}`
      ).toEqual([]);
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
  const loginRes = await loginResponsePromise;
  expect(loginRes.status()).toBe(200);
}

test.beforeAll(async () => {
  dataset = await createIsolatedE2EFixtures();
});

test.afterAll(async () => {
  await dataset?.cleanup();
});

test.describe.serial('E2E Módulo Profesor — SecureCampus (securecampus_test)', () => {
  // ---------------------------------------------------------------------------
  // GRUPO A: Autenticación y navegación del módulo Profesor
  // ---------------------------------------------------------------------------
  test('A. Autenticación, redirecciones, navegación, recarga persistente y logout', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    // 1. Acceso sin sesión a rutas protegidas del profesor debe redirigir a /login
    tracker.allowExpectedNetworkErrorStatus(true);
    for (const protectedPath of [
      '/profesor',
      '/profesor/grupos',
      '/profesor/calificaciones',
      '/profesor/perfil',
    ]) {
      await page.goto(protectedPath);
      await expect(page).toHaveURL(/\/login/);
    }
    tracker.allowExpectedNetworkErrorStatus(false);

    // 2. Login real en formulario y aterrizaje en /profesor
    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await expect(page).toHaveURL(/\/profesor$/);
    await expect(page.getByText(dataset.profMain.nombreCompleto).first()).toBeVisible();

    // 3. Navegar por Dashboard, Grupos, Calificaciones y Perfil desde la UI
    const sidebar = page.locator('aside');
    await sidebar.getByRole('link', { name: /Mis Grupos Asignados/i }).click();
    await expect(page).toHaveURL(/\/profesor\/grupos$/);
    await expect(page.getByText(dataset.grupo1.materiaNombre)).toBeVisible();

    await sidebar.getByRole('link', { name: /Captura de Calificaciones/i }).click();
    await expect(page).toHaveURL(/\/profesor\/calificaciones$/);
    await expect(page.getByLabel('Seleccionar grupo')).toBeVisible();

    // Recarga de página en Calificaciones conserva sesión y contenido
    await page.reload();
    await expect(page).toHaveURL(/\/profesor\/calificaciones$/);
    await expect(page.getByLabel('Seleccionar grupo')).toBeVisible();

    await sidebar.getByRole('link', { name: /Mi Perfil Docente/i }).click();
    await expect(page).toHaveURL(/\/profesor\/perfil$/);
    await expect(page.getByTestId('teacher-profile-loaded')).toBeVisible();

    // Recarga en Perfil conserva sesión
    await page.reload();
    await expect(page).toHaveURL(/\/profesor\/perfil$/);
    await expect(page.getByTestId('teacher-profile-loaded')).toBeVisible();

    // Volver al Dashboard desde el menú
    await sidebar.getByRole('link', { name: /Inicio y Resumen/i }).click();
    await expect(page).toHaveURL(/\/profesor$/);
    await expect(page.getByTestId('kpi-total-grupos')).toContainText('3');

    // 4. Logout y bloqueo posterior en rutas protegidas
    const logoutBtn = page.locator('aside').getByRole('button', { name: /Cerrar sesión/i });
    await logoutBtn.click();
    await expect(page).toHaveURL(/\/login/);

    tracker.allowExpectedNetworkErrorStatus(true);
    await page.goto('/profesor');
    await expect(page).toHaveURL(/\/login/);
    tracker.allowExpectedNetworkErrorStatus(false);

    tracker.assertClean();
    await context.close();
  });

  // ---------------------------------------------------------------------------
  // GRUPO B: Dashboard del Profesor
  // ---------------------------------------------------------------------------
  test('B. Dashboard: datos reales de PostgreSQL, carga, error con reintento y estado vacío', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await expect(page).toHaveURL(/\/profesor$/);

    // 1. Datos reales de PostgreSQL (3 grupos asignados, 5 alumnos vigentes: 3 en G1 [2 INSCRITO + 1 COMPLETADA] + 2 en G2)
    await expect(page.getByTestId('kpi-total-grupos')).toContainText('3');
    await expect(page.getByTestId('kpi-total-alumnos')).toContainText('5');
    await expect(page.getByText(dataset.grupo1.materiaNombre)).toBeVisible();
    await expect(page.getByText(dataset.grupo2.materiaNombre)).toBeVisible();
    await expect(page.getByText(dataset.grupoVacio.materiaNombre)).toBeVisible();

    // 2. Estado de carga visible cuando la petición tarda
    await page.route('**/api/v1/profesor/grupos', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 450));
      await route.continue();
    });
    const refreshBtn = page.getByRole('button', { name: /Actualizar/i });
    await refreshBtn.click();
    await expect(page.getByText('Consultando grupos asignados en PostgreSQL...')).toBeVisible();
    await expect(page.getByTestId('kpi-total-grupos')).toContainText('3');
    await page.unroute('**/api/v1/profesor/grupos');

    // 3. Manejo de error del backend y recuperación con Reintentar
    tracker.allowExpectedNetworkErrorStatus(true);
    await page.route(
      '**/api/v1/profesor/grupos',
      async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Falla temporal simulada en grupos' } }),
        });
      },
      { times: 1 }
    );
    await refreshBtn.click();
    await expect(page.getByText('No fue posible cargar sus grupos asignados')).toBeVisible();
    await expect(page.getByText('Falla temporal simulada en grupos')).toBeVisible();
    tracker.allowExpectedNetworkErrorStatus(false);

    await page.getByRole('button', { name: 'Reintentar' }).click();
    await expect(page.getByTestId('kpi-total-grupos')).toContainText('3');
    await expect(page.getByText(dataset.grupo1.materiaNombre)).toBeVisible();

    tracker.assertClean();
    await context.close();

    // 4. Estado vacío real con profesor sin grupos asignados
    const emptyCtx = await browser.newContext();
    const emptyPage = await emptyCtx.newPage();
    const emptyTracker = attachRuntimeErrorTracker(emptyPage);

    await uiLogin(emptyPage, dataset.profEmpty.correo, dataset.password);
    await expect(emptyPage).toHaveURL(/\/profesor$/);
    await expect(emptyPage.getByText('Sin grupos asignados actualmente')).toBeVisible();
    await expect(emptyPage.getByTestId('kpi-total-grupos')).toContainText('0');
    await expect(emptyPage.getByTestId('kpi-total-alumnos')).toContainText('0');

    emptyTracker.assertClean();
    await emptyCtx.close();
  });

  // ---------------------------------------------------------------------------
  // GRUPO C: Grupos del Profesor y lista de alumnos
  // ---------------------------------------------------------------------------
  test('C. Grupos y lista de alumnos: modal real, exclusión de CANCELADA, grupo vacío, cambio y error', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await page.getByRole('link', { name: /Mis Grupos Asignados/i }).click();
    await expect(page).toHaveURL(/\/profesor\/grupos$/);

    // 1. Muestra grupos reales con horario/aula
    await expect(page.getByText(dataset.grupo1.materiaNombre)).toBeVisible();
    await expect(page.getByText(`LAB-E2E-${dataset.runTag}`, { exact: true })).toBeVisible();
    await expect(page.getByText(`Lunes 09:00 - 11:00 (LAB-E2E-${dataset.runTag})`)).toBeVisible();

    // 2. Abrir modal de alumnos del grupo 1 -> muestra INSCRITO/COMPLETADA y excluye CANCELADA
    const g1Card = page.locator('div', { hasText: dataset.grupo1.claveGrupo }).filter({
      has: page.getByRole('button', { name: /Ver Lista|Lista Activa/i }),
    }).last();

    await g1Card.getByRole('button', { name: /Ver Lista/i }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno1Matricula)).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno2Matricula)).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumnoCompletadaMatricula)).toBeVisible();
    // Exclusión estricta de inscripción CANCELADA
    await expect(dialog.getByText(dataset.grupo1.alumnoCanceladaMatricula)).toHaveCount(0);
    await expect(dialog.getByText(dataset.grupo1.alumnoCanceladaNombre)).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(dialog).toBeHidden();

    // 3. Abrir modal del grupo 2 -> muestra sus alumnos sin mezclar los exclusivos del grupo 1
    const g2Card = page.locator('div', { hasText: dataset.grupo2.claveGrupo }).filter({
      has: page.getByRole('button', { name: /Ver Lista|Lista Activa/i }),
    }).last();
    await g2Card.getByRole('button', { name: /Ver Lista/i }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno1Matricula)).toBeVisible();
    await expect(dialog.getByText(dataset.grupo2.alumnoOnlyG2Matricula)).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno2Matricula)).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();

    // 4. Abrir modal del grupo vacío -> estado vacío en la lista
    const g3Card = page.locator('div', { hasText: dataset.grupoVacio.claveGrupo }).filter({
      has: page.getByRole('button', { name: /Ver Lista|Lista Activa/i }),
    }).last();
    await g3Card.getByRole('button', { name: /Ver Lista/i }).click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Este grupo no tiene alumnos inscritos actualmente.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();

    // 5. Estado de error al consultar alumnos + recuperación con Reintentar
    tracker.allowExpectedNetworkErrorStatus(true);
    await page.route(
      `**/api/v1/profesor/grupos/${dataset.grupo1.grupoId}/alumnos`,
      async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Error simulado consultando lista' } }),
        });
      },
      { times: 1 }
    );

    // Forzamos recarga real al abrir tras limpiar caché o click en Actualizar Lista
    await g1Card.getByRole('button', { name: /Ver Lista/i }).click();
    await expect(dialog).toBeVisible();
    // g1 ya estaba en caché de frontend; pulsar "Actualizar Lista" dispara GET real/interceptado
    await dialog.getByRole('button', { name: /Actualizar Lista/i }).click();
    await expect(dialog.getByText('Error al consultar la lista de alumnos')).toBeVisible();
    tracker.allowExpectedNetworkErrorStatus(false);

    await dialog.getByRole('button', { name: 'Reintentar' }).click();
    await expect(dialog.getByText(dataset.grupo1.alumno1Matricula)).toBeVisible();

    tracker.assertClean();
    await context.close();
  });

  test('C2. Grupos: selección contextual (?grupoId), recarga, UUID inválido/ajeno y navegación atrás/adelante', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    let foreignApiRequests = 0;
    page.on('request', (req) => {
      if (req.url().includes('/api/') && req.url().includes(dataset.grupoAjeno.grupoId)) {
        foreignApiRequests += 1;
      }
    });

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await expect(page).toHaveURL(/\/profesor$/);

    // 1. Navegar desde Dashboard -> "Ver Alumnos" del Grupo 2
    await page.locator(`a[href="/profesor/grupos?grupoId=${dataset.grupo2.grupoId}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/profesor/grupos\\?grupoId=${dataset.grupo2.grupoId}$`));

    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(dataset.grupo2.alumnoOnlyG2Matricula)).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno2Matricula)).toHaveCount(0);
    await expect(page.getByTestId(`teacher-group-card-${dataset.grupo2.grupoId}`)).toHaveAttribute(
      'data-selected',
      'true'
    );

    // 2. Recarga del navegador conserva el ?grupoId y vuelve a abrir la lista del Grupo 2
    await page.reload();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(dataset.grupo2.alumnoOnlyG2Matricula)).toBeVisible();

    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(/\/profesor\/grupos$/);

    // 3. Selección manual de Grupo 1 + atrás/adelante del navegador
    const g1Card = page.getByTestId(`teacher-group-card-${dataset.grupo1.grupoId}`);
    await g1Card.getByRole('button', { name: /Ver Lista/i }).click();
    await expect(page).toHaveURL(new RegExp(`/profesor/grupos\\?grupoId=${dataset.grupo1.grupoId}$`));
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno2Matricula)).toBeVisible();

    await page.goBack();
    await expect(page).toHaveURL(/\/profesor\/grupos$/);
    await expect(dialog).toBeHidden();

    await page.goForward();
    await expect(page).toHaveURL(new RegExp(`/profesor/grupos\\?grupoId=${dataset.grupo1.grupoId}$`));
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText(dataset.grupo1.alumno2Matricula)).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();

    // 4. UUID con formato inválido -> aviso controlado sin modal ni error de consola
    await page.goto('/profesor/grupos?grupoId=formato-invalido');
    await expect(page.getByTestId('invalid-group-notice')).toBeVisible();
    await expect(page.getByTestId('invalid-group-notice')).toContainText(/formato válido/i);
    await expect(dialog).toBeHidden();

    // 5. UUID válido pero ajeno al profesor -> aviso controlado y 0 peticiones API al grupo ajeno
    await page.goto(`/profesor/grupos?grupoId=${dataset.grupoAjeno.grupoId}`);
    await expect(page.getByTestId('invalid-group-notice')).toBeVisible();
    await expect(page.getByTestId('invalid-group-notice')).toContainText(/no corresponde a sus grupos asignados/i);
    await expect(dialog).toBeHidden();
    expect(foreignApiRequests).toBe(0);

    // Limpiar filtro y abrir manualmente grupo vacío
    await page.getByRole('button', { name: /Ver todos los grupos/i }).click();
    await expect(page.getByTestId('invalid-group-notice')).toBeHidden();
    await page
      .getByTestId(`teacher-group-card-${dataset.grupoVacio.grupoId}`)
      .getByRole('button', { name: /Ver Lista/i })
      .click();
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText('Este grupo no tiene alumnos inscritos actualmente.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Cerrar', exact: true }).click();

    tracker.assertClean();
    await context.close();
  });

  // ---------------------------------------------------------------------------
  // GRUPO D: Captura y consulta de calificaciones
  // ---------------------------------------------------------------------------
  test('D. Calificaciones: matriz real, captura decimal, validaciones, recarga, error y cambio de grupo', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await page.getByRole('link', { name: /Captura de Calificaciones/i }).click();
    await expect(page).toHaveURL(/\/profesor\/calificaciones$/);

    // Seleccionar grupo1 explícitamente
    const groupSelect = page.getByLabel('Seleccionar grupo');
    await groupSelect.selectOption(dataset.grupo1.grupoId);

    // 1. Verificar matriz inicial: cancelada excluida, stu2 con 80 en P1, stu1 con input vacío (no "0")
    const stu1Row = page.locator('tr', { hasText: dataset.grupo1.alumno1Matricula });
    await expect(stu1Row).toBeVisible();
    await expect(page.locator('tr', { hasText: dataset.grupo1.alumnoCanceladaMatricula })).toHaveCount(0);

    const stu1P1Input = page.getByLabel(`Parcial 1 de ${dataset.grupo1.alumno1Nombre}`);
    await expect(stu1P1Input).toHaveValue('');
    await expect(stu1Row.getByText('PENDIENTE', { exact: true })).toBeVisible();

    // Verificar filtro por parcial individual y vuelta a todos
    const partialFilter = page.getByLabel('Filtrar parcial');
    await partialFilter.selectOption('1');
    await expect(page.getByLabel(`Parcial 2 de ${dataset.grupo1.alumno1Nombre}`)).toHaveCount(0);
    await partialFilter.selectOption('ALL');
    await expect(page.getByLabel(`Parcial 2 de ${dataset.grupo1.alumno1Nombre}`)).toBeVisible();

    // 2. Validación de entrada inválida (>2 decimales y fuera de rango 0..100) sin enviar al servidor
    const stu1P1SaveBtn = page.getByRole('button', {
      name: `Guardar Parcial 1 de ${dataset.grupo1.alumno1Matricula}`,
    });

    await stu1P1Input.fill('85.123');
    await stu1P1SaveBtn.click();
    await expect(page.getByRole('alert')).toContainText(/más de dos decimales/i);

    await stu1P1Input.fill('101');
    await stu1P1SaveBtn.click();
    await expect(page.getByRole('alert')).toContainText(/0 y 100/i);

    await stu1P1Input.fill('-1');
    await stu1P1SaveBtn.click();
    await expect(page.getByRole('alert')).toContainText(/0 y 100/i);

    // 3. Captura válida con hasta 2 decimales (85.75) e indicador de guardado mientras espera respuesta
    let releaseSlowPost!: () => void;
    const slowPostStarted = new Promise<void>((res) => {
      let resolved = false;
      page.route(
        '**/api/v1/profesor/grupos/*/calificaciones/parcial',
        async (route) => {
          if (!resolved) {
            resolved = true;
            res();
          }
          await new Promise<void>((done) => {
            releaseSlowPost = done;
          });
          await route.continue();
        },
        { times: 1 }
      );
    });

    await stu1P1Input.fill('85.75');
    await stu1P1SaveBtn.click();
    await slowPostStarted;
    await expect(stu1P1SaveBtn).toBeDisabled();
    await expect(stu1P1Input).toBeDisabled();
    releaseSlowPost();

    await expect(page.getByRole('status')).toContainText('Parcial 1 guardado (85.75)');
    await expect(stu1P1Input).toHaveValue('85.75');

    // 4. Actualizar P1 (90.25) y capturar P2 (95.5) -> calificación final calculada y aprobada
    await stu1P1Input.fill('90.25');
    await stu1P1SaveBtn.click();
    await expect(page.getByRole('status')).toContainText('Parcial 1 guardado (90.25)');

    const stu1P2Input = page.getByLabel(`Parcial 2 de ${dataset.grupo1.alumno1Nombre}`);
    const stu1P2SaveBtn = page.getByRole('button', {
      name: `Guardar Parcial 2 de ${dataset.grupo1.alumno1Matricula}`,
    });
    await stu1P2Input.fill('95.5');
    await stu1P2SaveBtn.click();
    await expect(page.getByRole('status')).toContainText('Calificación final calculada: 93');
    await expect(stu1Row.getByText('APROBADA', { exact: true })).toBeVisible();

    // 5. Persistencia real tras recargar la página (Ctrl+R / F5)
    await page.reload();
    await groupSelect.selectOption(dataset.grupo1.grupoId);
    const reloadedP1 = page.getByLabel(`Parcial 1 de ${dataset.grupo1.alumno1Nombre}`);
    const reloadedP2 = page.getByLabel(`Parcial 2 de ${dataset.grupo1.alumno1Nombre}`);
    await expect(reloadedP1).toHaveValue('90.25');
    await expect(reloadedP2).toHaveValue('95.5');

    // 6. Error del servidor en POST conserva el borrador y el valor persistido previo
    tracker.allowExpectedNetworkErrorStatus(true);
    await page.route(
      '**/api/v1/profesor/grupos/*/calificaciones/parcial',
      async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Error simulado guardando parcial' } }),
        });
      },
      { times: 1 }
    );
    await reloadedP1.fill('77.77');
    await stu1P1SaveBtn.click();
    await expect(page.getByRole('alert')).toContainText('Error simulado guardando parcial');
    await expect(reloadedP1).toHaveValue('77.77');
    tracker.allowExpectedNetworkErrorStatus(false);

    // 7. POST exitoso + falla del GET de recarga conserva matriz y muestra grades-reload-warning
    tracker.allowExpectedNetworkErrorStatus(true);
    await page.route(
      `**/api/v1/profesor/grupos/${dataset.grupo1.grupoId}/calificaciones`,
      async (route) => {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ error: { message: 'Error simulado recargando matriz' } }),
        });
      },
      { times: 1 }
    );
    await reloadedP1.fill('90.25');
    await stu1P1SaveBtn.click();
    await expect(page.getByTestId('grades-reload-warning')).toBeVisible();
    await expect(page.locator('tr', { hasText: dataset.grupo1.alumno1Matricula })).toBeVisible();
    tracker.allowExpectedNetworkErrorStatus(false);

    await page.getByRole('button', { name: 'Reintentar consulta' }).click();
    await expect(page.getByTestId('grades-reload-warning')).toHaveCount(0);

    // 8. Cambio rápido de grupo mientras POST del grupo anterior sigue pendiente no sobrescribe la vista
    let releaseStalePost!: () => void;
    const stalePostStarted = new Promise<void>((res) => {
      let resolved = false;
      page.route(
        '**/api/v1/profesor/grupos/*/calificaciones/parcial',
        async (route) => {
          if (!resolved) {
            resolved = true;
            res();
          }
          await new Promise<void>((done) => {
            releaseStalePost = done;
          });
          await route.continue();
        },
        { times: 1 }
      );
    });

    await reloadedP1.fill('88.5');
    await stu1P1SaveBtn.click();
    await stalePostStarted;

    // Cambiar de grupo antes de que termine el POST
    await groupSelect.selectOption(dataset.grupo2.grupoId);
    await expect(page.getByTestId('unsaved-drafts-badge')).toHaveCount(0);
    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();

    releaseStalePost();
    // Esperamos un breve instante y verificamos que seguimos mostrando grupo 2 (sin mezcla ni sobrescritura)
    await expect(groupSelect).toHaveValue(dataset.grupo2.grupoId);
    await expect(page.getByTestId('unsaved-drafts-badge')).toHaveCount(0);
    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();
    await expect(page.locator('tr', { hasText: dataset.grupo1.alumno2Matricula })).toHaveCount(0);

    tracker.assertClean();
    await context.close();
  });

  test('D2. Calificaciones contextual (?grupoId), protección de borradores, Enter, rueda del ratón e historial', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    const apiRequests: string[] = [];
    page.on('request', (req) => {
      if (req.url().includes('/api/')) {
        const url = new URL(req.url());
        apiRequests.push(`${req.method()} ${url.pathname}${url.search}`);
      }
    });

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await expect(page).toHaveURL(/\/profesor$/);

    // 1. Navegación contextual desde Grupos -> botón Evaluar de grupo2
    await page.goto('/profesor/grupos');
    const evaluarGrupo2Link = page
      .locator(`a[href="/profesor/calificaciones?grupoId=${dataset.grupo2.grupoId}"]`)
      .first();
    await expect(evaluarGrupo2Link).toBeVisible();
    await evaluarGrupo2Link.click();

    await expect(page).toHaveURL(new RegExp(`/profesor/calificaciones\\?grupoId=${dataset.grupo2.grupoId}`));
    const groupSelect = page.getByLabel('Seleccionar grupo');
    await expect(groupSelect).toHaveValue(dataset.grupo2.grupoId);
    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();

    // 2. Recarga F5 conserva grupo2 y URL contextual
    await page.reload();
    await expect(page).toHaveURL(new RegExp(`grupoId=${dataset.grupo2.grupoId}`));
    await expect(groupSelect).toHaveValue(dataset.grupo2.grupoId);
    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();

    // 3. Protección de borradores al cambiar de grupo: cancelar y confirmar
    const p1InputG2 = page.locator('input[type="number"][aria-label^="Parcial 1 de "]').first();
    const initialValG2 = await p1InputG2.inputValue();
    await p1InputG2.fill('92.5');
    await expect(page.getByTestId('unsaved-drafts-badge')).toBeVisible();

    await groupSelect.selectOption(dataset.grupo1.grupoId);
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();

    // Cancelar mantiene grupo2 y conserva el borrador
    await modal.getByRole('button', { name: /Permanecer en este grupo/i }).click();
    await expect(modal).toBeHidden();
    await expect(groupSelect).toHaveValue(dataset.grupo2.grupoId);
    await expect(p1InputG2).toHaveValue('92.5');
    await expect(page).toHaveURL(new RegExp(`grupoId=${dataset.grupo2.grupoId}`));

    // Confirmar descarta borrador y cambia a grupo1
    await groupSelect.selectOption(dataset.grupo1.grupoId);
    await expect(modal).toBeVisible();
    await modal.getByRole('button', { name: /Descartar cambios y cambiar/i }).click();
    await expect(modal).toBeHidden();
    await expect(groupSelect).toHaveValue(dataset.grupo1.grupoId);
    await expect(page).toHaveURL(new RegExp(`grupoId=${dataset.grupo1.grupoId}`));
    await expect(page.locator('tr', { hasText: dataset.grupo1.alumno2Matricula })).toBeVisible();
    await expect(page.getByTestId('unsaved-drafts-badge')).toHaveCount(0);

    // Regresar sin borradores no muestra modal
    await groupSelect.selectOption(dataset.grupo2.grupoId);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();
    await expect(p1InputG2).toHaveValue(initialValG2);

    // 4. Rueda del ratón no modifica calificación ni provoca pérdida de foco inconsistente
    await p1InputG2.click();
    await p1InputG2.fill('89.25');
    const box = await p1InputG2.boundingBox();
    expect(box).not.toBeNull();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.wheel(0, -300);
    await expect(p1InputG2).toHaveValue('89.25');

    // 5. Envío único con tecla Enter
    const savesBeforeEnter = apiRequests.filter((r) => r.startsWith('PUT ') || r.startsWith('POST ')).length;
    await p1InputG2.focus();
    await p1InputG2.press('Enter');
    await expect(page.getByText(/Parcial 1 guardado \(89\.25\)/)).toBeVisible();
    const savesAfterEnter = apiRequests.filter((r) => r.startsWith('PUT ') || r.startsWith('POST ')).length;
    expect(savesAfterEnter).toBe(savesBeforeEnter + 1);
    await expect(page.getByTestId('unsaved-drafts-badge')).toHaveCount(0);

    // 6. Historial atrás / adelante coherente
    await page.goBack();
    await expect(groupSelect).toHaveValue(dataset.grupo1.grupoId);
    await expect(page.locator('tr', { hasText: dataset.grupo1.alumno2Matricula })).toBeVisible();
    await page.goForward();
    await expect(groupSelect).toHaveValue(dataset.grupo2.grupoId);
    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();

    // 7. Parámetro ?grupoId inválido y ?grupoId ajeno no consultan el backend para esos IDs
    const invalidStartIdx = apiRequests.length;
    await page.goto('/profesor/calificaciones?grupoId=no-es-uuid');
    await expect(page.getByTestId('invalid-grades-group-notice')).toBeVisible();
    expect(apiRequests.slice(invalidStartIdx).some((r) => r.includes('no-es-uuid'))).toBe(false);

    const foreignStartIdx = apiRequests.length;
    await page.goto(`/profesor/calificaciones?grupoId=${dataset.grupoAjeno.grupoId}`);
    await expect(page.getByTestId('invalid-grades-group-notice')).toBeVisible();
    expect(apiRequests.slice(foreignStartIdx).some((r) => r.includes(dataset.grupoAjeno.grupoId))).toBe(false);

    await page.getByRole('button', { name: /Seleccionar grupo disponible/i }).click();
    await expect(page.getByTestId('invalid-grades-group-notice')).toHaveCount(0);
    await expect(groupSelect).not.toHaveValue('');

    // 8. Regresión de concurrencia: fallo tardío del POST de grupo1 mientras GET de grupo2 sigue en vuelo no filtra badge ni error
    await groupSelect.selectOption(dataset.grupo1.grupoId);
    await expect(page.locator('tr', { hasText: dataset.grupo1.alumno2Matricula })).toBeVisible();

    let releaseLatePost!: () => void;
    let releaseLateGet2!: () => void;
    let latePostStarted!: () => void;
    let lateGet2Started!: () => void;
    const latePostStartedPromise = new Promise<void>((res) => {
      latePostStarted = res;
    });
    const lateGet2StartedPromise = new Promise<void>((res) => {
      lateGet2Started = res;
    });

    const latePostUrl = `**/api/v1/profesor/grupos/${dataset.grupo1.grupoId}/calificaciones/parcial`;
    const lateGet2Url = `**/api/v1/profesor/grupos/${dataset.grupo2.grupoId}/calificaciones`;

    let interceptedPost = false;
    await page.route(latePostUrl, async (route) => {
      if (interceptedPost) {
        await route.continue();
        return;
      }
      interceptedPost = true;
      latePostStarted();
      await new Promise<void>((done) => {
        releaseLatePost = done;
      });
      await route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL_ERROR', message: 'Error tardío aislado' } }),
      });
    });

    let interceptedGet2 = false;
    await page.route(lateGet2Url, async (route) => {
      if (interceptedGet2) {
        await route.continue();
        return;
      }
      interceptedGet2 = true;
      lateGet2Started();
      await new Promise<void>((done) => {
        releaseLateGet2 = done;
      });
      await route.continue();
    });

    const p1G1Input = page.locator('input[type="number"][aria-label^="Parcial 1 de "]').first();
    await p1G1Input.fill('79');
    tracker.allowExpectedNetworkErrorStatus(true);
    await p1G1Input.press('Enter');
    await latePostStartedPromise;

    const latePost500Promise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/profesor/grupos/${dataset.grupo1.grupoId}/calificaciones/parcial`) &&
        res.status() === 500
    );
    const lateGet2ResPromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/v1/profesor/grupos/${dataset.grupo2.grupoId}/calificaciones`) &&
        res.status() === 200
    );

    await groupSelect.selectOption(dataset.grupo2.grupoId);
    await lateGet2StartedPromise;

    // El POST tardío del grupo 1 falla mientras el GET del grupo 2 continúa en vuelo
    releaseLatePost();
    await latePost500Promise;
    await expect(page.getByTestId('unsaved-drafts-badge')).toHaveCount(0);
    await expect(page.getByText('Error tardío aislado')).toHaveCount(0);

    // Al responder el GET del grupo 2, la matriz y el estado permanecen limpios
    releaseLateGet2();
    await lateGet2ResPromise;

    await page.unroute(latePostUrl);
    await page.unroute(lateGet2Url);

    await expect(page.locator('tr', { hasText: dataset.grupo2.alumnoOnlyG2Matricula })).toBeVisible();
    await expect(page.getByText('Error tardío aislado')).toHaveCount(0);
    await expect(page.getByTestId('unsaved-drafts-badge')).toHaveCount(0);
    tracker.allowExpectedNetworkErrorStatus(false);

    tracker.assertClean();
    await context.close();
  });

  // ---------------------------------------------------------------------------
  // GRUPO E: Perfil del Profesor (/profesor/perfil)
  // ---------------------------------------------------------------------------
  test('E. Perfil: lectura real, actualización de teléfono persistente, validaciones y errores HTTP', async ({
    browser,
  }) => {
    const context = await browser.newContext();
    const page = await context.newPage();
    const tracker = attachRuntimeErrorTracker(page);

    await uiLogin(page, dataset.profMain.correo, dataset.password);
    await page.getByRole('link', { name: /Mi Perfil Docente/i }).click();
    await expect(page).toHaveURL(/\/profesor\/perfil$/);

    // 1. Muestra información real, teléfono actual y múltiples carreras
    await expect(page.getByTestId('teacher-profile-loaded')).toBeVisible();
    await expect(page.getByText(dataset.profMain.nombreCompleto).first()).toBeVisible();
    await expect(page.getByText(dataset.profMain.correo).first()).toBeVisible();
    await expect(page.getByText(dataset.profMain.numeroEmpleado).first()).toBeVisible();
    await expect(page.getByTestId('teacher-current-phone')).toHaveText(dataset.profMain.initialPhone);
    await expect(page.getByText(dataset.careers.caNombre)).toBeVisible();
    await expect(page.getByText(dataset.careers.cbNombre)).toBeVisible();

    // Campos de solo lectura no son editables ni existe input para correo
    await expect(page.locator('input[name="correo"]')).toHaveCount(0);

    const phoneInput = page.locator('input[name="telefono"]');
    await expect(phoneInput).toHaveValue(dataset.profMain.initialPhone);

    // 2. Validación de teléfono inválido
    await phoneInput.fill('123');
    await page.getByRole('button', { name: 'Guardar Teléfono' }).click();
    await expect(page.getByText(/al menos 7 caracteres/i)).toBeVisible();

    await phoneInput.fill('5511009900#INV');
    await page.getByRole('button', { name: 'Guardar Teléfono' }).click();
    await expect(page.getByText(/solo puede contener dígitos/i)).toBeVisible();

    // 3. Actualización válida de teléfono + persistencia tras recarga
    const updatedPhone = '+52 55 8899 7766';
    await phoneInput.fill(updatedPhone);
    await page.getByRole('button', { name: 'Guardar Teléfono' }).click();

    await expect(page.getByTestId('teacher-phone-save-success')).toBeVisible();
    await expect(page.getByTestId('teacher-current-phone')).toHaveText(updatedPhone);

    await page.reload();
    await expect(page.getByTestId('teacher-current-phone')).toHaveText(updatedPhone);
    await expect(phoneInput).toHaveValue(updatedPhone);

    // 4. Simulación de errores HTTP (400, 401, 403, 404, 500): conserva borrador y teléfono persistido
    const simulatedCases = [
      { status: 400, msg: 'Teléfono rechazado por el servidor', expectedMsg: 'Teléfono rechazado por el servidor', title: 'Datos inválidos' },
      { status: 401, msg: 'Sesión expirada simulada', expectedMsg: 'Sesión requerida o expirada', title: 'Sesión expirada o no autenticada' },
      { status: 403, msg: 'Rol no autorizado simulado', expectedMsg: 'Rol no autorizado simulado', title: 'Acceso no autorizado' },
      { status: 404, msg: 'Expediente no localizado simulado', expectedMsg: 'Expediente no localizado simulado', title: 'Perfil docente no encontrado' },
      { status: 500, msg: 'Falla interna simulada', expectedMsg: 'Falla interna simulada', title: 'No fue posible completar la operación' },
    ];

    const draftDuringErrors = '55 7777 6666';
    await phoneInput.fill(draftDuringErrors);

    tracker.allowExpectedNetworkErrorStatus(true);
    for (const errCase of simulatedCases) {
      await page.route(
        '**/api/v1/profesor/perfil',
        async (route) => {
          if (route.request().method() === 'PATCH') {
            await route.fulfill({
              status: errCase.status,
              contentType: 'application/json',
              body: JSON.stringify({ error: { message: errCase.msg } }),
            });
          } else {
            await route.continue();
          }
        },
        { times: 1 }
      );

      await page.getByRole('button', { name: 'Guardar Teléfono' }).click();
      const errBox = page.getByTestId('teacher-phone-save-error');
      await expect(errBox).toBeVisible();
      await expect(errBox).toContainText(errCase.title);
      await expect(errBox).toContainText(errCase.expectedMsg);

      // Conserva el borrador editado y el teléfono persistido previo en la tarjeta
      await expect(phoneInput).toHaveValue(draftDuringErrors);
      await expect(page.getByTestId('teacher-current-phone')).toHaveText(updatedPhone);
    }
    tracker.allowExpectedNetworkErrorStatus(false);

    tracker.assertClean();
    await context.close();
  });

  // ---------------------------------------------------------------------------
  // GRUPO F: Aislamiento y autorización
  // ---------------------------------------------------------------------------
  test('F. Aislamiento entre docentes, rechazo a ALUMNO (403) y cierre de sesión', async ({
    browser,
  }) => {
    // 1. Profesor principal no ve el grupo ajeno y si intenta consultarlo recibe 403
    const profCtx: BrowserContext = await browser.newContext();
    const profPage = await profCtx.newPage();
    const profTracker = attachRuntimeErrorTracker(profPage);

    await uiLogin(profPage, dataset.profMain.correo, dataset.password);
    await profPage.getByRole('link', { name: /Mis Grupos Asignados/i }).click();
    await expect(profPage.getByText(dataset.grupo1.materiaNombre)).toBeVisible();
    await expect(profPage.getByText(dataset.grupoAjeno.claveGrupo)).toHaveCount(0);

    // Intento directo autenticado a grupo ajeno -> backend devuelve 403 Forbidden
    profTracker.allowExpectedNetworkErrorStatus(true);
    const foreignGroupStatus = await profPage.evaluate(async (foreignGroupId: string) => {
      const res = await fetch(`/api/v1/profesor/grupos/${foreignGroupId}/alumnos`, {
        credentials: 'include',
      });
      return res.status;
    }, dataset.grupoAjeno.grupoId);
    expect(foreignGroupStatus).toBe(403);
    profTracker.allowExpectedNetworkErrorStatus(false);

    // Logout real y redirección al recargar / volver a intentar entrar
    await profPage.locator('aside').getByRole('button', { name: /Cerrar sesión/i }).click();
    await expect(profPage).toHaveURL(/\/login/);
    await profPage.goto('/profesor/calificaciones');
    await expect(profPage).toHaveURL(/\/login/);

    profTracker.assertClean();
    await profCtx.close();

    // 2. Usuario ALUMNO autenticado no puede acceder a /profesor/*
    const stuCtx = await browser.newContext();
    const stuPage = await stuCtx.newPage();
    const stuTracker = attachRuntimeErrorTracker(stuPage);

    await uiLogin(stuPage, dataset.studentUser.correo, dataset.password);
    stuTracker.allowExpectedNetworkErrorStatus(true);
    await stuPage.goto('/profesor');
    await expect(stuPage.getByText(/Acceso Restringido \(403\)/i)).toBeVisible();

    await stuPage.goto('/profesor/calificaciones');
    await expect(stuPage.getByText(/Acceso Restringido \(403\)/i)).toBeVisible();

    const apiForbiddenStatus = await stuPage.evaluate(async () => {
      const res = await fetch('/api/v1/profesor/grupos', { credentials: 'include' });
      return res.status;
    });
    expect(apiForbiddenStatus).toBe(403);
    stuTracker.allowExpectedNetworkErrorStatus(false);

    stuTracker.assertClean();
    await stuCtx.close();
  });
});
