'use strict';
/* Testes de tela da manutenção no Painel da frota (DECONTO): período e categoria do Painel, filtro de caminhão,
   indicadores, gráficos com a tabela dos números, Excel e PDF do Painel, link na aba Manutenção (Playwright).
   Rodar: node --test painel/testes/manutencao-graficos.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Dados inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 93;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manutencao-graficos-'));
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
async function abrir(ctx, aba = 'painel') {
  const p = await ctx.newPage();
  await p.goto(BASE + '/frota/#' + aba);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  if (aba === 'painel') await p.waitForSelector('#gr-m-mes svg', { timeout: 15000 });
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

/* frota inventada:
   TST1A11 (Transporte, com o semirreboque SMI1A11 engatado): hodômetro 100.000 → 101.000 (manutenção) → 102.000 = 2.000 km no mês
   TST2B22 (Rede): 50.000 → 50.500 (manutenção) → 51.000 = 1.000 km no mês
   TST3C33 (Rede): só uma manutenção uns 100 dias atrás
   Este mês: TST1A11 Freios R$ 1.000 (Oficina Alfa) e Elétrica R$ 500 (Oficina Beta); TST2B22 Freios R$ 300 (Oficina Alfa);
     SMI1A11 Pneus R$ 800 (sem oficina). Mês passado: TST2B22 Motor R$ 2.000. Uns 100 dias atrás: TST3C33 Motor R$ 700. */
let nAb = 0;
const ab = (camId, n, km, litros) => ({ id: 'ab-mg-' + (++nAb), data: dia(n), caminhaoId: camId, motoristaId: '', km, combustivel: 'Diesel S10', litros, valor: litros * 6, posto: 'Posto Teste', tanqueCheio: true });
const man = (id, n, veiculoTipo, veiculoId, tipo, oficina, km, valor, servico) => ({ id, data: dia(n), veiculoTipo, veiculoId, tipo, descricao: 'Serviço teste', oficina, km, servico, pecas: [], valor });
async function gravarFrota() {
  const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: SENHA }) });
  assert.strictEqual(r.status, 200);
  const cookie = (r.headers.getSetCookie ? r.headers.getSetCookie() : [r.headers.get('set-cookie')]).map(c => c.split(';')[0]).join('; ');
  const cam = (id, placa, categoria, extra) => Object.assign({ id, placa, tipo: 'Truck', categoria, situacao: 'rodando', criadoEm: '2026-01-01T10:00:00.000Z' }, extra);
  await gravar(cookie, 'semirreboques', { id: 's-1', placa: 'SMI1A11', tipo: 'Graneleiro', situacao: 'rodando' });
  await gravar(cookie, 'caminhoes', cam('cam-a', 'TST1A11', 'Transporte', { semirreboqueId: 's-1' }));
  await gravar(cookie, 'caminhoes', cam('cam-b', 'TST2B22', 'Rede'));
  await gravar(cookie, 'caminhoes', cam('cam-c', 'TST3C33', 'Rede'));
  for (const a of [ab('cam-a', -5, 100000, 300), ab('cam-a', 6, 102000, 600), ab('cam-b', -3, 50000, 300), ab('cam-b', 6, 51000, 300)]) await gravar(cookie, 'abastecimentos', a);
  for (const m of [
    man('man-mg-1', 2, 'caminhao', 'cam-a', 'Freios', 'Oficina Alfa', 101000, 1000, 400),
    man('man-mg-2', 4, 'caminhao', 'cam-a', 'Elétrica', 'Oficina Beta', null, 500, 500),
    man('man-mg-3', 3, 'caminhao', 'cam-b', 'Freios', 'Oficina Alfa', 50500, 300, 300),
    man('man-mg-4', 5, 'semirreboque', 's-1', 'Pneus', '', null, 800, 0),
    man('man-mg-5', -10, 'caminhao', 'cam-b', 'Motor', 'Oficina Gama', null, 2000, 2000),
    man('man-mg-6', -100, 'caminhao', 'cam-c', 'Motor', 'Oficina Gama', null, 700, 700),
  ]) await gravar(cookie, 'manutencoes', m);
}
const kpi = async (p, k) => texto(p, `#mi-kpis [data-k="${k}"] .kpi-val`);
const kpiSub = async (p, k) => texto(p, `#mi-kpis [data-k="${k}"] .kpi-sub`);
const nCols = (p, sel) => p.locator(sel + ' svg .col').count();
// espera o gasto com manutenção mostrar o valor (o valor vai como argumento: a função roda na página)
const gastoTem = (p, v) => p.waitForFunction(x => document.querySelector('#mi-kpis [data-k="gasto"] .kpi-val').textContent.includes(x), v);
async function escolher(p, sel, valor, gasto) {
  await p.selectOption(sel, valor);
  await gastoTem(p, gasto);
}

