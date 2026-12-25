'use strict';
/* Testes de tela do Painel do Financeiro (Playwright): a 1ª aba, com os cartões, os gráficos (em cima),
   o que precisa de atenção, o Excel e o PDF pela impressão.
   Rodar: node --test painel/testes/financeiro-painel.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 97;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-painel-'));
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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
// pelo fetch do Node, com o cookie do admin
async function gravar(ctx, col, obj) {
  const cookie = (await ctx.cookies(BASE)).map(c => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(`${BASE}/financeiro/api/dados/${col}/${encodeURIComponent(obj.id)}`, { method: 'PUT', headers: { cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(obj) });
  assert.strictEqual(r.status, 200, 'PUT ' + col + '/' + obj.id);
}
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ').trim();
const kpi = (p, k) => texto(p, `#pn-kpis .kpi[data-k="${k}"] strong`);
const obs = (p, k) => texto(p, `#pn-kpis .kpi[data-k="${k}"] small`);
const colunas = (p, id) => p.locator(`#pn-g-${id} .grafico-box svg g.col`).count();
// cada linha da tabela, célula por célula (o textContent junta as células sem espaço)
const linhasTabela = (p, id) => p.$$eval(`#pn-g-${id} table tbody tr`, l => l.map(tr => [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim()).join(' ')));
const antes = (p, a, b) => p.evaluate(([x, y]) => !!(document.querySelector(x).compareDocumentPosition(document.querySelector(y)) & Node.DOCUMENT_POSITION_FOLLOWING), [a, b]);
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = k => { const d = new Date(hojeSP() + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const mesAntes = n => { const [a, m] = hojeSP().split('-').map(Number); return new Date(Date.UTC(a, m - 1 - n, 1)).toISOString().slice(0, 7); };
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = n => brl.format(n).replace(/\s/g, ' ');
const re = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); // o "R$" vira texto na expressão

const HOJE = hojeSP(), MES = HOJE.slice(0, 7), M1 = mesAntes(1), M2 = mesAntes(2);
// o serviço da máquina fica no ano de hoje (o gráfico das máquinas do Painel é o do ano de hoje)
const D_SV = dia(-20).slice(0, 4) === HOJE.slice(0, 4) ? dia(-20) : HOJE;
const ALFA = 'Empresa Alfa', BETA = 'Empresa Beta';
const CONTAS = [
  { id: 'ct-r1', tipo: 'receber', empresa: ALFA, descricao: 'Frete Norte', pessoa: 'Cliente Um', categoria: 'Fretes', valor: 1000, vencimento: dia(-10), situacao: 'aberta' },
  { id: 'ct-r2', tipo: 'receber', empresa: ALFA, descricao: 'Frete Sul', pessoa: 'Cliente Dois', categoria: 'Fretes', valor: 500, vencimento: dia(3), situacao: 'aberta' },
  { id: 'ct-r3', tipo: 'receber', empresa: BETA, descricao: 'Locação do munck', pessoa: 'Cliente Tres', categoria: 'Locação', valor: 2000, vencimento: dia(-40), situacao: 'paga', pagoEm: HOJE, valorPago: 2000 },
  { id: 'ct-r4', tipo: 'receber', empresa: ALFA, descricao: 'Frete antigo', pessoa: 'Cliente Um', categoria: 'Fretes', valor: 800, vencimento: M1 + '-05', situacao: 'paga', pagoEm: M1 + '-15', valorPago: 800 },
  { id: 'ct-r5', tipo: 'receber', empresa: ALFA, descricao: 'Conta cancelada', pessoa: 'Cliente Cancelado', valor: 9999, vencimento: dia(-5), situacao: 'cancelada' },
  { id: 'ct-p1', tipo: 'pagar', empresa: ALFA, descricao: 'Aluguel do pátio', pessoa: 'Imobiliária Teste', categoria: 'Aluguel', valor: 300, vencimento: dia(-5), situacao: 'aberta' },
  { id: 'ct-p2', tipo: 'pagar', empresa: BETA, descricao: 'Peças do guincho', pessoa: 'Fornecedor Teste', categoria: 'Peças', valor: 700, vencimento: dia(10), situacao: 'aberta' },
  { id: 'ct-p3', tipo: 'pagar', empresa: ALFA, descricao: 'Diesel', categoria: 'Combustível', valor: 400, vencimento: HOJE, situacao: 'paga', pagoEm: HOJE, valorPago: 400 },
  { id: 'ct-p4', tipo: 'pagar', empresa: BETA, descricao: 'Gasolina', categoria: 'Combustível', valor: 250, vencimento: HOJE, situacao: 'paga', pagoEm: HOJE, valorPago: 250 },
  { id: 'ct-p5', tipo: 'pagar', empresa: ALFA, descricao: 'Revisão', categoria: 'Manutenção', valor: 120, vencimento: M1 + '-15', situacao: 'paga', pagoEm: M1 + '-15', valorPago: 120 },
  { id: 'ct-p6', tipo: 'pagar', empresa: ALFA, descricao: 'Imposto', categoria: 'Impostos', valor: 1000, vencimento: M2 + '-10', situacao: 'paga', pagoEm: M2 + '-10', valorPago: 1000 },
];
let preparado = false;
async function preparar(ctx) {
  if (preparado) return;
  for (const c of CONTAS) await gravar(ctx, 'contas', Object.assign({ criadoEm: new Date().toISOString() }, c));
  await gravar(ctx, 'maquinas', { id: 'maq-pn1', nome: 'Retro Painel', tipo: 'Retroescavadeira', placa: '' });
  await gravar(ctx, 'servicos', { id: 'sv-pn1', data: D_SV, cliente: 'Cliente Maq', maquinaId: 'maq-pn1', horas: 2, valorHora: 100, deslocamento: 0, desconto: 0, pagamento: 50, dataPagamento: HOJE, obs: '' });
  // Cliente Um prometeu pagar ontem e não pagou
  await gravar(ctx, 'cobrancas', { id: 'cob-pn1', pessoa: 'Cliente Um', data: dia(-3), como: 'whatsapp', promessa: dia(-1), obs: '', criadoEm: new Date().toISOString() });
  preparado = true;
}
// a despesa de viagem vem do app do ponto (só o servidor grava): aqui ela entra na resposta de api/contas
async function comDespesaPendente(ctx) {
  await ctx.route(u => u.pathname === '/financeiro/api/contas', async route => {
    const resp = await route.fetch(), j = await resp.json();
    j.despesas = (j.despesas || []).concat([{ id: 'dp-pn1', data: HOJE, hora: '10:00', funcionario: 'Funcionário Teste', tipo: 'pedagio', valor: 45, situacao: 'pendente' }]);
    await route.fulfill({ response: resp, json: j });
  });
}
async function abrirPainel(ctx, rota = '/financeiro/') {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await esperarServidor(p);
  return p;
}

teste('sem endereço abre o Painel (a 1ª aba); os outros endereços abrem as suas abas', async () => {
  const ctx = await logado();
  await preparar(ctx);
  const p = await abrirPainel(ctx);
  assert.deepStrictEqual(await p.$$eval('nav.abas a', l => l.map(a => a.dataset.aba)), ['painel', 'contas', 'compras', 'fretes', 'despesas', 'recorrentes', 'cobranca', 'maquinas', 'empresas']);
  assert.strictEqual(await p.getAttribute('nav.abas a[data-aba="painel"]', 'aria-current'), 'page');
  assert.ok(await p.isVisible('#aba-painel'), 'o Painel aparece');
  for (const sel of ['#t-contas', '#f-conta', '#aba-maquinas', '#aba-cobranca']) assert.ok(!(await p.isVisible(sel)), sel + ' fica escondido no Painel');
  // os gráficos ficam em cima: depois dos cartões, antes do que precisa de atenção
  assert.ok(await antes(p, '#pn-kpis', '#pn-graficos') && await antes(p, '#pn-graficos-mq', '#pn-atencao'), 'cartões, gráficos e depois a atenção');
  for (const aba of ['contas', 'compras', 'fretes', 'despesas', 'recorrentes', 'cobranca', 'maquinas', 'empresas']) {
    const q = await abrirPainel(ctx, '/financeiro/#' + aba);
    assert.ok(await q.isVisible(aba === 'contas' ? '#t-contas' : '#aba-' + aba), aba + ' abre pelo endereço');
    assert.ok(!(await q.isVisible('#aba-painel')), 'o Painel some em ' + aba);
    assert.strictEqual(await q.getAttribute(`nav.abas a[data-aba="${aba}"]`, 'aria-current'), 'page');
    await q.close();
  }
  // e volta pelo menu
  await p.click('nav.abas a[data-aba="contas"]');
  await p.waitForSelector('#t-contas', { state: 'visible' });
  await p.click('nav.abas a[data-aba="painel"]');
  await p.waitForSelector('#aba-painel', { state: 'visible' });
  // na aba Máquinas os gráficos também vêm logo depois dos cartões, antes das tabelas
  assert.ok(await antes(p, '#mq-kpis', '#mq-g-meses') && await antes(p, '#mq-g-maq', '#mq-t-meses') && await antes(p, '#mq-g-maq', '#mq-t-por-maq'), 'Máquinas: cartões, gráficos e depois as tabelas');
});

teste('cartões: aberto, vencido, recebido, pago, saldo, previsto, inadimplência e máquinas; o filtro de empresa e o de período mudam os números', async () => {
  const ctx = await logado();
  await preparar(ctx);
  const p = await abrirPainel(ctx);
  await esperarTexto(p, '#pn-kpis', R(1650));
  const svVencido = D_SV < HOJE ? 150 : 0;
  assert.strictEqual(await kpi(p, 'receber'), R(1650)); // 1.000 + 500 + 150 da máquina; a cancelada não conta
  assert.strictEqual(await obs(p, 'receber'), R(1000 + svVencido) + ' vencido');
  assert.strictEqual(await kpi(p, 'pagar'), R(1000));
  assert.strictEqual(await obs(p, 'pagar'), R(300) + ' vencido');
  assert.strictEqual(await kpi(p, 'recebido'), R(2050)); // 2.000 + 50 da máquina, hoje
  assert.strictEqual(await kpi(p, 'pago'), R(650));
  assert.strictEqual(await kpi(p, 'saldo'), R(1400));
  assert.strictEqual(await kpi(p, 'inad'), new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format((1000 + svVencido) / 1650 * 100) + '%');
  assert.strictEqual(await kpi(p, 'maquinas'), R(150));
  assert.strictEqual(await p.getAttribute('#pn-kpis .kpi[data-k="maquinas"]', 'href'), '#maquinas');
  // previsto: o fluxo deste mês (o pago e recebido no mês, mais o aberto que vence nele)
  const noMes = d => d.slice(0, 7) === MES;
  const previsto = 2050 - 650 + [[1000, dia(-10)], [500, dia(3)], [150, D_SV]].reduce((t, [v, d]) => t + (noMes(d) ? v : 0), 0) - [[300, dia(-5)], [700, dia(10)]].reduce((t, [v, d]) => t + (noMes(d) ? v : 0), 0);
  assert.strictEqual(await kpi(p, 'previsto'), R(previsto));

  // só a Empresa Alfa
  await p.selectOption('#pn-empresa', ALFA);
  await esperarTexto(p, '#pn-kpis .kpi[data-k="receber"] strong', R(1500));
  assert.strictEqual(await obs(p, 'receber'), R(1000) + ' vencido');
  assert.strictEqual(await kpi(p, 'pagar'), R(300));
  assert.strictEqual(await kpi(p, 'recebido'), R(0));
  assert.strictEqual(await kpi(p, 'pago'), R(400));
  assert.strictEqual(await kpi(p, 'saldo'), R(-400));
  assert.strictEqual(await kpi(p, 'inad'), '66,7%');
  assert.strictEqual(await kpi(p, 'maquinas'), R(0), 'as máquinas não têm empresa');

  // mês passado e últimos 12 meses, todas as empresas
  await p.selectOption('#pn-empresa', '');
  await p.selectOption('#pn-periodo', 'passado');
  await esperarTexto(p, '#pn-kpis .kpi[data-k="recebido"] strong', R(800));
  assert.strictEqual(await kpi(p, 'pago'), R(120));
  assert.strictEqual(await kpi(p, 'receber'), R(1650), 'o aberto não depende do período');
  await p.selectOption('#pn-periodo', '12m');
  await esperarTexto(p, '#pn-kpis .kpi[data-k="recebido"] strong', R(2850));
  assert.strictEqual(await kpi(p, 'pago'), R(1770));
  assert.strictEqual(await colunas(p, 'cat'), 3, 'Combustível, Impostos e Manutenção');
});

teste('gráficos: colunas e barras de cada um, a tabela com os números, o saldo negativo e as máquinas', async () => {
  const ctx = await logado();
  await preparar(ctx);
  await comDespesaPendente(ctx);
  const p = await abrirPainel(ctx);
  await esperarTexto(p, '#pn-kpis', R(1650));
  assert.strictEqual(await colunas(p, 'meses'), 12);
  assert.strictEqual(await colunas(p, 'saldo'), 12);
  assert.strictEqual(await colunas(p, 'venc'), 9, 'o vencido e 8 semanas');
  assert.strictEqual(await colunas(p, 'cat'), 1, 'só Combustível neste mês');
  assert.strictEqual(await colunas(p, 'origem'), 2, 'a conta lançada e as máquinas');
  assert.strictEqual(await colunas(p, 'devedores'), 3);
  assert.strictEqual(await colunas(p, 'mq-meses'), 12);
  assert.strictEqual(await colunas(p, 'mq-maq'), 1);
  for (const id of ['meses', 'saldo', 'venc', 'cat', 'origem', 'devedores', 'mq-meses', 'mq-maq']) {
    assert.strictEqual(await p.getAttribute(`#pn-g-${id} svg`, 'role'), 'img', id + ' é uma imagem');
    assert.ok(await p.locator(`#pn-g-${id} svg title`).count(), id + ' tem título');
    assert.strictEqual(await texto(p, `#pn-g-${id} details summary`), 'Ver os números em tabela');
  }
  assert.strictEqual(await p.locator('#pn-g-meses .legenda span').count(), 2, 'legenda com as 2 séries');
  assert.strictEqual(await p.locator('#pn-g-cat .legenda span').count(), 0, 'uma série só, sem legenda');
  // as tabelas
  const meses = await linhasTabela(p, 'meses');
  assert.strictEqual(meses.length, 12);
  assert.match(meses[11], new RegExp(re(`${R(2050)} ${R(650)}`) + '$'));
  assert.match(meses[10], new RegExp(re(`${R(800)} ${R(120)}`) + '$'));
  const saldo = await linhasTabela(p, 'saldo');
  assert.deepStrictEqual(saldo.slice(-3).map(l => l.split(' de ').pop().replace(/^\d{4} /, '')), [R(-1000), R(-320), R(1080)]);
  assert.ok(await p.locator('#pn-g-saldo svg rect.marca').count() >= 1, 'o saldo negativo desce do zero');
  assert.strictEqual((await linhasTabela(p, 'venc'))[0], `Vencido (antes de hoje) ${R(1000 + (D_SV < HOJE ? 150 : 0))} ${R(300)}`);
  assert.deepStrictEqual(await linhasTabela(p, 'devedores'), [`Cliente Um ${R(1000)} ${R(1000)}`, `Cliente Dois ${R(500)} ${R(0)}`, `Cliente Maq ${R(150)} ${R(D_SV < HOJE ? 150 : 0)}`]);
  assert.deepStrictEqual(await linhasTabela(p, 'origem'), [`Lançadas · Locação ${R(2000)}`, `Máquinas ${R(50)}`]);
  // precisa de atenção: a maior vencida primeiro, a promessa vencida e a despesa para aprovar
  const itens = await p.$$eval('#pn-atencao li', l => l.map(li => li.textContent.replace(/\s+/g, ' ').trim()));
  assert.match(itens[0], /A receber vencida: Frete Norte.*Cliente Um/);
  assert.strictEqual(await p.getAttribute('#pn-atencao li:first-child a', 'href'), '#cobranca');
  assert.ok(itens.some(t => /A pagar vencida: Aluguel do pátio/.test(t)));
  assert.ok(itens.some(t => t.startsWith('Promessa vencida: Cliente Um')), 'a promessa vencida');
  assert.ok(itens.some(t => t.startsWith('Despesas aguardando aprovação') && t.includes(R(45))), 'a despesa para aprovar');
  assert.strictEqual(await p.locator('#pn-atencao a[href="#despesas"]').count(), 1);
  assert.ok(!itens.some(t => t.includes('Conta cancelada')), 'a cancelada não aparece');
  // a empresa muda os gráficos
  await p.selectOption('#pn-empresa', ALFA);
  await esperarTexto(p, '#pn-kpis .kpi[data-k="receber"] strong', R(1500));
  assert.strictEqual(await colunas(p, 'devedores'), 2);
  assert.strictEqual(await colunas(p, 'origem'), 0, 'nada recebido pela Alfa neste mês');
  assert.match(await texto(p, '#pn-g-origem .grafico-box'), /Nada recebido/);
  // o toque mostra os valores
  await p.selectOption('#pn-empresa', '');
  await esperarTexto(p, '#pn-kpis .kpi[data-k="receber"] strong', R(1650));
  await p.locator('#pn-g-devedores svg rect.alvo').first().click();
  await esperarTexto(p, '#pn-g-devedores .dica-graf', 'Cliente Um');
});

teste('Excel com as abas Painel, Por mês, Em aberto e Máquinas; PDF só com o Painel; cabe no celular', async () => {
  const ctx = await logado();
  await preparar(ctx);
  const p = await abrirPainel(ctx);
  await esperarTexto(p, '#pn-kpis', R(1650));
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="pn-excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), `financeiro-painel-${MES}.xlsx`);
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.startsWith('PK'), 'é um zip');
  for (const aba of ['Painel', 'Por mês', 'Em aberto', 'Máquinas']) assert.ok(xlsx.includes(`name="${aba}"`), 'aba ' + aba);
  assert.ok(xlsx.includes('Inadimplência') && xlsx.includes('Precisa de atenção') && xlsx.includes('A receber vencida: Frete Norte'), 'os cartões e a atenção');
  for (const t of ['Frete Sul', 'Aluguel do pátio', 'Peças do guincho', 'Serviço · Retro Painel']) assert.ok(xlsx.includes(t), t + ' em aberto');
  assert.ok(!xlsx.includes('Conta cancelada'), 'a cancelada não vai');
  assert.ok(xlsx.includes('Retro Painel') && xlsx.includes('Por máquina'), 'as máquinas');
  await p.selectOption('#pn-periodo', '12m');
  const [b2] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="pn-excel"]')]);
  assert.strictEqual(b2.suggestedFilename(), `financeiro-painel-${mesAntes(11)}-a-${MES}.xlsx`);
  await p.selectOption('#pn-periodo', 'mes');

  // PDF: o botão abre a impressão; na impressão só o Painel, com os gráficos
  assert.match(await p.getAttribute('[data-acao="pn-pdf"]', 'title'), /Salvar como PDF/);
  await p.evaluate(() => { window.print = () => { window.__imprimiu = (window.__imprimiu || 0) + 1; }; });
  await p.click('[data-acao="pn-pdf"]');
  await p.waitForFunction(() => window.__imprimiu === 1, null, { timeout: 5000 });
  await p.emulateMedia({ media: 'print' });
  assert.match(await texto(p, '#pn-imp-titulo'), /^Painel do Financeiro — .* — todas as empresas$/);
  for (const sel of ['#pn-imp-titulo', '#pn-kpis', '#pn-g-meses svg', '#pn-g-devedores svg', '#pn-g-mq-meses svg', '#pn-atencao']) assert.ok(await p.isVisible(sel), sel + ' aparece na impressão');
  for (const sel of ['nav.abas', '.barra', '#pn-periodo', '#pn-empresa', '[data-acao="pn-excel"]', '[data-acao="pn-pdf"]', '#pn-g-meses details', '#t-contas', '#f-conta']) assert.ok(!(await p.isVisible(sel)), sel + ' some na impressão');
  const pdf = await p.pdf({ format: 'A4', landscape: true });
  assert.ok(pdf.length > 5000 && pdf.subarray(0, 4).toString() === '%PDF', 'gerou o PDF');
  await p.emulateMedia({ media: 'screen' });
  assert.ok(!(await p.isVisible('#pn-imp-titulo')), 'o título da impressão só na impressão');

  // no celular cabe sem rolar para o lado
  await p.setViewportSize({ width: 390, height: 844 });
  await p.click('nav.abas a[data-aba="contas"]');
  await p.click('nav.abas a[data-aba="painel"]'); // desenha de novo na largura do celular
  await p.waitForSelector('#pn-g-meses svg');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390, 'sem rolagem para o lado');
});

teste('sem erros de página', () => {
  assert.deepStrictEqual(errosDePagina, []);
});
