'use strict';
/* Testes de tela da jornada do motorista (Playwright): os botões de situação no app do ponto e a aba
   Jornada da central do RH. Rodar: node --test painel/testes/jornada-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: seis portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 6;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-jornada-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    // PONTO_INTERVALO_S=0: entrada e saída seguidas
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga'), PONTO_INTERVALO_S: '0' }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
  navegador = await chromium.launch(process.env.PW_CANAL ? { channel: process.env.PW_CANAL } : {});
});
after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function contexto(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  return ctx;
}
async function logado(opc) {
  const ctx = await contexto(opc);
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200);
  return ctx;
}
async function abrir(ctx, rota) { const p = await ctx.newPage(); await p.goto(BASE + rota); return p; }
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota + ': ' + (await r.text()));
  return r.json();
}
const dados = ctx => pedir(ctx, 'GET', '/rh/api/dados');
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const semEspaco = s => String(s).replace(/\s+/g, ' ').trim();
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const LOCAL = { latitude: -26.8766, longitude: -52.4036, accuracy: 15 };

let ultimoCpf = 70000000000;
// funcionário do RH já no app do ponto (senha trocada): o cookie do ponto
async function celularPronto(adm, fid, extra) {
  const cpf = String(++ultimoCpf);
  await pedir(adm, 'PUT', '/rh/api/dados/funcionarios/' + fid, Object.assign({ nome: 'Func ' + fid, cpf, cargo: 'Motorista', jornadaMin: 480, situacao: 'ativo' }, extra));
  const { senha } = await pedir(adm, 'POST', '/rh/api/senha/' + fid, {});
  const r = await fetch(BASE + '/ponto/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cpf, senha }) });
  const ck = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await fetch(BASE + '/ponto/senha', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify({ nova: 'senhaNova1' }) })).status, 200);
  return ck;
}
function cameraFalsa() {
  if (!navigator.mediaDevices) return; // about:blank
  navigator.mediaDevices.getUserMedia = async () => {
    const c = document.createElement('canvas'), g = c.getContext('2d');
    c.width = 1280; c.height = 720;
    let n = 0;
    const desenhar = () => { g.fillStyle = n++ % 2 ? '#2a6' : '#26a'; g.fillRect(0, 0, c.width, c.height); };
    desenhar();
    setInterval(desenhar, 100);
    return c.captureStream(10);
  };
}
async function celular(ck) {
  const ctx = await contexto(CELULAR);
  await ctx.addCookies([{ name: 'ponto', value: ck.slice('ponto='.length), domain: '127.0.0.1', path: '/ponto' }]);
  await ctx.grantPermissions(['geolocation'], { origin: BASE });
  await ctx.setGeolocation(LOCAL);
  await ctx.addInitScript(() => { try { localStorage.setItem('ponto-aviso-lido', '1'); } catch (e) { /* about:blank */ } });
  await ctx.addInitScript(cameraFalsa);
  return ctx;
}
// toca em Registrar, tira a foto e espera o comprovante
async function baterPonto(p, tipo) {
  await p.evaluate(() => { document.querySelector('#comp-tipo').textContent = ''; });
  await p.click('#bater');
  await p.waitForFunction(() => { const v = document.querySelector('#video'); return !!v && v.videoWidth > 0 && !document.querySelector('#tirar').disabled; }, null, { timeout: 15000 });
  await p.click('#tirar');
  await p.waitForFunction(t => document.querySelector('#comp-tipo').textContent.startsWith(t), tipo, { timeout: 20000 });
}

