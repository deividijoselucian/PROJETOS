'use strict';
/* Testes de tela do "O que aconteceu com o pneu?" na aba Pneus do DECONTO (Playwright): os 5 botões (pneu novo,
   só montagem, só conserto, recapagem, descarte) aparecem sem nenhum pneu cadastrado; o lançamento rápido pelo
   nº de fogo cadastra o pneu que ainda não existe; pneu montado é desmontado antes da recapagem e do descarte;
   só montagem num montado é recusada; o descarte aparece como "Descarte" e "Descartado" (guardado: sucata).
   Rodar: node --test painel/testes/pneus-funcoes-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: trinta e duas portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 32;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-pnq-'));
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
const doFogo = async (ctx, fogo) => (await gravados(ctx)).find(x => x.fogo === fogo);
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', kmInicial: 0, criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const pneu = (id, fogo, extra) => Object.assign({ id, fogo, marca: 'Marca Exemplo', modelo: 'Modelo X', medida: '295/80 R22,5', dot: '2524', tipo: 'novo', compraData: dia(-400), compraValor: 2000,
  fornecedor: 'Fornecedor Exemplo', sulcoInicial: 18, movs: [], sulcos: [], criadoEm: new Date().toISOString() }, extra);
let nMov = 0;
const montar = (data, veiculoTipo, veiculoId, posicao, km = null) => ({ id: 'pm-q' + (++nMov), tipo: 'montar', data, veiculoTipo, veiculoId, posicao, km });
const linhaPneu = (p, fogo) => p.$$eval('#t-pneus tbody tr', (ls, f) => { const l = ls.find(x => x.querySelector('td').textContent.trim() === f); return l ? l.textContent.replace(/\s+/g, ' ') : ''; }, fogo);
const abrirMovs = async (p, id) => { await p.click(`#t-pneus [data-acao="pneu-movs"][data-alvo="pneus:${id}"]`); await p.waitForSelector('#pn-mov-box', { state: 'visible' }); };
/* os campos do movimento no lançamento rápido, na ordem da tela */
const CAMPOS = ['#pnq-veic', '#pnq-pos', '#pnq-km', '#pnq-custo', '#pnq-borr', '#pnq-recap', '#pnq-voltou', '#pnq-obs', '#pnq-motivo'];
const visiveis = p => p.evaluate(ss => ss.filter(s => document.querySelector(s).checkVisibility()), CAMPOS);
const botao = (p, nome) => p.locator('#pnq-box').getByRole('button', { name: nome, exact: true });
async function escolher(p, nome) {
  await botao(p, nome).click();
  await p.waitForSelector('#pnq-form', { state: 'visible' });
}
async function preencher(p, campos) {
  for (const [sel, v] of campos) {
    if (await p.$eval(sel, el => el.tagName) === 'SELECT') await p.selectOption(sel, v); else await p.fill(sel, v);
  }
}
async function salvar(p) { await limparToast(p); await p.click('#pnq-form button[type="submit"]'); }

