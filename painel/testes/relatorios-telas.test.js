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
fs.copyFileSync(path.join(RAIZ, 'relatorios', 'relatorios.html'), path.join(PUBLICO, 'relatorios.html'));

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

// ---------- Relatórios: o caso montado à mão (outubro de 2026; setembro é o mês anterior) ----------
/* Conta feita à mão, por empresa, em outubro:
   Alfa: km 600 + 300 = 900; diesel 200 + 120 = 320 L; combustível 1200 + 100 (Arla) + 720 = 2020; manutenção 300;
         km/L 600 ÷ 200 = 3,00 (do tanque cheio de 30/09 ao de 06/10); custo (2020 + 300) ÷ 900 = 2,58;
         operações 2, faturado 3000, a receber 1000, horas 4 + 2,5; resultado 3000 − 2020 − 300 = 680; manutenção no Controle 400 (à parte).
   Beta: km 500; 250 L; combustível 1500; manutenção 200 (do semirreboque); km/L 500 ÷ 250 = 2,00 (nunca marcou tanque cheio);
         custo 1700 ÷ 500 = 3,40; operação 1 (pela placa), faturado 1500, a receber 1500; resultado 1500 − 1500 − 200 = −200.
   Sem empresa: manutenção 100; operações 2 (uma de caminhão apagado, sem valor), faturado 500, horas 1; resultado 400.
   Todas: km 1400; 570 L; combustível 3520; preço do litro 3420 ÷ 570 = 6,00; km/L 3,00; manutenção 600; custo 4120 ÷ 1400 = 2,94;
          operações 5; faturado 5000; a receber 2500; horas 7,5; resultado 880. Setembro: 1000 km e faturado 999. */
