'use strict';
/* Testes de tela dos indicadores, gráficos, Excel e PDF dos Relatórios (Playwright).
   Rodar: node --test painel/testes/relatorios-graficos.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade.
   Empresas, placas, motoristas e números são inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 99;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-relatorios-graficos-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'relatorios', 'relatorios.html'), path.join(PUBLICO, 'relatorios.html'));

/* O mesmo caso de outubro de 2026 dos testes dos Relatórios (relatorios-telas), mais motoristas e um março cheio:
   Todas: faturado 5.000; combustível 3.520 + manutenção 600 = custo 4.120; resultado 880; margem 17,6%.
          Setembro: faturado 999, custo 600, resultado 399 (margem 39,9%).
   Por empresa: Alfa 680, Sem empresa 400, Beta −200 (Ômega não tem nada no mês).
   Por veículo (sem os zerados): cam-a1 1.400, op-z 500, cam-s1 −100, semi-1 −200, cam-a2 −720.
   Uso (27 dias disponíveis): cam-a1 2, cam-a2 1, cam-b1 1, cam-s1 0, op-z 1, cam-apagado 1 → 6 caminhões, 5 trabalharam,
          6 ÷ 162 = 3,7% → 4%. Setembro: 4 caminhões, 2 dias ÷ (4 × 26) = 2%.
   Nota (agosto a outubro, todas as empresas): Ana 100; Carla 2 itens reprovados → 90; Bruno multa grave (5 pontos) → 75;
          média 265 ÷ 3 = 88,3.
   Março: 17 caminhões "fora" da empresa Muitos Teste, cada um com um abastecimento de 100 a 1.700 → o gráfico por
          caminhão mostra 15 (sem os de 100 e 200). */
