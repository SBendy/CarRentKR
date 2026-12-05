const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const origin = new URL(process.env.PARK_TEST_URL || 'http://127.0.0.1:8000').origin;
assert.equal(new URL(origin).hostname, '127.0.0.1', 'Run browser tests against a local test instance.');
const output = process.env.PARK_SCREENSHOTS || 'artifacts/browser';
const shot = name => path.join(output, name + '.png');

(async () => {
  await fs.mkdir(output, {recursive:true});
  const browser = await chromium.launch({
    executablePath: process.env.PARK_BROWSER_PATH || undefined,
    headless: true, args: ['--disable-background-networking']
  });
  const errors = [];
  try {
    const page = await browser.newPage({viewport: {width: 1330, height: 900}, deviceScaleFactor: 1.25});
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin + '/');
    await page.getByText('Показано 5 из 6').waitFor();
    assert.equal(await page.locator('#hero img').count(), 0);
    const art = page.locator('#cards canvas');
    assert.equal(await art.count(), 5);
    const frames = await art.evaluateAll(nodes => nodes.map(node => node.toDataURL()));
    assert.ok(frames.every(frame => frame === frames[0]));
    assert.ok(frames[0].length > 16000);
    await page.locator('#available').uncheck();
    assert.equal(await art.count(), 6);
    await page.locator('#available').check();
    await page.screenshot({path: shot('catalog'), fullPage:true});
    await page.getByRole('button', {name:'Подробнее: Kia Rio'}).click();
    await page.getByRole('dialog', {name:'Kia Rio'}).waitFor();
    const model = page.locator('#vehicle-art canvas');
    const before = await model.evaluate(node => node.toDataURL());
    await model.press('ArrowRight');
    assert.notEqual(await model.evaluate(node => node.toDataURL()), before);
    await model.press('Home');
    assert.equal(await model.evaluate(node => node.toDataURL()), before);
    const region = await model.boundingBox();
    await page.mouse.move(region.x + region.width * .42, region.y + region.height * .44);
    await page.mouse.down();
    await page.mouse.move(region.x + region.width * .56, region.y + region.height * .44, {steps: 6});
    await page.mouse.up();
    assert.notEqual(await model.evaluate(node => node.toDataURL()), before);
    await model.press('Home');
    await model.evaluate(node => node.blur());
    await page.screenshot({path:shot('vehicle-detail')});
    async function login(role) {
      if (!(await page.locator('#login').isVisible())) await page.locator('#account').click();
      await page.locator('[data-demo=' + role + ']').click();
      await page.locator('#login-form button[type=submit]').click();
    }
    await page.getByRole('button', {name:'Войти для брони'}).click();
    await login('driver');
    await page.getByRole('dialog', {name:'Kia Rio'}).waitFor();
    await page.getByRole('button', {name:'Закрыть карточку'}).click();
    await page.getByText('Вы вошли в систему.').waitFor();
    await page.locator('#category').selectOption('crossover');
    assert.equal(await page.locator('#cards article').count(), 1);
    await page.getByRole('button', {name:'Подробнее: Geely Coolray'}).click();
    await page.getByRole('dialog', {name:'Geely Coolray'}).waitFor();
    await page.getByRole('button', {name:'Забронировать'}).click();
    await page.getByRole('button', {name:'Начать поездку'}).waitFor();
    await page.screenshot({path: shot('reservation')});
    await page.getByRole('button', {name:'Начать поездку'}).click();
    await page.getByRole('dialog', {name:'Двигатель запущен'}).waitFor();
    const moving = page.locator('#trip-art canvas');
    const frame1 = await moving.evaluate(node => node.toDataURL());
    await page.waitForTimeout(360);
    assert.notEqual(await moving.evaluate(node => node.toDataURL()), frame1);
    await page.screenshot({path:shot('engine-start')});
    await page.getByRole('dialog', {name:'Двигатель запущен'}).waitFor({state:'hidden'});
    await page.getByRole('button', {name:'Завершить поездку'}).click();
    await page.getByRole('dialog', {name:'Двигатель заглушен'}).waitFor();
    const frame2 = await moving.evaluate(node => node.toDataURL());
    await page.waitForTimeout(610);
    assert.notEqual(await moving.evaluate(node => node.toDataURL()), frame2);
    await page.screenshot({path:shot('engine-stop')});
    await page.getByRole('dialog', {name:'Двигатель заглушен'}).waitFor({state:'hidden'});
    await page.locator('#sound').uncheck();
    await page.reload();
    assert.equal(await page.locator('#sound').isChecked(), false);
    await page.getByText(/1 мин · 13,50?\s*₽/).waitFor();
    await page.screenshot({path: shot('receipt')});
    await page.locator('#account').click();
    await page.getByRole('button', {name:'Войти'}).waitFor({state:'visible'});
    await login('operator');
    await page.getByRole('heading', {name:'Управление автопарком'}).waitFor();
    await page.getByRole('button', {name:'Добавить автомобиль'}).click();
    await page.locator('#new-car [name=model]').fill('Lada Vesta');
    await page.locator('#new-car [name=plate]').fill('Н017ОК 77');
    await page.locator('#new-car [name=location]').fill('м. Тёплый Стан');
    await page.locator('#new-car [name=rubles]').fill('10.25');
    await page.getByRole('button', {name:'Сохранить'}).click();
    const row = page.locator('#fleet-list article').filter({hasText:'Lada Vesta'});
    await row.getByRole('button', {name:'На обслуживание'}).click();
    await row.getByRole('button', {name:'Вернуть в каталог'}).waitFor();
    await page.screenshot({path: shot('fleet'), fullPage:true});
    await row.getByRole('button', {name:'Вернуть в каталог'}).click();
    await row.getByRole('button', {name:'На обслуживание'}).waitFor();
    const phone = await browser.newPage({viewport: {width:390,height:844}, isMobile:true, deviceScaleFactor: 1.5});
    await phone.goto(origin + '/');
    await phone.getByText('Показано 6 из 7').waitFor();
    assert.equal(await phone.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.ok(await phone.locator('#cards canvas').first().evaluate(node => node.toDataURL().length > 16000));
    await phone.screenshot({path:shot('mobile'), fullPage:true});
    assert.deepEqual(errors, []);
    const docs = await browser.newPage();
    const outside = [];
    await docs.route('**/*', route => {
      if (new URL(route.request().url()).origin === origin) return route.continue();
      outside.push(route.request().url());
      return route.abort();
    });
    await docs.goto(origin + '/docs');
    await docs.getByText('/api/vehicles', {exact:true}).waitFor();
    assert.deepEqual(outside, []);
    console.log('PASS Edge: one shared procedural 3D model, mouse and keyboard orbit, changing start/finish frames, login restores selection, filters, booking, both animations, cost, persistent audio toggle, fleet, mobile width, offline Swagger UI');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });



