'use strict';
/* Testes de tela do valor por litro no Abastecer do DECONTO (Playwright): litros × valor por litro = total,
   total ÷ litros = valor por litro, o tanque do Estoque pelo preço médio, registro antigo sem o valor por
   litro (lista, correção e planilha). Rodar: node --test painel/testes/abastecer-litro-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: cinquenta e duas portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 52;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-abl-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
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
  assert.deepStrictEqual(errosDePagina, [], 'erros de JavaScript nas páginas');
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function logado() {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/frota/api/dados/${col}/${obj.id}`, obj);
const abastecimento = async (ctx, camId) => (await pedir(ctx, 'GET', '/frota/api/dados')).abastecimentos.filter(a => a.caminhaoId === camId).sort((a, b) => a.criadoEm < b.criadoEm ? -1 : 1);
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const caminhao = (ctx, id, placa) => gravar(ctx, 'caminhoes', { id, placa, tipo: 'Cavalo mecânico 6x2', situacao: 'rodando', kmInicial: 100000 });

teste('Abastecer: valor por litro depois de Litros; litros × valor por litro dá o total e o total dá o valor por litro', async () => {
  const ctx = await logado();
  await caminhao(ctx, 'cam-abl1', 'ABL1A00');
  const p = await abrir(ctx, '/frota/#abastecer');
  // a ordem: Litros, Valor por litro (R$), Valor (R$)
  const rotulos = await p.$$eval('#f-ab .campo label', ls => ls.map(l => l.textContent.trim()));
  const i = rotulos.indexOf('Litros');
  assert.deepStrictEqual(rotulos.slice(i, i + 3), ['Litros', 'Valor por litro (R$)', 'Valor (R$)']);

  await p.selectOption('#ab-cam', 'cam-abl1');
  await p.fill('#ab-litros', '300');
  await p.fill('#ab-preco', '5,499');
  assert.strictEqual(await p.inputValue('#ab-valor'), '1.649,70', 'litros × valor por litro');
  await p.fill('#ab-litros', '200');
  assert.strictEqual(await p.inputValue('#ab-valor'), '1.099,80', 'trocar os litros refaz o total');
  // a pessoa troca o total: o valor por litro é refeito
  await p.fill('#ab-valor', '1.100,00');
  assert.strictEqual(await p.inputValue('#ab-preco'), '5,50');
  await p.fill('#ab-litros', '220');
  assert.strictEqual(await p.inputValue('#ab-valor'), '1.100,00', 'o total escrito fica');
  assert.strictEqual(await p.inputValue('#ab-preco'), '5,00');
  await limparToast(p);
  await p.click('#f-ab button[type="submit"]');
  await esperarToast(p, 'Abastecimento salvo');
  let [a] = await abastecimento(ctx, 'cam-abl1');
  assert.deepStrictEqual([a.litros, a.precoLitro, a.valor], [220, 5, 1100]);
  assert.strictEqual(await p.inputValue('#ab-preco'), '', 'o formulário limpa o valor por litro');

  // só o valor por litro e os litros: o total vem da conta, e fica gravado
  await p.selectOption('#ab-cam', 'cam-abl1');
  await p.fill('#ab-preco', '5,499');
  await p.fill('#ab-litros', '300');
  assert.strictEqual(await p.inputValue('#ab-valor'), '1.649,70');
  await limparToast(p);
  await p.click('#f-ab button[type="submit"]');
  await esperarToast(p, 'Abastecimento salvo');
  a = (await abastecimento(ctx, 'cam-abl1'))[1];
  assert.deepStrictEqual([a.litros, a.precoLitro, a.valor], [300, 5.499, 1649.7]);
  // a lista mostra o valor por litro gravado
  await p.waitForFunction(() => document.querySelector('#t-ab').textContent.includes('5,499'), null, { timeout: 6000 });
  // o título da coluna, logo depois de Litros, diz "Valor por litro" por extenso
  const cabs = await p.$$eval('#t-ab th', ths => ths.map(t => t.textContent.trim()));
  assert.strictEqual(cabs[cabs.indexOf('Litros') + 1], 'Valor por litro');

  // valor por litro que não é número
  await p.selectOption('#ab-cam', 'cam-abl1');
  await p.fill('#ab-litros', '10');
  await p.fill('#ab-preco', 'abc');
  await p.fill('#ab-valor', '50,00');
  await p.fill('#ab-preco', 'abc');
  await p.click('#f-ab button[type="submit"]');
  assert.strictEqual(await p.getAttribute('#ab-preco', 'aria-invalid'), 'true');
  assert.strictEqual((await abastecimento(ctx, 'cam-abl1')).length, 2);
});

teste('Abastecer no tanque do Estoque: o valor por litro vem do preço médio', async () => {
  const ctx = await logado();
  await caminhao(ctx, 'cam-abl2', 'ABL2A00');
  const tq = 'mat-abl-tq';
  await pedir(ctx, 'PUT', '/estoque/api/dados/materiais/' + tq, { nome: 'Tanque pátio', categoria: 'Combustível', unidade: 'L', capacidade: 5000, minimo: 1000, combustivel: 'Diesel S10', ativo: true, criadoEm: new Date().toISOString() });
  await pedir(ctx, 'PUT', '/estoque/api/dados/movimentos/mv-abl-1', { tipo: 'entrada', materialId: tq, data: '2026-11-01', qtd: 3000, valorUnit: 5.5, criadoEm: new Date().toISOString() });
  const p = await abrir(ctx, '/frota/#abastecer');
  await p.waitForFunction(x => !!document.querySelector(`#ab-onde option[value="${x}"]`), tq, { timeout: 6000 });
  await p.selectOption('#ab-cam', 'cam-abl2');
  await p.selectOption('#ab-onde', tq);
  assert.strictEqual(await p.inputValue('#ab-preco'), '5,50');
  await p.fill('#ab-litros', '300');
  assert.strictEqual(await p.inputValue('#ab-valor'), '1.650,00');
  await limparToast(p);
  await p.click('#f-ab button[type="submit"]');
  await esperarToast(p, 'Abastecimento salvo');
  const [a] = await abastecimento(ctx, 'cam-abl2');
  assert.deepStrictEqual([a.tanqueId, a.litros, a.precoLitro, a.valor], [tq, 300, 5.5, 1650]);
  // o valor por litro escrito à mão fica, e o total vem dele
  await p.selectOption('#ab-onde', tq);
  await p.fill('#ab-preco', '6,00');
  await p.fill('#ab-litros', '100');
  assert.strictEqual(await p.inputValue('#ab-preco'), '6,00');
  assert.strictEqual(await p.inputValue('#ab-valor'), '600,00');
});

teste('Abastecimento antigo, sem o valor por litro: lista, correção e planilha continuam certos', async () => {
  const ctx = await logado();
  await caminhao(ctx, 'cam-abl3', 'ABL3A00');
  await gravar(ctx, 'abastecimentos', { id: 'ab-abl-velho', data: '2026-11-10', caminhaoId: 'cam-abl3', litros: 100, valor: 550, combustivel: 'Diesel S10', tanqueCheio: true, posto: 'Posto Exemplo', criadoEm: '2026-11-10T10:00:00.000Z' });
  const p = await abrir(ctx, '/frota/#abastecer');
  await p.selectOption('#fa-mes', 'todos');
  await p.selectOption('#fa-cam', 'cam-abl3');
  await p.waitForFunction(() => document.querySelector('#t-ab').textContent.includes('Posto Exemplo'), null, { timeout: 6000 });
  assert.match(await p.$eval('#t-ab', t => t.textContent), /5,50/);
  // planilha: a coluna R$ por litro
  const [baixa] = await Promise.all([p.waitForEvent('download'), p.click('[data-csv="abastecimentos"]')]);
  const csv = fs.readFileSync(await baixa.path(), 'utf8').split(/\r?\n/);
  const cab = csv[0].replace(/^﻿/, '').split(';'), lin = csv[1].split(';');
  assert.strictEqual(lin[cab.indexOf('R$ por litro')], '5,500');
  // corrigir: o valor por litro aparece pelo total; trocar os litros mantém o total
  await p.evaluate(() => editar('abastecimentos', 'ab-abl-velho'));
  assert.strictEqual(await p.inputValue('#ab-preco'), '5,50');
  assert.strictEqual(await p.inputValue('#ab-valor'), '550');
  await p.fill('#ab-litros', '110');
  assert.strictEqual(await p.inputValue('#ab-preco'), '5,00');
  await limparToast(p);
  await p.click('#f-ab button[type="submit"]');
  await esperarToast(p, 'Abastecimento salvo');
  const [a] = await abastecimento(ctx, 'cam-abl3');
  assert.deepStrictEqual([a.litros, a.precoLitro, a.valor], [110, 5, 550]);
});
