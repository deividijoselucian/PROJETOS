'use strict';
/* Testes de tela dos Pneus do DECONTO (Playwright): cadastro pelo número de fogo, movimentos dentro do pneu
   (montar, desmontar, rodízio, recapagem, sucata), um lugar com um pneu só, km rodado (caminhão pelo km da
   montagem e da desmontagem; semirreboque pelos dias engatado), custo por km com a recapagem, avisos de sulco
   no Painel, mapa do veículo, filtros, Excel e o "Baixar tudo". Rodar: node --test painel/testes/pneus-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: trinta portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 30;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-pneus-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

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
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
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
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/frota/api/dados/${col}/${obj.id}`, obj);
const gravados = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).pneus || [];
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', kmInicial: 0, criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const pneu = (id, fogo, extra) => Object.assign({ id, fogo, marca: 'Marca Exemplo', modelo: 'Modelo X', medida: '295/80 R22,5', dot: '2524', tipo: 'novo', compraData: dia(-400), compraValor: 2000,
  fornecedor: 'Fornecedor Exemplo', sulcoInicial: 18, movs: [], sulcos: [], criadoEm: new Date().toISOString() }, extra);
let nMov = 0;
const montar = (data, veiculoTipo, veiculoId, posicao, km = null) => ({ id: 'pm-t' + (++nMov), tipo: 'montar', data, veiculoTipo, veiculoId, posicao, km });
const sulco = (data, mm) => ({ id: 'ps-t' + (++nMov), data, mm, km: null });
/* linha da lista com o nº de fogo */
const linhaPneu = (p, fogo) => p.$$eval('#t-pneus tbody tr', (ls, f) => { const l = ls.find(x => x.querySelector('td').textContent.trim() === f); return l ? l.textContent.replace(/\s+/g, ' ') : ''; }, fogo);
async function lancar(p, campos) {
  await limparToast(p);
  for (const [sel, v] of campos) {
    if (await p.$eval(sel, el => el.tagName) === 'SELECT') await p.selectOption(sel, v); else await p.fill(sel, v);
  }
  await p.click('#f-pneu-mov button[type="submit"]');
}
const abrirMovs = async (p, id) => { await p.click(`#t-pneus [data-acao="pneu-movs"][data-alvo="pneus:${id}"]`); await p.waitForSelector('#f-pneu-mov', { state: 'visible' }); };
const tiposDoForm = p => p.$$eval('#pm-tipo option', os => os.map(o => o.value));

