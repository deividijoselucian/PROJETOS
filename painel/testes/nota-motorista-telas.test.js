'use strict';
/* Testes de tela da Nota do motorista, nos Relatórios (Playwright).
   Rodar: node --test painel/testes/nota-motorista-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias, a página dos Relatórios de verdade e os
   dados do DECONTO e do RH já gravados (checklists, pontos e marcações só o servidor grava).
   Nomes, placas e números são inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 26;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-nota-motorista-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'relatorios', 'relatorios.html'), path.join(PUBLICO, 'relatorios.html'));

/* O caso montado à mão, com outubro de 2026 escolhido (agosto a outubro):
   Ana Teste: multa gravíssima (7 pontos) −35; a grave cancelada e a média de julho não contam; sem par no RH;
              consumo no NMA1A11 2,00 km/L contra 2,67 da média do caminhão (25% abaixo) −10 → 55.
   José Exemplo (no RH "JOSE  EXEMPLO", caixa marcada): multa leve (3 pontos) −15; 2 itens reprovados −10;
              2 alertas de jornada (setembro e outubro; o de julho fica fora) −6; consumo igual à média → 69.
   Caio Sem Par: 1 item reprovado (ligado pelo nome no checklist) −5; consumo 4,00 acima da média → 95.
   Davi Caixa Desmarcada: tem alertas no RH, mas a caixa da jornada está desmarcada → 100.
   Fábio Muitas Multas: 3 gravíssimas (21 pontos) −105 → 0 (mínimo).
   Edu Desligado: nada nos 3 meses → fora do ranking. Outro Do RH: sem par no DECONTO → fora. */
