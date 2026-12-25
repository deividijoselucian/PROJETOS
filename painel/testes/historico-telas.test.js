'use strict';
/* Testes de tela do Histórico de alterações (Playwright).
   Rodar: node --test painel/testes/historico-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Placas e nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 40;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-historico-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'historico', 'historico.html'), path.join(PUBLICO, 'historico.html'));
for (const arq of ['frota.html', 'operacao.html', 'rh.html']) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${arq}</title>`);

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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) { const p = await ctx.newPage(); await p.goto(BASE + rota); return p; }
async function put(ctx, rota, obj) { assert.strictEqual((await ctx.request.put(BASE + rota, { data: obj })).status(), 200, 'PUT ' + rota); }
const linhas = p => p.$$eval('#t-hist tbody tr[data-id]', trs => trs.map(tr => ({ id: tr.dataset.id, tipo: tr.dataset.tipo, quem: tr.querySelector('[data-c="quem"]').textContent, campos: [...tr.querySelectorAll('[data-campo]')].map(li => [li.dataset.campo, li.textContent.trim()]) })));

teste('cada linha mostra quem, o que fez e só os campos que mudaram (antes → depois)', async () => {
  const ctx = await logado();
  await put(ctx, '/frota/api/dados/caminhoes/cam-tela1', { placa: 'TEL1A11', tipo: 'Truck', obs: 'não muda' });
  await put(ctx, '/frota/api/dados/caminhoes/cam-tela1', { placa: 'TEL2B22', tipo: 'Truck', obs: 'não muda' });
  assert.strictEqual((await ctx.request.delete(BASE + '/frota/api/dados/caminhoes/cam-tela1')).status(), 200);
  await put(ctx, '/rh/api/dados/funcionarios/f-tela1', { nome: 'Funcionario Tela', situacao: 'ativo' });

  const inicio = await abrir(ctx, '/');
  assert.ok(await inicio.locator('a.cartao[href="/historico/"]', { hasText: 'Histórico de alterações' }).isVisible(), 'o cartão na tela inicial');
  const p = await abrir(ctx, '/historico/');
  await p.waitForSelector('#t-hist tbody tr[data-id="cam-tela1"]');
  const l = (await linhas(p)).filter(x => x.id === 'cam-tela1');
  assert.deepStrictEqual(l.map(x => x.tipo), ['apagou', 'mudou', 'criou'], 'mais novo primeiro');
  assert.ok(l.every(x => x.quem.includes('admin')), JSON.stringify(l));
  const mudou = l[1];
  assert.deepStrictEqual(mudou.campos.map(c => c[0]), ['placa'], 'só o campo que mudou');
  assert.match(mudou.campos[0][1], /TEL1A11\s*→\s*TEL2B22/);
  assert.deepStrictEqual(l[2].campos.map(c => c[0]).sort(), ['obs', 'placa', 'tipo'], 'criou: os campos novos, sem o id');
  assert.ok(await p.locator('#t-hist tbody tr[data-id="cam-tela1"][data-tipo="mudou"]').textContent().then(t => t.includes('DECONTO') && t.includes('caminhoes')), 'o sistema e a coleção');

  // filtro por sistema: a coleção passa a ser a desse sistema
  await p.selectOption('#f-sistema', 'rh');
  await p.waitForFunction(() => [...document.querySelectorAll('#f-col option')].some(o => o.value === 'funcionarios'));
  assert.ok(!(await p.$$eval('#f-col option', os => os.map(o => o.value))).includes('caminhoes'));
  await p.click('#f-filtros button[type="submit"]');
  await p.waitForFunction(() => { const ids = [...document.querySelectorAll('#t-hist tbody tr[data-id]')].map(tr => tr.dataset.id); return ids.length && ids.every(i => i === 'f-tela1'); });
  // quem não acha nada: a mensagem de vazio
  await p.selectOption('#f-sistema', '');
  await p.fill('#f-quem', 'ninguem-com-esse-nome');
  await p.click('#f-filtros button[type="submit"]');
  await p.waitForFunction(() => !document.querySelector('#t-hist tbody tr[data-id]') && document.querySelector('#t-hist').textContent.includes('Nenhuma alteração'));
});

teste('páginas: 100 por vez, com Mais antigos e Mais novos', async () => {
  const ctx = await logado();
  const ops = Array.from({ length: 130 }, (_, i) => ({ tipo: 'set', col: 'agenda', obj: { id: 'ag-tela-' + i, cliente: 'Cliente Exemplo' } }));
  assert.strictEqual((await ctx.request.post(BASE + '/operacao/api/lote', { data: { ops } })).status(), 200);
  const p = await abrir(ctx, '/historico/');
  await p.waitForSelector('#t-hist tbody tr[data-id]');
  // o Controle (oculto) não está no filtro de sistema; os registros dele continuam em Todos, com o nome, e pela coleção
  assert.ok(!(await p.$$eval('#f-sistema option', os => os.map(o => o.value))).includes('operacao'));
  await p.selectOption('#f-col', 'agenda');
  await p.click('#f-filtros button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#pag').textContent.includes('1 de 2'));
  assert.strictEqual(await p.locator('#t-hist tbody tr[data-id]', { hasText: 'Controle de Operação' }).count(), 100);
  assert.ok(await p.isDisabled('[data-acao="mais-novos"]'));
  await p.click('[data-acao="mais-antigos"]');
  await p.waitForFunction(() => document.querySelector('#pag').textContent.includes('2 de 2'));
  assert.strictEqual(await p.locator('#t-hist tbody tr[data-id]').count(), 30);
  assert.ok(await p.isDisabled('[data-acao="mais-antigos"]'));
  assert.match(await p.textContent('#resumo'), /130 alterações/);
});

teste('no celular a página cabe na largura', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  const p = await abrir(ctx, '/historico/');
  await p.waitForSelector('#t-hist tbody tr[data-id]');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'sem rolagem para o lado na página');
});