teste('cadastrar; um lugar tem um pneu só; km rodado com montagem, rodízio e desmontagem; mapa do veículo', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-pn1', 'PNA1A01', { kmInicial: 100000 }));
  await gravar(ctx, 'pneus', pneu('pn-2', 'F-002'));
  const p = await abrir(ctx, '/frota/#pneus');
  assert.strictEqual(await p.getAttribute('.aba[data-aba="pneus"]', 'aria-selected'), 'true');
  await p.fill('#pn-fogo', ' f-001 ');
  await p.fill('#pn-marca', 'Marca Exemplo');
  await p.fill('#pn-modelo', 'Modelo X');
  await p.fill('#pn-medida', '295/80 R22,5');
  await p.fill('#pn-dot', '2524');
  await p.selectOption('#pn-tipo', 'novo');
  await p.fill('#pn-cdata', dia(-30));
  await p.fill('#pn-cvalor', '2.000,00');
  await p.fill('#pn-forn', 'Fornecedor Exemplo');
  await p.fill('#pn-sulco', '18');
  await p.click('#f-pneu button[type="submit"]');
  await esperarToast(p, 'Pneu salvo');
  const a = (await gravados(ctx)).find(x => x.fogo === 'F-001');
  assert.ok(a, 'gravado com o nº de fogo em maiúsculas');
  assert.deepStrictEqual([a.marca, a.modelo, a.medida, a.dot, a.tipo, a.compraData, a.compraValor, a.fornecedor, a.sulcoInicial, a.movs, a.sulcos],
    ['Marca Exemplo', 'Modelo X', '295/80 R22,5', '2524', 'novo', dia(-30), 2000, 'Fornecedor Exemplo', 18, [], []]);
  // o nº de fogo é único
  await p.fill('#pn-fogo', 'F-002');
  await p.click('#f-pneu button[type="submit"]');
  await esperarTexto(p, '#f-pneu .f-msg', 'Já existe um pneu com o nº de fogo F-002');

  // montar o F-001 no 1º eixo esquerdo
  await esperarTexto(p, '#t-pneus', 'F-001');
  await abrirMovs(p, a.id);
  assert.match(await p.textContent('#pn-mov-tit'), /F-001/);
  assert.deepStrictEqual(await tiposDoForm(p), ['montar', 'montagem', 'conserto', 'recapagem', 'sucata'], 'em estoque');
  await lancar(p, [['#pm-tipo', 'montar'], ['#pm-veic', 'caminhao:cam-pn1'], ['#pm-pos', '1E'], ['#pm-km', '100.000']]);
  await esperarToast(p, 'Movimento salvo');
  let g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.data, m.veiculoTipo, m.veiculoId, m.posicao, m.km]), [['montar', dia(0), 'caminhao', 'cam-pn1', '1E', 100000]]);
  assert.deepStrictEqual(await tiposDoForm(p), ['desmontar', 'rodizio', 'conserto'], 'montado');

  // o F-002 não entra no lugar do F-001; no 1º eixo direito sim (km em branco: o km atual do caminhão)
  await p.click('[data-acao="pneu-fechar"]');
  await abrirMovs(p, 'pn-2');
  await lancar(p, [['#pm-tipo', 'montar'], ['#pm-veic', 'caminhao:cam-pn1'], ['#pm-pos', '1E']]);
  await esperarTexto(p, '#f-pneu-mov .f-msg', 'Nessa posição já está o pneu F-001');
  assert.strictEqual((await gravados(ctx)).find(x => x.id === 'pn-2').movs.length, 0);
  await lancar(p, [['#pm-pos', '1D']]);
  await esperarToast(p, 'Movimento salvo');
  g = (await gravados(ctx)).find(x => x.id === 'pn-2');
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.posicao, m.km]), [['montar', '1D', 100000]]);

  // rodízio do F-001: não para o lugar do F-002; para o 2º eixo, sim
  await abrirMovs(p, a.id);
  await lancar(p, [['#pm-tipo', 'rodizio'], ['#pm-pos', '1D'], ['#pm-km', '101.000']]);
  await esperarTexto(p, '#f-pneu-mov .f-msg', 'Nessa posição já está o pneu F-002');
  await lancar(p, [['#pm-pos', '2EE']]);
  await esperarToast(p, 'Movimento salvo');
  // o caminhão roda até 103.000
  await gravar(ctx, 'dias', { id: 'dia-pn1', data: dia(0), caminhaoId: 'cam-pn1', motoristaId: '', semirreboqueId: '', kmInicial: 101000, kmFinal: 103000 });
  await p.reload();
  await p.waitForFunction(() => document.querySelector('#estado').textContent.trim() === 'Salvo no servidor');
  await abrirMovs(p, a.id);
  // desmontar com menos km que o da montagem não pode
  await lancar(p, [['#pm-tipo', 'desmontar'], ['#pm-km', '100.500'], ['#pm-motivo', 'Desgaste']]);
  await esperarTexto(p, '#f-pneu-mov .f-msg', 'não pode ser menor');
  await lancar(p, [['#pm-km', '102.000']]);
  await esperarToast(p, 'Movimento salvo');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.posicao || '', m.posicaoAnt || '', m.km, m.motivo || '']),
    [['montar', '1E', '', 100000, ''], ['rodizio', '2EE', '1E', 101000, ''], ['desmontar', '', '', 102000, 'Desgaste']]);

  // km rodado: 1.000 no 1º eixo + 1.000 no 2º; o F-002 montado agora: 103.000 − 100.000
  await esperarTexto(p, '#t-pneus', 'Em estoque');
  assert.match(await linhaPneu(p, 'F-001'), /Em estoque.*2\.000 km.*R\$ 1,00\/km/);
  assert.match(await linhaPneu(p, 'F-002'), /PNA1A01.*1º eixo direito.*3\.000 km/);
  assert.match(semEspaco(await p.textContent('#t-pneu-movs')), /Rodízio.*1º eixo esquerdo → 2º eixo esquerdo externo/);

  // mapa do caminhão (Truck: 1 eixo simples, 2 duplos e o estepe)
  await p.selectOption('#pn-mapa-veic', 'caminhao:cam-pn1');
  await esperarTexto(p, '#t-pneu-mapa', 'F-002');
  const mapa = await p.$$eval('#t-pneu-mapa tbody tr', ls => ls.map(l => [l.cells[0].textContent.trim(), l.cells[1].textContent.replace(/\s+/g, ' ').trim()]));
  assert.strictEqual(mapa.length, 11);
  assert.deepStrictEqual(mapa.map(x => x[0]), ['1º eixo esquerdo', '1º eixo direito', '2º eixo esquerdo externo', '2º eixo esquerdo interno', '2º eixo direito interno', '2º eixo direito externo',
    '3º eixo esquerdo externo', '3º eixo esquerdo interno', '3º eixo direito interno', '3º eixo direito externo', 'Estepe']);
  assert.match(mapa[1][1], /^F-002/);
  assert.match(mapa[0][1], /Vazia/);

  // apagar o último movimento: o F-001 volta para o 2º eixo
  await p.click('#t-pneu-movs [data-acao="apagar"]');
  await p.click('#t-pneu-movs [data-acao="pneu-apagar-mov"]');
  await esperarToast(p, 'Movimento apagado');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual(g.movs.map(m => m.tipo), ['montar', 'rodizio']);
  await esperarTexto(p, '#t-pneu-mapa', 'F-001');
  assert.match(await linhaPneu(p, 'F-001'), /2º eixo esquerdo externo.*3\.000 km/);

  // medição de sulco
  await p.fill('#ps-mm', '12,5');
  await p.fill('#ps-km', '103.000');
  await limparToast(p);
  await p.click('#f-pneu-sulco button[type="submit"]');
  await esperarToast(p, 'Medição salva');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual(g.sulcos.map(s => [s.data, s.mm, s.km]), [[dia(0), 12.5, 103000]]);
  await esperarTexto(p, '#t-pneu-sulcos', '12,5 mm');
  assert.match(await linhaPneu(p, 'F-001'), /12,5 mm/);

  // corrigir o cadastro: os movimentos e as medições ficam
  await p.click(`#t-pneus [data-acao="editar"][data-alvo="pneus:${a.id}"]`);
  assert.strictEqual(await p.inputValue('#pn-fogo'), 'F-001');
  await p.fill('#pn-modelo', 'Modelo Y');
  await limparToast(p);
  await p.click('#f-pneu button[type="submit"]');
  await esperarToast(p, 'Pneu salvo');
  g = (await gravados(ctx)).find(x => x.id === a.id);
  assert.deepStrictEqual([g.modelo, g.movs.length, g.sulcos.length], ['Modelo Y', 2, 1]);
});