teste('indicadores da manutenção no período do Painel: gasto, serviços, ticket médio, custo por km, caminhão que mais gastou e semirreboques', async () => {
  const ctx = await logado();
  const p = await abrir(ctx);
  assert.strictEqual(await kpi(p, 'gasto'), 'R$ 2.600,00', 'Este mês');
  assert.match(await kpiSub(p, 'gasto'), /Peças R\$ 1\.400,00 · mão de obra R\$ 1\.200,00/);
  assert.strictEqual(await kpi(p, 'nserv'), '4');
  assert.strictEqual(await kpi(p, 'ticket'), 'R$ 650,00');
  assert.strictEqual(await kpi(p, 'custokm'), 'R$ 0,87', '2.600 ÷ 3.000 km (hodômetro)');
  assert.match(await kpiSub(p, 'custokm'), /3\.000 km/);
  assert.strictEqual(await kpi(p, 'top'), 'TST1A11');
  assert.match(await kpiSub(p, 'top'), /R\$ 1\.500,00 · 2 serviços/);
  assert.strictEqual(await kpi(p, 'semis'), 'R$ 800,00');
  assert.match(await texto(p, '#mi-hint'), /Toda a frota/);
  // o período do Painel
  await p.click('[data-periodo="mesant"]');
  await gastoTem(p, '2.000,00');
  assert.strictEqual(await kpi(p, 'nserv'), '1');
  assert.strictEqual(await p.locator('#mi-kpis [data-k="semis"]').count(), 0, 'sem semirreboque no mês passado');
  await p.click('[data-periodo="datas"]');
  await p.fill('#p-ini', dia(-120));
  await p.fill('#p-fim', dia(27));
  await gastoTem(p, '5.300,00');
  assert.strictEqual(await kpi(p, 'nserv'), '6');
});

teste('filtro de caminhão do bloco e categoria no alto da tela', async () => {
  const ctx = await logado();
  const p = await abrir(ctx);
  await escolher(p, '#mi-veic', 'caminhao:cam-b', '300,00');
  assert.strictEqual(await kpi(p, 'nserv'), '1');
  assert.strictEqual(await kpi(p, 'custokm'), 'R$ 0,30', '300 ÷ 1.000 km');
  assert.strictEqual(await p.locator('#mi-kpis [data-k="semis"]').count(), 0);
  assert.strictEqual(await nCols(p, '#gr-m-veic'), 1);
  assert.strictEqual(await nCols(p, '#gr-m-custo'), 1, 'só o TST2B22, com a linha da frota');
  assert.strictEqual(await p.locator('#gr-m-custo svg .ref.meta').count(), 1);
  assert.match(await texto(p, '#t-gr-m-mes tbody tr:last-child'), /R\$ 300,00/);
  assert.strictEqual(await nCols(p, '#gr-p-gasto'), 2, 'os gráficos gerais não mudam com o filtro da manutenção');
  await escolher(p, '#mi-veic', 'semirreboque:s-1', '800,00');
  assert.strictEqual(await kpi(p, 'custokm'), '—', 'semirreboque não tem km');
  await escolher(p, '#mi-veic', '', '2.600,00');
  // categoria: Transporte = TST1A11 e o semirreboque engatado nele
  await escolher(p, '#cat-global', 'Transporte', '2.300,00');
  assert.strictEqual(await nCols(p, '#gr-m-veic'), 2);
  await p.selectOption('#cat-global', '');
});

teste('gráficos: 12 meses, por caminhão (com semirreboque), por serviço, por oficina e custo por km, cada um com a tabela', async () => {
  const ctx = await logado();
  const p = await abrir(ctx);
  assert.strictEqual(await nCols(p, '#gr-m-mes'), 12, '12 meses');
  assert.strictEqual(await nCols(p, '#gr-m-veic'), 3, 'TST1A11, TST2B22 e SMI1A11');
  assert.strictEqual(await nCols(p, '#gr-m-tipo'), 3, 'Freios, Elétrica e Pneus');
  assert.strictEqual(await nCols(p, '#gr-m-ofic'), 3, 'Oficina Alfa, Oficina Beta e sem oficina');
  assert.strictEqual(await nCols(p, '#gr-m-custo'), 2, 'TST1A11 e TST2B22');
  assert.strictEqual(await p.locator('#gr-m-custo svg .ref.meta').count(), 1, 'linha da média da frota');
  assert.match(await texto(p, '#gr-m-veic svg'), /Semi SMI1A11/, 'semirreboque com rótulo');
  for (const id of ['#gr-m-mes', '#gr-m-veic', '#gr-m-tipo', '#gr-m-ofic', '#gr-m-custo']) {
    assert.strictEqual(await p.locator(id + ' svg[role="img"]').count(), 1, id + ' com role img');
    assert.ok(await p.locator(id).locator('xpath=ancestor::figure').locator('details.tabela-dados table tbody tr').count() > 0, id + ' com a tabela dos números');
  }
  assert.match(await texto(p, '#t-gr-m-mes tbody tr:last-child'), /4 R\$ 2\.600,00/, 'este mês: 4 serviços');
  assert.match(await texto(p, '#t-gr-m-mes tbody tr:nth-last-child(2)'), /1 R\$ 2\.000,00/, 'mês passado');
  assert.match(await texto(p, '#t-gr-m-veic tbody tr:first-child'), /TST1A11 2 R\$ 1\.500,00/, 'ordem do maior para o menor');
  assert.match(await texto(p, '#t-gr-m-ofic'), /Sem oficina 1 R\$ 800,00/);
  assert.match(await texto(p, '#t-gr-m-custo'), /TST1A11 R\$ 0,75\/km R\$ 1\.500,00 2\.000 km/);
});