teste('com 0 pneus: os 5 botões aparecem antes do cadastro; Pneu novo leva ao cadastro com Novo', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/frota/#pneus');
  assert.strictEqual(await p.getAttribute('.aba[data-aba="pneus"]', 'aria-selected'), 'true');
  await esperarTexto(p, '#t-pneus', 'Nenhum pneu cadastrado');
  assert.strictEqual(await p.textContent('#pnq-box h2'), 'O que aconteceu com o pneu?');
  const bs = await p.$$eval('#pnq-box button[data-acao="pnq-novo"], #pnq-box button[data-acao="pnq-abrir"]', l => l.map(b => [b.textContent.trim(), b.checkVisibility(), b.classList.contains('btn')]));
  assert.deepStrictEqual(bs.map(b => b[0]), ['Pneu novo', 'Só montagem', 'Só conserto', 'Recapagem', 'Descarte']);
  assert.ok(bs.every(b => b[1] && b[2]), 'visíveis, com o estilo de botão da página');
  assert.ok(await p.evaluate(() => !!(document.querySelector('#pnq-box').compareDocumentPosition(document.querySelector('#f-pneu')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'antes do Cadastrar pneu');
  assert.ok(await p.isHidden('#pnq-form'), 'o lançamento só abre no botão');

  // Pneu novo: o cadastro com Novo e o cursor no nº de fogo
  await p.selectOption('#pn-tipo', 'recapado');
  await escolher(p, 'Só conserto');
  await botao(p, 'Pneu novo').click();
  assert.ok(await p.isHidden('#pnq-form'));
  assert.ok(await p.isVisible('#f-pneu'));
  assert.strictEqual(await p.inputValue('#pn-tipo'), 'novo');
  assert.strictEqual(await p.evaluate(() => document.activeElement.id), 'pn-fogo');

  // Cancelar fecha o lançamento
  await escolher(p, 'Recapagem');
  await p.click('#pnq-form [data-acao="pnq-fechar"]');
  assert.ok(await p.isHidden('#pnq-form'));
});

teste('só conserto num nº de fogo novo cadastra o pneu e o conserto; só montagem num pneu em estoque; o custo conta', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-q1', 'PNQ1A01', { kmInicial: 100000 }));
  const p = await abrir(ctx, '/frota/#pneus');
  await escolher(p, 'Só conserto');
  assert.strictEqual(await p.textContent('#pnq-tit'), 'Lançar só conserto');
  assert.strictEqual(await p.inputValue('#pnq-data'), dia(0), 'data de hoje');
  assert.deepStrictEqual(await visiveis(p), ['#pnq-custo', '#pnq-borr', '#pnq-obs']);
  assert.strictEqual(await p.textContent('label[for="pnq-custo"]'), 'Custo do conserto (R$)');
  assert.ok(await p.isHidden('#pnq-marca'), 'sem nº de fogo não pede marca');
  // nº de fogo que não existe: marca e medida (opcionais)
  await p.fill('#pnq-fogo', ' q-100 ');
  await p.waitForSelector('#pnq-marca', { state: 'visible' });
  assert.ok(await p.isVisible('#pnq-medida'));
  await esperarTexto(p, '#pnq-form', 'ainda não cadastrado');
  await preencher(p, [['#pnq-marca', 'Marca Exemplo'], ['#pnq-medida', '295/80 R22,5'], ['#pnq-borr', 'Borracharia Exemplo'], ['#pnq-obs', 'Remendo']]);
  // a mesma regra do movimento: o conserto pede o custo
  await salvar(p);
  await esperarTexto(p, '#pnq-form .f-msg', 'custo');
  assert.strictEqual((await gravados(ctx)).length, 0, 'com erro não cadastra o pneu');
  await p.fill('#pnq-custo', '80,00');
  await salvar(p);
  await esperarToast(p, 'Pneu cadastrado e movimento salvo');
  let g = await doFogo(ctx, 'Q-100');
  assert.ok(g, 'cadastrado com o nº de fogo em maiúsculas');
  assert.deepStrictEqual([g.marca, g.medida, g.tipo, g.sulcos], ['Marca Exemplo', '295/80 R22,5', 'novo', []]);
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.data, m.custo, m.borracharia, m.obs]), [['conserto', dia(0), 80, 'Borracharia Exemplo', 'Remendo']]);
  await esperarTexto(p, '#t-pneus', 'Q-100');
  assert.match(await linhaPneu(p, 'Q-100'), /Marca Exemplo.*Em estoque/);
  // o custo do conserto entra no Excel
  let aba = await p.evaluate(id => pneuAbaExcel([D.pneus.get(id)]).linhas.slice(3).map(l => l.map(c => c.v)), g.id);
  assert.strictEqual(aba[1][aba[0].indexOf('Custo de montagens e consertos')], 80);
  // o lançamento fica aberto, limpo, para o próximo
  assert.ok(await p.isVisible('#pnq-form'));
  assert.strictEqual(await p.inputValue('#pnq-fogo'), '');
  assert.strictEqual(await p.inputValue('#pnq-data'), dia(0));

  // só montagem no pneu que agora está em estoque
  await escolher(p, 'Só montagem');
  assert.strictEqual(await p.textContent('#pnq-tit'), 'Lançar só montagem');
  await p.fill('#pnq-fogo', 'Q-100');
  await esperarTexto(p, '#pnq-form', 'em estoque');
  assert.ok(await p.isHidden('#pnq-marca'), 'pneu que existe não pede marca');
  await p.selectOption('#pnq-veic', 'caminhao:cam-q1');
  assert.deepStrictEqual(await visiveis(p), ['#pnq-veic', '#pnq-pos', '#pnq-km', '#pnq-custo', '#pnq-borr']);
  assert.strictEqual(await p.textContent('label[for="pnq-custo"]'), 'Custo da montagem (R$)');
  await preencher(p, [['#pnq-pos', '1E'], ['#pnq-km', '100.000'], ['#pnq-custo', '20,00'], ['#pnq-borr', 'Borracharia Exemplo']]);
  await salvar(p);
  await esperarToast(p, 'Movimento salvo');
  g = await doFogo(ctx, 'Q-100');
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.data, m.veiculoTipo, m.veiculoId, m.posicao, m.km, m.custo, m.borracharia]),
    [['conserto', dia(0), undefined, undefined, undefined, undefined, 80, 'Borracharia Exemplo'], ['montagem', dia(0), 'caminhao', 'cam-q1', '1E', 100000, 20, 'Borracharia Exemplo']]);
  // o caminhão roda 1.000 km: (80 + 20) ÷ 1.000 km
  await gravar(ctx, 'dias', { id: 'dia-q1', data: dia(0), caminhaoId: 'cam-q1', motoristaId: '', semirreboqueId: '', kmInicial: 100000, kmFinal: 101000 });
  await p.reload();
  await esperarTexto(p, '#t-pneus', 'Q-100');
  assert.match(await linhaPneu(p, 'Q-100'), /Montado.*PNQ1A01 · 1º eixo esquerdo.*1\.000 km.*R\$ 0,10\/km/);
  aba = await p.evaluate(id => pneuAbaExcel([D.pneus.get(id)]).linhas.slice(3).map(l => l.map(c => c.v)), g.id);
  assert.strictEqual(aba[1][aba[0].indexOf('Custo de montagens e consertos')], 100);
  await abrirMovs(p, g.id);
  const hist = semEspaco(await p.textContent('#t-pneu-movs'));
  assert.match(hist, /Só montagem.*PNQ1A01 · 1º eixo esquerdo · Borracharia Exemplo · R\$ 20,00/);
  assert.match(hist, /Só conserto.*Borracharia Exemplo · Remendo · R\$ 80,00/);
});