teste('semirreboque: km dos dias engatado; recapagem entra no custo por km', async () => {
  const ctx = await logado();
  await gravar(ctx, 'semirreboques', { id: 'semi-pn2', placa: 'PNC3C03', tipo: 'Graneleiro', eixos: '2', situacao: 'rodando', empresa: 'Transportes Exemplo' });
  await gravar(ctx, 'caminhoes', caminhao('cam-pn2', 'PNB2B02', { tipo: 'Cavalo mecânico 6x2', semirreboqueId: 'semi-pn2' }));
  for (const [n, semiId, ini, fim] of [[-10, 'semi-pn2', 1000, 1500], [-6, 'semi-pn2', 1500, 1800], [-4, '', 1800, 2000], [-3, 'semi-pn2', 2000, 2100], [-2, 'semi-pn2', 2100, 2400]]) {
    await gravar(ctx, 'dias', { id: 'dia-pn2' + n, data: dia(n), caminhaoId: 'cam-pn2', motoristaId: '', semirreboqueId: semiId, kmInicial: ini, kmFinal: fim });
  }
  // montado no dia −6 e desmontado no −2: contam o −6 (300) e o −3 (100); o −4 foi sem o semirreboque
  await gravar(ctx, 'pneus', pneu('pn-10', 'F-010', { compraValor: 1500, movs: [montar(dia(-6), 'semirreboque', 'semi-pn2', '1EE'), { id: 'pm-t-d10', tipo: 'desmontar', data: dia(-2), km: null, motivo: 'Furo' }] }));
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'F-010');
  assert.match(await linhaPneu(p, 'F-010'), /Em estoque.*400 km.*R\$ 3,75\/km/);

  await abrirMovs(p, 'pn-10');
  await lancar(p, [['#pm-tipo', 'recapagem'], ['#pm-data', dia(-2)], ['#pm-recap', 'Recapadora Exemplo']]);
  await esperarToast(p, 'Movimento salvo');
  await esperarTexto(p, '#t-pneus', 'Na recapagem');
  assert.deepStrictEqual(await tiposDoForm(p), ['volta'], 'na recapagem só pode voltar');
  await lancar(p, [['#pm-tipo', 'volta'], ['#pm-data', dia(-1)], ['#pm-custo', '500,00']]);
  await esperarToast(p, 'Movimento salvo');
  let g = (await gravados(ctx)).find(x => x.id === 'pn-10');
  assert.strictEqual(g.movs.length, 3, 'a volta fecha a mesma recapagem');
  const r = g.movs[2];
  assert.deepStrictEqual([r.tipo, r.data, r.voltouEm, r.custo, r.recapadora], ['recapagem', dia(-2), dia(-1), 500, 'Recapadora Exemplo']);
  // (1.500 + 500) ÷ 400 km
  await esperarTexto(p, '#t-pneus', 'R$ 5,00/km');
  assert.match(await linhaPneu(p, 'F-010'), /Em estoque.*400 km.*R\$ 5,00\/km/);

  // monta de novo no semirreboque: não pede km
  await lancar(p, [['#pm-tipo', 'montar'], ['#pm-veic', 'semirreboque:semi-pn2']]);
  await p.waitForFunction(() => document.querySelector('#pm-km').closest('.campo').hidden);
  await lancar(p, [['#pm-pos', '1EE']]);
  await esperarToast(p, 'Movimento salvo');
  g = (await gravados(ctx)).find(x => x.id === 'pn-10');
  assert.deepStrictEqual([g.movs[3].tipo, g.movs[3].veiculoTipo, g.movs[3].posicao, g.movs[3].km], ['montar', 'semirreboque', '1EE', null]);
  // montado agora: entram os dias de hoje em diante com o semirreboque engatado
  await gravar(ctx, 'dias', { id: 'dia-pn2-0', data: dia(0), caminhaoId: 'cam-pn2', motoristaId: '', semirreboqueId: 'semi-pn2', kmInicial: 2400, kmFinal: 2500 });
  await p.reload();
  await esperarTexto(p, '#t-pneus', 'F-010');
  assert.match(await linhaPneu(p, 'F-010'), /PNC3C03.*1º eixo esquerdo externo.*500 km.*R\$ 4,00\/km/);
  await p.selectOption('#pn-mapa-veic', 'semirreboque:semi-pn2');
  await esperarTexto(p, '#t-pneu-mapa', 'F-010');
  assert.strictEqual(await p.$$eval('#t-pneu-mapa tbody tr', ls => ls.length), 9, '2 eixos duplos e o estepe');

  // sucata: só desmontado
  await abrirMovs(p, 'pn-10');
  assert.ok(!(await tiposDoForm(p)).includes('sucata'));
  await lancar(p, [['#pm-tipo', 'desmontar'], ['#pm-motivo', 'Corte lateral']]);
  await esperarToast(p, 'Movimento salvo');
  await lancar(p, [['#pm-tipo', 'sucata'], ['#pm-motivo', 'Corte lateral']]);
  await esperarToast(p, 'Movimento salvo');
  await esperarTexto(p, '#t-pneus', 'Descartado');
  assert.ok(await p.isHidden('#f-pneu-mov'), 'sucata não tem mais movimento');
});