const CRIADO = '2026-11-01T10:00:00.000Z';
const col = lista => Object.fromEntries(lista.map(x => [x.id, x]));
const MUITOS = Array.from({ length: 17 }, (_, i) => ({ id: 'cam-m' + i, placa: 'MU' + String.fromCharCode(65 + i) + '1A' + String(i + 1).padStart(2, '0'), valor: 100 * (i + 1) }));
{
  const cam = (id, placa, empresa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', empresa, criadoEm: CRIADO }, extra);
  const dia = (id, caminhaoId, data, kmInicial, kmFinal) => ({ id, caminhaoId, data, kmInicial, kmFinal, motoristaId: '' });
  const ab = (id, caminhaoId, data, litros, valor, extra) => Object.assign({ id, caminhaoId, data, litros, valor, combustivel: 'Diesel S10' }, extra);
  const item = (id, resp) => ({ modelo: 'caminhao', id, texto: 'Item ' + id, resp });
  fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
    caminhoes: col([
      cam('cam-a1', 'AAA1A11', 'Alfa Transportes', { apelido: 'Grande 1' }), cam('cam-a2', 'AAA2A22', 'Alfa Transportes'),
      cam('cam-b1', 'BBB1B11', 'Beta Serviços'), cam('cam-s1', 'SSS1S11', ''),
      ...MUITOS.map(m => cam(m.id, m.placa, 'Muitos Teste', { situacao: 'fora' })),
    ]),
    semirreboques: col([
      { id: 'semi-1', placa: 'RRR1R11', tipo: 'Graneleiro', situacao: 'rodando', empresa: '  beta  serviços ', criadoEm: CRIADO },
      { id: 'semi-2', placa: 'RRR2R22', tipo: 'Graneleiro', situacao: 'rodando', empresa: 'Ômega <S&A>', criadoEm: CRIADO },
    ]),
    motoristas: col([{ id: 'mot-1', nome: 'Ana Gráfico', situacao: 'ativo' }, { id: 'mot-2', nome: 'Bruno Gráfico', situacao: 'ativo' }, { id: 'mot-3', nome: 'Carla Gráfico', situacao: 'ativo' }]),
    multas: col([{ id: 'mu-1', veiculoTipo: 'caminhao', veiculoId: 'cam-a1', motoristaId: 'mot-2', data: '2026-10-02', gravidade: 'grave', situacao: 'paga', valor: 100 }]),
    checklists: col([{ id: 'ck-1', caminhaoId: 'cam-a1', placa: 'AAA1A11', data: '2026-09-15', hora: '07:00', funcionarioId: '', motorista: 'Carla Gráfico', motoristaId: 'mot-3', itens: [item('a', 'nok'), item('b', 'nok'), item('c', 'ok')], origem: 'celular' }]),
    dias: col([
      dia('d1', 'cam-a1', '2026-10-05', 10000, 10400), dia('d2', 'cam-a1', '2026-10-06', 10400, 10600), dia('d3', 'cam-a2', '2026-10-07', 5000, 5300),
      dia('d4', 'cam-b1', '2026-10-08', 20000, 20500), dia('d5', 'cam-a1', '2026-09-30', 9000, 10000), dia('d6', 'cam-s1', '2026-06-10', 7000, 7000),
    ]),
    abastecimentos: col([
      ab('ab1', 'cam-a1', '2026-09-30', 100, 600, { km: 10000, tanqueCheio: true }), ab('ab2', 'cam-a1', '2026-10-06', 200, 1200, { km: 10600, tanqueCheio: true }),
      ab('ab3', 'cam-a1', '2026-10-06', 20, 100, { combustivel: 'Arla 32' }), ab('ab4', 'cam-a2', '2026-10-07', 120, 720), ab('ab5', 'cam-b1', '2026-10-08', 250, 1500),
      ...MUITOS.map(m => ab('ab-' + m.id, m.id, '2026-03-10', 10, m.valor)),
    ]),
    manutencoes: col([
      { id: 'm1', veiculoTipo: 'caminhao', veiculoId: 'cam-a1', data: '2026-10-10', tipo: 'Revisão', valor: 300 },
      { id: 'm2', veiculoTipo: 'semirreboque', veiculoId: 'semi-1', data: '2026-10-11', tipo: 'Freios', valor: 200 },
      { id: 'm3', veiculoTipo: 'caminhao', veiculoId: 'cam-s1', data: '2026-10-12', tipo: 'Pneu', valor: 100 },
    ]),
  }));
  const op = (id, caminhaoId, data, valor, pago, extra) => Object.assign({ id, caminhaoId, data, valor, pago, cliente: 'Cliente Teste', kmInicial: 0, kmFinal: 50 }, extra);
  fs.writeFileSync(path.join(DADOS, 'operacao.json'), JSON.stringify({
    caminhoes: col([{ id: 'cam-a1', placa: 'QQQ0Q00', situacao: 'ativo' }, { id: 'op-x', placa: 'BBB-1B11', situacao: 'ativo' }, { id: 'op-z', placa: 'ZZZ9Z99', situacao: 'ativo' }]),
    km: col([
      op('o1', 'cam-a1', '2026-10-05', 2000, true, { horimetroInicial: 10, horimetroFinal: 14 }),
      op('o2', 'cam-a1', '2026-10-06', 1000, false, { horimetroInicial: 14, horimetroFinal: 16.5 }),
      op('o3', 'op-x', '2026-10-08', 1500, false), op('o4', 'op-z', '2026-10-09', 500, true, { horimetroInicial: 0, horimetroFinal: 1 }),
      op('o5', 'op-x', '2026-09-20', 999, false), op('o6', 'cam-apagado', '2026-10-20', null, false),
    ]),
    manutencoes: col([{ id: 'mc1', caminhaoId: 'cam-a1', data: '2026-10-15', tipo: 'Munck', valor: 400 }]),
  }));
}

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
before(async () => {
  await new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
// a página no mês escolhido, com a nota do motorista (que vem do RH depois) já calculada
async function relatorio(ctx, mes = '2026-10') {
  const p = await ctx.newPage();
  await p.goto(BASE + '/relatorios/');
  await p.waitForSelector('#kpis [data-k="km"]', { timeout: 15000 });
  await p.selectOption('#f-mes', mes);
  await p.waitForFunction(m => document.querySelector('#t-nota').dataset.mes === m, mes, { timeout: 15000 });
  return p;
}
const brl = n => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(n).replace(/\s/g, ' ');
const pct = n => new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(n) + '%';
const limpo = s => String(s).replace(/\s+/g, ' ').trim();
const kpi = async (p, k) => limpo(await p.$eval(`#kpis [data-k="${k}"] .kpi-val`, el => el.textContent));
const kpiSub = async (p, k) => limpo(await p.$eval(`#kpis [data-k="${k}"] .kpi-sub`, el => el.textContent));
const marcas = (p, sel) => p.locator(`${sel} svg[role="img"] g.col`).count();
const linhas = (p, sel) => p.$$eval(sel + ' tbody tr', trs => trs.map(t => [...t.cells].map(c => c.textContent.replace(/\s+/g, ' ').trim()).join(' | ')));
const celulaTfoot = async (p, c) => limpo(await p.$eval(`#t-empresas tfoot td[data-c="${c}"]`, el => el.textContent));

teste('Indicadores: faturado, custo, resultado, margem, caminhões, uso e nota batem com as tabelas', async () => {
  const p = await relatorio(await logado());
  assert.strictEqual(await kpi(p, 'faturado'), brl(5000));
  assert.strictEqual(await kpi(p, 'gasto'), brl(4120), 'custo = combustível + manutenção');
  assert.match(await kpiSub(p, 'gasto'), new RegExp('Mês anterior: ' + brl(600).replace('$', '\\$')));
  assert.strictEqual(await kpi(p, 'resultado'), brl(880));
  assert.strictEqual(await kpi(p, 'margem'), pct(17.6));
  assert.match(await kpiSub(p, 'margem'), new RegExp('Mês anterior: ' + pct(39.9)));
  assert.strictEqual(await kpi(p, 'ativos'), '6');
  assert.match(await kpiSub(p, 'ativos'), /^5 trabalharam no mês$/);
  assert.strictEqual(await kpi(p, 'uso'), '4%');
  assert.strictEqual(await kpiSub(p, 'uso'), 'Mês anterior: 2%');
  assert.strictEqual(await kpi(p, 'nota'), '88,3');
  assert.match(await kpiSub(p, 'nota'), /3 motoristas/);
  // os mesmos números das tabelas de baixo
  assert.strictEqual(await kpi(p, 'faturado'), await celulaTfoot(p, 'faturado'));
  assert.strictEqual(await kpi(p, 'resultado'), await celulaTfoot(p, 'resultado'));
  assert.strictEqual(await kpi(p, 'comb'), await celulaTfoot(p, 'comb'));
  assert.strictEqual(await kpi(p, 'manut'), await celulaTfoot(p, 'manut'));
  const naTabela = await p.$$eval('#t-uso tbody tr', trs => trs.map(t => t.querySelector('[data-c="trab"]').textContent));
  assert.strictEqual(naTabela.length, 6, 'caminhões ativos = as linhas do Uso da frota');
  assert.strictEqual(naTabela.filter(x => x !== '0').length, 5);
  assert.deepStrictEqual(await p.$$eval('#t-nota tbody tr td[data-c="nota"]', tds => tds.map(t => t.textContent)), ['100', '90', '75']);
  // os índices de antes continuam
  for (const k of ['km', 'litros', 'comb', 'precoL', 'kml', 'manut', 'custo', 'ops', 'receber', 'horas']) assert.strictEqual(await p.locator(`#kpis [data-k="${k}"]`).count(), 1, k);
  const ordem = await p.$$eval('#kpis .kpi', ks => ks.map(k => k.dataset.k));
  assert.deepStrictEqual(ordem.slice(0, 7), ['faturado', 'gasto', 'resultado', 'margem', 'ativos', 'uso', 'nota'], 'os principais primeiro');
});

teste('Gráficos logo depois dos indicadores, antes de qualquer tabela, com legenda e tabela dos números', async () => {
  const p = await relatorio(await logado());
  assert.strictEqual(await p.evaluate(() => document.querySelector('#kpis').nextElementSibling.id), 'graficos');
  const ok = await p.evaluate(() => {
    const caixas = [...document.querySelectorAll('.grafico-box')], ultima = caixas[caixas.length - 1];
    const tabelas = [...document.querySelectorAll('table')].filter(t => !t.closest('details'));
    return { n: caixas.length, antes: tabelas.filter(t => t.compareDocumentPosition(ultima) & Node.DOCUMENT_POSITION_FOLLOWING).map(t => t.id) };
  });
  assert.strictEqual(ok.n, 6, 'seis gráficos');
  assert.deepStrictEqual(ok.antes, [], 'nenhuma tabela aberta antes do último gráfico');
  for (const g of ['#g-fcr', '#g-comb', '#g-emp', '#g-cam', '#g-uso', '#g-nota']) {
    assert.ok(limpo(await p.textContent(g + ' figcaption')).length > 10, g + ': legenda do gráfico');
    assert.strictEqual(limpo(await p.textContent(g + ' details summary')), 'Ver os números em tabela', g);
    assert.ok((await p.getAttribute(g + ' svg[role="img"]', 'aria-label')).length > 5, g + ': nome para leitor de tela');
  }
  assert.strictEqual(await p.locator('#g-fcr .legenda span').count(), 4, 'faturado, custo, resultado e resultado negativo');
  assert.strictEqual(await p.locator('#g-comb .legenda span').count(), 2);
  assert.strictEqual(await p.isVisible('#tb-fcr'), false, 'a tabela fica fechada até pedir');
  await p.click('#g-fcr summary');
  assert.strictEqual(await p.isVisible('#tb-fcr'), true);
});

teste('Gráficos: uma coluna ou barra por mês, empresa, caminhão e motorista, com os números das tabelas', async () => {
  const p = await relatorio(await logado());
  // a. faturado × custo × resultado, 12 meses
  assert.strictEqual(await marcas(p, '#gr-fcr'), 12);
  assert.strictEqual((await linhas(p, '#tb-fcr')).pop(), `Outubro de 2026 | ${brl(5000)} | ${brl(4120)} | ${brl(880)} | ${pct(17.6)}`);
  assert.strictEqual((await linhas(p, '#tb-fcr'))[10], `Setembro de 2026 | ${brl(999)} | ${brl(600)} | ${brl(399)} | ${pct(39.9)}`);
  assert.strictEqual(await marcas(p, '#g-meses'), 12, 'o gráfico de combustível e manutenção continua');
  // b. resultado por empresa, do melhor para o pior; o negativo em outra cor
  assert.strictEqual(await marcas(p, '#gr-emp'), 3);
  assert.deepStrictEqual(await linhas(p, '#tb-emp'), [
    `Alfa Transportes | ${brl(3000)} | ${brl(2320)} | ${brl(680)} | ${pct(22.7)}`,
    `Sem empresa | ${brl(500)} | ${brl(100)} | ${brl(400)} | ${pct(80)}`,
    `Beta Serviços | ${brl(1500)} | ${brl(1700)} | ${brl(-200)} | ${pct(-13.3)}`]);
  assert.deepStrictEqual(await p.$$eval('#gr-emp g.col .marca', ms => ms.map(m => m.getAttribute('fill'))), ['var(--s-res)', 'var(--s-res)', 'var(--s-neg)']);
  // c. resultado por caminhão (sem os zerados)
  assert.strictEqual(await marcas(p, '#gr-cam'), 5);
  assert.deepStrictEqual((await linhas(p, '#tb-cam')).map(l => l.split(' | ')[0] + ' ' + l.split(' | ').pop()),
    [`AAA1A11 ${brl(1400)}`, `ZZZ9Z99 ${brl(500)}`, `SSS1S11 ${brl(-100)}`, `RRR1R11 ${brl(-200)}`, `AAA2A22 ${brl(-720)}`]);
  // d. uso da frota, com as linhas de 50% e 90%
  assert.strictEqual(await marcas(p, '#gr-uso'), 6);
  assert.strictEqual(await p.locator('#gr-uso svg line.ref').count(), 2);
  assert.deepStrictEqual(await p.$$eval('#gr-uso svg text.ref-rot', ts => ts.map(t => t.textContent)), ['50%', '90%']);
  assert.deepStrictEqual((await linhas(p, '#tb-uso-g')).map(l => l.split(' | ')[0] + ' ' + l.split(' | ')[3]),
    await p.$$eval('#t-uso tbody tr', trs => trs.map(t => t.querySelector('.placa').textContent + ' ' + t.querySelector('[data-c="taxa"]').textContent)), 'na ordem da tabela Uso da frota');
  // e. nota do motorista
  assert.strictEqual(await marcas(p, '#gr-nota'), 3);
  assert.deepStrictEqual(await linhas(p, '#tb-nota-g'), ['Ana Gráfico | 100', 'Carla Gráfico | 90', 'Bruno Gráfico | 75']);
  // a dica de cada barra
  await p.locator('#gr-emp g.col').last().locator('.alvo').hover();
  assert.match(limpo(await p.textContent('#gr-emp .dica-graf')), /Beta Serviços.*Resultado: -?R\$/);
});

teste('Resultado por caminhão: só os 15 mais longe do zero', async () => {
  const p = await relatorio(await logado(), '2026-03');
  assert.strictEqual(await marcas(p, '#gr-cam'), 15);
  const placas = (await linhas(p, '#tb-cam')).map(l => l.split(' | ')[0]);
  assert.strictEqual(placas.length, 15);
  assert.strictEqual(placas[0], 'MUC1A03', 'o menos negativo em cima');
  assert.strictEqual(placas[14], 'MUQ1A17', 'o pior embaixo');
  assert.ok(!placas.includes('MUA1A01') && !placas.includes('MUB1A02'), 'os dois mais perto do zero ficam fora');
});

teste('Filtro de empresa: indicadores e gráficos só da empresa (a nota é de todas)', async () => {
  const p = await relatorio(await logado());
  await p.selectOption('#f-empresa', 'Beta Serviços');
  assert.deepStrictEqual([await kpi(p, 'faturado'), await kpi(p, 'gasto'), await kpi(p, 'resultado'), await kpi(p, 'margem'), await kpi(p, 'ativos'), await kpi(p, 'uso'), await kpi(p, 'nota')],
    [brl(1500), brl(1700), brl(-200), pct(-13.3), '1', '4%', '88,3']);
  assert.ok(await p.$eval('#kpis [data-k="margem"] .kpi-val', el => el.classList.contains('neg')), 'margem negativa em vermelho');
  assert.strictEqual(await marcas(p, '#gr-fcr'), 12);
  assert.strictEqual(await marcas(p, '#gr-emp'), 1);
  assert.deepStrictEqual((await linhas(p, '#tb-cam')).map(l => l.split(' | ')[0]), ['RRR1R11'], 'o caminhão zerado fica fora, o semirreboque entra');
  assert.strictEqual(await marcas(p, '#gr-uso'), 1);
  assert.strictEqual(await marcas(p, '#gr-nota'), 3);
  assert.strictEqual((await linhas(p, '#tb-fcr'))[10], `Setembro de 2026 | ${brl(999)} | ${brl(0)} | ${brl(999)} | ${pct(100)}`, 'os 12 meses seguem o filtro');
  await p.selectOption('#f-empresa', '');
  assert.strictEqual(await kpi(p, 'gasto'), brl(4120), 'volta para todas');
  assert.strictEqual(await marcas(p, '#gr-emp'), 3);
});

teste('Baixar relatório (Excel): Resumo, Por caminhão, Uso da frota, Nota do motorista e Por mês', async () => {
  const p = await relatorio(await logado());
  assert.strictEqual(limpo(await p.textContent('[data-acao="excel"]')), 'Baixar relatório (Excel)');
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-acao="excel"]')]);
  assert.strictEqual(d.suggestedFilename(), 'relatorios-2026-10.xlsx');
  const txt = fs.readFileSync(await d.path()).toString('utf8');
  assert.deepStrictEqual([...txt.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]), ['Resumo', 'Por caminhão', 'Uso da frota', 'Nota do motorista', 'Por mês']);
  for (const x of ['Outubro de 2026', 'Todas as empresas', 'Custo (combustível + manutenção)', '<v>4120</v>', 'Margem (%)', '<v>17.6</v>', 'Caminhões ativos', 'Taxa de uso da frota (%)', '<v>3.7</v>',
    'Nota média dos motoristas', '<v>88.33</v>', 'Alfa Transportes', '<v>-200</v>', 'Ana Gráfico', 'Bruno Gráfico', 'AAA1A11', 'Dias trabalhados', 'Setembro de 2026', '<v>39.94</v>']) assert.ok(txt.includes(x), 'a planilha tem ' + x);
});

