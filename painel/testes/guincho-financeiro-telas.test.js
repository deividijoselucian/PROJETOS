'use strict';
/* Os guinchos do DECONTO na tela do Financeiro (Playwright): a aba Contas mostra as contas do guincho com a categoria
   Guincho e o link que abre a aba Guincho do DECONTO; no Painel, os guinchos são uma origem e uma categoria à parte.
   Rodar: node --test painel/testes/guincho-financeiro-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias; a página do DECONTO é de mentira (só para ver o link chegar). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 123;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-guincho-financeiro-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

let proc = null, navegador = null;
const errosDePagina = [];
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
});
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const HOJE = hojeSP();
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = n => brl.format(n).replace(/\s/g, ' ');
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s+/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const celulas = (p, sel) => p.$$eval(sel, l => l.map(tr => [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim())));
const linhasTabela = (p, id) => p.$$eval(`#pn-g-${id} table tbody tr`, l => l.map(tr => [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim()).join(' ')));

test('Contas: as do guincho com a categoria Guincho e o link para a aba Guincho do DECONTO; no Painel, origem e categoria à parte', { timeout: 180000 }, async () => {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
    ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(e.message)));
    assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200);
    const put = async (col, id, obj) => assert.strictEqual((await ctx.request.put(`${BASE}/frota/api/dados/${col}/${id}`, { data: obj })).status(), 200, col + '/' + id);
    await put('seguradoras', 'seg-t', { nome: 'Seguradora Exemplo' });
    await put('terceirizados', 'ter-t', { nome: 'Guinchos Fictícios Ltda' });
    // passado ao terceiro, tudo pago hoje: as três contas caem neste mês
    await put('guinchos', 'gt-1', { data: HOJE, seguradoraId: 'seg-t', cliente: '', veiculo: 'Fiat Uno ABC1D23', origem: 'Joinville', destino: 'Itajaí', valor: 850, quem: 'terceiro',
      terceiroId: 'ter-t', motoristaTerceiro: 'Motorista Fictício', valorTerceiro: 400, terceiroPago: true, terceiroPagoEm: HOJE, pago: true, pagoEm: HOJE,
      reembolso: true, reembolsoEm: HOJE, valorReembolso: 150 });
    const p = await ctx.newPage();
    await p.goto(BASE + '/financeiro/#contas');
    const linha = suf => `#t-contas tr[data-conta="auto:frota:guinchos:gt-1:${suf}"]`;
    await esperarTexto(p, '#t-contas', 'Reembolso do guincho');
    // Data, Conta, Empresa, Categoria, Valor, Situação, ações
    const [rec] = await celulas(p, linha('receber')), [ter] = await celulas(p, linha('terceiro')), [reemb] = await celulas(p, linha('reembolso'));
    assert.match(rec[1], /^A receber Guincho · Joinville → Itajaí · Fiat Uno ABC1D23\s*Seguradora Exemplo · do DECONTO/);
    assert.deepStrictEqual([rec[2], rec[3], rec[4], rec[5].split(' em ')[0]], ['Sem empresa Escolher', 'Guincho', R(850), 'Recebida']);
    assert.match(ter[1], /^A pagar Guincho terceirizado · Joinville → Itajaí · Fiat Uno ABC1D23\s*Guinchos Fictícios Ltda/);
    assert.deepStrictEqual([ter[3], ter[4], ter[5].split(' em ')[0]], ['Guincho', R(400), 'Paga']);
    assert.deepStrictEqual([reemb[3], reemb[4]], ['Guincho · reembolso', R(150)]);
    // paga-se e recebe-se no próprio guincho: aqui só o link (sem "A prazo")
    for (const suf of ['receber', 'terceiro', 'reembolso']) assert.deepStrictEqual(await p.$$eval(linha(suf) + ' td.acoes > *', l => l.map(e => e.textContent)), ['Abrir no DECONTO'], suf);
    await p.click(linha('terceiro') + ' a.origem');
    await p.waitForURL(BASE + '/frota/#guincho');
    await p.waitForSelector('.aba[data-aba="guincho"][aria-selected="true"]'); // abre na aba GUINCHO

    // Painel: o recebido dos guinchos é uma origem à parte; o pago ao terceiro, a categoria Guincho
    await p.goto(BASE + '/financeiro/');
    await esperarTexto(p, '#pn-g-origem', 'DECONTO: guinchos');
    assert.deepStrictEqual(await linhasTabela(p, 'origem'), [`DECONTO: guinchos ${R(1000)}`]);
    assert.deepStrictEqual(await linhasTabela(p, 'cat'), [`Guincho ${R(400)}`]);
    assert.deepStrictEqual(errosDePagina, []);
  } finally { await ctx.close(); }
});
