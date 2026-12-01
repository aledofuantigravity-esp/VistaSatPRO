import { expect, test } from '@playwright/test';

const REAL_USER_EMAIL = process.env.E2E_USER_EMAIL?.trim() || '';
const REAL_USER_PASSWORD = process.env.E2E_USER_PASSWORD?.trim() || '';

test.describe('VistaSatPRO — Verificación E2E sin modo Demo y acceso al Manual PDF', () => {
  test('1. /login solo muestra acceso real corporativo, sin modo Demo, modo claro fijo y móvil sin overflow', async ({
    page,
  }) => {
    await page.goto('/login');

    await expect(page.getByRole('heading', { name: 'Iniciar sesión' })).toBeVisible();
    await expect(page.getByLabel('Correo electrónico')).toBeVisible();
    await expect(page.getByLabel('Contraseña', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Acceder' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Acceder' })).toBeDisabled();

    // Cero rastro de acceso rápido o credenciales demo
    await expect(page.getByText(/Acceso rápido/i)).toHaveCount(0);
    await expect(page.getByText(/demo1234/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Javier Ruiz/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Laura Navarro/i })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Carlos Mendoza/i })).toHaveCount(0);

    // Modo claro fijo sin opción de modo oscuro
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await expect(page.getByRole('button', { name: /modo oscuro/i })).toHaveCount(0);

    // Comprobación smartphone 390x844 sin desbordamiento horizontal
    await page.setViewportSize({ width: 390, height: 844 });
    const noHorizOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(noHorizOverflow).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
  });

  test('2. Endpoints /api/demo eliminados devuelven 404', async ({ request }) => {
    const getRes = await request.get('/api/demo?resource=profiles');
    expect(getRes.status()).toBe(404);

    const postRes = await request.post('/api/demo', {
      data: { action: 'reset_demo' },
    });
    expect(postRes.status()).toBe(404);
  });

  test('3. Rutas protegidas redirigen a /login cuando no hay sesión autenticada', async ({
    page,
  }) => {
    const protectedRoutes = [
      '/dashboard',
      '/tasks',
      '/installations',
      '/calendar',
      '/customers',
      '/parts',
      '/profile',
      '/users',
      '/reports',
      '/notifications',
    ];

    for (const route of protectedRoutes) {
      await page.goto(route);
      await expect(page).toHaveURL(/\/login/, { timeout: 15_000 });
    }
  });

  test('4. Seguridad HTTP, CSP sin errores en /login, /api/health minimizado y robots.txt', async ({
    page,
    request,
  }) => {
    const cspErrors: string[] = [];
    page.on('console', (msg) => {
      if (
        msg.type() === 'error' &&
        /Content Security Policy|Refused to execute|Refused to frame/i.test(msg.text())
      ) {
        cspErrors.push(msg.text());
      }
    });

    const healthRes = await request.get('/api/health');
    expect(healthRes.status()).toBe(200);
    const healthJson = (await healthRes.json()) as Record<string, unknown>;
    expect(healthJson.status).toBe('ok');
    expect(healthJson).not.toHaveProperty('supabaseConfigured');
    expect(healthJson).not.toHaveProperty('pushConfigured');

    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);

    const loginRes = await page.goto('/login');
    expect(loginRes).not.toBeNull();
    const headers = loginRes!.headers();
    expect(headers['x-frame-options']).toBe('DENY');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['cross-origin-opener-policy']).toBe('same-origin');
    expect(headers['cross-origin-resource-policy']).toBe('same-origin');
    expect(headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(headers['content-security-policy']).toContain("object-src 'none'");

    expect(cspErrors).toEqual([]);
  });

  test('5. Manual oficial PDF accesible en /docs/Manual_Usuario_VistaSatPRO.pdf sin bloqueo object-src', async ({
    request,
  }) => {
    const res = await request.get('/docs/Manual_Usuario_VistaSatPRO.pdf');
    expect(res.status()).toBe(200);
    const contentType = res.headers()['content-type'] || '';
    expect(contentType.toLowerCase()).toContain('application/pdf');
    const cspHeader = res.headers()['content-security-policy'] || '';
    expect(cspHeader).not.toContain("object-src 'none'");
    const body = await res.body();
    expect(body.byteLength).toBeGreaterThan(100_000);
  });

  test('6. Usuario real autenticado accede al Manual PDF desde /profile sin controles demo', async ({
    page,
  }) => {
    test.skip(
      !REAL_USER_EMAIL || !REAL_USER_PASSWORD,
      'Define E2E_USER_EMAIL y E2E_USER_PASSWORD para validar sesión real en /profile'
    );

    await page.goto('/login');
    await page.getByLabel('Correo electrónico').fill(REAL_USER_EMAIL);
    await page.getByLabel('Contraseña', { exact: true }).fill(REAL_USER_PASSWORD);
    await page.getByRole('button', { name: 'Acceder' }).click();

    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15_000 });
    await expect(page.getByText(/Modo Prueba/i)).toHaveCount(0);

    await page.goto('/profile');
    await expect(page.getByRole('heading', { name: /Manual de Usuario \(PDF\)/i })).toBeVisible();

    const openLink = page.getByRole('link', { name: /Abrir Manual \(PDF\)/i });
    const downloadLink = page.getByRole('link', { name: /Descargar PDF/i });
    await expect(openLink).toBeVisible();
    await expect(openLink).toHaveAttribute('href', '/docs/Manual_Usuario_VistaSatPRO.pdf');
    await expect(downloadLink).toBeVisible();
    await expect(downloadLink).toHaveAttribute('href', '/docs/Manual_Usuario_VistaSatPRO.pdf');

    await expect(page.getByText(/Entorno de Prueba Simulado/i)).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Restablecer datos/i })).toHaveCount(0);
  });
});