const col = lista => Object.fromEntries(lista.map(x => [x.id, x]));
{
  const mot = (id, nome, situacao = 'ativo') => ({ id, nome, situacao });
  const multa = (id, motoristaId, data, gravidade, situacao) => ({ id, veiculoTipo: 'caminhao', veiculoId: 'cam-1', motoristaId, data, gravidade, situacao, valor: 100 });
  const item = (id, resp) => ({ modelo: 'caminhao', id, texto: 'Item ' + id, resp });
  const ck = (id, motoristaId, motorista, data, itens) => ({ id, caminhaoId: 'cam-1', placa: 'NMA1A11', data, hora: '07:00', funcionarioId: '', motorista, motoristaId, itens, origem: 'celular' });
  const ab = (id, caminhaoId, data, km, litros) => ({ id, caminhaoId, data, km, litros, valor: litros * 6, combustivel: 'Diesel S10', tanqueCheio: true });
  const dia = (id, caminhaoId, motoristaId, data, kmInicial, kmFinal) => ({ id, caminhaoId, motoristaId, data, kmInicial, kmFinal });
  fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
    caminhoes: col([{ id: 'cam-1', placa: 'NMA1A11', situacao: 'rodando' }, { id: 'cam-2', placa: 'NMB2B22', situacao: 'rodando' }]),
    motoristas: col([mot('mot-a', 'Ana Teste'), mot('mot-b', 'José Exemplo'), mot('mot-c', 'Caio Sem Par'), mot('mot-d', 'Davi Caixa Desmarcada'), mot('mot-e', 'Edu Desligado', 'desligado'), mot('mot-f', 'Fábio Muitas Multas')]),
    // as multas antigas, que ficaram no DECONTO: contam junto com as do RH (a mu2 está cancelada no RH, e lá vale a do RH)
    multas: col([
      multa('mu2', 'mot-a', '2026-09-11', 'grave', 'aguardando'),
      multa('mu5', 'mot-f', '2026-08-05', 'gravissima', 'paga'), multa('mu6', 'mot-f', '2026-08-06', 'gravissima', 'paga'), multa('mu7', 'mot-f', '2026-08-07', 'gravissima', 'recurso'),
    ]),
    checklists: col([
      ck('ck-1', 'mot-b', 'JOSE  EXEMPLO', '2026-10-03', [item('a', 'ok'), item('b', 'nok'), item('c', 'nok')]),
      ck('ck-2', '', 'caio sem par', '2026-09-15', [item('a', 'nok'), item('b', 'na')]),
      ck('ck-3', 'mot-a', 'Ana Teste', '2026-07-30', [item('a', 'nok')]),
    ]),
    abastecimentos: col([
      ab('ab1', 'cam-1', '2026-08-01', 1000, 300), ab('ab2', 'cam-1', '2026-08-10', 2000, 500), ab('ab3', 'cam-1', '2026-08-25', 3000, 250),
      ab('ab4', 'cam-2', '2026-09-01', 500, 100), ab('ab5', 'cam-2', '2026-09-30', 1500, 400),
    ]),
    dias: col([
      dia('d1', 'cam-1', 'mot-a', '2026-08-02', 1000, 2000), dia('d2', 'cam-1', 'mot-c', '2026-08-20', 2000, 3000),
      dia('d3', 'cam-2', 'mot-b', '2026-09-05', 500, 1500),
    ]),
  }));
  const em = '2026-10-01T10:00:00.000Z';
  const ponto = (fid, data, tipo, hora) => ({ id: `pt-${fid}-${data}-${tipo}`, funcionarioId: fid, tipo, data, hora, em, origem: 'celular' });
  const dia8a12 = (fid, data) => [ponto(fid, data, 'entrada', '08:00'), ponto(fid, data, 'saida', '12:00')]; // sem marcação: 1 alerta
  fs.writeFileSync(path.join(DADOS, 'rh.json'), JSON.stringify({
    funcionarios: col([
      { id: 'f-b', nome: 'JOSE  EXEMPLO', situacao: 'ativo', controlaJornada: true },
      { id: 'f-d', nome: 'Davi Caixa Desmarcada', situacao: 'ativo' },
      { id: 'f-x', nome: 'Outro Do RH', situacao: 'ativo', controlaJornada: true },
    ]),
    pontos: col([...dia8a12('f-b', '2026-07-10'), ...dia8a12('f-b', '2026-09-02'), ...dia8a12('f-b', '2026-10-05'), ...dia8a12('f-x', '2026-10-07'),
      ponto('f-d', '2026-10-06', 'entrada', '08:00'), ponto('f-d', '2026-10-06', 'saida', '15:00')]),
    marcacoes: col([{ id: 'mc-d1', funcionarioId: 'f-d', situacao: 'direcao', data: '2026-10-06', hora: '08:00', em, origem: 'celular' }]),
    multas: col([
      multa('mu1', 'mot-a', '2026-09-10', 'gravissima', 'aguardando'), multa('mu2', 'mot-a', '2026-09-11', 'grave', 'cancelada'), multa('mu3', 'mot-a', '2026-07-20', 'media', 'paga'),
      multa('mu4', 'mot-b', '2026-10-01', 'leve', 'paga'),
    ]),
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
const limpo = s => String(s).replace(/\s+/g, ' ').trim();
// a página com o mês escolhido e a nota já calculada para ele
async function relatorio(ctx, mes = '2026-10') {
  const p = await ctx.newPage();
  await p.goto(BASE + '/relatorios/');
  await p.waitForSelector('#kpis [data-k="km"]', { timeout: 15000 });
  await p.selectOption('#f-mes', mes);
  await p.waitForFunction(m => document.querySelector('#t-nota').dataset.mes === m, mes, { timeout: 15000 });
  return p;
}
const ordem = p => p.$$eval('#t-nota tbody tr[data-mot]', trs => trs.map(t => t.dataset.mot));
const cel = async (p, mot, c) => limpo(await p.$eval(`#t-nota tr[data-mot="${mot}"] td[data-c="${c}"]`, el => el.textContent));

teste('Nota do motorista: o ranking bate com a conta feita à mão', async () => {
  const p = await relatorio(await logado());
  assert.deepStrictEqual(await ordem(p), ['mot-d', 'mot-c', 'mot-b', 'mot-a', 'mot-f'], 'da maior nota para a menor; o desligado sem nada nos 3 meses fica fora');
  const notas = [];
  for (const m of ['mot-d', 'mot-c', 'mot-b', 'mot-a', 'mot-f']) notas.push(await cel(p, m, 'nota'));
  assert.deepStrictEqual(notas, ['100', '95', '69', '55', '0']);
  assert.match(limpo(await p.textContent('#nm-periodo')), /agosto de 2026 a outubro de 2026/i);

  // o detalhe de cada desconto
  assert.match(await cel(p, 'mot-b', 'multas'), /^3 pontos −15$/);
  assert.match(await cel(p, 'mot-b', 'checklist'), /^2 itens reprovados −10$/);
  assert.match(await cel(p, 'mot-b', 'jornada'), /^2 alertas −6$/);
  assert.ok(!(await cel(p, 'mot-b', 'consumo')).includes('−'), 'José no consumo da média: sem desconto');
  assert.match(await cel(p, 'mot-a', 'multas'), /^7 pontos −35$/, 'a cancelada e a de fora dos 3 meses não contam');
  assert.match(await cel(p, 'mot-a', 'checklist'), /^—$/, 'o checklist de julho não conta');
  assert.match(await cel(p, 'mot-a', 'jornada'), /sem par no RH/i);
  const consumoAna = await cel(p, 'mot-a', 'consumo');
  for (const x of ['NMA1A11', '2,00 km/L', '2,67 km/L', '25% abaixo', '−10']) assert.ok(consumoAna.includes(x), `consumo da Ana tem "${x}": ${consumoAna}`);
  assert.match(await cel(p, 'mot-c', 'checklist'), /^1 item reprovado −5$/, 'ligado pelo nome do checklist');
  assert.ok((await cel(p, 'mot-c', 'consumo')).includes('4,00 km/L') && !(await cel(p, 'mot-c', 'consumo')).includes('−'), 'acima da média: sem desconto');
  assert.match(await cel(p, 'mot-d', 'jornada'), /caixa .*desmarcada/i);
  assert.match(await cel(p, 'mot-f', 'multas'), /^21 pontos −105$/);
  assert.ok(limpo(await p.textContent('#nota-motorista')).includes('km/L'), 'a tela explica a conta do consumo');
});

teste('Nota do motorista: troca de mês refaz a conta (setembro a novembro)', async () => {
  const p = await relatorio(await logado(), '2026-11');
  assert.strictEqual(await cel(p, 'mot-a', 'nota'), '65', 'o dia de agosto da Ana saiu: sem o desconto do consumo');
  assert.strictEqual(await cel(p, 'mot-b', 'nota'), '69');
  await p.selectOption('#f-mes', '2026-10');
  await p.waitForFunction(() => document.querySelector('#t-nota').dataset.mes === '2026-10', null, { timeout: 15000 });
  assert.strictEqual(await cel(p, 'mot-a', 'nota'), '55');
});

teste('Nota do motorista: o alerta de hoje não conta (o dia ainda não acabou)', async () => {
  const p = await relatorio(await logado());
  const n = await p.evaluate(() => {
    const rh = { funcionarios: [{ id: 'f-b', nome: 'JOSE  EXEMPLO', controlaJornada: true }] };
    const jor = [{ motoristas: [{ id: 'f-b', nome: 'JOSE  EXEMPLO', dias: [{ data: '2026-10-05', alertas: ['a'] }, { data: '2026-10-06', alertas: ['b', 'c'] }] }] }];
    return calcularNotas(S.F, rh, jor, '2026-08-01', '2026-10-31', '2026-10-06').find(x => x.id === 'mot-b').jornada;
  });
  assert.strictEqual(n, 1);
});

teste('Nota do motorista: Excel', async () => {
  const p = await relatorio(await logado());
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-acao="nota-excel"]')]);
  assert.strictEqual(d.suggestedFilename(), 'nota-motorista-2026-10.xlsx');
  const xlsx = fs.readFileSync(await d.path());
  assert.strictEqual(xlsx.subarray(0, 4).toString('hex'), '504b0304', 'é um zip');
  const txt = xlsx.toString('utf8');
  for (const x of ['name="Nota do motorista"', 'José Exemplo', 'Fábio Muitas Multas', '<v>69</v>', '<v>55</v>', '25% abaixo']) assert.ok(txt.includes(x), 'a planilha tem ' + x);
  assert.ok(!txt.includes('Edu Desligado'), 'o desligado sem nada fica fora');
});

teste('celular 390px: Nota do motorista sem rolagem para o lado', async () => {
  const p = await relatorio(await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }));
  const largura = await p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(largura <= 390, 'largura: ' + largura);
});

teste('Nota do motorista: sem a jornada do RH a seção avisa e o resto funciona', async () => {
  const ctx = await logado();
  await ctx.route('**/rh/api/jornada*', r => r.abort());
  const p = await ctx.newPage();
  await p.goto(BASE + '/relatorios/');
  await p.waitForFunction(() => /Não consegui carregar/.test(document.querySelector('#t-nota').textContent), null, { timeout: 15000 });
  assert.strictEqual(await p.locator('#t-nota tr[data-mot]').count(), 0, 'sem a jornada não mostra nota pela metade');
  assert.ok(await p.isVisible('#kpis [data-k="km"]'), 'o resto da página aparece');
});
