'use strict';
/* Testes de tela das despesas de viagem (Playwright): o funcionário manda pelo app do ponto e o
   Financeiro aprova ou recusa na aba Despesas, com o acerto do mês.
   Rodar: node --test painel/testes/despesas-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 10;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-despesas-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
}
before(async () => {
  await subir();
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
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  return p;
}
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota + ': ' + (await r.text()));
  return r.json();
}
// pelo fetch do Node, com o cookie do admin: o request do Playwright reusa a conexão parada há mais de 5 s,
// que o servidor fecha ao mesmo tempo (ECONNRESET); o do Node respeita o "Keep-Alive: timeout" do servidor
async function despesas(ctx) {
  const cookie = (await ctx.cookies(BASE)).map(c => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(BASE + '/financeiro/api/dados', { headers: { cookie } });
  assert.strictEqual(r.status, 200);
  return (await r.json()).despesas;
}
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && t.textContent.replace(/\s/g, ' ').includes(x); }, trecho, { timeout: 15000 });
// o "R$ 12,50" do Intl tem espaço que não quebra: compara com espaços comuns
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ');
// a linha da tabela que tem a chave (o :has-text do Playwright não vale no querySelector da página)
const textoDaLinha = (p, tabela, chave) => p.evaluate(([t, k]) => ([...document.querySelectorAll(t + ' tr')].find(tr => tr.textContent.includes(k)) || {}).textContent || '', [tabela, chave]).then(x => x.replace(/\s+/g, ' '));
const esperarNaLinha = (p, tabela, chave, trecho) => p.waitForFunction(([t, k, x]) => [...document.querySelectorAll(t + ' tr')].some(tr => tr.textContent.includes(k) && tr.textContent.replace(/\s/g, ' ').includes(x)), [tabela, chave, trecho], { timeout: 8000 });
const CELULAR = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const LOCAL = { latitude: -26.8766, longitude: -52.4036, accuracy: 15 };
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
// uma foto PNG de verdade (1×1), que o navegador mostra na lista
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

let ultimoCpf = 80000000000;
/* funcionário do RH pronto no app do ponto (senha já trocada): o cookie do ponto */
async function celularPronto(adm, fid, nome) {
  const cpf = String(++ultimoCpf);
  await pedir(adm, 'PUT', '/rh/api/dados/funcionarios/' + fid, { nome, cpf, cargo: 'Motorista', jornadaMin: 528, situacao: 'ativo' });
  const { senha } = await pedir(adm, 'POST', '/rh/api/senha/' + fid, {});
  const r = await fetch(BASE + '/ponto/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cpf, senha }) });
  const ck = r.headers.get('set-cookie').split(';')[0];
  assert.strictEqual((await fetch(BASE + '/ponto/senha', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify({ nova: 'senhaNova1' }) })).status, 200);
  return ck;
}
/* o celular: logado no app, com a câmera falsa ao vivo (um canvas que muda de cor) e o local, se liberado */
async function celular(ck, comLocal = true) {
  const ctx = await contexto(CELULAR);
  await ctx.addCookies([{ name: 'ponto', value: ck.slice('ponto='.length), domain: '127.0.0.1', path: '/ponto' }]);
  if (comLocal) { await ctx.grantPermissions(['geolocation'], { origin: BASE }); await ctx.setGeolocation(LOCAL); }
  await ctx.addInitScript(() => { try { localStorage.setItem('ponto-aviso-lido', '1'); } catch (e) { /* about:blank */ } });
  await ctx.addInitScript(() => {
    if (!navigator.mediaDevices) return;
    navigator.mediaDevices.getUserMedia = async pedido => {
      window.pedidoCamera = pedido;
      const c = document.createElement('canvas'), g = c.getContext('2d');
      c.width = 1280; c.height = 720;
      let n = 0;
      const desenhar = () => { g.fillStyle = n++ % 2 ? '#a62' : '#62a'; g.fillRect(0, 0, c.width, c.height); };
      desenhar();
      setInterval(desenhar, 100);
      return c.captureStream(10);
    };
  });
  return ctx;
}
const esperarCamera = p => p.waitForFunction(() => { const v = document.querySelector('#video'); return !!v && v.videoWidth > 0 && !document.querySelector('#tirar').disabled; }, null, { timeout: 15000 });
let seq = 0;
async function despesaPelaAPI(ck, extra) {
  const r = await fetch(BASE + '/ponto/despesa', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie: ck }, body: JSON.stringify(Object.assign({ id: 'dp-tela' + String(++seq).padStart(6, '0'), tipo: 'pedagio', valor: 10, foto: PNG }, extra)) });
  const txt = await r.text();
  assert.strictEqual(r.status, 200, txt);
  return JSON.parse(txt);
}
let preparado = null;
async function preparar() {
  if (preparado) return preparado;
  const adm = await logado();
  preparado = { ana: await celularPronto(adm, 'f-ana', 'Ana Estrada'), bruno: await celularPronto(adm, 'f-bruno', 'Bruno Viagem') };
  return preparado;
}

