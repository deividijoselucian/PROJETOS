'use strict';
/* Testes de tela das contas recorrentes (Playwright): a aba Recorrentes do Financeiro lança o aluguel,
   a internet, a mensalidade; a conta de cada mês entra sozinha nas Contas e paga-se pelo "Pagar" de sempre.
   Rodar: node --test painel/testes/recorrentes-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 42;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-recorrentes-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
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
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
// pelo fetch do Node, com o cookie do admin (o request do Playwright reusa conexão parada que o servidor fecha)
async function api(ctx, rota) {
  const cookie = (await ctx.cookies(BASE)).map(c => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(BASE + '/financeiro/api/' + rota, { headers: { cookie } });
  assert.strictEqual(r.status, 200);
  return r.json();
}
const recorrentes = async ctx => (await api(ctx, 'dados')).recorrentes;
const contasDe = async (ctx, rid) => (await api(ctx, 'contas')).contas.filter(c => c.id.startsWith(`auto:financeiro:recorrentes:${rid}:`));
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.replace(/\s/g, ' ').includes(x); }, trecho, { timeout: 15000 });
// o "R$ 12,50" do Intl tem espaço que não quebra: compara com espaços comuns
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ');
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const mesMais = n => { const [a, m] = hojeSP().split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };
const ultimoDia = mes => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10);
const esperarAte = async (fn, msg) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 150)); } assert.fail(msg); };

teste('aba Recorrentes: lançar vira a conta de cada mês; paga-se pelo "Pagar"; valor novo só nos meses não pagos; encerrar; apagar só sem mês pago', async () => {
  const ctx = await logado();
  const p = await ctx.newPage();
  await p.goto(BASE + '/financeiro/');
  await esperarServidor(p);
  assert.ok(!(await p.isVisible('#aba-recorrentes')), 'começa nas contas');
  await p.click('nav.abas a[data-aba="recorrentes"]');
  await p.waitForSelector('#aba-recorrentes', { state: 'visible' });
  assert.ok(!(await p.isVisible('#t-contas')), 'as contas ficam escondidas na aba Recorrentes');
  assert.match(await texto(p, '#t-recor'), /Nenhuma conta recorrente/);

  // sem descrição não vai; dia 32 não vai
  await p.click('#f-recor button[type="submit"]');
  await esperarTexto(p, '#f-recor .f-msg', 'descrição');
  await p.fill('#recor-desc', 'Internet do escritório');
  await p.selectOption('#recor-empresa', { label: 'Prestadora GP' });
  await p.fill('#recor-valor', '199,90');
  await p.fill('#recor-dia', '32');
  await p.click('#f-recor button[type="submit"]');
  await esperarTexto(p, '#f-recor .f-msg', 'de 1 a 31');
  assert.deepStrictEqual(await recorrentes(ctx), [], 'nada foi gravado');

  // dia 31, desde dois meses atrás, sem fim
  const inicio = mesMais(-2), agora = mesMais(0), prox = mesMais(1);
  await p.fill('#recor-dia', '31');
  await p.fill('#recor-cat', 'Serviços');
  await p.fill('#recor-pessoa', 'Provedor Exemplo');
  await p.fill('#recor-inicio', inicio);
  await p.click('#f-recor button[type="submit"]');
  await esperarToast(p, 'Conta recorrente salva');
  await esperarTexto(p, '#t-recor', 'Internet do escritório');
  assert.match(await texto(p, '#t-recor'), /dia 31.*sem fim/);
  const [r] = await recorrentes(ctx);
  assert.deepStrictEqual([r.tipo, r.descricao, r.categoria, r.empresa, r.pessoa, r.valor, r.dia, r.inicio, r.fim, r.parcelas], ['pagar', 'Internet do escritório', 'Serviços', 'Prestadora GP', 'Provedor Exemplo', 199.9, 31, inicio, '', null]);
  let cs = await contasDe(ctx, r.id);
  assert.deepStrictEqual(cs.map(c => [c.vencimento, c.valor]), [inicio, mesMais(-1), agora, prox].map(m => [ultimoDia(m), 199.9]), 'do início até o mês que vem, no último dia de cada mês');

  // nas Contas, a deste mês tem o "Pagar" de sempre e o link de volta
  const linha = `tr[data-conta="auto:financeiro:recorrentes:${r.id}:${agora}"]`;
  await p.click('nav.abas a[data-aba="contas"]');
  await esperarTexto(p, linha, 'Internet do escritório');
  assert.match(await texto(p, linha), /recorrente/);
  assert.doesNotMatch(await texto(p, linha), /app do ponto/);
  assert.strictEqual(await p.getAttribute(`${linha} a.origem`, 'href'), '/financeiro/#recorrentes');
  await p.click(`${linha} [data-acao="pagar"]`);
  await p.waitForSelector('#f-baixa', { state: 'visible' });
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Paga');
  await esperarTexto(p, linha, 'Paga');

  // de volta à aba pelo link; com mês pago não se apaga
  await p.click(`${linha} a.origem`);
  await p.waitForSelector('#aba-recorrentes', { state: 'visible' });
  await esperarTexto(p, `#t-recor tr[data-recor="${r.id}"]`, '1 paga');
  assert.strictEqual(await p.locator(`#t-recor [data-acao="recor-apagar"]`).count(), 0, 'com mês pago não aparece o Apagar');

  // mudar o valor: só os meses não pagos
  await p.click(`#t-recor [data-acao="recor-editar"][data-recor="${r.id}"]`);
  assert.strictEqual(await p.inputValue('#recor-desc'), 'Internet do escritório');
  assert.ok(await p.isDisabled('#recor-tipo'), 'com mês pago não troca de pagar para receber');
  await p.fill('#recor-valor', '219,90');
  await p.click('#f-recor button[type="submit"]');
  await esperarToast(p, 'meses ainda não pagos');
  await esperarAte(async () => (await contasDe(ctx, r.id)).some(c => c.valor === 219.9), 'o valor novo chegou às contas');
  cs = await contasDe(ctx, r.id);
  assert.deepStrictEqual(cs.map(c => [c.id.slice(-7), c.valor, c.situacao]), [[inicio, 219.9, 'aberta'], [mesMais(-1), 219.9, 'aberta'], [agora, 199.9, 'paga'], [prox, 219.9, 'aberta']]);

  // encerrar: o fim é este mês, a do mês que vem some
  await p.click(`#t-recor [data-acao="recor-encerrar"][data-recor="${r.id}"]`);
  await esperarToast(p, 'encerrada');
  await esperarAte(async () => (await recorrentes(ctx))[0].fim === agora, 'gravou o mês do fim');
  await esperarAte(async () => (await contasDe(ctx, r.id)).length === 3, 'a do mês que vem saiu');
  await esperarTexto(p, `#t-recor tr[data-recor="${r.id}"]`, 'até');
  assert.strictEqual(await p.locator('#t-recor [data-acao="recor-encerrar"]').count(), 0, 'encerrada não encerra de novo');

  // desfazer o pagamento nas Contas: aí dá para apagar
  await p.click('nav.abas a[data-aba="contas"]');
  await p.click(`${linha} [data-acao="desfazer-recor"]`);
  await esperarToast(p, 'em aberto');
  await esperarTexto(p, linha, 'Pagar');
  await p.click('nav.abas a[data-aba="recorrentes"]');
  await p.click(`#t-recor [data-acao="recor-apagar"][data-recor="${r.id}"]`);
  await p.click(`#t-recor [data-acao="recor-apagar-sim"][data-recor="${r.id}"]`);
  await esperarToast(p, 'apagada');
  await esperarAte(async () => (await recorrentes(ctx)).length === 0, 'apagou');
  assert.deepStrictEqual(await contasDe(ctx, r.id), []);
});

teste('a receber em 3 parcelas: "(1/3)" nas Contas e "Receber"; fim antes do início não vai; no celular cabe sem rolar', async () => {
  const ctx = await logado();
  const p = await ctx.newPage();
  await p.goto(BASE + '/financeiro/#recorrentes');
  await esperarServidor(p);
  await p.waitForSelector('#aba-recorrentes', { state: 'visible' });
  await p.selectOption('#recor-tipo', 'receber');
  assert.strictEqual(await p.textContent('#recor-pessoa-rot'), 'Cliente');
  await p.fill('#recor-desc', 'Aluguel da sala');
  await p.selectOption('#recor-empresa', { label: 'MD Terraplanagem' });
  await p.fill('#recor-pessoa', 'Cliente Exemplo');
  await p.fill('#recor-valor', '800');
  await p.fill('#recor-dia', '5');
  await p.fill('#recor-inicio', mesMais(0));
  await p.fill('#recor-fim', mesMais(-1));
  await p.click('#f-recor button[type="submit"]');
  await esperarTexto(p, '#f-recor .f-msg', 'antes do início');
  await p.fill('#recor-fim', '');
  await p.fill('#recor-parcelas', '3');
  await p.click('#f-recor button[type="submit"]');
  await esperarToast(p, 'Conta recorrente salva');
  await esperarTexto(p, '#t-recor', '3 parcelas');
  const [r] = await recorrentes(ctx);
  const cs = await contasDe(ctx, r.id);
  assert.deepStrictEqual(cs.map(c => [c.tipo, c.parcela, c.parcelas, c.vencimento.slice(8)]), [['receber', 1, 3, '05'], ['receber', 2, 3, '05']], 'até o mês que vem');
  await p.click('nav.abas a[data-aba="contas"]');
  const linha = `tr[data-conta="auto:financeiro:recorrentes:${r.id}:${mesMais(0)}"]`;
  await esperarTexto(p, linha, 'Aluguel da sala (1/3)');
  assert.strictEqual((await p.textContent(`${linha} [data-acao="pagar"]`)).trim(), 'Receber');
  await p.click('nav.abas a[data-aba="recorrentes"]');
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
});

teste('sem erros de página', () => {
  assert.deepStrictEqual(errosDePagina, []);
});