// "gráficos sempre na parte de cima": a ordem dos blocos na tela (a impressão segue a mesma)
const ordem = (p, sels) => p.evaluate(s => s.map(x => document.querySelector(x)).every((el, i, l) => !i || (l[i - 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)), sels);
teste('no Painel os gráficos vêm logo depois dos indicadores e de "Precisa de atenção", antes das tabelas', async () => {
  const ctx = await logado();
  const p = await abrir(ctx);
  assert.ok(await ordem(p, ['#kpis', '#bloco-alertas', '#bloco-graficos', '#bloco-manut-p', '#bloco-cat-p', '#t-painel', '#t-motoristas-p', '#t-semis-p']), 'gráficos gerais e da manutenção antes das tabelas');
});

teste('Baixar relatório (Excel) do Painel traz a aba Manutenção', async () => {
  const ctx = await logado();
  const p = await abrir(ctx);
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="painel-excel"]')]);
  assert.match(dl.suggestedFilename(), /^painel-frota-\d{4}-\d{2}-\d{2}-a-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = fs.readFileSync(await dl.path()).toString('utf8');
  assert.ok(xlsx.startsWith('PK'), 'arquivo zip');
  for (const aba of ['Painel', 'Por mês', 'Por motorista', 'Manutenção']) assert.ok(xlsx.includes(`<sheet name="${aba}"`), 'aba ' + aba);
  assert.match(xlsx, />Gasto com manutenção</);
  assert.match(xlsx, /<v>2600<\/v>/, 'gasto do período');
  assert.match(xlsx, />SMI1A11</);
  assert.match(xlsx, />Oficina Alfa</);
  assert.match(xlsx, />Manutenções do período</);
});

teste('Baixar PDF do Painel leva os indicadores e os gráficos da manutenção', async () => {
  const ctx = await logado();
  const p = await abrir(ctx);
  await p.evaluate(() => { window.__impressoes = 0; window.print = () => { window.__impressoes++; }; });
  await p.click('[data-acao="painel-pdf"]');
  await p.waitForFunction(() => window.__impressoes === 1);
  await p.emulateMedia({ media: 'print' });
  for (const sel of ['#bloco-manut-p', '#mi-kpis', '#mi-hint', '#gr-m-mes svg', '#gr-m-custo svg']) assert.ok(await p.isVisible(sel), sel + ' aparece na impressão');
  for (const sel of ['#mi-veic', '#bloco-manut-p details.tabela-dados']) assert.ok(!(await p.isVisible(sel)), sel + ' some na impressão');
  await p.setViewportSize({ width: 718, height: 1000 }); // largura útil da folha A4
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 718, 'cabe na largura da folha');
  const pdf = await p.pdf({ format: 'A4', printBackground: true });
  assert.strictEqual(pdf.slice(0, 5).toString(), '%PDF-');
  assert.ok(pdf.length > 20000, 'PDF com conteúdo: ' + pdf.length);
  await p.emulateMedia({ media: 'screen' });
});

teste('celular 390px: sem rolagem para o lado, gráficos da manutenção um embaixo do outro', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx);
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390, 'sem rolagem para o lado');
  const xs = await p.$$eval('#bloco-manut-p figure.graf', fs => fs.map(f => Math.round(f.getBoundingClientRect().left)));
  assert.ok(xs.length === 5 && new Set(xs).size === 1, 'um embaixo do outro: ' + xs);
});

teste('aba Manutenção: lançar continua funcionando, entra nos gráficos do Painel, e o link leva até eles', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, 'manutencao');
  assert.strictEqual(await p.locator('#v-manutencao svg').count(), 0, 'sem gráficos na aba Manutenção');
  await p.fill('#man-data', iso(new Date()));
  await p.selectOption('#man-veic', 'caminhao:cam-c');
  await p.selectOption('#man-tipo', 'Suspensão');
  await p.fill('#man-valor', '250');
  await p.fill('#man-oficina', 'Oficina Delta');
  await p.click('#f-man button[type="submit"]');
  await p.waitForFunction(() => /Suspensão/.test(document.querySelector('#t-man').textContent));
  await p.click('#v-manutencao [data-acao="ver-graf-manut"]');
  await p.waitForFunction(() => location.hash === '#painel' && !!document.querySelector('#gr-m-mes svg'));
  await p.waitForFunction(() => Math.abs(document.querySelector('#bloco-manut-p').getBoundingClientRect().top) < 40, null, { timeout: 5000 });
  assert.strictEqual(await kpi(p, 'nserv'), '5');
  assert.strictEqual(await kpi(p, 'gasto'), 'R$ 2.850,00');
  assert.match(await texto(p, '#t-gr-m-ofic'), /Oficina Delta 1 R\$ 250,00/);
});