// ---------- o funcionário no app do ponto ----------
teste('funcionário no celular (390 px): do app do ponto manda a despesa; sem foto não vai; com a foto do recibo e o valor, envia', async () => {
  const { ana } = await preparar();
  const adm = await logado();
  const p = await abrir(await celular(ana), '/ponto/');
  await p.click('#ir-despesa');
  await p.waitForURL(BASE + '/ponto/despesa');
  await p.selectOption('#dp-tipo', 'pedagio');
  await p.fill('#dp-valor', '12,50');
  await p.fill('#dp-obs', 'Praça de Xaxim');
  await p.click('#dp-enviar');
  await p.waitForFunction(() => /foto do recibo/.test(document.querySelector('#msg').textContent));
  assert.strictEqual((await despesas(adm)).length, 0, 'sem a foto nada foi enviado');
  assert.strictEqual(await p.locator('input[type="file"]').count(), 0, 'sem foto da galeria');
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
  await p.click('#dp-foto');
  await esperarCamera(p);
  assert.strictEqual(await p.evaluate(() => window.pedidoCamera.video.facingMode), 'environment', 'a câmera de trás');
  await p.click('#tirar');
  await p.waitForSelector('#dp-mini:not([hidden])');
  assert.ok(!(await p.isVisible('#camera')), 'a câmera fecha depois da foto');
  await p.click('#dp-enviar');
  await p.waitForSelector('#comprovante:not([hidden])', { timeout: 30000 });
  assert.match(await p.textContent('#comp-tipo'), /Despesa enviada/);
  assert.match(await texto(p, '#comp-det'), /Pedágio · R\$ 12,50/);
  assert.ok(await larguraDaPagina(p) <= 390, 'comprovante sem rolagem para o lado');
  const [d] = await despesas(adm);
  assert.deepStrictEqual([d.funcionario, d.tipo, d.valor, d.obs, d.situacao, d.lat, d.lon, d.precisao], ['Ana Estrada', 'pedagio', 12.5, 'Praça de Xaxim', 'pendente', LOCAL.latitude, LOCAL.longitude, 15]);
  const pa = await abrir(adm, '/');
  const tam = await pa.evaluate(async id => { const r = await fetch('/financeiro/api/arquivos/' + id); const b = await createImageBitmap(await r.blob()); return { tipo: r.headers.get('content-type'), w: b.width }; }, d.foto.id);
  assert.deepStrictEqual(tam, { tipo: 'image/jpeg', w: 1024 });
});

teste('funcionário no celular: sem o local liberado a despesa vai do mesmo jeito; "Outro" pede a observação', async () => {
  const { bruno } = await preparar();
  const adm = await logado();
  const p = await abrir(await celular(bruno, false), '/ponto/despesa');
  await p.selectOption('#dp-tipo', 'outro');
  await p.fill('#dp-valor', '1.234,56');
  await p.click('#dp-foto');
  await esperarCamera(p);
  await p.click('#tirar');
  await p.waitForSelector('#dp-mini:not([hidden])');
  await p.click('#dp-enviar');
  await p.waitForFunction(() => /observação/.test(document.querySelector('#msg').textContent));
  await p.fill('#dp-obs', 'Lona para cobrir a carga');
  await p.click('#dp-enviar');
  await p.waitForSelector('#comprovante:not([hidden])', { timeout: 30000 });
  const d = (await despesas(adm)).find(x => x.funcionario === 'Bruno Viagem');
  assert.deepStrictEqual([d.tipo, d.valor, d.obs, d.lat, d.lon], ['outro', 1234.56, 'Lona para cobrir a carga', null, null]);
});