teste('App do ponto: o motorista com controle de jornada vê as situações depois da Entrada, marca Dirigindo e vê há quanto tempo; quem não controla não vê', async () => {
  const adm = await logado();
  const ckMot = await celularPronto(adm, 'f-mot', { nome: 'Rui Estrada', controlaJornada: true });
  const ckAju = await celularPronto(adm, 'f-aju', { nome: 'Ajudante Sem Jornada' });
  const p = await abrir(await celular(ckMot), '/ponto/');
  await p.waitForSelector('#bater:not([hidden])');
  assert.ok(!(await p.isVisible('#jornada')), 'antes da Entrada, sem os botões');
  await baterPonto(p, 'Entrada');
  await p.waitForSelector('#jornada:not([hidden])');
  assert.deepStrictEqual(await p.$$eval('[data-situacao]', bs => bs.map(b => b.textContent.trim())), ['Dirigindo', 'Trabalhando parado', 'Espera', 'Refeição', 'Descanso']);
  assert.match(semEspaco(await p.textContent('#jor-agora')), /^Agora: Trabalhando parado desde \d{2}:\d{2} \(há 0 min\)$/);
  assert.strictEqual(await p.getAttribute('[data-situacao="parado"]', 'aria-pressed'), 'true');
  await p.click('[data-situacao="direcao"]');
  await p.waitForFunction(() => /Dirigindo marcado às \d{2}:\d{2}/.test(document.querySelector('#msg').textContent), null, { timeout: 15000 });
  assert.match(await p.textContent('#jor-agora'), /^Agora: Dirigindo desde/);
  assert.strictEqual(await p.getAttribute('[data-situacao="direcao"]', 'aria-pressed'), 'true');
  assert.strictEqual(await p.getAttribute('[data-situacao="parado"]', 'aria-pressed'), 'false');
  const [m] = (await dados(adm)).marcacoes.filter(x => x.funcionarioId === 'f-mot');
  assert.deepStrictEqual([m.situacao, m.lat, m.lon, m.precisao, m.origem], ['direcao', LOCAL.latitude, LOCAL.longitude, 15, 'celular']);
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
  // recarregar: continua mostrando a situação de agora
  await p.reload();
  await p.waitForSelector('#jornada:not([hidden])');
  assert.match(await p.textContent('#jor-agora'), /^Agora: Dirigindo desde/);
  // a Saída fecha o dia: os botões somem
  await baterPonto(p, 'Saída');
  assert.ok(!(await p.isVisible('#jornada')), 'depois da Saída, sem os botões');
  // quem não controla a jornada: o app de sempre
  const pa = await abrir(await celular(ckAju), '/ponto/');
  await baterPonto(pa, 'Entrada');
  assert.strictEqual(await pa.locator('#jornada, [data-situacao]').count(), 0);
});

teste('RH: a caixa "Motorista — controla jornada" no cadastro grava e volta marcada ao editar', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/rh/#funcionarios');
  await esperarServidor(p);
  assert.match(semEspaco(await p.textContent('label:has(#fu-motorista)')), /Motorista — controla jornada/);
  await p.fill('#fu-nome', 'Caio Caixa');
  await p.fill('#fu-cpf', '12312312387');
  await p.fill('#fu-jornada', '8:00');
  await p.check('#fu-motorista');
  await p.click('#f-func button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#t-func').textContent.includes('Caio Caixa'));
  await p.click('[data-acao="fechar-senha"]');
  const f = (await dados(ctx)).funcionarios.find(x => x.nome === 'Caio Caixa');
  assert.strictEqual(f.controlaJornada, true);
  await p.click(`[data-acao="editar"][data-id="${f.id}"]`);
  assert.ok(await p.isChecked('#fu-motorista'));
  await p.uncheck('#fu-motorista');
  await p.click('#f-func button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#fu-titulo').textContent === 'Novo funcionário');
  assert.strictEqual((await dados(ctx)).funcionarios.find(x => x.id === f.id).controlaJornada, false);
  assert.ok(!(await p.isChecked('#fu-motorista')), 'o formulário limpo vem sem a caixa');
});

