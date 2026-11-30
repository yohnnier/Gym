// Pruebas automaticas de Rutinas. Uso (desde la raiz del repo):
//   NODE_PATH=$(npm root -g) node tests/run.js
// Levanta un servidor local, abre la app en Chromium (Playwright) con datos de prueba ficticios
// y revisa lo importante: que todas las pantallas carguen sin errores, la sugerencia de peso,
// el "Siguiente", el gasto y el deficit, la meta de nutricion, la union de sesiones y la edicion del historial.
// Nunca usa datos reales: data/sessions.json y data/nutrition.json se reemplazan por los de tests/fixtures.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const TODAY = '2026-11-01T14:00:00-03:00'; // domingo, hora de Chile

let fails = 0, passes = 0;
function check(name, ok, detail) {
  if (ok) { passes++; console.log('  ✓ ' + name); } else { fails++; console.log('  ✗ ' + name + (detail !== undefined ? ' → ' + JSON.stringify(detail) : '')); }
}

// Sesiones de prueba de un ejercicio: [fecha, peso, [reps...]]
const EX = 'extension-polea-sobre-cabeza'; // lb, paso 5, 3 x 10-15
function sess(id, date, routineId, exId, weight, reps) {
  return { id: id, date: date, createdAt: Date.parse(date + 'T12:00:00Z'), updatedAt: Date.parse(date + 'T12:00:00Z'), routineId: routineId, source: 'app',
    entries: reps.map((r, i) => ({ exerciseId: exId, set: i + 1, weight: weight, reps: r, rpe: 9 })) };
}