teste('avisos no Painel: sulco no limite das Configurações e montado sem medição há mais de 90 dias', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-pn3', 'PND4D04', { kmInicial: 50000 }));
  const m = (n, pos) => montar(dia(n), 'caminhao', 'cam-pn3', pos, 50000);
  for (const x of [
    pneu('pn-20', 'F-020', { movs: [m(-10, '1E')], sulcos: [sulco(dia(-5), 2.5)] }),
    pneu('pn-21', 'F-021', { movs: [m(-10, '1D')], sulcos: [sulco(dia(-5), 5)] }),
    pneu('pn-22', 'F-022', { movs: [m(-100, '2EE')] }),
    pneu('pn-23', 'F-023', { movs: [m(-200, '2EI')], sulcos: [sulco(dia(-150), 9), sulco(dia(-95), 8)] }),
    pneu('pn-24', 'F-024', { movs: [{ id: 'pm-t-s24', tipo: 'sucata', data: dia(-3), motivo: 'Gasto' }], sulcos: [sulco(dia(-4), 1)] }),
    pneu('pn-25', 'F-025', { movs: [m(-20, '2DI')], sulcos: [sulco(dia(-10), 1.5)] }),
    // medido antes da recapagem: depois dela o sulco é outro
    pneu('pn-26', 'F-026', { movs: [{ id: 'pm-t-r26', tipo: 'recapagem', data: dia(-40), voltouEm: dia(-30), custo: 400, recapadora: 'Recapadora Exemplo' }], sulcos: [sulco(dia(-50), 2)] }),
  ]) await gravar(ctx, 'pneus', x);
  const p = await abrir(ctx, '/frota/#painel');
  await esperarTexto(p, '#alertas', 'F-020');
  let al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, new RegExp('Pneu F-020 no PND4D04 \\(1º eixo esquerdo\\): sulco de 2,5 mm em ' + br(dia(-5)) + ', no limite de 3 mm ou abaixo'));
  assert.match(al, /Pneu F-025 no PND4D04 \(2º eixo direito interno\): sulco de 1,5 mm/);
  const nivelDe = fogo => p.$$eval('#alertas li', (ls, f) => { const l = ls.find(x => x.textContent.includes('Pneu ' + f + ' ')); return l ? l.querySelector('.pill').textContent : ''; }, fogo);
  assert.deepStrictEqual([await nivelDe('F-025'), await nivelDe('F-020'), await nivelDe('F-022')], ['Vencido', 'Em breve', 'Conferir'], 'abaixo do mínimo legal é vencido');
  assert.match(al, /Pneu F-022 no PND4D04 \(2º eixo esquerdo externo\): sem medição de sulco há 100 dias/);
  assert.match(al, /Pneu F-023 no PND4D04 \(2º eixo esquerdo interno\): sem medição de sulco há 95 dias/);
  assert.doesNotMatch(al, /F-021|F-024|F-026/);
  assert.doesNotMatch(al, /F-020[^.]*sem medição/);

  // o limite das Configurações
  await p.evaluate(() => { location.hash = 'frota'; });
  assert.strictEqual(await p.inputValue('#cfg-sulco'), '3');
  await p.fill('#cfg-sulco', '1,5');
  await limparToast(p);
  await p.click('#f-config button[type="submit"]');
  await esperarToast(p, '1,6 a 20 mm');
  await p.fill('#cfg-sulco', '6');
  await limparToast(p);
  await p.click('#f-config button[type="submit"]');
  await esperarToast(p, 'Configurações salvas');
  assert.strictEqual((await pedir(ctx, 'GET', '/frota/api/dados')).config.find(x => x.id === 'pneus').limiteSulco, 6);
  await p.evaluate(() => { location.hash = 'painel'; });
  await esperarTexto(p, '#alertas', 'F-021');
  al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, /Pneu F-021 no PND4D04 \(1º eixo direito\): sulco de 5 mm em .*, no limite de 6 mm ou abaixo/);
  await gravar(ctx, 'config', { id: 'pneus', limiteSulco: 3 });
});