const MES = '2026-10';
const brl = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n).replace(/\s/g, ' ');
const limpo = s => String(s).replace(/\s/g, ' ').trim();
const kpi = async (p, k) => limpo(await p.$eval(`#kpis [data-k="${k}"] .kpi-val`, el => el.textContent));
const kpiSub = async (p, k) => limpo(await p.$eval(`#kpis [data-k="${k}"] .kpi-sub`, el => el.textContent));
const celula = async (p, sel, c) => limpo(await p.$eval(`${sel} td[data-c="${c}"]`, el => el.textContent));
async function semear(ctx) {
  const cam = (id, placa, empresa, extra) => ['caminhoes', Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', empresa, criadoEm: CRIADO }, extra)];
  const dia = (id, caminhaoId, data, kmInicial, kmFinal) => ['dias', { id, caminhaoId, data, kmInicial, kmFinal, motoristaId: '' }];
  const ab = (id, caminhaoId, data, litros, valor, extra) => ['abastecimentos', Object.assign({ id, caminhaoId, data, litros, valor, combustivel: 'Diesel S10' }, extra)];
  await lote(ctx, 'frota', [
    cam('cam-a1', 'AAA1A11', 'Alfa Transportes', { apelido: 'Grande 1' }), cam('cam-a2', 'AAA2A22', 'Alfa Transportes'),
    cam('cam-b1', 'BBB1B11', 'Beta Serviços'), cam('cam-s1', 'SSS1S11', ''),
    ['semirreboques', { id: 'semi-1', placa: 'RRR1R11', tipo: 'Graneleiro', situacao: 'rodando', empresa: '  beta  serviços ', criadoEm: CRIADO }],
    ['semirreboques', { id: 'semi-2', placa: 'RRR2R22', tipo: 'Graneleiro', situacao: 'rodando', empresa: 'Ômega <S&A>', criadoEm: CRIADO }],
    dia('d1', 'cam-a1', '2026-10-05', 10000, 10400), dia('d2', 'cam-a1', '2026-10-06', 10400, 10600), dia('d3', 'cam-a2', '2026-10-07', 5000, 5300),
    dia('d4', 'cam-b1', '2026-10-08', 20000, 20500), dia('d5', 'cam-a1', '2026-09-30', 9000, 10000), dia('d6', 'cam-s1', '2026-06-10', 7000, 7000),
    ab('ab1', 'cam-a1', '2026-09-30', 100, 600, { km: 10000, tanqueCheio: true }), ab('ab2', 'cam-a1', '2026-10-06', 200, 1200, { km: 10600, tanqueCheio: true }),
    ab('ab3', 'cam-a1', '2026-10-06', 20, 100, { combustivel: 'Arla 32' }), ab('ab4', 'cam-a2', '2026-10-07', 120, 720), ab('ab5', 'cam-b1', '2026-10-08', 250, 1500),
    ['manutencoes', { id: 'm1', veiculoTipo: 'caminhao', veiculoId: 'cam-a1', data: '2026-10-10', tipo: 'Revisão', servico: 100, valor: 300, pecas: [{ origem: 'comprada', nome: 'Filtro', qtd: 1, valor: 200 }] }],
    ['manutencoes', { id: 'm2', veiculoTipo: 'semirreboque', veiculoId: 'semi-1', data: '2026-10-11', tipo: 'Freios', valor: 200 }],
    ['manutencoes', { id: 'm3', veiculoTipo: 'caminhao', veiculoId: 'cam-s1', data: '2026-10-12', tipo: 'Pneu', valor: 100 }],
  ]);
  const op = (id, caminhaoId, data, valor, pago, extra) => ['km', Object.assign({ id, caminhaoId, data, valor, pago, cliente: 'Cliente Teste', kmInicial: 0, kmFinal: 50 }, extra)];
  await lote(ctx, 'operacao', [
    ['caminhoes', { id: 'cam-a1', placa: 'QQQ0Q00', situacao: 'ativo' }],
    ['caminhoes', { id: 'op-x', placa: 'BBB-1B11', situacao: 'ativo' }],
    ['caminhoes', { id: 'op-z', placa: 'ZZZ9Z99', situacao: 'ativo' }],
    op('o1', 'cam-a1', '2026-10-05', 2000, true, { horimetroInicial: 10, horimetroFinal: 14 }),
    op('o2', 'cam-a1', '2026-10-06', 1000, false, { horimetroInicial: 14, horimetroFinal: 16.5 }),
    op('o3', 'op-x', '2026-10-08', 1500, false), op('o4', 'op-z', '2026-10-09', 500, true, { horimetroInicial: 0, horimetroFinal: 1 }),
    op('o5', 'op-x', '2026-09-20', 999, false), op('o6', 'cam-apagado', '2026-10-20', null, false),
    ['manutencoes', { id: 'mc1', caminhaoId: 'cam-a1', data: '2026-10-15', tipo: 'Munck', valor: 400 }],
  ]);
}
async function relatorio(ctx, mes = MES) {
  const p = await abrir(ctx, '/relatorios/');
  await p.waitForSelector('#kpis [data-k="km"]', { timeout: 15000 });
  await p.selectOption('#f-mes', mes);
  return p;
}

teste('Relatórios: os índices do mês batem com a conta feita à mão', async () => {
  const ctx = await logado();
  await semear(ctx);
  const p = await relatorio(ctx);
  const esperado = { km: '1.400 km', litros: '570 L', comb: brl(3520), precoL: brl(6), kml: '3,00 km/L', manut: brl(600), custo: brl(4120 / 1400) + '/km',
    ops: '5', faturado: brl(5000), receber: brl(2500), horas: '7,5 h', resultado: brl(880) };
  for (const [k, v] of Object.entries(esperado)) assert.strictEqual(await kpi(p, k), v, k);
  assert.strictEqual(await kpiSub(p, 'km'), 'Mês anterior: 1.000 km');
  assert.strictEqual(await kpiSub(p, 'faturado'), 'Mês anterior: ' + brl(999));
  assert.ok(limpo(await p.textContent('#manut-controle')).includes(brl(400)), 'a manutenção do Controle aparece à parte');
  assert.match(await p.textContent('#nota-resultado'), /valor dos dias do DECONTO/);
  assert.doesNotMatch(await p.textContent('#nota-resultado'), /ainda não entra/);

  const alfa = '#t-empresas tr[data-empresa="Alfa Transportes"]', beta = '#t-empresas tr[data-empresa="Beta Serviços"]', sem = '#t-empresas tr[data-empresa="Sem empresa"]';
  assert.deepStrictEqual([await celula(p, alfa, 'km'), await celula(p, alfa, 'kml'), await celula(p, alfa, 'custo'), await celula(p, alfa, 'resultado'), await celula(p, alfa, 'manutControle')],
    ['900 km', '3,00 km/L', brl(2320 / 900) + '/km', brl(680), brl(400)]);
  assert.deepStrictEqual([await celula(p, beta, 'km'), await celula(p, beta, 'kml'), await celula(p, beta, 'custo'), await celula(p, beta, 'manut'), await celula(p, beta, 'resultado')],
    ['500 km', '2,00 km/L', brl(3.4) + '/km', brl(200), brl(-200)]);
  assert.deepStrictEqual([await celula(p, sem, 'custo'), await celula(p, sem, 'ops'), await celula(p, sem, 'resultado')], ['—', '2', brl(400)]);
  assert.strictEqual(await p.locator('#t-empresas tbody tr[data-empresa]').last().getAttribute('data-empresa'), 'Sem empresa', 'Sem empresa por último');
  assert.strictEqual(await celula(p, '#t-empresas tfoot tr', 'resultado'), brl(880), 'total da tabela');
});

teste('Relatórios: nada é contado duas vezes', async () => {
  const p = await relatorio(await logado());
  const r = await p.evaluate(mes => {
    const { linhas } = calcular(S.F, S.C, mes);
    const t = somar(linhas, S.F, mes);
    const soma = (lista, k) => lista.reduce((s, l) => s + l[k], 0);
    const porEmpresa = [...new Set(linhas.map(l => l.empresa))].map(e => somar(linhas.filter(l => l.empresa === e), S.F, mes));
    const k = ['km', 'comb', 'manut', 'faturado', 'ops', 'horas', 'manutControle'];
    return { t, linhas: Object.fromEntries(k.map(x => [x, soma(linhas, x)])), empresas: Object.fromEntries(k.map(x => [x, soma(porEmpresa, x)])), n: linhas.length };
  }, MES);
  for (const k of Object.keys(r.linhas)) {
    assert.strictEqual(r.linhas[k], r.t[k], 'linhas × total: ' + k);
    assert.strictEqual(r.empresas[k], r.t[k], 'empresas × total: ' + k);
  }
  assert.strictEqual(r.t.km, 1400, 'o km das operações do Controle não entra');
  assert.strictEqual(r.t.manut, 600, 'a manutenção do Controle não entra na manutenção');
  assert.strictEqual(r.t.manutControle, 400, 'mas aparece à parte');
  assert.strictEqual(r.t.faturado, 5000);
  assert.strictEqual(await p.locator('#t-caminhoes tbody tr').count(), r.n, 'uma linha por veículo');
  assert.strictEqual(await p.locator('#t-caminhoes tr[data-chave="op:op-x"]').count(), 0, 'o caminhão do Controle achado pela placa não vira outra linha');
});

teste('Relatórios: o filtro de empresa mostra só a empresa', async () => {
  const p = await relatorio(await logado());
  await p.selectOption('#f-empresa', 'Beta Serviços');
  assert.strictEqual(await kpi(p, 'km'), '500 km');
  assert.strictEqual(await kpi(p, 'faturado'), brl(1500));
  assert.strictEqual(await kpi(p, 'resultado'), brl(-200));
  assert.deepStrictEqual((await p.$$eval('#t-caminhoes tbody tr', trs => trs.map(t => t.dataset.chave))).sort(), ['cam-b1', 'semi:semi-1']);
  assert.deepStrictEqual(await p.$$eval('#t-empresas tbody tr', trs => trs.map(t => t.dataset.empresa)), ['Beta Serviços']);
  await p.selectOption('#f-empresa', '');
  assert.strictEqual(await kpi(p, 'km'), '1.400 km', 'volta para todas');
});

teste('Relatórios: o caminhão do Controle acha a empresa pelo id, senão pela placa', async () => {
  const p = await relatorio(await logado());
  const a1 = '#t-caminhoes tr[data-chave="cam-a1"]', b1 = '#t-caminhoes tr[data-chave="cam-b1"]';
  assert.deepStrictEqual([await celula(p, a1, 'empresa'), await celula(p, a1, 'faturado'), await celula(p, a1, 'horas'), await celula(p, a1, 'ops')], ['Alfa Transportes', brl(3000), '6,5 h', '2']);
  assert.ok(limpo(await p.textContent(a1)).includes('AAA-1A11') || limpo(await p.textContent(a1)).includes('AAA1A11'), 'a placa é a do DECONTO');
  assert.deepStrictEqual([await celula(p, b1, 'empresa'), await celula(p, b1, 'faturado')], ['Beta Serviços', brl(1500)]);
  assert.strictEqual(await celula(p, '#t-caminhoes tr[data-chave="op:op-z"]', 'empresa'), 'Sem empresa');
  assert.strictEqual(await celula(p, '#t-caminhoes tr[data-chave="op:cam-apagado"]', 'empresa'), 'Sem empresa', 'operação de caminhão apagado');
});

teste('Relatórios: mês sem lançamento e nome de empresa com < e &', async () => {
  const p = await relatorio(await logado(), '2026-08');
  for (const k of ['kml', 'custo', 'precoL']) assert.strictEqual(await kpi(p, k), '—', k);
  assert.strictEqual(await kpi(p, 'km'), '0 km');
  assert.strictEqual(await kpi(p, 'resultado'), brl(0));
  const nomes = await p.$$eval('#f-empresa option', os => os.map(o => o.textContent));
  assert.ok(nomes.includes('Ômega <S&A>'), 'o nome aparece como foi escrito: ' + nomes);
  assert.strictEqual(nomes.filter(n => /beta/i.test(n)).length, 1, 'Beta com outra grafia é a mesma empresa');
  assert.strictEqual(nomes[nomes.length - 1], 'Sem empresa');
});

teste('Relatórios: 12 meses e Excel', async () => {
  const p = await relatorio(await logado());
  assert.strictEqual(await p.locator('#t-meses tbody tr').count(), 12, 'doze meses');
  assert.strictEqual(await p.locator('#t-meses tbody tr').last().getAttribute('data-mes'), '2026-10', 'termina no mês escolhido');
  assert.strictEqual(await p.locator('#t-meses tbody tr').first().getAttribute('data-mes'), '2025-11', 'começa onze meses antes');
  assert.strictEqual(await celula(p, '#t-meses tr[data-mes="2026-10"]', 'faturado'), brl(5000));
  assert.strictEqual(await celula(p, '#t-meses tr[data-mes="2026-10"]', 'resultado'), brl(880));
  assert.strictEqual(await celula(p, '#t-meses tr[data-mes="2026-09"]', 'km'), '1.000 km');
  assert.ok(await p.locator('#g-meses svg').count() === 1, 'o gráfico foi desenhado');
  await p.selectOption('#f-empresa', 'Beta Serviços');
  assert.strictEqual(await celula(p, '#t-meses tr[data-mes="2026-09"]', 'faturado'), brl(999), 'os 12 meses seguem o filtro de empresa');
  await p.selectOption('#f-empresa', '');

  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-acao="excel"]')]);
  assert.strictEqual(d.suggestedFilename(), 'relatorios-2026-10.xlsx');
  const xlsx = fs.readFileSync(await d.path());
  assert.strictEqual(xlsx.subarray(0, 4).toString('hex'), '504b0304', 'é um zip');
  const txt = xlsx.toString('utf8');
  for (const aba of ['Resumo', 'Por caminhão', 'Por mês']) assert.ok(txt.includes(`name="${aba}"`), 'aba ' + aba); // a tabela por empresa fica no Resumo
  for (const x of ['Alfa Transportes', 'Beta Serviços', 'Sem empresa', 'AAA1A11', '<v>1400</v>', '<v>5000</v>', '<v>880</v>', '<v>-200</v>', '<v>2500</v>']) assert.ok(txt.includes(x), 'a planilha tem ' + x);
});