teste('Baixar PDF: imprime indicadores, gráficos e tabelas, sem barra, filtros e botões, e as tabelas cabem no A4', async () => {
  const p = await relatorio(await logado({ colorScheme: 'dark' }));
  await p.evaluate(() => { window.print = () => { window.__imprimiu = document.documentElement.getAttribute('data-theme'); }; });
  await p.click('[data-acao="pdf"]');
  assert.strictEqual(await p.evaluate(() => window.__imprimiu), 'light', 'imprime no tema claro');
  await p.setViewportSize({ width: 1047, height: 740 }); // A4 deitado sem as margens de 10 mm
  await p.emulateMedia({ media: 'print' });
  for (const sel of ['#titulo-mes', '#kpis', '#gr-fcr svg', '#g-meses svg', '#gr-emp svg', '#gr-cam svg', '#gr-uso svg', '#gr-nota svg', '#t-empresas', '#t-caminhoes', '#t-uso', '#t-nota']) assert.ok(await p.isVisible(sel), sel + ' sai na impressão');
  for (const sel of ['.barra', '#f-mes', '#f-empresa', '[data-acao="excel"]', '[data-acao="pdf"]', '[data-acao="nota-excel"]', '#g-fcr summary']) assert.ok(!(await p.isVisible(sel)), sel + ' não sai na impressão');
  assert.deepStrictEqual(await p.$$eval('.graf', gs => [...new Set(gs.map(g => getComputedStyle(g).breakInside))]), ['avoid'], 'gráfico não se parte entre páginas');
  assert.deepStrictEqual(await p.$$eval('#kpis .kpi.destaque, .legenda i', els => [...new Set(els.map(e => getComputedStyle(e).printColorAdjust))]), ['exact'], 'o cartão do resultado e as cores da legenda saem no papel');
  const largas = await p.$$eval('.tabela-box', bs => bs.filter(b => b.offsetParent && b.firstElementChild.offsetWidth > b.clientWidth + 1).map(b => b.firstElementChild.id));
  assert.deepStrictEqual(largas, [], 'as tabelas cabem na largura do A4');
  const pdf = await p.pdf({ format: 'A4', preferCSSPageSize: true });
  assert.ok(pdf.length > 5000 && pdf.subarray(0, 4).toString() === '%PDF', 'PDF gerado');
  await p.emulateMedia({ media: 'screen' });
});

teste('Dentro do Claude o botão Baixar PDF some (lá não há impressão)', async () => {
  const ctx = await logado();
  await ctx.addInitScript(() => { window.claude = {}; });
  const p = await relatorio(ctx);
  assert.strictEqual(await p.isVisible('[data-acao="pdf"]'), false);
  assert.strictEqual(await p.isVisible('[data-acao="excel"]'), true);
});

teste('As tabelas de antes continuam iguais embaixo dos gráficos', async () => {
  const p = await relatorio(await logado());
  assert.strictEqual(await p.locator('#t-empresas tbody tr').count(), 3);
  assert.strictEqual(await p.locator('#t-caminhoes tbody tr').count(), 7);
  assert.strictEqual(await p.locator('#t-uso tbody tr').count(), 6);
  assert.strictEqual(await p.locator('#t-nota tbody tr').count(), 3);
  assert.strictEqual(await p.locator('#t-meses tbody tr').count(), 12, 'os 12 meses viraram a tabela do gráfico');
  assert.strictEqual(limpo(await p.$eval('#t-caminhoes tr[data-chave="cam-a1"] td[data-c="resultado"]', el => el.textContent)), brl(1400));
  assert.ok(await p.isVisible('#nota-resultado'));
});

teste('Celular 390px: indicadores e gráficos cabem na largura', async () => {
  const p = await relatorio(await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }));
  for (const sel of ['#gr-fcr svg', '#gr-emp svg', '#gr-cam svg', '#gr-uso svg', '#gr-nota svg']) assert.ok(await p.isVisible(sel), sel);
  const largura = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(largura <= 390, 'largura: ' + largura);
});

teste('Sem a jornada do RH: a nota avisa e o resto dos gráficos aparece', async () => {
  const ctx = await logado();
  await ctx.route('**/rh/api/jornada*', r => r.abort());
  const p = await ctx.newPage();
  await p.goto(BASE + '/relatorios/');
  await p.waitForFunction(() => /Não consegui carregar/.test(document.querySelector('#t-nota').textContent), null, { timeout: 15000 });
  assert.strictEqual(await kpi(p, 'nota'), '—');
  assert.match(limpo(await p.textContent('#gr-nota')), /Não consegui carregar/);
  assert.ok(await p.isVisible('#gr-fcr svg'));
});

teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
