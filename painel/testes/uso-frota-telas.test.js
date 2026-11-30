'use strict';
/* Testes de tela da seção "Uso da frota" dos Relatórios (Playwright).
   Rodar: node --test painel/testes/uso-frota-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade.
   Empresas, placas e números são inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 14;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-uso-frota-telas-'));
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
  const ctx = await logado();
  await semear(ctx);
  await ctx.close();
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
async function lote(ctx, sis, ops) {
  const r = await ctx.request.post(`${BASE}/${sis}/api/lote`, { data: { ops: ops.map(([col, obj]) => ({ tipo: 'set', col, obj })) } });
  assert.strictEqual(r.status(), 200, 'lote em ' + sis);
}
const CRIADO = '2026-11-01T10:00:00.000Z';

/* Outubro de 2026: 31 dias, 4 domingos (4, 11, 18, 25) → 27 dias disponíveis.
   cam-c: nada lançado → 0 de 27 = 0% (sobrando).
   op-z (só no Controle): 1 operação → 1 de 27 = 4% (sobrando), 1 h de munck.
   cam-a: dias no DECONTO em 1, 2, 5, 6 e operações em 2 (dia repetido), 7 e 7 de novo → 5 dias = 19% (sobrando);
          horas 4 + 2,5 + 1 = 7,5.
   cam-d: 14 dias no DECONTO → 14 de 27 = 52% (nem sobrando nem no limite).
   cam-b: DECONTO em todos os dias de semana e sábados menos o 31; operação no 31 e num domingo (4) pelo caminhão do
          Controle de mesma placa → 28 de 27 = 104% (no limite; o domingo trabalhado conta).
   semi-1 tem manutenção no mês mas não é caminhão; cam-fora está fora e sem lançamento: nenhum dos dois aparece. */
