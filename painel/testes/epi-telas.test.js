'use strict';
/* Testes de tela da ficha de EPI (Playwright): a aba EPI da central do RH e o Recebi no app do ponto.
   Rodar: node --test painel/testes/epi-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página do RH de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test pode rodar este arquivo junto do telas.test.js: 22 portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 22;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-epi-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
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
// as datas de Xanxerê: hoje e hoje ± n dias
const hoje = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dias = n => new Date(Date.parse(hoje() + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);

let ultimoCpf = 72000000000;
// funcionário do RH já no app do ponto (senha trocada): o cookie do ponto
async function celularPronto(adm, fid, extra) {
  const cpf = String(++ultimoCpf);
  await pedir(adm, 'PUT', '/rh/api/dados/funcionarios/' + fid, Object.assign({ nome: 'Func ' + fid, cpf, cargo: 'Ajudante', jornadaMin: 480, situacao: 'ativo' }, extra));
  const { senha } = await pedir(adm, 'POST', '/rh/api/senha/' + fid, {});
  const r = await fetch(BASE + '/ponto/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cpf, senha }) });
  const ck = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await fetch(BASE + '/ponto/senha', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify({ nova: 'senhaNova1' }) })).status, 200);
  return ck;
}
async function celular(ck) {
  const ctx = await contexto(CELULAR);
  await ctx.addCookies([{ name: 'ponto', value: ck.slice('ponto='.length), domain: '127.0.0.1', path: '/ponto' }]);
  await ctx.grantPermissions(['geolocation'], { origin: BASE });
  await ctx.setGeolocation(LOCAL);
  await ctx.addInitScript(() => { try { localStorage.setItem('ponto-aviso-lido', '1'); } catch (e) { /* about:blank */ } });
  return ctx;
}
const displayDe = (p, sel) => p.evaluate(s => getComputedStyle(document.querySelector(s)).display, sel);

teste('EPI: o RH cadastra o EPI e lança a entrega; o funcionário toca Recebi no app; a ficha mostra a hora e o local; imprimir leva só a ficha', async () => {
  const adm = await logado();
  const ck = await celularPronto(adm, 'f-epi', { nome: 'Funcionario Ficha', cargo: 'Operador de munck' });
  const p = await abrir(adm, '/rh/#epi');
  await esperarServidor(p);
  assert.strictEqual((await p.textContent('[data-aba="epi"]')).trim(), 'EPI');
  assert.strictEqual(await p.getAttribute('[data-aba="epi"]', 'aria-current'), 'page');
  // catálogo
  await p.fill('#ep-nome', 'Luva de vaqueta');
  await p.fill('#ep-ca', '12345');
  await p.fill('#ep-validade', dias(365));
  await p.fill('#ep-troca', '30');
  await p.click('#f-epi button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#t-epis').textContent.includes('Luva de vaqueta'));
  const epi = (await dados(adm)).epis.find(x => x.nome === 'Luva de vaqueta');
  assert.deepStrictEqual([epi.ca, epi.validadeCA, epi.trocaDias], ['12345', dias(365), 30]);
  // entrega: a data vem com hoje
  assert.strictEqual(await p.inputValue('#en-data'), hoje());
  await p.selectOption('#en-func', 'f-epi');
  await p.selectOption('#en-epi', epi.id);
  await p.fill('#en-qtd', '2');
  await p.selectOption('#en-motivo', 'primeira');
  await p.click('#f-entrega button[type="submit"]');
  const linha = p.locator('#e-ficha tr[data-entrega]');
  await linha.first().waitFor({ timeout: 5000 });
  assert.strictEqual(await p.inputValue('#e-func'), 'f-epi', 'abre a ficha de quem recebeu');
  const [en, ...outras] = (await dados(adm)).entregas;
  assert.deepStrictEqual(outras, []);
  assert.deepStrictEqual([en.funcionarioId, en.epiId, en.epi, en.ca, en.quantidade, en.data, en.motivo], ['f-epi', epi.id, 'Luva de vaqueta', '12345', 2, hoje(), 'primeira']);
  const tds = () => linha.locator('td').evaluateAll(t => t.map(x => x.textContent.replace(/\s+/g, ' ').trim()));
  const antes = await tds();
  assert.deepStrictEqual(antes.slice(0, 6), [br(hoje()), 'Luva de vaqueta', '12345', '2', 'Primeira entrega', br(dias(30))]);
  assert.strictEqual(antes[6], 'Aguardando o funcionário');
  // o celular: a entrega aparece com o Recebi
  const cel = await abrir(await celular(ck), '/ponto/');
  await cel.waitForSelector('#epi:not([hidden])');
  assert.strictEqual(await cel.textContent('#epi-lista li strong'), 'Luva de vaqueta');
  assert.strictEqual(await cel.textContent('#epi-lista li .hint'), `CA 12345 · 2 unidades · primeira entrega · entregue em ${br(hoje())}`);
  assert.strictEqual(await cel.textContent('#epi-lista li button'), 'Recebi');
  await cel.click('[data-entrega]');
  await cel.waitForFunction(() => /^Recebimento confirmado às \d{2}:\d{2} \(hora do servidor\)\.$/.test(document.querySelector('#msg').textContent), null, { timeout: 15000 });
  assert.ok(!(await cel.isVisible('#epi')), 'nada mais para confirmar');
  assert.ok(await larguraDaPagina(cel) <= 390, 'sem rolagem para o lado');
  const [c] = (await dados(adm)).confirmacoesepi;
  assert.deepStrictEqual([c.entregaId, c.funcionarioId, c.lat, c.lon, c.precisao], [en.id, 'f-epi', LOCAL.latitude, LOCAL.longitude, 15]);
  await cel.reload();
  await cel.waitForSelector('#bater:not([hidden])');
  assert.ok(!(await cel.isVisible('#epi')), 'recarregado: continua sem nada para confirmar');
  // a ficha do RH muda sozinha (aviso ao vivo): hora e local da confirmação, sem o Apagar
  await p.waitForFunction(() => /Confirmado pelo app em/.test(document.querySelector('#e-ficha tr[data-entrega]').textContent), null, { timeout: 10000 });
  assert.match((await tds())[6], /^Confirmado pelo app em \d{2}\/\d{2}\/\d{4} \d{2}:\d{2} · local -26\.8766, -52\.4036 \(±15 m\)$/);
  assert.match(await linha.locator('a').getAttribute('href'), /maps\?q=-26\.8766,-52\.4036$/);
  assert.strictEqual(await linha.locator('[data-acao="apagar-entrega"]').count(), 0, 'confirmada não se apaga');
  assert.match(semEspaco(await p.textContent('#epi-ficha h2')), /^Ficha de EPI · Funcionario Ficha$/);
  assert.match(semEspaco(await p.textContent('#epi-ficha')), /Operador de munck/);
  // na impressão sai só a ficha
  await p.emulateMedia({ media: 'print' });
  for (const sel of ['.abas', '#f-entrega', '#f-epi', '.barra']) assert.ok(!(await p.isVisible(sel)), sel + ' não sai na impressão');
  assert.ok(await p.isVisible('#e-ficha'));
  assert.strictEqual(await displayDe(p, '#v-relatorio'), 'none', 'sem o relatório do ponto');
  await p.emulateMedia({ media: 'screen' });
  // nas outras abas, a impressão continua sendo o relatório do mês
  await p.evaluate(() => { location.hash = 'relatorio'; });
  await p.emulateMedia({ media: 'print' });
  assert.notStrictEqual(await displayDe(p, '#v-relatorio'), 'none');
  assert.strictEqual(await displayDe(p, '#v-epi'), 'none');
  await p.emulateMedia({ media: 'screen' });
});

