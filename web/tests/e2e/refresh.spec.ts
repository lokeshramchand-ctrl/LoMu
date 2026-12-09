import { expect, test } from '@playwright/test';

const OWNER = 'owner';
const OWNER_PW = 'e2e-correct-horse';

test('an expired access cookie is refreshed once and the page stays signed in', async ({ page, context, request }) => {
  const login = await request.post('/api/auth/login', { data: { username: OWNER, password: OWNER_PW } });
  if (login.status() === 401) expect((await request.post('/api/auth/setup', { data: { username: OWNER, password: OWNER_PW } })).ok()).toBeTruthy();

  await page.addInitScript(() => localStorage.setItem('lomu-welcomed', '1'));
  await page.goto('/');
  await page.getByLabel('Username', { exact: true }).fill(OWNER);
  await page.getByLabel('Password', { exact: true }).fill(OWNER_PW);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('button', { name: /^Sign(ing)? in/ })).toBeHidden({ timeout: 15_000 });
  await expect(page.getByRole('link', { name: 'Explore' }).first()).toBeVisible();

  let refreshes = 0;
  page.on('request', (r) => r.url().endsWith('/api/auth/refresh') && refreshes++);
  await context.clearCookies({ name: 'lomu_at' });
  await page.reload();
  await expect(page.getByRole('link', { name: 'Explore' }).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel('Username', { exact: true })).toBeHidden();
  expect(refreshes).toBe(1);
});
