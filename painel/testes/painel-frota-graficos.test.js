'use strict';
/* Testes de tela do Painel da frota (DECONTO): km pelo hodômetro quando não há km do dia, leitura estranha
   fora das contas e em "Precisa de atenção", indicadores novos, gráficos gerais, Excel e PDF (Playwright).
   Rodar: node --test painel/testes/painel-frota-graficos.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Dados inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 72;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-frota-graficos-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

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
  await gravarFrota();
});
after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.deepStrictEqual(errosDePagina, [], 'erros de JavaScript nas páginas');
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
    assert.deepStrictEqual(errosDePagina, [], 'erros de JavaScript na página');
  });
}
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrirPainel(ctx) {
  const p = await ctx.newPage();
  await p.goto(BASE + '/frota/#painel');
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  await p.waitForSelector('#gr-p-mes svg', { timeout: 15000 });
  return p;
}
// pelo fetch do Node, com o cookie do admin
async function gravar(cookie, col, obj) {
  const r = await fetch(`${BASE}/frota/api/dados/${col}/${obj.id}`, { method: 'PUT', headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(obj) });
  assert.strictEqual(r.status, 200, 'gravar ' + col + ' ' + obj.id);
}
const semEspaco = s => String(s).replace(/\s+/g, ' ');
// texto do elemento; em tabela, uma célula separada da outra por espaço (mesmo dentro de <details> fechado)
const texto = async (p, sel) => semEspaco(await p.evaluate(s => { const el = document.querySelector(s); if (!el) return ''; const c = el.querySelectorAll('th, td'); return c.length ? [...c].map(x => x.textContent).join(' ') : el.textContent; }, sel));
/* datas no fuso do computador (o mesmo da página): o dia 1 deste mês ± n dias */
function iso(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const INI = (() => { const d = new Date(); d.setDate(1); return iso(d); })();
function dia(n) { const [a, m, d] = INI.split('-').map(Number); return iso(new Date(a, m - 1, d + n)); }
const fmtData = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);

/* frota inventada:
   TST1A11 (Transporte): só hodômetro; 100.000 → 101.000 → 102.000 → 4.483.526 (errado) → 103.000 = 3.000 km no mês,
     consumo 3.000 km ÷ 1.400 L (os 200 L do tanque errado contam no tanque seguinte) = 2,14 km/l
   TST2B22 (Rede): 50.000 → 50.800 no abastecimento e 51.000 na manutenção = 1.000 km; consumo 800 ÷ 320 = 2,50
   TST3C33 (Rede, parado): tem km do dia (300 km) e o hodômetro diria 1.400: fica o km do dia; consumo 1.400 ÷ 560 = 2,50
   TST4D44 (na oficina): nada lançado
   TST5E55 (Particular, parado): só no mês passado, 1.000 km com 20 L = 50 km/l: fora do consumo e aviso */
let nAb = 0;
const ab = (camId, n, km, litros, motoristaId) => ({ id: 'ab-pfg-' + (++nAb), data: dia(n), caminhaoId: camId, motoristaId: motoristaId || '', km, combustivel: 'Diesel S10', litros, valor: litros * 6, posto: 'Posto Teste', tanqueCheio: true });
async function gravarFrota() {
  const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: SENHA }) });
  assert.strictEqual(r.status, 200);
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')]).map(c => c.split(';')[0]).join('; ');
  const cam = (id, placa, categoria, situacao, extra) => Object.assign({ id, placa, tipo: 'Truck', categoria, situacao, criadoEm: '2026-01-01T10:00:00.000Z' }, extra);
  for (const m of [['mot-a', 'Motorista Alfa'], ['mot-b', 'Motorista Beta'], ['mot-c', 'Motorista Gama']]) await gravar(cookie, 'motoristas', { id: m[0], nome: m[1], categoria: 'E', situacao: 'ativo' });
  await gravar(cookie, 'semirreboques', { id: 's-1', placa: 'SMI1A11', tipo: 'Graneleiro', situacao: 'rodando' });
  await gravar(cookie, 'semirreboques', { id: 's-2', placa: 'SMI2B22', tipo: 'Sider', situacao: 'rodando' });
  await gravar(cookie, 'caminhoes', cam('cam-a', 'TST1A11', 'Transporte', 'rodando', { motoristaId: 'mot-a', semirreboqueId: 's-1' }));
  await gravar(cookie, 'caminhoes', cam('cam-b', 'TST2B22', 'Rede', 'rodando', { motoristaId: 'mot-b' }));
  await gravar(cookie, 'caminhoes', cam('cam-c', 'TST3C33', 'Rede', 'parado'));
  await gravar(cookie, 'caminhoes', cam('cam-d', 'TST4D44', 'Rede', 'oficina'));
  await gravar(cookie, 'caminhoes', cam('cam-e', 'TST5E55', 'Particular', 'parado'));
  for (const a of [
    ab('cam-a', -5, 100000, 300, 'mot-a'), ab('cam-a', 1, 101000, 400, 'mot-a'), ab('cam-a', 3, 102000, 400, 'mot-a'), ab('cam-a', 4, 4483526, 200, 'mot-a'), ab('cam-a', 6, 103000, 400, 'mot-a'),
    ab('cam-b', -3, 50000, 300, 'mot-b'), ab('cam-b', 2, 50800, 320, 'mot-b'),
    ab('cam-c', -2, 69000, 100, 'mot-c'), ab('cam-c', 3, 70400, 560, 'mot-c'),
    ab('cam-e', -20, 30000, 100), ab('cam-e', -15, 31000, 20),
  ]) await gravar(cookie, 'abastecimentos', a);
  await gravar(cookie, 'manutencoes', { id: 'man-pfg-1', data: dia(5), veiculoTipo: 'caminhao', veiculoId: 'cam-b', tipo: 'Freios', descricao: 'Lonas', oficina: 'Oficina Teste', km: 51000, valor: 1000 });
  await gravar(cookie, 'manutencoes', { id: 'man-pfg-2', data: dia(2), veiculoTipo: 'caminhao', veiculoId: 'cam-a', tipo: 'Elétrica', descricao: 'Lâmpadas', oficina: 'Oficina Teste', km: null, valor: 500 });
  await gravar(cookie, 'dias', { id: 'dia-pfg-1', data: dia(2), caminhaoId: 'cam-c', motoristaId: 'mot-c', semirreboqueId: 's-2', kmInicial: 70000, kmFinal: 70300 });
}
const kpi = async (p, k) => texto(p, `#kpis [data-k="${k}"] .kpi-val`);
const kpiSub = async (p, k) => texto(p, `#kpis [data-k="${k}"] .kpi-sub`);
const linhaCam = (p, id) => texto(p, `#t-painel tr:has([data-cam="${id}"])`);

teste('km pelo hodômetro sem km do dia; o km do dia vale quando existe; leitura estranha fica fora e aparece em "Precisa de atenção"', async () => {
  const ctx = await logado();
  const p = await abrirPainel(ctx);
  assert.strictEqual(await kpi(p, 'km'), '4.300km', 'TST1A11 3.000 + TST2B22 1.000 + TST3C33 300 (km do dia)');
  assert.match(await linhaCam(p, 'cam-a'), /3\.000 km.*2,14 km\/l/, 'sem o tanque do hodômetro errado');
  assert.match(await linhaCam(p, 'cam-b'), /1\.000 km.*2,50 km\/l/, 'o km da manutenção conta');
  assert.match(await linhaCam(p, 'cam-c'), /300 km/, 'o km do dia vale mais que o hodômetro');
  assert.strictEqual(await kpi(p, 'kml'), '2,28km/l', '5.200 km ÷ 2.280 L');
  assert.strictEqual(await kpi(p, 'custo'), 'R$ 3,53', '(13.680 + 1.500) ÷ 4.300');
  const al = await texto(p, '#alertas');
  assert.ok(al.includes(`TST1A11: hodômetro estranho em ${fmtData(dia(4))} (4.483.526 km). Confira o lançamento.`), al);
  assert.strictEqual(await p.locator('#alertas li', { hasText: 'hodômetro estranho' }).locator('a[href="#abastecer"]').count(), 1, 'leva à aba Abastecer');
  assert.ok(al.includes(`TST5E55: consumo de 50,00 km/l no tanque de ${fmtData(dia(-15))} (31.000 km). Confira o lançamento.`), al);
  assert.doesNotMatch(al, /TST2B22|TST3C33/);
  // por categoria, por motorista e semirreboques também usam o km do hodômetro
  assert.match(await texto(p, '#t-cat-p'), /Transporte 1 3\.000 km/);
  assert.match(await texto(p, '#t-cat-p'), /Rede 3 1\.300 km/);
  assert.match(await texto(p, '#t-motoristas-p'), /Motorista Alfa \d+ 3\.000 km .* 2,14 km\/l/);
  assert.match(await texto(p, '#t-motoristas-p'), /Motorista Beta \d+ 1\.000 km/);
  assert.match(await texto(p, '#t-semis-p tr:has([title="Placa SMI1A11"])'), /3\.000 km/);
  assert.match(await texto(p, '#t-semis-p tr:has([title="Placa SMI2B22"])'), /300 km/);
  // o Relatório usa as mesmas contas
  await p.evaluate(() => { location.hash = 'relatorio'; });
  await p.waitForSelector('#relatorio .kpis');
  assert.strictEqual(await texto(p, '#relatorio .kpi.destaque .kpi-val'), '4.300km');
});

teste('indicadores novos: gasto total, preço do litro, abastecimentos, rodando e parados', async () => {
  const ctx = await logado();
  const p = await abrirPainel(ctx);
  assert.strictEqual(await kpi(p, 'gasto'), 'R$ 15.180,00');
  assert.strictEqual(await kpi(p, 'preco'), 'R$ 6,00');
  assert.strictEqual(await kpi(p, 'nabs'), '6');
  assert.strictEqual(await kpi(p, 'rodando'), '2rodando');
  assert.match(await kpiSub(p, 'rodando'), /2 parados · 1 na oficina/);
});

teste('gráficos gerais: 12 meses de gasto, km e diesel; consumo, custo por km e gasto por caminhão; filtro de categoria', async () => {
  const ctx = await logado();
  const p = await abrirPainel(ctx);
  const n = sel => p.locator(sel + ' svg .col').count();
  for (const id of ['#gr-p-mes', '#gr-p-km', '#gr-p-diesel']) assert.strictEqual(await n(id), 12, id + ': 12 meses');
  assert.strictEqual(await n('#gr-p-kml'), 3, 'consumo de 3 caminhões');
  assert.strictEqual(await n('#gr-p-custo'), 3, 'custo por km de 3 caminhões');
  assert.strictEqual(await n('#gr-p-gasto'), 3, 'gasto de 3 caminhões');
  assert.strictEqual(await p.locator('#gr-p-kml svg .ref.meta').count(), 1, 'linha da média da frota');
  for (const id of ['#gr-p-mes', '#gr-p-km', '#gr-p-diesel', '#gr-p-kml', '#gr-p-custo', '#gr-p-gasto']) {
    assert.strictEqual(await p.locator(id + ' svg[role="img"]').count(), 1, id + ' com role img');
    assert.ok(await p.locator(id).locator('xpath=ancestor::figure').locator('details.tabela-dados table tbody tr').count() > 0, id + ' com a tabela dos números');
  }
  assert.match(await texto(p, '#t-grafico tbody tr:last-child'), /4\.300 km/, 'km deste mês na tabela');
  assert.match(await texto(p, '#t-gr-diesel tbody tr:last-child'), /2\.280,0 L/, 'litros deste mês');
  assert.match(await texto(p, '#t-gr-diesel tbody tr:nth-last-child(2)'), /820,0 L/, 'litros do mês passado');
  assert.match(await texto(p, '#t-gr-mes tbody tr:last-child'), /R\$ 13\.680,00 R\$ 1\.500,00 R\$ 15\.180,00/);
  // um caminhão no gráfico de km
  await p.selectOption('#g-cam', 'cam-b');
  await p.waitForFunction(() => /1\.000 km/.test(document.querySelector('#t-grafico tbody tr:last-child').textContent));
  await p.selectOption('#g-cam', '');
  // categoria no alto da tela
  await p.selectOption('#cat-global', 'Transporte');
  await p.waitForFunction(() => document.querySelectorAll('#gr-p-gasto svg .col').length === 1);
  assert.strictEqual(await kpi(p, 'km'), '3.000km');
  assert.match(await texto(p, '#t-grafico tbody tr:last-child'), /3\.000 km/);
  await p.selectOption('#cat-global', '');
});

teste('Baixar relatório (Excel): abas Painel, Por mês e Por motorista; o .csv continua', async () => {
  const ctx = await logado();
  const p = await abrirPainel(ctx);
  assert.strictEqual(await p.locator('[data-csv="painel"]').count(), 1, 'botão do .csv continua');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="painel-excel"]')]);
  const ini = await p.evaluate(() => P.ini), fim = await p.evaluate(() => P.fim);
  assert.strictEqual(dl.suggestedFilename(), `painel-frota-${ini}-a-${fim}.xlsx`);
  const xlsx = fs.readFileSync(await dl.path()).toString('utf8');
  assert.ok(xlsx.startsWith('PK'), 'arquivo zip');
  for (const aba of ['Painel', 'Por mês', 'Por motorista']) assert.ok(xlsx.includes(`<sheet name="${aba}"`), 'aba ' + aba);
  assert.match(xlsx, />Km rodados</);
  assert.match(xlsx, /<v>4300<\/v>/, 'km do período');
  assert.match(xlsx, />TST1A11</);
  assert.match(xlsx, />Motorista Alfa</);
  assert.match(xlsx, />Caminhões no período</);
});

teste('Baixar PDF: imprime só o Painel (sem abas, filtros e botões)', async () => {
  const ctx = await logado();
  const p = await abrirPainel(ctx);
  assert.ok(await p.isVisible('[data-acao="painel-pdf"]'), 'botão Baixar PDF');
  await p.evaluate(() => { window.__impressoes = 0; window.print = () => { window.__impressoes++; }; });
  await p.click('[data-acao="painel-pdf"]');
  await p.waitForFunction(() => window.__impressoes === 1);
  await p.emulateMedia({ media: 'print' });
  for (const sel of ['#painel-conteudo', '#kpis', '#alertas', '#t-painel', '#gr-p-mes svg', '#painel-periodo-txt']) assert.ok(await p.isVisible(sel), sel + ' aparece na impressão');
  for (const sel of ['nav.abas', '#cat-global', '#periodo-box', '[data-acao="painel-excel"]', '[data-acao="painel-pdf"]', '[data-csv="painel"]', '#g-cam', '#t-painel [data-acao="ver-extrato"]']) assert.ok(!(await p.isVisible(sel)), sel + ' some na impressão');
  await p.setViewportSize({ width: 718, height: 1000 }); // largura útil da folha A4
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 718, 'cabe na largura da folha');
  const pdf = await p.pdf({ format: 'A4', printBackground: true });
  assert.strictEqual(pdf.slice(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 20000, 'PDF com conteúdo: ' + pdf.length);
  await p.emulateMedia({ media: 'screen' });
});

teste('celular 390px: gráficos um embaixo do outro, sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrirPainel(ctx);
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390, 'sem rolagem para o lado');
  const xs = await p.$$eval('#bloco-graficos figure.graf', fs => fs.map(f => Math.round(f.getBoundingClientRect().left)));
  assert.ok(xs.length >= 6 && new Set(xs).size === 1, 'um embaixo do outro: ' + xs);
});
