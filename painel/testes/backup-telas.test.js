'use strict';
/* Testes de tela do backup (Playwright). Rodar: node --test painel/testes/backup-telas.test.js
   Sobe o servidor com as páginas de verdade e dois usuários (admin e joao, que não é admin). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const PORTA = Number(process.env.PORTA_TESTE) || 3396;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-backup-telas-'));
const DADOS = path.join(tmp, 'data');
const PUBLICO = path.join(tmp, 'publico');
const CARGA = path.join(tmp, 'carga');
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n% backup da tela\n'), crypto.randomBytes(3000), Buffer.from('\n%%EOF\n')]);
const usuario = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };

fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(CARGA, { recursive: true });
fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', true), usuario('joao', 'senhaJoao1', false)]));
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'rh', 'rh.html'), path.join(PUBLICO, 'rh.html'));
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));

let proc = null, navegador = null;
const abertos = [], errosDePagina = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: CARGA }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
}
function descer() { return new Promise(ok => { if (!proc) return ok(); proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); }); }
before(async () => {
  await subir();
  navegador = await chromium.launch(process.env.PW_CANAL ? { channel: process.env.PW_CANAL } : {});
});
after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  await descer();
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.deepStrictEqual(errosDePagina, [], 'nenhum erro de JavaScript nas páginas');
});
function teste(nome, fn) {
  test(nome, { timeout: 120000 }, async () => { try { await fn(); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); } });
}
async function logado(u = 'admin', senha = 'senhaAdmin1') {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  abertos.push(ctx);
  await ctx.route(x => /^https?:$/.test(x.protocol) && x.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`${p.url()}: ${e.message}`)));
  if (u) assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: u, senha } })).status(), 200, 'login de ' + u);
  return ctx;
}
async function abrir(ctx, rota) { const p = await ctx.newPage(); await p.goto(rota.startsWith('file:') ? rota : BASE + rota); return p; }
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && t.textContent.includes(x); }, trecho, { timeout: 30000 });
const hoje = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
async function baixarPeloBotao(p, seletor) {
  const botao = p.locator(seletor);
  assert.ok(await botao.isVisible(), 'o botão aparece: ' + seletor);
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), botao.click()]);
  return d;
}
const dados = async (ctx, sis) => (await ctx.request.get(`${BASE}/${sis}/api/dados`)).json();

teste('Painel: o admin vê "Baixar backup geral" e baixa o zip; quem não é admin não vê', async () => {
  const p = await abrir(await logado(), '/');
  const d = await baixarPeloBotao(p, '#baixar-backup-geral');
  assert.strictEqual(await p.locator('#baixar-backup-geral').textContent(), 'Baixar backup geral');
  assert.strictEqual(d.suggestedFilename(), `backup-geral-painel-deconto-${hoje()}.zip`);
  assert.strictEqual(fs.readFileSync(await d.path()).subarray(0, 4).toString('hex'), '504b0304', 'é um zip');
  const j = await abrir(await logado('joao', 'senhaJoao1'), '/');
  assert.strictEqual(await j.locator('#baixar-backup-geral').count(), 0, 'joao não vê o backup geral');
});

teste('DECONTO: "Baixar backup" baixa backup-frota-… e ele carrega de volta pelo "Carregar uma cópia", com o PDF', async () => {
  const ctx = await logado();
  const r = await ctx.request.post(BASE + '/frota/api/arquivos', { headers: { 'Content-Type': 'application/pdf', 'X-Nome-Arquivo': 'CRLV-BKP2B00.pdf' }, data: PDF });
  const arquivo = await r.json();
  const doc = { id: 'doc-bkp', veiculoTipo: 'caminhao', veiculoId: 'cam-bkp', tipo: 'CRLV (licenciamento)', numero: '123', vencimento: '2027-10-31', arquivo, criadoEm: '2026-11-01T10:00:00.000Z' };
  assert.strictEqual((await ctx.request.put(BASE + '/frota/api/dados/caminhoes/cam-bkp', { data: { id: 'cam-bkp', placa: 'BKP2B00', tipo: 'Truck', situacao: 'ativo', criadoEm: '2026-11-01T10:00:00.000Z' } })).status(), 200);
  assert.strictEqual((await ctx.request.put(BASE + '/frota/api/dados/documentos/doc-bkp', { data: doc })).status(), 200);

  const p = await abrir(ctx, '/frota/#frota');
  await esperarServidor(p);
  const d = await baixarPeloBotao(p, '#sec-dados #baixar-backup');
  assert.strictEqual(d.suggestedFilename(), `backup-frota-${hoje()}.json`);
  const copia = fs.readFileSync(await d.path());

  // some o documento e o PDF; a cópia traz de volta
  await ctx.request.delete(BASE + '/frota/api/dados/documentos/doc-bkp');
  await ctx.request.delete(BASE + '/frota/api/arquivos/' + arquivo.id);
  await p.waitForFunction(() => !todos('documentos').some(x => x.id === 'doc-bkp'), null, { timeout: 5000 });
  await p.setInputFiles('#arquivo-copia', { name: d.suggestedFilename(), mimeType: 'application/json', buffer: copia });
  await esperarToast(p, 'Cópia carregada');
  const volta = (await dados(ctx, 'frota')).documentos.find(x => x.id === 'doc-bkp');
  assert.ok(volta && volta.arquivo && volta.arquivo.onde === 'servidor', 'o documento voltou com o arquivo no servidor');
  const pdf = await ctx.request.get(BASE + '/frota/api/arquivos/' + volta.arquivo.id);
  assert.ok((await pdf.body()).equals(PDF), 'o PDF que voltou tem os mesmos bytes');

  const fora = await abrir(await logado(null), pathToFileURL(path.join(RAIZ, 'sistema-carlise', 'frota.html')).href + '#frota');
  await fora.waitForSelector('#sec-dados');
  assert.ok(await fora.locator('#baixar-backup').isHidden(), 'fora do Painel o botão não aparece');
});

teste('Controle: "Baixar backup" baixa backup-operacao-… e ele carrega de volta pelo "Carregar uma cópia"', async () => {
  const ctx = await logado();
  assert.strictEqual((await ctx.request.put(BASE + '/operacao/api/dados/caminhoes/cam-op-bkp', { data: { id: 'cam-op-bkp', placa: 'MUN2B00', apelido: 'Munck backup', situacao: 'ativo' } })).status(), 200);
  const p = await abrir(ctx, '/operacao/#cadastro');
  await esperarServidor(p);
  const d = await baixarPeloBotao(p, '#baixar-backup');
  assert.strictEqual(d.suggestedFilename(), `backup-operacao-${hoje()}.json`);
  const copia = fs.readFileSync(await d.path());
  await ctx.request.delete(BASE + '/operacao/api/dados/caminhoes/cam-op-bkp');
  await p.waitForFunction(() => !todos('caminhoes').some(x => x.id === 'cam-op-bkp'), null, { timeout: 5000 });
  await p.setInputFiles('#arquivo-copia', { name: d.suggestedFilename(), mimeType: 'application/json', buffer: copia });
  await esperarToast(p, 'Cópia carregada');
  assert.ok((await dados(ctx, 'operacao')).caminhoes.some(x => x.id === 'cam-op-bkp' && x.placa === 'MUN2B00'), 'o caminhão voltou');

  const fora = await abrir(await logado(null), pathToFileURL(path.join(RAIZ, 'munck', 'munck.html')).href + '#cadastro');
  await fora.waitForSelector('#arquivo-copia', { state: 'attached' });
  assert.ok(await fora.locator('#baixar-backup').isHidden(), 'fora do Painel o botão não aparece');
});

teste('RH: "Baixar backup" aparece e baixa backup-rh-…', async () => {
  const p = await abrir(await logado(), '/rh/');
  await esperarServidor(p);
  const d = await baixarPeloBotao(p, '#baixar-backup');
  assert.strictEqual(d.suggestedFilename(), `backup-rh-${hoje()}.json`);
  assert.strictEqual(JSON.parse(fs.readFileSync(await d.path(), 'utf8')).app, 'rh');
});

teste('Estoque: "Baixar backup" aparece e baixa backup-estoque-…', async () => {
  const p = await abrir(await logado(), '/estoque/');
  await p.waitForSelector('#baixar-backup', { state: 'visible', timeout: 10000 });
  const d = await baixarPeloBotao(p, '#baixar-backup');
  assert.strictEqual(d.suggestedFilename(), `backup-estoque-${hoje()}.json`);
  assert.strictEqual(JSON.parse(fs.readFileSync(await d.path(), 'utf8')).app, 'estoque');
});