teste('lista: filtros por situação e veículo; Excel da tela com os movimentos e as medições; Baixar tudo', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'F-024');
  const fogos = () => p.$$eval('#t-pneus tbody tr', ls => ls.map(l => l.querySelector('td').textContent.trim()).sort());
  assert.ok((await fogos()).length >= 10);
  await p.selectOption('#fpn-sit', 'sucata');
  await p.waitForFunction(() => !document.querySelector('#t-pneus').textContent.includes('F-020'));
  assert.deepStrictEqual(await fogos(), ['F-010', 'F-024']);
  await p.selectOption('#fpn-sit', '');
  await p.selectOption('#fpn-veic', 'caminhao:cam-pn3');
  await p.waitForFunction(() => !document.querySelector('#t-pneus').textContent.includes('F-024'));
  assert.deepStrictEqual(await fogos(), ['F-020', 'F-021', 'F-022', 'F-023', 'F-025']);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="pneu-excel"]')]);
  assert.match(baixado.suggestedFilename(), /^pneus-\d{4}-\d{2}-\d{2}\.xlsx$/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await pneuPlanilha().arrayBuffer())));
  assert.match(xlsx, /F-023/);
  assert.doesNotMatch(xlsx, /F-024|F-010/, 'só os da tela');
  assert.match(xlsx, /PND4D04/);
  assert.match(xlsx, /<sheet name="Movimentos"/);
  assert.match(xlsx, /<sheet name="Sulco"/);
  const tudo = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaTudo().arrayBuffer())));
  assert.match(tudo, /<sheet name="Pneus"/);
  assert.match(tudo, /F-024/, 'no Baixar tudo vão todos');
});