teste('pneu montado: recapagem e descarte lançam o desmontar antes, na mesma data; só montagem é recusada; só conserto serve', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', caminhao('cam-q2', 'PNQ2B02', { kmInicial: 50000 }));
  for (const [id, fogo, pos] of [['pq-200', 'Q-200', '1E'], ['pq-201', 'Q-201', '1D'], ['pq-202', 'Q-202', '2EE']]) {
    await gravar(ctx, 'pneus', pneu(id, fogo, { movs: [montar(dia(-10), 'caminhao', 'cam-q2', pos, 50000)] }));
  }
  await gravar(ctx, 'dias', { id: 'dia-q2', data: dia(-5), caminhaoId: 'cam-q2', motoristaId: '', semirreboqueId: '', kmInicial: 50000, kmFinal: 51000 });
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'Q-200');

  // recapagem: recapadora, custo e voltou em
  await escolher(p, 'Recapagem');
  assert.strictEqual(await p.textContent('#pnq-tit'), 'Lançar recapagem');
  assert.deepStrictEqual(await visiveis(p), ['#pnq-custo', '#pnq-recap', '#pnq-voltou']);
  assert.strictEqual(await p.textContent('label[for="pnq-data"]'), 'Enviado em');
  await p.fill('#pnq-fogo', 'Q-200');
  await esperarTexto(p, '#pnq-form', 'PNQ2B02');
  await esperarTexto(p, '#pnq-form', 'desmontado antes');
  await preencher(p, [['#pnq-data', dia(-1)], ['#pnq-recap', 'Recapadora Exemplo'], ['#pnq-custo', '400,00']]);
  await salvar(p);
  await esperarToast(p, 'Movimento salvo');
  let g = await doFogo(ctx, 'Q-200');
  assert.deepStrictEqual(g.movs.slice(1).map(m => [m.tipo, m.data, m.km, m.motivo, m.recapadora, m.custo, m.voltouEm]),
    [['desmontar', dia(-1), 51000, 'Recapagem', undefined, undefined, undefined], ['recapagem', dia(-1), undefined, undefined, 'Recapadora Exemplo', 400, '']]);
  await esperarTexto(p, '#t-pneus', 'Na recapagem');
  assert.match(await linhaPneu(p, 'Q-200'), /Na recapagem.*1\.000 km/);

  // descarte: o motivo
  await escolher(p, 'Descarte');
  assert.strictEqual(await p.textContent('#pnq-tit'), 'Lançar descarte');
  assert.deepStrictEqual(await visiveis(p), ['#pnq-motivo']);
  await preencher(p, [['#pnq-fogo', 'Q-201'], ['#pnq-motivo', 'Corte lateral']]);
  await salvar(p);
  await esperarToast(p, 'Movimento salvo');
  g = await doFogo(ctx, 'Q-201');
  assert.deepStrictEqual(g.movs.slice(1).map(m => [m.tipo, m.data, m.km, m.motivo]), [['desmontar', dia(0), 51000, 'Descarte'], ['sucata', dia(0), undefined, 'Corte lateral']]);
  await esperarTexto(p, '#t-pneus', 'Descartado');
  assert.match(await linhaPneu(p, 'Q-201'), /Descartado/);
  // descartado não tem mais movimento
  await preencher(p, [['#pnq-fogo', 'Q-201'], ['#pnq-motivo', 'De novo']]);
  await salvar(p);
  await esperarTexto(p, '#pnq-form .f-msg', 'não serve para um pneu descartado');
  assert.strictEqual((await doFogo(ctx, 'Q-201')).movs.length, 3);

  // só montagem num montado: use o rodízio
  await escolher(p, 'Só montagem');
  await preencher(p, [['#pnq-fogo', 'Q-202'], ['#pnq-veic', 'caminhao:cam-q2'], ['#pnq-pos', '3EE'], ['#pnq-custo', '10,00']]);
  await salvar(p);
  await esperarTexto(p, '#pnq-form .f-msg', 'Rodízio');
  assert.strictEqual((await doFogo(ctx, 'Q-202')).movs.length, 1, 'nada gravado');

  // só conserto num montado: continua no lugar
  await escolher(p, 'Só conserto');
  await preencher(p, [['#pnq-fogo', 'Q-202'], ['#pnq-custo', '30,00']]);
  await salvar(p);
  await esperarToast(p, 'Movimento salvo');
  g = await doFogo(ctx, 'Q-202');
  assert.deepStrictEqual(g.movs.map(m => [m.tipo, m.custo]), [['montar', undefined], ['conserto', 30]]);
  assert.match(await linhaPneu(p, 'Q-202'), /Montado.*PNQ2B02 · 2º eixo esquerdo externo/);

  // o mapa: os dois que saíram deixam o lugar vazio
  await p.selectOption('#pn-mapa-veic', 'caminhao:cam-q2');
  await esperarTexto(p, '#t-pneu-mapa', 'Q-202');
  const mapa = await p.$$eval('#t-pneu-mapa tbody tr', ls => ls.slice(0, 3).map(l => l.cells[1].textContent.replace(/\s+/g, ' ').trim()));
  assert.deepStrictEqual([mapa[0], mapa[1]], ['Vazia', 'Vazia']);
  assert.match(mapa[2], /^Q-202/);
});