const MES = '2026-10';
const DISPONIVEIS = 27;
const diaOut = d => '2026-10-' + String(d).padStart(2, '0');
async function semear(ctx) {
  const cam = (id, placa, empresa, extra) => ['caminhoes', Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', empresa, criadoEm: CRIADO }, extra)];
  const dia = (id, caminhaoId, d) => ['dias', { id, caminhaoId, data: diaOut(d), kmInicial: 1000, kmFinal: 1100, motoristaId: '' }];
  const semDomingo = Array.from({ length: 31 }, (_, i) => i + 1).filter(d => new Date(2026, 9, d).getDay() !== 0);
  await lote(ctx, 'frota', [
    cam('cam-a', 'UFA1A11', 'Alfa Teste', { apelido: 'Munck Grande' }), cam('cam-b', 'UFB2B22', 'Beta Teste'),
    cam('cam-c', 'UFC3C33', 'Beta Teste'), cam('cam-d', 'UFD4D44', 'Beta Teste'),
    cam('cam-fora', 'UFF5F55', 'Beta Teste', { situacao: 'fora' }),
    ['semirreboques', { id: 'semi-1', placa: 'UFS6S66', tipo: 'Graneleiro', situacao: 'rodando', empresa: 'Beta Teste', criadoEm: CRIADO }],
    ['manutencoes', { id: 'm1', veiculoTipo: 'semirreboque', veiculoId: 'semi-1', data: diaOut(9), tipo: 'Freios', valor: 200 }],
    ...[1, 2, 5, 6].map(d => dia('da' + d, 'cam-a', d)),
    ...semDomingo.slice(0, 14).map(d => dia('dd' + d, 'cam-d', d)),
    ...semDomingo.filter(d => d !== 31).map(d => dia('db' + d, 'cam-b', d)),
    ['dias', { id: 'db-set', caminhaoId: 'cam-b', data: '2026-09-30', kmInicial: 1000, kmFinal: 1100, motoristaId: '' }],
  ]);
  const op = (id, caminhaoId, d, extra) => ['km', Object.assign({ id, caminhaoId, data: diaOut(d), valor: 100, pago: true, cliente: 'Cliente Exemplo', kmInicial: 0, kmFinal: 10 }, extra)];
  await lote(ctx, 'operacao', [
    ['caminhoes', { id: 'cam-a', placa: 'UFA1A11', situacao: 'ativo' }],
    ['caminhoes', { id: 'op-b', placa: 'ufb-2b22', situacao: 'ativo' }],
    ['caminhoes', { id: 'op-z', placa: 'ZZZ9Z99', situacao: 'ativo' }],
    op('o1', 'cam-a', 2, { horimetroInicial: 10, horimetroFinal: 14 }),
    op('o2', 'cam-a', 7, { horimetroInicial: 14, horimetroFinal: 16.5 }),
    op('o3', 'cam-a', 7, { horimetroInicial: 16.5, horimetroFinal: 17.5 }),
    op('o4', 'op-b', 31), op('o5', 'op-b', 4),
    op('o6', 'op-z', 9, { horimetroInicial: 0, horimetroFinal: 1 }),
  ]);
}
const limpo = s => String(s).replace(/\s/g, ' ').trim();
const celula = async (p, chave, c) => limpo(await p.$eval(`#t-uso tr[data-chave="${chave}"] td[data-c="${c}"]`, el => el.textContent));
async function relatorio(ctx, mes = MES) {
  const p = await ctx.newPage();
  await p.goto(BASE + '/relatorios/');
  await p.waitForSelector('#kpis [data-k="km"]', { timeout: 15000 });
  await p.selectOption('#f-mes', mes);
  await p.waitForSelector('#t-uso tbody tr', { timeout: 5000 });
  return p;
}

teste('Uso da frota: dias trabalhados, disponíveis, taxa e horas batem com a conta feita à mão', async () => {
  const p = await relatorio(await logado());
  assert.match(limpo(await p.textContent('#uso-frota h2')), /Uso da frota/);
  const linha = async ch => [await celula(p, ch, 'trab'), await celula(p, ch, 'disp'), await celula(p, ch, 'taxa'), await celula(p, ch, 'horas'), await celula(p, ch, 'situacao')];
  assert.deepStrictEqual(await linha('cam-c'), ['0', String(DISPONIVEIS), '0%', '0 h', 'Sobrando']);
  assert.deepStrictEqual(await linha('op:op-z'), ['1', String(DISPONIVEIS), '4%', '1 h', 'Sobrando']);
  assert.deepStrictEqual(await linha('cam-a'), ['5', String(DISPONIVEIS), '19%', '7,5 h', 'Sobrando'], 'o mesmo dia no DECONTO e no Controle conta uma vez');
  assert.deepStrictEqual(await linha('cam-d'), ['14', String(DISPONIVEIS), '52%', '0 h', '']);
  assert.deepStrictEqual(await linha('cam-b'), ['28', String(DISPONIVEIS), '104%', '0 h', 'No limite'], 'caminhão do Controle pela placa e domingo trabalhado');
});

teste('Uso da frota: do menos usado para o mais usado, só caminhões', async () => {
  const p = await relatorio(await logado());
  assert.deepStrictEqual(await p.$$eval('#t-uso tbody tr', trs => trs.map(t => t.dataset.chave)), ['cam-c', 'op:op-z', 'cam-a', 'cam-d', 'cam-b']);
  assert.ok(limpo(await p.textContent('#t-uso tr[data-chave="op:op-z"]')).includes('Só no Controle'));
});

teste('Uso da frota: segue o filtro de empresa e o mês', async () => {
  const p = await relatorio(await logado());
  await p.selectOption('#f-empresa', 'Alfa Teste');
  assert.deepStrictEqual(await p.$$eval('#t-uso tbody tr', trs => trs.map(t => t.dataset.chave)), ['cam-a']);
  await p.selectOption('#f-empresa', '');
  await p.selectOption('#f-mes', '2026-09');
  assert.strictEqual(await celula(p, 'cam-b', 'trab'), '1', 'setembro: só o dia 30');
  assert.strictEqual(await celula(p, 'cam-b', 'disp'), '26', 'setembro: 30 dias menos 4 domingos');
});

teste('Uso da frota: no mês de hoje, os dias disponíveis vão até hoje', async () => {
  const h = new Date();
  let n = 0;
  for (let d = 1; d <= h.getDate(); d++) if (new Date(h.getFullYear(), h.getMonth(), d).getDay() !== 0) n++;
  const mes = h.getFullYear() + '-' + String(h.getMonth() + 1).padStart(2, '0');
  const p = await relatorio(await logado(), mes);
  assert.strictEqual(await celula(p, 'cam-c', 'disp'), String(n));
});

teste('Uso da frota: vai para o Excel', async () => {
  const p = await relatorio(await logado());
  const [d] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('[data-acao="excel"]')]);
  const txt = fs.readFileSync(await d.path()).toString('utf8');
  assert.ok(txt.includes('name="Uso da frota"'), 'aba Uso da frota');
  for (const x of ['Dias trabalhados', 'Dias disponíveis', 'No limite', 'UFB2B22', '<v>28</v>', '<v>18.52</v>', '<v>103.7</v>', '<v>7.5</v>']) assert.ok(txt.includes(x), 'a planilha tem ' + x);
});
