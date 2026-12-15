const { chromium } = require('playwright');

const BASE = process.env.LIVE_BASE || 'https://h3rnys.github.io/pinguiriders/';

async function main() {
  const browser = await chromium.launch({ headless: true });
  const errors = [];
  const context = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'es-MX' });
  const page = await context.newPage();
  page.on('console', message => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', error => errors.push('pageerror: ' + error.message));
  page.on('requestfailed', request => {
    if (request.url().includes('api/index.php')) {
      console.log('API REQUEST FAILED', request.url(), JSON.stringify(request.failure()));
    }
  });
  page.on('response', async response => {
    if (response.url().includes('api/index.php') || response.url().includes('i=1')) {
      console.log('API RESPONSE', response.status(), response.url(), JSON.stringify(response.headers()));
    }
  });

  await page.goto(BASE, { waitUntil: 'networkidle', timeout: 60000 });
  if (!/PinguiRiders/.test(await page.title())) throw new Error('unexpected title: ' + await page.title());
  console.log('home:', await page.locator('h1').first().innerText());

  await page.evaluate(() => { location.hash = '#/login'; });
  try {
    await page.waitForSelector('#login-identifier', { timeout: 20000 });
  } catch (error) {
    const boot = await page.locator('.boot-screen').innerText().catch(() => 'no boot screen');
    console.error('LOGIN VIEW FAILED. boot=', boot);
    console.error('console errors=', errors);
    throw error;
  }
  await page.fill('#login-identifier', 'cliente@pinguiriders.app');
  await page.fill('#login-password', 'Cliente123!');
  await page.click('form[data-form="login"] button[type="submit"]');
  await page.waitForFunction(() => location.hash.includes('/cliente'), null, { timeout: 20000 });
  await page.waitForTimeout(700);
  const clientHeading = await page.locator('h1').first().innerText();
  if (!/Ana/.test(clientHeading)) throw new Error('client login failed: ' + clientHeading);
  console.log('client:', clientHeading);

  const session = await page.evaluate(async () => {
    const token = localStorage.getItem('pinguiriders:token:v1');
    const response = await fetch('https://pinguiriders.totalh.net/api/index.php?action=session', {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }
    });
    return { status: response.status, body: await response.json() };
  });
  if (!session.body.ok || !session.body.user) throw new Error('session API failed: ' + JSON.stringify(session));
  console.log('cross-origin session:', session.body.user.name);

  await page.goto(BASE + '#/notificaciones', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);
  if (!(await page.locator('text=Avisos').count())) throw new Error('notifications view missing');
  console.log('notifications view: ok');

  const adminContext = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: 'es-MX' });
  const adminPage = await adminContext.newPage();
  adminPage.on('console', message => {
    if (message.type() === 'error') errors.push('admin: ' + message.text());
  });
  adminPage.on('pageerror', error => errors.push('admin pageerror: ' + error.message));
  await adminPage.goto(BASE + '#/login', { waitUntil: 'networkidle', timeout: 60000 });
  await adminPage.waitForSelector('#login-identifier', { timeout: 20000 });
  await adminPage.fill('#login-identifier', 'H3RNYS');
  await adminPage.fill('#login-password', 'Recxon$24');
  await adminPage.click('form[data-form="login"] button[type="submit"]');
  await adminPage.waitForFunction(() => location.hash.includes('/admin'), null, { timeout: 20000 });
  await adminPage.waitForTimeout(700);
  console.log('admin:', await adminPage.locator('h1').first().innerText());
  await adminPage.goto(BASE + '#/admin/notificaciones', { waitUntil: 'domcontentloaded' });
  await adminPage.waitForTimeout(700);
  if (!(await adminPage.locator('form[data-form="admin-notification"]').count())) throw new Error('admin notification form missing');
  console.log('admin notifications: ok');

  if (errors.length) throw new Error('console errors: ' + errors.join(' | '));
  console.log('LIVE SMOKE PASSED');
  await browser.close();
}

main().catch(error => {
  console.error('LIVE SMOKE FAILED:', error.message);
  process.exit(1);
});
