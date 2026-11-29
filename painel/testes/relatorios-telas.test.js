'use strict';
/* Testes de tela dos Relatórios por empresa e do campo Empresa do DECONTO (Playwright).
   Rodar: node --test painel/testes/relatorios-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade.
   Empresas, placas e números são inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = Number(process.env.PORTA_TESTE) || 3394;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-relatorios-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));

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
  assert.deepStrictEqual(errosDePagina, [], 'nenhum erro de JavaScript nas páginas');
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
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) { const p = await ctx.newPage(); await p.goto(BASE + rota); return p; }
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const dados = async (ctx, sis) => (await ctx.request.get(`${BASE}/${sis}/api/dados`)).json();
async function lote(ctx, sis, ops) {
  const r = await ctx.request.post(`${BASE}/${sis}/api/lote`, { data: { ops: ops.map(([col, obj]) => ({ tipo: 'set', col, obj })) } });
  assert.strictEqual(r.status(), 200, 'lote em ' + sis);
}
const CRIADO = '2026-11-01T10:00:00.000Z';

// ---------- DECONTO: campo Empresa ----------
teste('DECONTO: o campo Empresa grava e sugere as empresas já usadas', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/frota/#frota');
  await esperarServidor(p);
  await p.click('#v-frota [data-acao="abrir-form"][data-form="f-cam"]');
  await p.fill('#cam-placa', 'EMP1A11');
  await p.fill('#cam-empresa', 'Épsilon Cargas');
  await p.click('#f-cam button[type="submit"]');
  await esperarToast(p, 'EMP1A11');
  await p.click('#v-frota [data-acao="abrir-form"][data-form="f-semi"]');
  await p.fill('#semi-placa', 'EMP2B22');
  await p.fill('#semi-empresa', 'Zeta Peças');
  await p.click('#f-semi button[type="submit"]');
  await esperarToast(p, 'EMP2B22');

  const f = await dados(ctx, 'frota');
  assert.strictEqual(f.caminhoes.find(c => c.placa === 'EMP1A11').empresa, 'Épsilon Cargas');
  assert.strictEqual(f.semirreboques.find(s => s.placa === 'EMP2B22').empresa, 'Zeta Peças');
  assert.strictEqual(await p.getAttribute('#cam-empresa', 'list'), 'lista-empresas');
  assert.strictEqual(await p.getAttribute('#semi-empresa', 'list'), 'lista-empresas');
  await p.waitForFunction(() => document.querySelectorAll('#lista-empresas option').length >= 2, null, { timeout: 5000 });
  const lista = await p.$$eval('#lista-empresas option', os => os.map(o => o.value));
  assert.ok(lista.includes('Épsilon Cargas') && lista.includes('Zeta Peças'), 'as empresas já usadas: ' + lista);
  await p.waitForFunction(() => { const tr = [...document.querySelectorAll('#t-cam tr')].find(x => x.textContent.includes('EMP1A11')); return !!tr && tr.textContent.includes('Épsilon Cargas'); }, null, { timeout: 5000 });
  await p.waitForFunction(() => { const tr = [...document.querySelectorAll('#t-semi tr')].find(x => x.textContent.includes('EMP2B22')); return !!tr && tr.textContent.includes('Zeta Peças'); }, null, { timeout: 5000 });
});

teste('DECONTO: "Preencher empresa pelos proprietários" usa a observação e não apaga o que já foi escrito', async () => {
  const ctx = await logado();
  await lote(ctx, 'frota', [
    ['caminhoes', { id: 'cam-prop1', placa: 'PRP1A11', tipo: 'Truck', situacao: 'rodando', empresa: '', obs: 'Proprietário: Gama Locações · Renavam 1', criadoEm: CRIADO }],
    ['caminhoes', { id: 'cam-prop2', placa: 'PRP2A22', tipo: 'Truck', situacao: 'rodando', empresa: 'Já Escrita', obs: 'Proprietário: Delta', criadoEm: CRIADO }],
    ['caminhoes', { id: 'cam-prop3', placa: 'PRP3A33', tipo: 'Truck', situacao: 'rodando', criadoEm: CRIADO }],
    ['semirreboques', { id: 'semi-prop1', placa: 'PRP4B44', tipo: 'Graneleiro', situacao: 'rodando', empresa: '', obs: 'Proprietário: Gama Locações - CNPJ 0', criadoEm: CRIADO }],
  ]);
  const p = await abrir(ctx, '/frota/#frota');
  await esperarServidor(p);
  await p.click('#t-cam [data-acao="editar"][data-alvo="caminhoes:cam-prop1"]');
  assert.strictEqual(await p.getAttribute('#cam-empresa', 'placeholder'), 'Sugestão: Gama Locações');
  await p.fill('#cam-obs', 'Proprietário: Outra Empresa');
  assert.strictEqual(await p.getAttribute('#cam-empresa', 'placeholder'), 'Sugestão: Outra Empresa', 'a sugestão acompanha a observação');
  await p.click('#f-cam [data-acao="fechar-form"]');

  await p.click('[data-acao="preencher-empresas"]');
  await esperarToast(p, '2 veículos');
  const f = await dados(ctx, 'frota');
  const emp = id => (f.caminhoes.find(x => x.id === id) || f.semirreboques.find(x => x.id === id)).empresa || '';
  assert.deepStrictEqual(['cam-prop1', 'cam-prop2', 'cam-prop3', 'semi-prop1'].map(emp), ['Gama Locações', 'Já Escrita', '', 'Gama Locações']);
  assert.strictEqual(f.caminhoes.find(x => x.id === 'cam-prop1').obs, 'Proprietário: Gama Locações · Renavam 1', 'a observação fica como estava');

  await p.click('[data-acao="preencher-empresas"]');
  await esperarToast(p, 'Nenhum veículo');
});
