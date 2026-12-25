'use strict';
/* A aba Fretes do Financeiro (Playwright): os fretes do DECONTO (FRETES BERTOLINI) aparecem sozinhos, com a compra de cada um,
   os filtros de mês e empresa, os cartões, o total e a planilha; o frete salvo no DECONTO aparece sem recarregar. Na aba Contas,
   o frete é conta a pagar (a Deconto paga) e o "A prazo" funciona nela.
   Rodar: node --test painel/testes/financeiro-fretes-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. Empresas, pessoas, placas, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 127; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-fretes-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}
async function gravar(ctx, sis, col, obj) { assert.strictEqual((await ctx.request.put(`${BASE}/${sis}/api/dados/${col}/${obj.id}`, { data: obj })).status(), 200, col + '/' + obj.id); }
const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }), MES = HOJE.slice(0, 7);
const ANTES = new Date(Date.UTC(+MES.slice(0, 4), +MES.slice(5) - 2, 15)).toISOString().slice(0, 7); // o mês passado
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = n => brl.format(n).replace(/\s/g, ' ');
const limpo = s => s.replace(/\s+/g, ' ').trim();
const esperarTexto = (p, sel, x) => p.waitForFunction(([s, t]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s+/g, ' ').includes(t); }, [sel, x], { timeout: 8000 });
const celulas = (p, sel) => p.$$eval(sel, l => l.map(tr => [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim())));
const cartoes = p => p.$$eval('#fr-kpis .kpi', l => l.map(k => [...k.children].map(x => x.textContent.replace(/\s+/g, ' ').trim()).join(' | ')));
const ids = p => p.$$eval('#fr-t tbody tr[data-frete]', l => l.map(tr => tr.dataset.frete));
const escolher = async (p, sel, v) => { await p.selectOption(sel, v); };
const mes = async (p, v) => { await p.fill('#fr-mes', v); await p.dispatchEvent('#fr-mes', 'change'); };
const frete = (id, extra) => Object.assign({ id, data: MES + '-01', prazo: '', nf: '', cte: '', cidade: 'Joinville', caminhaoId: 'cam-gp', motoristaId: '', pedagio: null, valor: 300,
  horimetroInicial: null, horimetroFinal: null, situacao: 'agendado', saiuEm: '', entregueEm: '', recebedor: '', obs: '', criadoEm: '2026-12-01T10:00:00.000Z' }, extra);

async function dadosDeExemplo(ctx) {
  await gravar(ctx, 'frota', 'caminhoes', { id: 'cam-gp', placa: 'FRT1A11', empresaId: 'emp-gp', empresa: 'Prestadora GP', situacao: 'rodando' });
  await gravar(ctx, 'frota', 'caminhoes', { id: 'cam-md', placa: 'FRT3C33', empresaId: 'emp-md', empresa: 'MD Terraplanagem', situacao: 'rodando' });
  await gravar(ctx, 'frota', 'motoristas', { id: 'mot-1', nome: 'Motorista Exemplo' });
  await gravar(ctx, 'estoque', 'materiais', { id: 'mat-tab', nome: 'Tábua de pinus', categoria: 'Materiais', unidade: 'un', ativo: true });
  await gravar(ctx, 'estoque', 'movimentos', { id: 'mv-8100', tipo: 'entrada', materialId: 'mat-tab', data: MES + '-01', nota: '8100', fornecedor: 'Madeireira Exemplo', qtd: 10, valorUnit: 50, precisaFrete: true, criadoEm: '2026-12-01T09:00:00.000Z' });
  const chave = (await (await ctx.request.get(BASE + '/frota/api/compras-frete')).json()).find(c => c.nf === '8100').chave;
  await gravar(ctx, 'frota', 'fretes', frete('fre-a', { motoristaId: 'mot-1', nf: '8100', cte: 'CT-77', pedagio: 45.5, situacao: 'entregue', entregueEm: MES + '-01', compraChave: chave }));
  await gravar(ctx, 'frota', 'fretes', frete('fre-b', { cidade: 'Blumenau', valor: 250, compraChave: chave }));
  await gravar(ctx, 'frota', 'fretes', frete('fre-c', { cidade: 'Itajaí', caminhaoId: 'cam-md', valor: 400, situacao: 'cancelado', compraChave: chave }));
  await gravar(ctx, 'frota', 'fretes', frete('fre-velho', { data: ANTES + '-15', cidade: 'Gaspar', caminhaoId: 'cam-md', valor: 120 }));
}

teste('a aba Fretes vem depois de Contas e mostra os fretes do mês com a compra, os cartões, o total e o link para o DECONTO', async () => {
  const ctx = await logado();
  await dadosDeExemplo(ctx);
  const p = await abrir(ctx, '/financeiro/');
  const abas = await p.$$eval('.abas a', l => l.map(a => a.dataset.aba));
  assert.ok(abas.indexOf('fretes') > abas.indexOf('contas') && abas.indexOf('fretes') < abas.indexOf('despesas'), 'depois de Contas: ' + abas);
  assert.strictEqual(limpo(await p.textContent('.abas a[data-aba="fretes"]')), 'Fretes');
  await p.click('.abas a[data-aba="fretes"]');
  await p.waitForURL(BASE + '/financeiro/#fretes');
  assert.ok(await p.isVisible('#aba-fretes'));
  for (const s of ['#aba-painel', '#f-conta', '#t-contas']) assert.ok(await p.isHidden(s), s + ' escondido');
  await esperarTexto(p, '#fr-t', 'Madeireira Exemplo');
  assert.strictEqual(await p.inputValue('#fr-mes'), MES, 'abre no mês de hoje');
  assert.deepStrictEqual(await cartoes(p), ['Fretes | 2 | mais 1 cancelado, que não soma', `Valor dos fretes | ${R(550)}`, `Pedágios | ${R(45.5)}`, 'Com compra | 2']);
  assert.deepStrictEqual((await ids(p)).sort(), ['fre-a', 'fre-b', 'fre-c']);
  // Data, Caminhão, Motorista, Cidade, NF / CT-e, Compra, Valor do frete, Pedágio, Situação, link
  const [a] = await celulas(p, '#fr-t tr[data-frete="fre-a"]'), [b] = await celulas(p, '#fr-t tr[data-frete="fre-b"]');
  assert.deepStrictEqual(a, [br(MES + '-01'), 'FRT1A11 Prestadora GP', 'Motorista Exemplo', 'Joinville', 'NF 8100 CT-e CT-77',
    `NF 8100 · Madeireira Exemplo Valor da compra ${R(500)} Saldo -${R(50)} Passou do valor`, R(300), R(45.5), 'Entregue', 'Abrir no DECONTO']);
  assert.deepStrictEqual([b[2], b[4], b[7], b[8]], ['—', '—', '—', 'Agendado']);
  assert.strictEqual(await p.getAttribute('#fr-t tr[data-frete="fre-a"] a', 'href'), '/frota/#fretes');
  assert.strictEqual(await p.$eval('#fr-t tr[data-frete="fre-c"]', tr => tr.className), 'apagado', 'o cancelado aparece apagado');
  assert.match(limpo(await p.textContent('#fr-t tr[data-frete="fre-c"]')), /Cancelado/);
  assert.deepStrictEqual(await celulas(p, '#fr-t tfoot tr'), [['Total (sem os cancelados)', R(550), R(45.5), '']]);
  assert.match(await p.$eval('#fr-t tr[data-frete="fre-a"] .pill.bad', e => getComputedStyle(e).color), /rgb\(186, 46, 41\)/, 'Passou do valor em vermelho');
  // no computador a última coluna aparece sem rolar de lado
  assert.ok(await p.$eval('#fr-t', t => t.scrollWidth <= t.parentElement.clientWidth), 'a lista cabe na tela');
  const link = await p.locator('#fr-t tr[data-frete="fre-a"] a').boundingBox();
  assert.ok(link.x + link.width <= 1280, 'o Abrir no DECONTO aparece');
});

teste('filtros de empresa e de mês; sem frete no mês, o texto explica de onde eles vêm', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/financeiro/#fretes');
  await esperarTexto(p, '#fr-t', 'Madeireira Exemplo');
  await escolher(p, '#fr-empresa', 'Prestadora GP');
  assert.deepStrictEqual((await ids(p)).sort(), ['fre-a', 'fre-b']);
  assert.deepStrictEqual(await cartoes(p), ['Fretes | 2', `Valor dos fretes | ${R(550)}`, `Pedágios | ${R(45.5)}`, 'Com compra | 2']);
  await escolher(p, '#fr-empresa', 'MD Terraplanagem');
  assert.deepStrictEqual(await ids(p), ['fre-c']);
  assert.deepStrictEqual(await cartoes(p), ['Fretes | 0 | mais 1 cancelado, que não soma', `Valor dos fretes | ${R(0)}`, `Pedágios | ${R(0)}`, 'Com compra | 0']);
  assert.strictEqual(await p.locator('#fr-t tfoot').count(), 0, 'total só com 2 ou mais linhas');
  await mes(p, ANTES);
  assert.deepStrictEqual(await ids(p), ['fre-velho']);
  assert.deepStrictEqual(await cartoes(p), ['Fretes | 1', `Valor dos fretes | ${R(120)}`, `Pedágios | ${R(0)}`, 'Com compra | 0 | 1 sem compra']);
  await escolher(p, '#fr-empresa', '');
  await mes(p, '2020-01');
  assert.strictEqual(limpo(await p.textContent('#fr-t tbody')), 'Nenhum frete neste mês. Os fretes lançados no DECONTO, em FRETES BERTOLINI, aparecem aqui sozinhos.');
});

teste('o frete salvo no DECONTO aparece na aba Fretes aberta, sem recarregar; a planilha leva os fretes do filtro', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/financeiro/#fretes');
  await esperarTexto(p, '#fr-t', 'Madeireira Exemplo');
  await p.evaluate(() => { window.semRecarregar = true; });
  const d = await abrir(ctx, '/frota/#fretes');
  await d.selectOption('#fre-cam', 'cam-gp');
  await d.fill('#fre-cidade', 'Brusque');
  await d.fill('#fre-valor', '180,00');
  await d.click('#f-frete button[type="submit"]');
  await d.waitForFunction(() => document.querySelector('#toast').textContent.includes('Frete salvo'), null, { timeout: 15000 });
  await esperarTexto(p, '#fr-t', 'Brusque');
  assert.strictEqual(await p.evaluate(() => window.semRecarregar), true, 'a página não recarregou');
  assert.strictEqual((await cartoes(p))[1], `Valor dos fretes | ${R(730)}`);
  // a planilha: a aba "Fretes" com os do filtro (o do mês passado não vai)
  const [baixa] = await Promise.all([p.waitForEvent('download'), p.click('#aba-fretes [data-acao="fr-excel"]')]);
  assert.strictEqual(baixa.suggestedFilename(), `fretes-${MES}.xlsx`);
  const xlsx = fs.readFileSync(await baixa.path(), 'utf8');
  for (const t of ['name="Fretes"', 'Valor do frete', 'Pedágio', 'NF da compra', 'Fornecedor da compra', 'Valor da compra', 'Saldo da compra', 'Madeireira Exemplo', 'Joinville', 'Brusque', 'FRT1A11', 'Prestadora GP', 'Cancelado', 'CT-77'])
    assert.ok(xlsx.includes(t), t + ' na planilha');
  assert.ok(!xlsx.includes('Gaspar'), 'o frete do mês passado fica fora');
});

teste('na aba Contas o frete é conta a pagar paga na data; "A prazo" vira conta aberta para pagar depois', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/financeiro/#contas');
  const linha = '#t-contas tr[data-conta="auto:frota:fretes:fre-a"]';
  await esperarTexto(p, '#t-contas', 'Frete · Joinville');
  const [c] = await celulas(p, linha);
  assert.match(c[1], new RegExp(`^A pagar Frete · Joinville · NF 8100 · pedágio R\\$ 45,50\\s*Bertolini · do DECONTO`));
  assert.deepStrictEqual([c[2], c[3], c[4], c[5].split(' em ')[0], c[6]], ['Prestadora GP', 'Fretes', R(345.5), 'Paga', 'A prazoAbrir no DECONTO']);
  assert.strictEqual(await p.locator('#t-contas tr[data-conta="auto:frota:fretes:fre-c"]').count(), 0, 'o cancelado não é conta');
  await p.click(linha + ' [data-acao="prazo"]');
  await p.fill('#b-venc', MES + '-28');
  await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
  await p.click('#f-baixa button[type="submit"]');
  await p.waitForFunction(() => document.querySelector('#toast').textContent.includes('a prazo, vence em'), null, { timeout: 15000 });
  await esperarTexto(p, linha + ' td.acoes', 'Tirar o a prazo');
  assert.deepStrictEqual(await p.$$eval(linha + ' td.acoes > *', l => l.map(e => e.textContent)), ['Pagar', 'Tirar o a prazo', 'Abrir no DECONTO']);
});

teste('celular (375 px): a aba Fretes sem rolagem para o lado e as abas quebram a linha sem sair da tela', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } }), p = await abrir(ctx, '/financeiro/#fretes');
  await esperarTexto(p, '#fr-t', 'Madeireira Exemplo');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 375, 'sem rolagem de lado');
  assert.ok(await p.$eval('.abas', n => n.scrollWidth <= n.clientWidth), 'as abas cabem');
});