teste('EPI: avisos (CA vencido, troca em até 15 dias ou vencida, sem confirmação há mais de 7 dias), desligado não avisa; editar o EPI e apagar a entrega não confirmada', async () => {
  const ctx = await logado();
  const ck = await celularPronto(ctx, 'f-av', { nome: 'Ana Avisos' });
  const put = (col, id, obj) => pedir(ctx, 'PUT', `/rh/api/dados/${col}/${id}`, obj);
  await put('funcionarios', 'f-desl', { nome: 'Dino Desligado', cpf: '65465465400', jornadaMin: 480, situacao: 'desligado' });
  await put('epis', 'ep-protetor', { nome: 'Protetor auricular', ca: '111', validadeCA: dias(-1), trocaDias: 0 });
  await put('epis', 'ep-capacete', { nome: 'Capacete', ca: '222', validadeCA: hoje(), trocaDias: 0 });
  await put('epis', 'ep-luva', { nome: 'Luva', ca: '333', validadeCA: dias(400), trocaDias: 30 });
  await put('epis', 'ep-oculos', { nome: 'Óculos', ca: '444', validadeCA: dias(400), trocaDias: 10 });
  await put('epis', 'ep-bota', { nome: 'Botina', ca: '555', validadeCA: dias(400), trocaDias: 30 });
  const entregar = (id, fid, epiId, epi, data) => put('entregas', id, { funcionarioId: fid, epiId, epi, ca: '0', quantidade: 1, data, motivo: 'troca', criadoEm: new Date().toISOString() });
  const confirmar = async entregaId => {
    const r = await fetch(BASE + '/ponto/epi', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify({ entregaId, lat: -26.8, lon: -52.4, precisao: 10 }) });
    assert.strictEqual(r.status, 200, entregaId);
  };
  for (const [id, epiId, epi, data, conf] of [
    ['en-luva-velha', 'ep-luva', 'Luva', dias(-50), true], // trocada depois: não avisa
    ['en-luva', 'ep-luva', 'Luva', dias(-15), true], // troca daqui a 15 dias
    ['en-oculos', 'ep-oculos', 'Óculos', dias(-12), true], // troca vencida há 2 dias
    ['en-bota', 'ep-bota', 'Botina', dias(-14), true], // troca daqui a 16 dias: ainda não
    ['en-capacete', 'ep-capacete', 'Capacete', dias(-8), false], // 8 dias sem confirmar
    ['en-protetor', 'ep-protetor', 'Protetor auricular', dias(-7), false], // 7 dias: ainda não
  ]) { await entregar(id, 'f-av', epiId, epi, data); if (conf) await confirmar(id); }
  await entregar('en-desl', 'f-desl', 'ep-oculos', 'Óculos', dias(-30)); // desligado: nem troca nem confirmação
  const p = await abrir(ctx, '/rh/#epi');
  await esperarServidor(p);
  const avisos = () => p.$$eval('#e-avisos [data-aviso]', ls => ls.map(l => [l.dataset.aviso, l.textContent.replace(/\s+/g, ' ').trim()]));
  assert.deepStrictEqual(await avisos(), [
    ['ca', `CA vencido Protetor auricular (CA 111) venceu em ${br(dias(-1))}.`],
    ['troca', `Troca vencida Óculos de Ana Avisos: a troca era em ${br(dias(-2))} (há 2 dias).`],
    ['troca', `Troca vencendo Luva de Ana Avisos: trocar até ${br(dias(15))} (em 15 dias).`],
    ['confirmacao', `Sem confirmação Capacete entregue a Ana Avisos em ${br(dias(-8))}, há 8 dias, e ainda não confirmado no app.`],
  ]);
  assert.deepStrictEqual(await p.$$eval('#e-avisos [data-aviso] .pill', ps => ps.map(x => x.className)), ['pill bad', 'pill bad', 'pill warn', 'pill warn']);
  // editar o EPI: CA renovado, o aviso some
  await p.click('[data-acao="editar-epi"][data-id="ep-protetor"]');
  assert.strictEqual(await p.inputValue('#ep-nome'), 'Protetor auricular');
  assert.strictEqual(await p.inputValue('#ep-ca'), '111');
  await p.fill('#ep-validade', dias(100));
  await p.click('#f-epi button[type="submit"]');
  await p.waitForFunction(() => !document.querySelector('#e-avisos [data-aviso="ca"]'), null, { timeout: 5000 });
  assert.strictEqual((await dados(ctx)).epis.find(x => x.id === 'ep-protetor').validadeCA, dias(100));
  assert.strictEqual(await p.inputValue('#ep-nome'), '', 'o formulário volta limpo');
  // a ficha da Ana: só a não confirmada tem Apagar; apagar tira a entrega e o aviso
  await p.selectOption('#e-func', 'f-av');
  const ficha = p.locator('#e-ficha');
  await ficha.waitFor();
  assert.strictEqual(await ficha.locator('tr[data-entrega]').count(), 6);
  assert.deepStrictEqual(await ficha.locator('[data-acao="apagar-entrega"]').evaluateAll(bs => bs.map(b => b.dataset.id).sort()), ['en-capacete', 'en-protetor']);
  assert.deepStrictEqual(await ficha.locator('tr[data-entrega]').evaluateAll(t => t.map(x => x.dataset.entrega)), ['en-luva-velha', 'en-luva', 'en-bota', 'en-oculos', 'en-capacete', 'en-protetor'], 'da mais antiga para a mais nova');
  assert.strictEqual(semEspaco(await ficha.locator('tr[data-entrega="en-luva-velha"] td').nth(5).textContent()), '', 'a próxima troca só na entrega mais nova');
  p.once('dialog', d => d.accept());
  await ficha.locator('[data-acao="apagar-entrega"][data-id="en-capacete"]').click();
  await p.waitForFunction(() => !document.querySelector('tr[data-entrega="en-capacete"]') && !document.querySelector('#e-avisos [data-aviso="confirmacao"]'), null, { timeout: 5000 });
  assert.ok(!(await dados(ctx)).entregas.some(x => x.id === 'en-capacete'));
  // o desligado continua na lista da ficha (histórico), mas não recebe EPI novo
  assert.ok(await p.$('#e-func option[value="f-desl"]'));
  assert.strictEqual(await p.$('#en-func option[value="f-desl"]'), null);
});

teste('celular 390px: aba EPI sem rolagem para o lado', async () => {
  const ctx = await logado(CELULAR);
  const p = await abrir(ctx, '/rh/#epi');
  await esperarServidor(p);
  await p.selectOption('#e-func', 'f-av');
  await p.locator('#e-ficha').waitFor();
  assert.ok(await larguraDaPagina(p) <= 390, 'largura: ' + await larguraDaPagina(p));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