teste('celular 390px: Relatórios sem rolagem para o lado', async () => {
  const p = await relatorio(await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }));
  const largura = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(largura <= 390, 'largura: ' + largura);
});

teste('Relatórios: sem os dados do Controle a página avisa', async () => {
  const ctx = await logado();
  await ctx.route('**/operacao/api/dados', r => r.abort());
  const p = await abrir(ctx, '/relatorios/');
  await p.waitForSelector('#erro:not([hidden])', { timeout: 15000 });
  assert.match(await p.textContent('#erro'), /Não consegui carregar/);
});

/* Receita do DECONTO, em julho de 2026 (mês só deste teste; o caminhão novo é de uma empresa só dele):
   dias 1.200,50 (a receber) + 800 (recebido) e uma operação do Controle de 500 (a receber);
   faturado 2.500,50; a receber 1.700,50; combustível 300; resultado 2.200,50. A operação conta, o dia não. */
teste('Relatórios: o valor dos dias do DECONTO entra no faturado, no a receber e no resultado', async () => {
  const ctx = await logado();
  await lote(ctx, 'frota', [
    ['caminhoes', { id: 'cam-rec', placa: 'REC7J77', tipo: 'Truck', situacao: 'rodando', empresa: 'Receita Exemplo', criadoEm: CRIADO }],
    ['dias', { id: 'd-rec1', caminhaoId: 'cam-rec', data: '2026-07-10', kmInicial: 100, kmFinal: 200, motoristaId: '', cliente: 'Cliente Exemplo', valor: 1200.5 }],
    ['dias', { id: 'd-rec2', caminhaoId: 'cam-rec', data: '2026-07-11', kmInicial: 200, kmFinal: 300, motoristaId: '', cliente: 'Cliente Exemplo', valor: 800, recebidoEm: '2026-07-20' }],
    ['dias', { id: 'd-rec3', caminhaoId: 'cam-rec', data: '2026-07-12', kmInicial: 300, kmFinal: 400, motoristaId: '', valor: null }],
    ['abastecimentos', { id: 'ab-rec', caminhaoId: 'cam-rec', data: '2026-07-11', litros: 50, valor: 300, combustivel: 'Diesel S10' }],
  ]);
  await lote(ctx, 'operacao', [['km', { id: 'o-rec', caminhaoId: 'cam-rec', data: '2026-07-12', valor: 500, pago: false, cliente: 'Cliente Teste', kmInicial: 0, kmFinal: 10 }]]);
  const p = await relatorio(ctx, '2026-07');
  await p.selectOption('#f-empresa', 'Receita Exemplo');
  assert.deepStrictEqual([await kpi(p, 'faturado'), await kpi(p, 'receber'), await kpi(p, 'resultado'), await kpi(p, 'ops')], [brl(2500.5), brl(1700.5), brl(2200.5), '1']);
  assert.deepStrictEqual([await celula(p, '#t-caminhoes tr[data-chave="cam-rec"]', 'faturado'), await celula(p, '#t-caminhoes tr[data-chave="cam-rec"]', 'resultado')], [brl(2500.5), brl(2200.5)]);
  assert.strictEqual(await celula(p, '#t-meses tr[data-mes="2026-07"]', 'faturado'), brl(2500.5), 'os 12 meses também');
});