// ---------- o Financeiro: aba Despesas ----------
teste('Financeiro: aba Despesas no fim, com a foto; aprovar vira conta a pagar, recusar pede o motivo; filtros e acerto do mês', async () => {
  const { ana, bruno } = await preparar();
  await despesaPelaAPI(ana, { tipo: 'refeicao', valor: 30, obs: 'Almoço em Chapecó' });
  await despesaPelaAPI(bruno, { tipo: 'hospedagem', valor: 150 });
  const adm = await logado();
  const p = await abrir(adm, '/financeiro/');
  await esperarServidor(p);
  const abas = await p.$$eval('nav.abas a', l => l.map(a => a.textContent.replace(/\s+/g, ' ').trim()));
  assert.ok(abas.some(a => /^Despesas/.test(a)), 'tem a aba Despesas: ' + abas.join(', ')); // a posição muda quando entra aba nova (lição do lote 3)
  await esperarTexto(p, '#cont-despesas', '4');
  assert.ok(!(await p.isVisible('#aba-despesas')), 'começa nas contas');
  await p.click('nav.abas a[data-aba="despesas"]');
  await p.waitForSelector('#aba-despesas', { state: 'visible' });
  assert.ok(!(await p.isVisible('#t-contas')), 'as contas ficam escondidas na aba Despesas');
  await esperarTexto(p, '#t-despesas', 'Almoço em Chapecó');
  assert.strictEqual(await p.locator('#t-despesas tbody tr').count(), 4);
  // a foto do recibo carrega na lista
  await p.waitForFunction(() => [...document.querySelectorAll('#t-despesas img')].length === 4 && [...document.querySelectorAll('#t-despesas img')].every(i => i.complete && i.naturalWidth > 0), null, { timeout: 15000 });
  const linha = nome => `#t-despesas tr:has-text("${nome}")`;
  // aprovar
  await p.click(`${linha('Almoço em Chapecó')} [data-acao="aprovar-despesa"]`);
  await esperarToast(p, 'Aprovada');
  await esperarNaLinha(p, '#t-despesas', 'Almoço em Chapecó', 'A reembolsar');
  await esperarTexto(p, '#cont-despesas', '3');
  // recusar: sem motivo não vai
  await p.click(`${linha('Bruno Viagem')}:has-text("Hospedagem") [data-acao="recusar-despesa"]`);
  await p.waitForSelector('#f-recusa', { state: 'visible' });
  await p.click('#f-recusa button[type="submit"]');
  await esperarTexto(p, '#f-recusa .f-msg', 'motivo');
  await p.fill('#r-motivo', 'Sem nota fiscal');
  await p.click('#f-recusa button[type="submit"]');
  await esperarToast(p, 'Recusada');
  await esperarNaLinha(p, '#t-despesas', 'Hospedagem', 'Sem nota fiscal');
  assert.ok(!(await p.isVisible('#f-recusa')));
  const ds = await despesas(adm);
  assert.deepStrictEqual(ds.filter(d => d.situacao !== 'pendente').map(d => [d.tipo, d.situacao, d.motivo || '']).sort(), [['hospedagem', 'recusada', 'Sem nota fiscal'], ['refeicao', 'aprovada', '']]);
  // filtros
  await p.selectOption('#d-sit', 'pendente');
  assert.strictEqual(await p.locator('#t-despesas tbody tr').count(), 2);
  await p.selectOption('#d-sit', '');
  await p.selectOption('#d-func', 'Bruno Viagem');
  assert.strictEqual(await p.locator('#t-despesas tbody tr').count(), 2);
  await p.selectOption('#d-func', '');
  await p.selectOption('#d-tipo', 'refeicao');
  assert.strictEqual(await p.locator('#t-despesas tbody tr').count(), 1);
  await p.selectOption('#d-tipo', '');
  // acerto do mês: Ana com a refeição aprovada (a reembolsar) e Bruno com a hospedagem recusada
  await esperarNaLinha(p, '#t-acerto', 'Ana Estrada', 'R$ 30,00');
  const acertoAna = await textoDaLinha(p, '#t-acerto', 'Ana Estrada');
  assert.match(acertoAna, /1 · R\$ 30,00/, 'uma aprovada');
  const acertoBruno = await textoDaLinha(p, '#t-acerto', 'Bruno Viagem');
  assert.match(acertoBruno, /1 · R\$ 150,00/, 'uma recusada');
  // a conta a pagar está nas Contas, com o link de volta; paga, o acerto mostra o reembolso
  await p.click('nav.abas a[data-aba="contas"]');
  await p.waitForSelector('#t-contas', { state: 'visible' });
  const conta = 'tr[data-conta^="auto:financeiro:despesas:"]';
  await esperarTexto(p, conta, 'Despesa de viagem · Refeição');
  assert.match(await texto(p, conta), /Ana Estrada/);
  assert.strictEqual(await p.getAttribute(`${conta} a.origem`, 'href'), '/financeiro/#despesas');
  await p.click(`${conta} [data-acao="pagar"]`);
  await p.waitForSelector('#f-baixa', { state: 'visible' });
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Paga');
  await esperarTexto(p, conta, 'Paga');
  await p.click(`${conta} a.origem`);
  await p.waitForSelector('#aba-despesas', { state: 'visible' });
  await esperarNaLinha(p, '#t-despesas', 'Almoço em Chapecó', 'Reembolsada');
  await esperarTexto(p, '#t-acerto tfoot', 'R$ 30,00');
  // Excel
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel-despesas"]')]);
  assert.strictEqual(baixado.suggestedFilename(), 'despesas-' + hojeSP().slice(0, 7) + '.xlsx');
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.includes('name="Despesas"') && xlsx.includes('name="Acerto do mês"'), 'abas Despesas e Acerto do mês');
  assert.ok(xlsx.includes('Almoço em Chapecó') && xlsx.includes('Sem nota fiscal'), 'os dados na planilha');
  // no celular a aba cabe sem rolar para o lado
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
});

teste('Financeiro: a despesa que chega pelo celular aparece sozinha na aba Despesas', async () => {
  const { ana } = await preparar();
  const p = await abrir(await logado(), '/financeiro/#despesas');
  await esperarServidor(p);
  await p.waitForSelector('#aba-despesas', { state: 'visible' });
  await despesaPelaAPI(ana, { tipo: 'borracharia', valor: 85, obs: 'Remendo do pneu' });
  await esperarTexto(p, '#t-despesas', 'Remendo do pneu', 15000);
});

teste('sem erros de página', () => {
  assert.deepStrictEqual(errosDePagina, []);
});