// dois dias de outubro: um sem alerta e um com quatro
async function doisDias(ctx, fid) {
  for (const [data, linhas] of [['2026-10-05', ['e 08:00', 'direcao 08:30', 'refeicao 12:00', 'direcao 13:00', 'espera 15:00', 's 17:00']], ['2026-10-06', ['e 06:00', 'direcao 06:00', 'espera 11:31', 'direcao 11:41', 's 17:00']]]) {
    for (const l of linhas) {
      const [x, hora] = l.split(' '), ponto = x === 'e' || x === 's';
      await pedir(ctx, 'POST', '/rh/api/' + (ponto ? 'pontos' : 'marcacoes'), Object.assign({ funcionarioId: fid, data, hora, justificativa: 'Teste da tela' }, ponto ? { tipo: x === 'e' ? 'entrada' : 'saida' } : { situacao: x }));
    }
  }
}
const alertasDoDia = (p, fid, data) => p.$$eval(`.jor-func[data-func="${fid}"] .jor-dia[data-dia="${data}"] .pill.bad`, ps => ps.map(x => x.textContent.trim()));

teste('RH: a aba Jornada mostra a barra do dia, os totais, os alertas e o mês; Excel; limite das Configurações; corrige e inclui marcação com justificativa', async () => {
  const ctx = await logado();
  await pedir(ctx, 'PUT', '/rh/api/dados/funcionarios/f-joana', { nome: 'Joana Jornada', cpf: '45645645600', jornadaMin: 480, situacao: 'ativo', controlaJornada: true });
  await doisDias(ctx, 'f-joana');
  const p = await abrir(ctx, '/rh/#jornada');
  await esperarServidor(p);
  await p.fill('#j-mes', '2026-10');
  await p.locator('#j-mes').dispatchEvent('change');
  const bloco = p.locator('.jor-func[data-func="f-joana"]');
  await bloco.waitFor({ timeout: 5000 });
  // o mês por motorista: horas normais, extras, espera, direção e alertas
  assert.deepStrictEqual(await p.$$eval('#j-resumo tr[data-func="f-joana"] td', tds => tds.map(t => t.textContent.trim())), ['Joana Jornada', '16:00', '3:00', '2:10', '16:20', '4']);
  // dia sem alerta: a barra com as cinco faixas e os totais
  const d5 = bloco.locator('.jor-dia[data-dia="2026-10-05"]');
  assert.strictEqual(await d5.locator('.faixa-dia > span').count(), 5);
  assert.deepStrictEqual(await d5.locator('.faixa-dia > span').evaluateAll(s => s.map(x => x.className)), ['s-parado', 's-direcao', 's-refeicao', 's-direcao', 's-espera']);
  assert.match(await d5.locator('.faixa-dia').getAttribute('aria-label'), /^Trabalhando parado 08:00 a 08:30; Dirigindo 08:30 a 12:00/);
  const tot5 = semEspaco(await d5.locator('.jor-totais').textContent());
  assert.match(tot5, /Direção 5:30 .*Trabalho parado 0:30 .*Espera 2:00 .*Refeição 1:00 .*Descanso 0:00 .*Jornada 8:00 .*Hora extra 0:00/);
  assert.deepStrictEqual(await alertasDoDia(p, 'f-joana', '2026-10-05'), []);
  // dia com alertas
  assert.deepStrictEqual(await alertasDoDia(p, 'f-joana', '2026-10-06'), ['direção contínua de 5:31 (limite 5:30)', 'menos de 0:30 de descanso ou refeição em 6:00 de direção', 'sem refeição (jornada acima de 6:00)', 'hora extra de 3:00 (limite 2:00)']);
  assert.match(semEspaco(await bloco.locator('.jor-dia[data-dia="2026-10-06"] .jor-totais').textContent()), /Direção 10:50 .*Jornada 11:00 .*Hora extra 3:00/);
  // Excel do mês: Resumo e uma aba por motorista, com as horas em [h]:mm e os alertas
  const xml = await p.evaluate(async () => (await planilhaJornada('2026-10')).text());
  assert.ok(xml.includes('<sheet name="Resumo"') && xml.includes('<sheet name="Joana Jornada"'), 'as abas');
  assert.ok(xml.includes('<v>' + (960 / 1440) + '</v>'), '16:00 de horas normais');
  assert.ok(xml.includes('direção contínua de 5:31'), 'os alertas');
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel-jornada"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'jornada-2026-10.xlsx');
  // Configurações: hora extra até 4 h (convenção coletiva)
  await p.click('#j-config summary');
  assert.strictEqual(await p.inputValue('#li-horaExtra'), '2:00');
  assert.strictEqual(await p.inputValue('#li-direcaoContinua'), '5:30');
  await p.fill('#li-horaExtra', '4:00');
  await p.click('#f-limites button[type="submit"]');
  await p.waitForFunction(() => !document.querySelector('.jor-dia[data-dia="2026-10-06"]').textContent.includes('hora extra de'), null, { timeout: 5000 });
  assert.strictEqual((await dados(ctx)).config.find(x => x.id === 'jornada').horaExtra, 240);
  // corrigir a espera das 11:31 para refeição: o original fica riscado, com a justificativa
  const d6 = bloco.locator('.jor-dia[data-dia="2026-10-06"]');
  await d6.locator('.reg:has-text("11:31") [data-acao="corrigir"]').click();
  assert.strictEqual(await p.textContent('#co-titulo'), 'Corrigir marcação');
  assert.deepStrictEqual(await p.$$eval('#co-tipo option', os => os.map(o => o.value)), ['direcao', 'parado', 'espera', 'refeicao', 'descanso']);
  assert.strictEqual(await p.inputValue('#co-tipo'), 'espera');
  await p.selectOption('#co-tipo', 'refeicao');
  await p.fill('#co-just', 'Parou para almoçar');
  await p.click('#f-cor button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('.jor-dia[data-dia="2026-10-06"]').textContent.includes('refeição de 0:10'), null, { timeout: 5000 });
  const txt6 = semEspaco(await d6.textContent());
  assert.match(txt6, /Parou para almoçar/);
  assert.match(txt6, /era 11:31 \(espera\)/);
  assert.strictEqual(await d6.locator('.reg.riscado').count(), 1);
  // incluir um descanso no dia 5
  await d5.locator('[data-acao="incluir"]').click();
  assert.strictEqual(await p.textContent('#co-titulo'), 'Incluir marcação');
  await p.selectOption('#co-tipo', 'descanso');
  await p.fill('#co-hora', '16:30');
  await p.fill('#co-just', 'Esqueceu de marcar o descanso');
  await p.click('#f-cor button[type="submit"]');
  await p.waitForFunction(() => /Descanso 0:30/.test(document.querySelector('.jor-dia[data-dia="2026-10-05"] .jor-totais').textContent), null, { timeout: 5000 });
  const ms = (await dados(ctx)).marcacoes.filter(x => x.funcionarioId === 'f-joana');
  assert.ok(ms.some(x => x.situacao === 'descanso' && x.hora === '16:30' && x.origem === 'rh' && x.justificativa === 'Esqueceu de marcar o descanso'));
  // o registro de ponto continua corrigindo entrada e saída
  await p.evaluate(() => { location.hash = 'registros'; });
  await p.fill('#r-dia', '2026-10-05');
  await p.locator('#r-dia').dispatchEvent('change');
  await p.locator('[data-func="f-joana"] [data-acao="corrigir"]').first().click();
  assert.deepStrictEqual(await p.$$eval('#co-tipo option', os => os.map(o => o.value)), ['entrada', 'saida']);
  assert.strictEqual(await p.textContent('#co-titulo'), 'Corrigir registro');
});

teste('celular 390px: aba Jornada sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  const p = await abrir(ctx, '/rh/#jornada');
  await esperarServidor(p);
  await p.fill('#j-mes', '2026-10');
  await p.locator('#j-mes').dispatchEvent('change');
  await p.locator('.jor-func').first().waitFor({ timeout: 5000 });
  await p.click('#j-config summary');
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