/* Contrato mensal de locação, em maio de 2026 (mês e empresa só deste teste): contrato de 11 a 31/05 = 21 de 31 dias,
   mensal 3.100 → 2.100 e 31 h → 21 h incluídas; usou 15 + 10 = 25 h → 4 h × 100 = 400 → 2.500, ainda não recebido.
   A operação de dentro (1.000) não soma; a de antes do contrato (600, a receber) e a de outro cliente (200, paga) somam.
   Faturado 2.500 + 600 + 200 = 3.300; a receber 2.500 + 600 = 3.100; operações 4; horas 25. */
teste('Relatórios: contrato mensal: o faturado do caminhão no mês é o valor do contrato, sem as operações de dentro', async () => {
  const ctx = await logado();
  await lote(ctx, 'frota', [['caminhoes', { id: 'cam-ctr', placa: 'CTR5E55', tipo: 'Truck', situacao: 'rodando', empresa: 'Contrato Exemplo', criadoEm: CRIADO }]]);
  const op = (id, data, valor, extra) => ['km', Object.assign({ id, caminhaoId: 'cam-ctr', data, valor, pago: false, cliente: 'Cliente Exemplo', kmInicial: 0, kmFinal: 10 }, extra)];
  await lote(ctx, 'operacao', [
    ['contratos', { id: 'ctr-rel', cliente: 'cliente exemplo', caminhaoId: 'cam-ctr', inicio: '2026-05-11', fim: '2026-05-31', valorMensal: 3100, horasIncluidas: 31, valorHoraExcedente: 100, diaVencimento: 10 }],
    op('o-ctr1', '2026-05-12', 1000, { horimetroInicial: 0, horimetroFinal: 15 }), op('o-ctr2', '2026-05-20', null, { horimetroInicial: 15, horimetroFinal: 25 }),
    op('o-antes', '2026-05-05', 600), op('o-outro', '2026-05-15', 200, { cliente: 'Outro Cliente Teste', pago: true }),
  ]);
  const p = await relatorio(ctx, '2026-05');
  await p.selectOption('#f-empresa', 'Contrato Exemplo');
  assert.deepStrictEqual([await kpi(p, 'faturado'), await kpi(p, 'receber'), await kpi(p, 'ops'), await kpi(p, 'horas')], [brl(3300), brl(3100), '4', '25 h']);
  assert.strictEqual(await celula(p, '#t-caminhoes tr[data-chave="cam-ctr"]', 'faturado'), brl(3300));
  assert.strictEqual(await celula(p, '#t-meses tr[data-mes="2026-05"]', 'faturado'), brl(3300), 'os 12 meses também');
  await p.selectOption('#f-mes', '2026-06');
  assert.strictEqual(await kpi(p, 'faturado'), brl(0), 'depois do fim, nada');
});