(async () => {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    let f = path.join(ROOT, u === '/' ? 'index.html' : u);
    if (u === '/data/sessions.json') f = path.join(__dirname, 'fixtures', 'sessions.json');
    if (u === '/data/nutrition.json') f = path.join(__dirname, 'fixtures', 'nutrition.json');
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  await new Promise((r) => server.listen(0, r));
  const BASE = 'http://localhost:' + server.address().port + '/';
  const browser = await chromium.launch();

  // Abre la app con un localStorage dado; devuelve la pagina y la lista de errores
  async function open(storage, hash, now) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.clock.setFixedTime(new Date(now || TODAY));
    await page.addInitScript((st) => { Object.keys(st).forEach((k) => localStorage.setItem(k, JSON.stringify(st[k]))); }, storage || {});
    await page.goto(BASE + (hash || '#/'));
    await page.waitForFunction(() => document.querySelector('#app') && document.querySelector('#app').children.length > 0);
    await page.waitForTimeout(300);
    return { page: page, errors: errors, close: () => ctx.close() };
  }
  const BODY = { profile: { edad: 40, sexo: 'h', altura: 175 }, controls: [{ id: 'c1', date: '2026-10-01', peso: 80, grasa: 20, tmb: 1700 }] };
  const WEIGHTS = { entries: [{ date: '2026-10-29', kg: 75 }, { date: '2026-10-30', kg: 76 }, { date: '2026-10-31', kg: 75.5 }] };

  console.log('Pantallas');
  {
    const a = await open({ 'rutinas.body.v1': BODY, 'rutinas.weight.v1': WEIGHTS });
    for (const [hash, tab] of [['#/', 'Hoy'], ['#/entrenar', 'Entrenar'], ['#/prog', 'Progreso'], ['#/salud', 'Salud'], ['#/ajustes', 'Ajustes'],
      ['#/hist', 'Entrenar'], ['#/cardio', 'Entrenar'], ['#/cuerpo', 'Salud'], ['#/examenes', 'Salud'], ['#/g/dia-torso-a', 'Entrenar'], ['#/g/dia-empuje', 'Entrenar'], ['#/rutina', 'Ajustes']]) {
      await a.page.goto(BASE + hash); await a.page.waitForTimeout(250);
      const active = (await a.page.locator('.tabs button.active').innerText()).trim();
      const n = await a.page.locator('#app > *').count();
      check(hash + ' carga y marca la pestaña ' + tab, n > 0 && active === tab, { n: n, active: active });
    }
    check('sin errores de JavaScript en ninguna pantalla', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Sugerencia de peso (doble progresión)');
  async function planFor(sessions) {
    const a = await open({ 'rutinas.v1': { sessions: sessions, deleted: [] } });
    const p = await a.page.evaluate((id) => { const r = planCore(exById[id], false); return { trend: r.trend, weight: r.weight, reps: r.reps }; }, EX);
    await a.close(); return p;
  }
  let p = await planFor([sess('a', '2026-10-30', 'dia-empuje', EX, 50, [15, 15, 15])]);
  check('15 reps en todas las series → sube 5 lb', p.trend === 'up' && p.weight === 55, p);
  p = await planFor([sess('a', '2026-10-30', 'dia-empuje', EX, 50, [12, 14, 13])]);
  check('dentro del rango → mantiene 50 lb y suma reps', p.trend === 'same' && p.weight === 50, p);
  p = await planFor(['2026-10-09', '2026-10-16', '2026-10-23', '2026-10-30'].map((d, i) => sess('s' + i, d, 'dia-empuje', EX, 50, [12, 12, 12])));
  check('4 sesiones iguales con el mismo peso → descarga', p.trend === 'deload' && p.weight === 45, p);
  p = await planFor([sess('s0', '2026-10-09', 'dia-empuje', EX, 90, [10, 10, 10])].concat(['2026-10-16', '2026-10-23', '2026-10-30'].map((d, i) => sess('t' + i, d, 'dia-empuje', EX, 50, [12, 12, 12]))));
  check('una marca con otro peso (cambio de máquina) no dispara descarga', p.trend !== 'deload', p);

  console.log('Meta de cada serie');
  {
    const a = await open({ 'rutinas.v1': { sessions: [sess('a', '2026-10-30', 'dia-pierna-a', 'curl-femoral', 65, [13, 13, 13])], deleted: [] } }, '#/', '2026-11-05T09:00:00-03:00');
    const r = await a.page.evaluate(() => {
      const ex = exById['curl-femoral'], p = plan(ex);
      const s = todaySession('dia-pierna-a', true);
      s.entries.push({ exerciseId: 'curl-femoral', set: 1, weight: p.weight - ex.step, reps: p.reps[0] + 3, rpe: 9 });
      s.entries.push({ exerciseId: 'curl-femoral', set: 2, weight: p.weight - ex.step, reps: p.reps[0] - 1, rpe: 9 });
      const g = goalStats(ex, 'dia-pierna-a');
      return { w: p.weight, r: p.reps[0], rows: g.rows.map((x) => x.hit) };
    });
    check('menos peso con más reps cuenta si la fuerza estimada es igual o mayor; con menos reps no', r.rows[0] === true && r.rows[1] === false, r);
    await a.close();
  }

  console.log('Siguiente día del plan');
  {
    const a = await open({ 'rutinas.v1': { sessions: [sess('o', '2026-10-28', 'dia-empuje', 'press-pecho-maquina', 30, [12, 12, 12]), sess('e', '2026-10-31', 'dia-torso-a', 'press-pecho-maquina', 30, [12, 12, 12])], deleted: [] },
      'rutinas.cardio.v1': { sessions: [{ id: 'b', date: '2026-10-31', tipo: 'Bicicleta', min: 30, libre: true }, { id: 'c', date: '2026-10-31', tipo: 'Caminata inclinada', min: 20 }] } });
    const nx = await a.page.evaluate(() => planNext().id);
    check('después de Torso A (y cardio) toca Pierna A', nx === 'dia-pierna-a', nx);
    const old = await a.page.evaluate(() => routineOf({ routineId: 'dia-empuje' }).name);
    check('el historial del plan anterior conserva el nombre del día', old === 'Día 1 · Empuje', old);
    const r = await a.page.evaluate(() => { const d0 = dayTypeOf(todayISO()); setTrainToday(true); const d1 = dayTypeOf(todayISO()); return { d0: d0.kind, d1: d1.kind, legs: d1.legs, t: nutTarget(d1, todayISO()).kcal }; });
    check('sin sesión hoy: día sin pesas; con "hoy entreno": meta de pesas (Pierna A = +150)', r.d0 === 'descanso' && r.d1 === 'pesas' && r.legs === true && r.t === 2250, r);
    check('sin errores con el plan nuevo', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Calorías, gasto y metas');
  {
    const a = await open({ 'rutinas.body.v1': BODY, 'rutinas.weight.v1': WEIGHTS,
      'rutinas.cardio.v1': { sessions: [{ id: 'i', date: '2026-10-31', tipo: 'Intervalos', min: 30, dia: 'dia-cardio-2' }, { id: 'b', date: '2026-10-31', tipo: 'Bicicleta', min: 30, libre: true }] } });
    const r = await a.page.evaluate(() => ({ kg: curKg(), pesas: daySpend('2026-10-28', 'pesas'), inter: daySpend('2026-10-31', 'intervalos'), pesasConExtra: daySpend('2026-10-31', 'pesas'),
      legs: nutTarget({ kind: 'pesas', legs: true }, '2026-10-28'), extra: nutTarget({ kind: 'intervalos', legs: false }, '2026-10-31') }));
    const near = (x, y) => Math.abs(x - y) < 0.5;
    check('peso actual = promedio de los pesos diarios de 7 días (75,5)', near(r.kg, 75.5), r.kg);
    check('día de pesas = basales × 1,55', near(r.pesas, 1700 * 1.55), r.pesas);
    check('día sin pesas = basales × 1,3 + cardio neto (intervalos y bici)', near(r.inter, 1700 * 1.3 + 7 * 75.5 * 0.5 + 5 * 75.5 * 0.5), r.inter);
    check('en día de pesas solo suma el cardio extra', near(r.pesasConExtra, 1700 * 1.55 + 5 * 75.5 * 0.5), r.pesasConExtra);
    check('piernas: +150 kcal y +37 g de carbohidratos', r.legs.kcal === 2250 && r.legs.carb === 267, r.legs);
    check('cardio extra: la meta sube la mitad de lo quemado (~189 → +90)', r.extra.extra === 90 && r.extra.kcal === 2050 + 90, r.extra);
    await a.close();
  }

  console.log('Unión de sesiones (nube y celular)');
  {
    const a = await open({});
    const r = await a.page.evaluate(() => {
      const base = [{ id: 'x', date: '2026-10-30', routineId: 'dia-empuje', updatedAt: 1, entries: [{ exerciseId: 'press-pecho-maquina', set: 1, weight: 30, reps: 10 }] }];
      const local = [{ id: 'x', date: '2026-10-30', routineId: 'dia-empuje', updatedAt: 2, entries: [{ exerciseId: 'press-pecho-maquina', set: 1, weight: 30, reps: 12 }] }];
      return { newer: mergeSessions(base, local, [])[0].entries[0].reps, deleted: mergeSessions(base, local, ['x']).length };
    });
    check('gana la copia modificada más recientemente', r.newer === 12, r);
    check('una sesión borrada no vuelve', r.deleted === 0, r);
    await a.close();
  }

  console.log('Corregir una sesión pasada');
  {
    const s = sess('h', '2026-10-30', 'dia-empuje', 'press-pecho-maquina', 30, [12, 11, 10]);
    const a = await open({ 'rutinas.v1': { sessions: [s], deleted: [] } }, '#/hist');
    const d = a.page.locator('details.sess').first();
    await d.locator('summary').click();
    await d.getByText('Corregir').click();
    await d.locator('.edit-row').nth(0).locator('input').nth(1).fill('13');
    await d.locator('.edit-row').nth(1).locator('button').click();
    await d.getByText('Guardar cambios').click();
    await a.page.waitForTimeout(200);
    const st = await a.page.evaluate(() => JSON.parse(localStorage.getItem('rutinas.v1')).sessions.find((x) => x.id === 'h'));
    check('cambia las reps, borra la serie y renumera', JSON.stringify(st.entries.map((e) => [e.set, e.reps])) === '[[1,13],[2,10]]', st.entries);
    check('marca la sesión como modificada (para que gane en la nube)', st.updatedAt > s.updatedAt, st.updatedAt);
    check('sin errores al corregir', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Peso y grasa de la báscula diaria');
  {
    const a = await open({ 'rutinas.weight.v1': { entries: [{ date: '2026-10-30', kg: 76, grasa: 24.6 }, { date: '2026-10-31', kg: 75.6, grasa: 24.4 }] } });
    await a.page.fill('input[aria-label="Peso de hoy en kg"]', '75,35');
    await a.page.fill('input[aria-label="Porcentaje de grasa de hoy (opcional)"]', '24,3');
    await a.page.fill('input[aria-label="Masa muscular de hoy en kg (opcional)"]', '53,6');
    await a.page.locator('input[aria-label="Peso de hoy en kg"]').locator('xpath=..').locator('button').click();
    await a.page.waitForTimeout(200);
    const w = await a.page.evaluate(() => JSON.parse(localStorage.getItem('rutinas.weight.v1')).entries.find((e) => e.date === '2026-11-01'));
    check('guarda peso, % de grasa y músculo del día', w && w.kg === 75.4 && w.grasa === 24.3 && w.musculo === 53.6, w);
    const t = await a.page.locator('#app').innerText();
    check('muestra kg de grasa, sin grasa y el promedio de % de grasa', /18,3 kg de grasa/.test(t) && /57,1 kg sin grasa/.test(t) && /Grasa, promedio de 7 días: 24,4 %/.test(t), t.slice(t.indexOf('Peso'), t.indexOf('Peso') + 400));
    check('sin errores en la tarjeta de peso', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Plan del cuerpo mes a mes');
  {
    // Datos ficticios: parte con 80 kg y 25 % de grasa (20 kg de grasa, 60 sin grasa)
    const entries = [{ date: '2026-11-02', kg: 80, grasa: 25 }, { date: '2026-11-03', kg: 79.8, grasa: 24.9 }, { date: '2026-11-04', kg: 79.9, grasa: 24.8 }, { date: '2026-11-05', kg: 79.6, grasa: 24.8 }];
    const a = await open({ 'rutinas.weight.v1': { entries: entries }, 'rutinas.waist.v1': { entries: [{ date: '2026-11-02', cm: 95 }] }, 'rutinas.body.v1': { profile: { altura: 180 }, controls: [] } }, '#/prog', '2026-11-05T09:00:00-03:00');
    const r = await a.page.evaluate(() => { const s = bodyPlanStart(); const p = bodyPlanAt('2026-12-03', s); return { start: s.date, kg: p.kg, grasa: p.grasa, fat: p.fat, d20: bodyPlanDateFor(20, s) }; });
    check('el plan parte del primer peso con % de grasa', r.start === '2026-11-02', r);
    check('un mes después: −1,6 kg de grasa y −1,2 kg de peso', Math.abs(r.fat - 18.4) < 0.05 && Math.abs(r.kg - 78.8) < 0.05, r);
    check('calcula cuándo llega al 20 %', /^2027-0[1-3]/.test(r.d20), r.d20);
    const t = await a.page.locator('#app').innerText();
    const charts = await a.page.locator('section.card svg.chart').count();
    check('Progreso muestra historial y plan (con sección de masa muscular) y "al día de hoy"', /historial y plan/.test(t) && /Al día de hoy/.test(t) && /Masa muscular/.test(t) && charts >= 4, { charts: charts });
    check('sin errores en el plan del cuerpo', a.errors.length === 0, a.errors);
    await a.close();
    // Con un control mensual anterior (dentro del programa), el plan parte de ese control y el historial incluye uno más antiguo
    const c = await open({ 'rutinas.weight.v1': { entries: entries }, 'rutinas.body.v1': { profile: {}, controls: [{ id: 'v', date: '2026-04-01', peso: 84, grasa: 28 }, { id: 'w', date: '2026-10-20', peso: 81, grasa: 26 }] } }, '#/prog', '2026-11-05T09:00:00-03:00');
    const rc = await c.page.evaluate(() => { const s = bodyPlanStart(); const p = bodyPlanAt('2026-11-05', s); return { start: s.date, src: s.src, n: bodyRecords().length, first: bodyRecords()[0].date, fat: p.fat }; });
    check('el plan parte del primer control dentro del programa y el historial empieza en el primer registro', rc.start === '2026-10-20' && rc.src === 'control' && rc.n === 6 && rc.first === '2026-04-01', rc);
    check('al día de hoy: grasa esperada según los días transcurridos', Math.abs(rc.fat - (81 * 0.26 - 1.6 * 16 / 30.44)) < 0.02, rc.fat);
    check('sin errores con controles mensuales', c.errors.length === 0, c.errors);
    await c.close();
  }

  console.log('Dosis');
  {
    // Ficticio: tocaba el 24-nov y se marca el 26 -> propone el 24; la proxima sale de la fecha elegida
    const D = { nombre: 'Prueba', intervalo: 5, proxima: '2026-11-24', ultima: '2026-11-19', aplicadas: ['2026-11-14', '2026-11-19'] };
    const a = await open({ 'rutinas.dose.v1': D }, '#/salud', '2026-11-26T19:00:00-03:00');
    await a.page.getByRole('button', { name: '✅ Ya me la puse' }).click();
    const v = await a.page.inputValue('input[aria-label="Fecha de aplicación"]');
    check('atrasada: propone el día que tocaba', v === '2026-11-24', v);
    await a.page.fill('input[aria-label="Fecha de aplicación"]', '2026-11-25');
    await a.page.getByRole('button', { name: 'Guardar y calcular la próxima' }).click();
    await a.page.waitForTimeout(200);
    let d = await a.page.evaluate(() => JSON.parse(localStorage.getItem('rutinas.dose.v1')));
    check('guarda la fecha elegida y calcula la próxima', d.ultima === '2026-11-25' && d.proxima === '2026-11-30', d);
    await a.page.locator('section.dose button[aria-label="Ajustes"]').click();
    a.page.once('dialog', (dl) => dl.accept());
    await a.page.getByRole('button', { name: 'Quitar 2026-11-25' }).click();
    await a.page.waitForTimeout(200);
    d = await a.page.evaluate(() => JSON.parse(localStorage.getItem('rutinas.dose.v1')));
    check('quitar una aplicación vuelve a la anterior', d.ultima === '2026-11-19' && d.proxima === '2026-11-24' && d.aplicadas.indexOf('2026-11-25') === -1, d);
    check('sin errores en la dosis', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Próximo control de bioimpedancia');
  {
    const B = { profile: {}, controls: [{ id: 'c1', date: '2026-11-15', peso: 80, grasa: 20, tmb: 1700 }] };
    const a = await open({ 'rutinas.body.v1': B }, '#/', '2026-12-13T09:00:00-03:00');
    const r = await a.page.evaluate(() => ({ next: bodyNextDate(), d: bodyNextDays() }));
    check('sin fecha elegida: último control + 30 días', r.next === '2026-12-15' && r.d === 2, r);
    check('en Hoy avisa 2 días antes', /Control de bioimpedancia · en 2 días/.test(await a.page.locator('#app').innerText()));
    await a.page.evaluate(() => go('#/salud'));
    await a.page.waitForTimeout(200);
    await a.page.getByRole('button', { name: '📆 Cambiar fecha' }).last().click();
    await a.page.fill('input[aria-label="Fecha del próximo control"]', '2026-12-20');
    await a.page.getByRole('button', { name: 'Guardar fecha' }).click();
    await a.page.waitForTimeout(200);
    const r2 = await a.page.evaluate(() => ({ next: bodyNextDate(), saved: JSON.parse(localStorage.getItem('rutinas.body.v1')).nextControl, ics: /DTSTART:20261220T080000/.test(bodyIcs()) }));
    check('guarda la fecha elegida (se sincroniza con el cuerpo) y el calendario la usa', r2.next === '2026-12-20' && r2.saved === '2026-12-20' && r2.ics, r2);
    const r3 = await a.page.evaluate(() => { body.controls.push({ id: 'c2', date: '2026-12-21', peso: 79 }); return bodyNextDate(); });
    check('con un control nuevo vuelve a contar 30 días desde él', r3 === '2027-01-20', r3);
    check('sin errores en el próximo control', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Datos privados: unión con la nube');
  {
    const a = await open({ 'rutinas.weight.v1': { entries: [{ date: '2026-11-20', kg: 74 }, { date: '2026-11-22', kg: 74.5 }] } });
    const r = await a.page.evaluate(async () => {
      // Nube ficticia: tiene el 21 (anotado desde el chat) y el 20; este celular tiene el 22 sin subir y es más nuevo
      let store = { v: 1, sections: { weight: { updatedAt: 1000, data: { entries: [{ date: '2026-11-20', kg: 74 }, { date: '2026-11-21', kg: 73.8 }] } } } };
      privRead = async () => ({ data: JSON.parse(JSON.stringify(store)), sha: 'x' });
      privWrite = async (t, obj) => { store = JSON.parse(JSON.stringify(obj)); };
      ghToken = 'prueba'; privMeta = { weight: 5000, _seen_weight: 500 };
      await runPrivSync();
      const a1 = store.sections.weight.data.entries.map((e) => e.date).join(',');
      const l1 = wlog.entries.map((e) => e.date).join(',');
      // Borrar en el celular sin cambios en la nube: el borrado se respeta
      wlog.entries = wlog.entries.filter((e) => e.date !== '2026-11-20'); privMeta.weight = Date.now() + 1;
      await runPrivSync();
      const a2 = store.sections.weight.data.entries.map((e) => e.date).join(',');
      // La nube más nueva con un dato nuevo, y el celular con otro sin subir: se unen
      store.sections.weight = { updatedAt: Date.now() + 100000, data: { entries: store.sections.weight.data.entries.concat([{ date: '2026-11-24', kg: 73.5 }]) } };
      wlog.entries.push({ date: '2026-11-23', kg: 74.1 }); privMeta.weight = Date.now() + 50000;
      await runPrivSync();
      return { a1: a1, l1: l1, a2: a2, a3: store.sections.weight.data.entries.map((e) => e.date).join(','), l3: wlog.entries.map((e) => e.date).join(',') };
    });
    check('celular más nuevo + nube con un dato que el celular no tenía: se unen sin perder nada', r.a1 === '2026-11-20,2026-11-21,2026-11-22' && r.l1 === r.a1, r);
    check('un borrado hecho en el celular se respeta si la nube no cambió', r.a2 === '2026-11-21,2026-11-22', r);
    check('nube más nueva + dato sin subir en el celular: se unen', r.a3 === '2026-11-21,2026-11-22,2026-11-23,2026-11-24' && r.l3 === r.a3, r);
    check('sin errores al unir datos privados', a.errors.length === 0, a.errors);
    await a.close();
  }

  console.log('Copia de seguridad');
  {
    const a = await open({ 'rutinas.weight.v1': WEIGHTS, 'rutinas.waist.v1': { entries: [{ date: '2026-10-30', cm: 90, hip: 98 }] } });
    const keys = await a.page.evaluate(() => Object.keys(exportAll()));
    check('exporta pesas, cuerpo, cardio, peso, abdomen, exámenes, dosis y preferencias',
      ['sessions', 'body', 'cardio', 'weight', 'waist', 'labs', 'dose', 'prefs'].every((k) => keys.indexOf(k) !== -1), keys);
    await a.close();
  }

  await browser.close();
  server.close();
  console.log('\n' + passes + ' pruebas bien, ' + fails + ' con problemas.');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