teste('celular 390px: aba Pneus sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'F-020');
  await abrirMovs(p, 'pn-20');
  await p.selectOption('#pn-mapa-veic', 'caminhao:cam-pn3');
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});

teste('só montagem e só conserto: o custo entra no custo por km, no histórico e no Excel; o conserto não muda o lugar', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-pn5', 'PNE5E05', { kmInicial: 200000 }));
  await gravar(ctx, 'pneus', pneu('pn-30', 'F-030', { compraValor: 1000 }));
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'F-030');
  await abrirMovs(p, 'pn-30');
  // só montagem: veículo, posição, km e o custo (obrigatório)
  await lancar(p, [['#pm-tipo', 'montagem'], ['#pm-veic', 'caminhao:cam-pn5'], ['#pm-pos', '1E'], ['#pm-km', '200.000'], ['#pnx-borr', 'Borracharia Exemplo']]);
  await esperarTexto(p, '#f-pneu-mov .f-msg', 'custo');
  assert.strictEqual(await p.textContent('label[for="pm-custo"]'), 'Custo da montagem (R$)');
  assert.ok(await p.isHidden('#pm-recap'), 'recapadora é da recapagem');
  await lancar(p, [['#pm-custo', '100,00']]);
  await esperarToast(p, 'Movimento salvo');
  let g = (await gravados(ctx)).find(x => x.id === 'pn-30');
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.data, m.veiculoTipo, m.veiculoId, m.posicao, m.km, m.custo, m.borracharia]),
    [['montagem', dia(0), 'caminhao', 'cam-pn5', '1E', 200000, 100, 'Borracharia Exemplo']]);
  assert.deepStrictEqual(await tiposDoForm(p), ['desmontar', 'rodizio', 'conserto'], 'só montagem deixa o pneu montado');
  // só conserto: data, custo, borracharia e observação; continua no mesmo lugar
  await p.selectOption('#pm-tipo', 'conserto');
  assert.strictEqual(await p.textContent('label[for="pm-custo"]'), 'Custo do conserto (R$)');
  assert.ok(await p.isHidden('#pm-pos'), 'o conserto não pede posição');
  await lancar(p, [['#pm-custo', '50,00'], ['#pnx-borr', 'Borracharia Exemplo'], ['#pnx-obs', 'Remendo']]);
  await esperarToast(p, 'Movimento salvo');
  g = (await gravados(ctx)).find(x => x.id === 'pn-30');
  const c = g.movs[1];
  assert.deepStrictEqual([c.tipo, c.data, c.custo, c.borracharia, c.obs, c.posicao, c.veiculoId], ['conserto', dia(0), 50, 'Borracharia Exemplo', 'Remendo', undefined, undefined]);
  // o caminhão roda 1.000 km: (1.000 + 100 + 50) ÷ 1.000 km
  await gravar(ctx, 'dias', { id: 'dia-pn5', data: dia(0), caminhaoId: 'cam-pn5', motoristaId: '', semirreboqueId: '', kmInicial: 200000, kmFinal: 201000 });
  await p.reload();
  await esperarTexto(p, '#t-pneus', 'F-030');
  assert.match(await linhaPneu(p, 'F-030'), /Montado.*PNE5E05 · 1º eixo esquerdo.*1\.000 km.*R\$ 1,15\/km/);
  await abrirMovs(p, 'pn-30');
  const hist = semEspaco(await p.textContent('#t-pneu-movs'));
  assert.match(hist, /Só conserto.*Borracharia Exemplo · Remendo · R\$ 50,00/);
  assert.match(hist, /Só montagem.*PNE5E05 · 1º eixo esquerdo · Borracharia Exemplo · R\$ 100,00/);
  // Excel: o custo das montagens e dos consertos ao lado das recapagens
  const aba = await p.evaluate(() => pneuAbaExcel([D.pneus.get('pn-30')]).linhas.slice(3).map(l => l.map(c => c.v)));
  const col = aba[0].indexOf('Custo de montagens e consertos');
  assert.ok(col > 0, 'coluna no Excel');
  assert.strictEqual(aba[1][col], 150);
  assert.strictEqual(aba[1][aba[0].indexOf('Custo por km (R$)')], 1.15);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await pneuPlanilha().arrayBuffer())));
  assert.match(xlsx, /Só conserto/);
});