teste('o nome é Descarte e Descartado na tela e no Excel; o guardado continua sucata', async () => {
  const ctx = await logado();
  await gravar(ctx, 'pneus', pneu('pq-300', 'Q-300'));
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'Q-201');
  assert.strictEqual((await doFogo(ctx, 'Q-201')).movs[2].tipo, 'sucata');
  const opts = await p.$$eval('#fpn-sit option', os => os.map(o => [o.value, o.textContent]));
  assert.deepStrictEqual(opts.find(o => o[0] === 'sucata'), ['sucata', 'Descartado']);
  await p.selectOption('#fpn-sit', 'sucata');
  await p.waitForFunction(() => !document.querySelector('#t-pneus').textContent.includes('Q-300'));
  assert.match(await linhaPneu(p, 'Q-201'), /Descartado/);
  await p.selectOption('#fpn-sit', '');
  // nos movimentos do pneu
  await abrirMovs(p, 'pq-201');
  const hist = semEspaco(await p.textContent('#t-pneu-movs'));
  assert.match(hist, /Descarte.*Corte lateral/);
  assert.match(hist, /Desmontar.*Descarte/);
  assert.match(await p.textContent('#pn-mov-hint'), /^Descartado desde .*Pneu descartado não tem mais movimento\./);
  await abrirMovs(p, 'pq-300');
  const tipos = await p.$$eval('#pm-tipo option', os => os.map(o => [o.value, o.textContent]));
  assert.deepStrictEqual(tipos.find(o => o[0] === 'sucata'), ['sucata', 'Descarte']);
  // nenhum "sucata" na aba
  assert.doesNotMatch(await p.evaluate(() => document.querySelector('#v-pneus').innerText), /sucata/i);
  assert.match(await p.textContent('#v-pneus .cab .hint'), /descarte/);
  // Excel: situação Descartado, movimento Descarte
  const aba = await p.evaluate(() => pneuAbaExcel([D.pneus.get('pq-201')]).linhas.slice(3).map(l => l.map(c => c.v)));
  assert.strictEqual(aba[1][aba[0].indexOf('Situação')], 'Descartado');
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await pneuPlanilha().arrayBuffer())));
  assert.match(xlsx, /Descartado/);
  assert.match(xlsx, />Descarte</);
  assert.doesNotMatch(xlsx, /sucata/i);
});

teste('celular 390px: lançamento rápido sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/#pneus');
  await esperarTexto(p, '#t-pneus', 'Q-100');
  await escolher(p, 'Só montagem');
  await p.fill('#pnq-fogo', 'Q-NOVO');
  await p.waitForSelector('#pnq-marca', { state: 'visible' });
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});
