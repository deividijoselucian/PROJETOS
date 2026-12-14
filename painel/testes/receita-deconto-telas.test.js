'use strict';
/* Testes de tela da Receita do DECONTO (Playwright): o dia com valor (gravado pela API; a aba Km do dia saiu)
   vira conta a receber no Financeiro, que muda ao vivo, recebe e desfaz no próprio dia.
   Rodar: node --test painel/testes/receita-deconto-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: trinta e quatro portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 34;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-receita-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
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
  assert.deepStrictEqual(errosDePagina, [], 'erros de JavaScript nas páginas');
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
const gravar = (ctx, sis, col, obj) => pedir(ctx, 'PUT', `/${sis}/api/dados/${col}/${obj.id}`, obj);
const frota = async ctx => pedir(ctx, 'GET', '/frota/api/dados');
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = k => { const d = new Date(hojeSP() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);

teste('Financeiro: dia com valor vira conta a receber ao vivo; receber e desfazer gravam no próprio dia', async () => {
  const ctx = await logado();
  const CONTA = 'auto:frota:dias:dia-rf';
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-rf', 'RCF3C33', { empresa: 'Receita Exemplo Ltda' }));
  const f = await abrir(ctx, '/financeiro/#contas');
  await f.evaluate(() => { window.__semRecarregar = 'sim'; });
  // vence 30 dias depois: o dia de 30 dias atrás vence hoje
  await gravar(ctx, 'frota', 'dias', { id: 'dia-rf', data: dia(-30), caminhaoId: 'cam-rf', motoristaId: '', semirreboqueId: '', kmInicial: 1, kmFinal: 2, origem: 'Cidade A', destino: 'Cidade B', cliente: 'Cliente Exemplo', valor: 2345.67 });
  await gravar(ctx, 'frota', 'dias', { id: 'dia-rf-sem', data: dia(-30), caminhaoId: 'cam-rf', motoristaId: '', semirreboqueId: '', kmInicial: 2, kmFinal: 3, cliente: 'Cliente Exemplo', valor: null });
  await f.waitForSelector(`#avisos [data-grupo="hoje"] [data-conta="${CONTA}"]`, { timeout: 15000 });
  assert.strictEqual(await f.evaluate(() => window.__semRecarregar), 'sim', 'mudou sem recarregar');
  assert.strictEqual(await f.locator('[data-conta="auto:frota:dias:dia-rf-sem"]').count(), 0, 'dia sem valor não entra');
  const linha = `#t-contas tr[data-conta="${CONTA}"]`;
  await f.waitForSelector(linha);
  assert.match(semEspaco(await f.textContent(linha)), /Frete · Cliente Exemplo · Cidade A → Cidade B · RCF3C33.*Receita Exemplo Ltda.*R\$ 2\.345,67/);
  assert.strictEqual(await f.getAttribute(linha + ' a.origem', 'href'), '/frota/#dia');
  // receber: como a operação do Controle, só a data
  await f.click(`#avisos [data-conta="${CONTA}"] [data-acao="pagar"]`);
  assert.strictEqual(await f.isVisible('#b-data'), true);
  assert.strictEqual(await f.isVisible('#b-valor'), false, 'o valor é o do dia');
  assert.strictEqual(await f.inputValue('#b-data'), dia(0));
  await limparToast(f);
  await f.click('#f-baixa button[type="submit"]');
  await esperarToast(f, 'Recebida');
  const doDia = async () => (await frota(ctx)).dias.find(x => x.id === 'dia-rf');
  const r = await doDia();
  assert.deepStrictEqual([r.recebidoEm, r.valor, r.cliente], [dia(0), 2345.67, 'Cliente Exemplo']);
  assert.ok(!('pago' in r), 'o dia só tem "recebido em"');
  await f.waitForFunction(s => { const tr = document.querySelector(s); return !!tr && /Recebida/.test(tr.textContent); }, linha, { timeout: 8000 });
  // desfazer
  await f.click(linha + ' [data-acao="desfazer-op"]');
  await f.waitForSelector(`#avisos [data-conta="${CONTA}"]`, { timeout: 8000 });
  assert.ok(!('recebidoEm' in await doDia()), 'desfazer tira a data');
  // recebido no DECONTO também vale
  await gravar(ctx, 'frota', 'dias', Object.assign(await doDia(), { recebidoEm: dia(0) }));
  await f.waitForFunction(s => !document.querySelector(s), `#avisos [data-conta="${CONTA}"]`, { timeout: 8000 });
});
