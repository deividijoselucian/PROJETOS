'use strict';
/* Testes de tela dos indicadores e gráficos do Estoque (Playwright).
   Rodar: node --test painel/testes/estoque-graficos.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Dados inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 66;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-estoque-graficos-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));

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
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const semEspaco = s => s.replace(/\s+/g, ' ').trim();
const texto = async (p, sel) => semEspaco(await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel));
const kpi = (p, rot) => p.evaluate(r => { const k = [...document.querySelectorAll('#kpis .kpi')].find(x => x.querySelector('.kpi-rot').textContent === r); return k ? k.textContent.replace(/\s+/g, ' ').trim() : null; }, rot);
const colunas = (p, sel) => p.locator(`${sel} svg[role="img"] g.col`).count();
const linhas = (p, sel) => p.$$eval(sel + ' tbody tr', trs => trs.map(t => [...t.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()).join(' | ')));
const ultimaLinha = async (p, sel) => (await linhas(p, sel)).pop();
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });

// datas a partir de hoje (o mesmo relógio da página)
const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const agora = new Date();
const HOJE = iso(agora);
const MES_PASSADO = iso(new Date(agora.getFullYear(), agora.getMonth() - 1, 1));
const CINCO_MESES = iso(new Date(agora.getFullYear(), agora.getMonth() - 5, 10));
const d30 = new Date(agora); d30.setDate(d30.getDate() - 29);
const CONSUMO30 = 300 + (MES_PASSADO >= iso(d30) ? 1000 : 0);

let n = 0;
async function montarEstoque(ctx) {
  const criado = () => new Date(Date.UTC(2026, 0, 1, 0, 0, ++n)).toISOString(); // ordem certa no mesmo dia
  const mat = (id, dados) => pedir(ctx, 'PUT', '/estoque/api/dados/materiais/' + id, Object.assign({ unidade: 'un', minimo: null, ativo: true, criadoEm: criado() }, dados));
  const mov = (dados) => pedir(ctx, 'PUT', '/estoque/api/dados/movimentos/mv-' + (++n), Object.assign({ criadoEm: criado() }, dados));
  await mat('mat-filtro', { nome: 'Filtro de ar', categoria: 'Filtros', minimo: 5 });
  await mat('mat-oleo', { nome: 'Óleo motor', categoria: 'Óleos', unidade: 'L', minimo: 20 });
  await mat('mat-luva', { nome: 'Luva de raspa', categoria: 'EPI' });
  await mat('mat-tq', { nome: 'Tanque pátio', categoria: 'Combustível', unidade: 'L', minimo: 1000, capacidade: 5000, combustivel: 'Diesel S10' });
  await mov({ tipo: 'medicao', materialId: 'mat-tq', data: CINCO_MESES, valor: 500, hora: '08:00' });
  await mov({ tipo: 'entrada', materialId: 'mat-oleo', data: MES_PASSADO, qtd: 40, valorUnit: 20 });
  await mov({ tipo: 'saida', materialId: 'mat-oleo', data: MES_PASSADO, qtd: 25 });
  await mov({ tipo: 'entrada', materialId: 'mat-tq', data: MES_PASSADO, qtd: 3000, valorUnit: 6 });
  await mov({ tipo: 'entrada', materialId: 'mat-filtro', data: HOJE, qtd: 10, valorUnit: 30 });
  await mov({ tipo: 'saida', materialId: 'mat-filtro', data: HOJE, qtd: 7 });
  await mov({ tipo: 'entrada', materialId: 'mat-luva', data: HOJE, qtd: 4, valorUnit: 12.5 });
  await mov({ tipo: 'entrada', materialId: 'mat-tq', data: HOJE, qtd: 2000, valorUnit: 6 });
  // o diesel abastecido no DECONTO sai do tanque
  await pedir(ctx, 'PUT', '/frota/api/dados/caminhoes/cam-g', { placa: 'GRA1F00', situacao: 'ativo' });
  await pedir(ctx, 'PUT', '/frota/api/dados/abastecimentos/ab-g1', { data: MES_PASSADO, caminhaoId: 'cam-g', litros: 1000, tanqueId: 'mat-tq', combustivel: 'Diesel S10', criadoEm: criado() });
  await pedir(ctx, 'PUT', '/frota/api/dados/abastecimentos/ab-g2', { data: HOJE, caminhaoId: 'cam-g', litros: 300, tanqueId: 'mat-tq', combustivel: 'Diesel S10', criadoEm: criado() });
}

let pronto = null;
async function abrirEstoque(opc) {
  const ctx = await logado(opc);
  if (!pronto) pronto = montarEstoque(ctx);
  await pronto;
  const p = await ctx.newPage();
  await p.goto(BASE + '/estoque/');
  await esperarServidor(p);
  await p.waitForSelector('#kpis .kpi');
  return p;
}

teste('Indicadores: os números de este mês, mês passado e 12 meses saem das compras, saídas e do diesel abastecido', async () => {
  const p = await abrirEstoque();
  assert.strictEqual(await p.inputValue('#ind-periodo'), 'mes', 'começa em Este mês');
  // 3 L de filtro a R$ 30 + 15 L de óleo a R$ 20 + 4 luvas a R$ 12,50 + 4.200 L a R$ 6
  assert.match(await kpi(p, 'Valor em estoque'), /R\$ 25\.640,00/);
  assert.match(await kpi(p, 'No mínimo ou abaixo'), /2 de 3 materiais com mínimo/);
  assert.match(await kpi(p, 'Entradas no período'), /R\$ 12\.350,00.*3 compras/);
  assert.match(await kpi(p, 'Saídas no período'), /R\$ 2\.010,00.*2 saídas/);
  assert.match(await kpi(p, 'Diesel no tanque agora'), /4\.200 L.*de 5\.000 L/);
  const dias = Math.floor(4200 / (CONSUMO30 / 30));
  assert.match(await kpi(p, 'Dias que ainda dá'), new RegExp('^Dias que ainda dá ' + dias.toLocaleString('pt-BR').replace('.', '\\.') + ' '));

  await p.selectOption('#ind-periodo', 'passado');
  assert.match(await kpi(p, 'Entradas no período'), /R\$ 18\.800,00.*2 compras/);
  assert.match(await kpi(p, 'Saídas no período'), /R\$ 6\.500,00.*2 saídas/);
  assert.match(await texto(p, '#ind-periodo-txt'), /^Mês passado: 01\//);

  await p.selectOption('#ind-periodo', '12m');
  assert.match(await kpi(p, 'Entradas no período'), /R\$ 31\.150,00.*5 compras/);
  assert.match(await kpi(p, 'Saídas no período'), /R\$ 8\.510,00.*4 saídas/);
  assert.match(await kpi(p, 'Valor em estoque'), /R\$ 25\.640,00/, 'o valor em estoque não depende do período');
});

teste('Gráficos: entradas e saídas, diesel por mês, nível do tanque, o que mais saiu e saldo × mínimo, com tabela embaixo', async () => {
  const p = await abrirEstoque();
  for (const sel of ['#gr-mes', '#gr-diesel', '#gr-nivel']) assert.strictEqual(await colunas(p, sel), 12, sel + ': 12 meses');
  assert.ok(await p.locator('#gr-mes svg title, #gr-mes svg[aria-label]').count() >= 1, 'o gráfico tem nome para leitor de tela');
  assert.match(await ultimaLinha(p, '#tb-mes'), / \| R\$ 12\.350,00 \| R\$ 2\.010,00$/);
  assert.match(await ultimaLinha(p, '#tb-diesel'), / \| 2\.000 L \| 300 L$/);
  assert.match(await ultimaLinha(p, '#tb-nivel'), / \| 4\.200 L$/);
  const nivel = await p.$$eval('#tb-nivel tbody tr', trs => trs.map(t => t.lastElementChild.textContent.replace(/\s+/g, ' ')));
  assert.deepStrictEqual(nivel.slice(-6), ['500 L', '500 L', '500 L', '500 L', '2.500 L', '4.200 L'], 'nível no fim de cada mês');
  // o que mais saiu no período (sem o tanque, que tem o gráfico dele)
  assert.strictEqual(await colunas(p, '#gr-top'), 1);
  assert.deepStrictEqual(await linhas(p, '#tb-top'), ['Filtro de ar | 7 un | R$ 210,00']);
  await p.selectOption('#ind-periodo', '12m');
  assert.strictEqual(await colunas(p, '#gr-top'), 2);
  assert.deepStrictEqual(await p.$$eval('#tb-top tbody tr td:first-child', tds => tds.map(t => t.textContent)), ['Óleo motor', 'Filtro de ar']);
  // saldo × mínimo: só quem tem mínimo
  assert.strictEqual(await colunas(p, '#gr-min'), 3);
  assert.deepStrictEqual(await linhas(p, '#tb-min'), ['Filtro de ar | 3 un | 5 un | Baixo', 'Óleo motor | 15 L | 20 L | Baixo', 'Tanque pátio | 4.200 L | 1.000 L | Ok'], 'do mais perto do mínimo para o mais longe');
  // um material só: o gráfico de entradas e saídas passa para a quantidade
  await p.selectOption('#ind-mat', 'mat-filtro');
  assert.match(await ultimaLinha(p, '#tb-mes'), / \| 10 un \| 7 un$/);
  assert.strictEqual(await colunas(p, '#gr-mes'), 12);
  // a tabela fica fechada até pedir
  assert.strictEqual(await p.isVisible('#tb-mes'), false);
  await p.click('#g-mes summary');
  assert.strictEqual(await p.isVisible('#tb-mes'), true);
});

teste('Baixar relatório (Excel): abas Indicadores e Por mês', async () => {
  const p = await abrirEstoque();
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="ind-excel"]')]);
  assert.match(baixado.suggestedFilename(), /^estoque-indicadores-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.includes('name="Indicadores"') && xlsx.includes('name="Por mês"'), 'abas Indicadores e Por mês');
  assert.ok(xlsx.includes('Este mês') && xlsx.includes('Valor em estoque') && xlsx.includes('Filtro de ar') && xlsx.includes('Diesel comprado'), 'os dados estão na planilha');
});

teste('Baixar PDF: imprime os indicadores, os gráficos e o saldo, sem formulários nem botões', async () => {
  const p = await abrirEstoque();
  await p.evaluate(() => { window.print = () => { window.__imprimiu = document.documentElement.getAttribute('data-theme'); }; });
  await p.click('[data-acao="ind-pdf"]');
  assert.strictEqual(await p.evaluate(() => window.__imprimiu), 'light', 'imprime no tema claro');
  await p.emulateMedia({ media: 'print' });
  for (const sel of ['#bloco-ind', '#kpis', '#gr-mes svg', '#gr-nivel svg', '#t-saldo']) assert.ok(await p.isVisible(sel), sel + ' sai na impressão');
  for (const sel of ['#f-mov', '.barra', '[data-acao="ind-pdf"]', '[data-acao="novo-mat"]', '#ind-periodo']) assert.ok(!(await p.isVisible(sel)), sel + ' não sai na impressão');
  const pdf = await p.pdf({ format: 'A4' });
  assert.ok(pdf.length > 5000 && pdf.subarray(0, 4).toString() === '%PDF', 'PDF gerado');
  await p.emulateMedia({ media: 'screen' });
});

teste('Os gráficos ficam no topo: Indicadores vem antes de Avisos, Tanques e do formulário', async () => {
  const p = await abrirEstoque();
  const ordem = await p.evaluate(() => [...document.querySelectorAll('#bloco-ind, #bloco-avisos, #bloco-tanques, #f-mov')].map(e => e.id));
  assert.deepStrictEqual(ordem, ['bloco-ind', 'bloco-avisos', 'bloco-tanques', 'f-mov']);
});

teste('No celular: indicadores e gráficos cabem na largura', async () => {
  const p = await abrirEstoque({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true });
  assert.ok(await p.isVisible('#gr-mes svg'));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sem rolagem para o lado');
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
