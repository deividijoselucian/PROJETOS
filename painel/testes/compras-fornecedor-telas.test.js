'use strict';
/* Testes de tela das compras com fornecedor, NF e arquivo da NF (Playwright), na página do sistema de id "estoque",
   e da compra aparecendo no Financeiro. Rodar: node --test painel/testes/compras-fornecedor-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade.
   Empresas, fornecedores, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 115;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-compras-fornecedor-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));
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
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.replace(/\s/g, ' ').includes(x); }, trecho, { timeout: 15000 });
const limparToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s+/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ').trim();
const opcoes = (p, sel) => p.$$eval(sel + ' option', l => l.map(o => o.textContent));
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const DEC = 'Deconto Auto Socorro Transportes', GP = 'Prestadora GP', MD = 'MD Terraplanagem';
const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)), Buffer.from('\n%%EOF\n')]);
const PDF2 = Buffer.concat([PDF, Buffer.from('outra nota\n')]);
let n = 0;
const id = p => p + '-' + Date.now().toString(36) + (++n);
const gravados = async (ctx, col) => (await pedir(ctx, 'GET', '/estoque/api/dados'))[col];
const compraDe = async (ctx, mid) => (await gravados(ctx, 'movimentos')).filter(x => x.materialId === mid && x.tipo === 'entrada');
async function material(ctx, nome, extra) { const mid = id('mat'); await pedir(ctx, 'PUT', '/estoque/api/dados/materiais/' + mid, Object.assign({ nome, categoria: 'Peças', unidade: 'un', minimo: null, ativo: true, criadoEm: new Date().toISOString() }, extra)); return mid; }
async function fornecedor(ctx, nome, extra) { const fid = id('forn'); await pedir(ctx, 'PUT', '/estoque/api/dados/fornecedores/' + fid, Object.assign({ nome, cnpj: '', telefone: '', cidade: '', criadoEm: new Date().toISOString() }, extra)); return fid; }
async function compra(ctx, materialId, extra) { const cid = id('mv'); await pedir(ctx, 'PUT', '/estoque/api/dados/movimentos/' + cid, Object.assign({ tipo: 'entrada', materialId, data: HOJE, qtd: 2, valorUnit: 50, criadoEm: new Date().toISOString() }, extra)); return cid; }
const linhaForn = fid => `#t-forn tr[data-forn="${fid}"]`;
const linhaMov = cid => `#movs tr[data-mov="${cid}"]`;
async function historico(p, mid) { await p.click(`#t-saldo tr[data-mat="${mid}"] [data-acao="historico"]`); await p.waitForSelector('#bloco-movs', { state: 'visible' }); }
// preenche a compra no formulário; o que não vier fica como está
async function preencher(p, c) {
  if (await p.isEnabled('#mov-tipo')) await p.selectOption('#mov-tipo', 'entrada'); // corrigindo uma compra, o tipo fica travado
  if (c.mat) await p.selectOption('#mov-mat', c.mat);
  if (c.qtd) await p.fill('#mov-qtd', c.qtd);
  if (c.vu) await p.fill('#mov-vu', c.vu);
  if (c.emp) await p.selectOption('#mov-emp', { label: c.emp });
  if (c.forn) await p.selectOption('#mov-forn', c.forn);
  if (c.nf != null) await p.fill('#mov-nota', c.nf);
  if (c.arq) await p.setInputFiles('#mov-arq', c.arq);
  if (c.frete) await p.check('#mov-frete');
}
async function salvar(p, aviso) { await limparToast(p); await p.click('#f-mov button[type="submit"]'); await esperarToast(p, aviso); }
const arquivoPdf = (name, buffer = PDF) => ({ name, mimeType: 'application/pdf', buffer });
const baixar = async (ctx, pagina, href) => { const r = await ctx.request.get(new URL(href, BASE + pagina).href); assert.strictEqual(r.status(), 200, href); return r.body(); };

teste('Fornecedores: nome obrigatório, CNPJ conferido e mostrado com os pontos, sem repetir nome nem CNPJ; corrigir; com compra não apaga', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/estoque/');
  assert.ok(!(await p.isVisible('#f-forn')), 'o formulário só abre no botão');
  await p.click('[data-acao="novo-forn"]');
  await p.click('#f-forn button[type="submit"]');
  await esperarTexto(p, '#f-forn .f-msg', 'Escreva o nome');
  await p.fill('#forn-nome', 'Auto Peças Modelo');
  await p.fill('#forn-cnpj', '11.222.333/0001-80');
  await p.click('#f-forn button[type="submit"]');
  await esperarTexto(p, '#f-forn .f-msg', 'Confira o CNPJ');
  assert.deepStrictEqual(await gravados(ctx, 'fornecedores'), [], 'com o CNPJ errado não grava');
  await p.fill('#forn-cnpj', '11222333000181');
  await p.fill('#forn-tel', '(49) 3333-0000');
  await p.fill('#forn-cidade', 'Cidade Teste');
  await p.click('#f-forn button[type="submit"]');
  await esperarToast(p, 'Auto Peças Modelo');
  const [a] = await gravados(ctx, 'fornecedores');
  assert.deepStrictEqual([a.nome, a.cnpj, a.telefone, a.cidade], ['Auto Peças Modelo', '11222333000181', '(49) 3333-0000', 'Cidade Teste']);
  await esperarTexto(p, linhaForn(a.id), '11.222.333/0001-81');
  assert.match(await texto(p, linhaForn(a.id)), /Auto Peças Modelo.*11\.222\.333\/0001-81.*\(49\) 3333-0000.*Cidade Teste/);
  assert.ok(!(await p.isVisible('#f-forn')), 'o formulário fecha depois de salvar');
  // não repete o nome (sem diferença de maiúscula) nem o CNPJ
  await p.click('[data-acao="novo-forn"]');
  await p.fill('#forn-nome', '  auto peças MODELO ');
  await p.click('#f-forn button[type="submit"]');
  await esperarTexto(p, '#f-forn .f-msg', 'Já existe um fornecedor com esse nome');
  await p.fill('#forn-nome', 'Distribuidora Exemplo');
  await p.fill('#forn-cnpj', '11.222.333/0001-81');
  await p.click('#f-forn button[type="submit"]');
  await esperarTexto(p, '#f-forn .f-msg', 'Auto Peças Modelo já tem este CNPJ');
  // sem CNPJ, telefone e cidade também grava
  await p.fill('#forn-cnpj', '');
  await limparToast(p);
  await p.click('#f-forn button[type="submit"]');
  await esperarToast(p, 'Distribuidora Exemplo');
  const b = (await gravados(ctx, 'fornecedores')).find(f => f.nome === 'Distribuidora Exemplo');
  assert.deepStrictEqual([b.cnpj, b.telefone, b.cidade], ['', '', '']);
  // corrigir: o mesmo registro; o próprio nome e o próprio CNPJ não contam como repetidos
  await p.click(linhaForn(a.id) + ' [data-acao="editar-forn"]');
  assert.deepStrictEqual([await p.inputValue('#forn-nome'), await p.inputValue('#forn-cnpj'), await p.inputValue('#forn-tel')], ['Auto Peças Modelo', '11.222.333/0001-81', '(49) 3333-0000']);
  await p.fill('#forn-cidade', 'Outra Cidade Teste');
  await limparToast(p);
  await p.click('#f-forn button[type="submit"]');
  await esperarToast(p, 'Auto Peças Modelo');
  await esperarTexto(p, linhaForn(a.id), 'Outra Cidade Teste');
  const depois = (await gravados(ctx, 'fornecedores')).find(f => f.id === a.id);
  assert.deepStrictEqual([depois.cidade, depois.cnpj, depois.criadoEm], ['Outra Cidade Teste', '11222333000181', a.criadoEm]);
  // a compra escolhe entre os do cadastro, em ordem
  assert.deepStrictEqual(await opcoes(p, '#mov-forn'), ['Escolha o fornecedor', 'Auto Peças Modelo', 'Distribuidora Exemplo']);
  // com compra não apaga, e diz quantas; sem compra apaga
  const mid = await material(ctx, 'Lona de freio');
  await compra(ctx, mid, { fornecedorId: a.id, fornecedor: a.nome, empresaId: 'emp-gp', empresa: GP });
  await compra(ctx, mid, { fornecedorId: a.id, fornecedor: a.nome, empresaId: 'emp-gp', empresa: GP });
  await esperarTexto(p, `#t-saldo tr[data-mat="${mid}"]`, '4 un');
  await limparToast(p);
  await p.click(linhaForn(a.id) + ' [data-acao="apagar-forn"]');
  await esperarToast(p, 'Auto Peças Modelo tem 2 compras');
  assert.ok((await gravados(ctx, 'fornecedores')).some(f => f.id === a.id), 'continua no cadastro');
  await p.click(linhaForn(b.id) + ' [data-acao="apagar-forn"]');
  await p.waitForFunction(s => !document.querySelector(s), linhaForn(b.id), { timeout: 8000 });
  assert.deepStrictEqual((await gravados(ctx, 'fornecedores')).map(f => f.nome), ['Auto Peças Modelo']);
});

teste('Compra: empresa e fornecedor do cadastro são obrigatórios; a NF é opcional; o histórico e o Excel mostram o fornecedor; a compra antiga continua com o que foi escrito', async () => {
  const ctx = await logado();
  const mid = await material(ctx, 'Filtro de combustível'), fid = await fornecedor(ctx, 'Casa dos Filtros Teste');
  const antiga = await compra(ctx, mid, { data: '2026-11-03', fornecedor: 'Loja Antiga', nota: '77' });
  const p = await abrir(ctx, '/estoque/');
  assert.deepStrictEqual([await texto(p, 'label[for="mov-nota"]'), await texto(p, 'label[for="mov-arq"]'), await texto(p, 'label[for="mov-emp"]'), await texto(p, 'label[for="mov-forn"]')],
    ['Nº da nota fiscal (NF)', 'Arquivo da NF (PDF ou foto)', 'Empresa', 'Fornecedor']);
  assert.deepStrictEqual(await opcoes(p, '#mov-emp'), ['Escolha a empresa', DEC, MD, GP], 'as empresas ativas do cadastro do Financeiro');
  assert.match(await texto(p, '#mov-forn ~ .dica'), /Fornecedores/, 'diz onde cadastrar o fornecedor');
  await preencher(p, { mat: mid, qtd: '3', vu: '40' });
  await p.click('#f-mov button[type="submit"]');
  await esperarTexto(p, '#f-mov .f-msg', 'Escolha a empresa');
  await p.selectOption('#mov-emp', { label: GP });
  await p.click('#f-mov button[type="submit"]');
  await esperarTexto(p, '#f-mov .f-msg', 'Escolha o fornecedor');
  assert.strictEqual((await compraDe(ctx, mid)).length, 1, 'sem empresa ou sem fornecedor não grava');
  assert.deepStrictEqual([await texto(p, 'label:has(#mov-frete)'), await p.isChecked('#mov-frete')], ['Precisa de frete', false], 'desmarcado até a pessoa marcar');
  await preencher(p, { forn: fid, nf: ' 4521 ', frete: true });
  await salvar(p, 'Compra salva');
  const nova = (await compraDe(ctx, mid)).find(x => x.id !== antiga);
  assert.strictEqual(nova.precisaFrete, true);
  assert.strictEqual(await p.isChecked('#mov-frete'), false, 'a próxima compra começa sem a marca');
  assert.deepStrictEqual([nova.fornecedorId, nova.fornecedor, nova.nota, nova.empresaId, nova.empresa, nova.qtd, nova.valorUnit, nova.arquivo], [fid, 'Casa dos Filtros Teste', '4521', 'emp-gp', GP, 3, 40, undefined]);
  // depois de salvar: a empresa, o fornecedor e a NF ficam para o próximo material da mesma nota
  assert.deepStrictEqual([await p.inputValue('#mov-emp'), await p.inputValue('#mov-forn'), (await p.inputValue('#mov-nota')).trim(), await p.inputValue('#mov-qtd')], ['emp-gp', fid, '4521', '']);
  // sem NF também grava
  await preencher(p, { qtd: '1', vu: '40', nf: '' });
  await salvar(p, 'Compra salva');
  assert.strictEqual((await compraDe(ctx, mid)).length, 3);
  const semNF = (await compraDe(ctx, mid)).find(x => x.id !== antiga && x.id !== nova.id);
  assert.deepStrictEqual([semNF.nota, semNF.precisaFrete], ['', false]);
  // o histórico do material: fornecedor, NF e empresa; a antiga com o fornecedor escrito
  await historico(p, mid);
  await esperarTexto(p, linhaMov(nova.id), 'Casa dos Filtros Teste');
  assert.match(await texto(p, linhaMov(nova.id)), /Casa dos Filtros Teste · NF 4521 · Prestadora GP/);
  assert.match(await texto(p, linhaMov(antiga)), /Loja Antiga · NF 77/);
  assert.strictEqual(await p.locator(linhaMov(nova.id) + ' a.nf-arq').count(), 0, 'sem arquivo, sem link');
  // a marca "precisa de frete" só na compra marcada
  assert.deepStrictEqual(await Promise.all([nova.id, semNF.id, antiga].map(cid => p.$$eval(linhaMov(cid) + ' .pill', l => l.map(x => x.textContent)))), [['precisa de frete'], [], []]);
  // mudar o nome no cadastro muda na compra, sem recarregar
  await pedir(ctx, 'PUT', '/estoque/api/dados/fornecedores/' + fid, { nome: 'Casa dos Filtros Nova', cnpj: '', telefone: '', cidade: '' });
  await esperarTexto(p, linhaMov(nova.id), 'Casa dos Filtros Nova');
  // Excel
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel"]')]);
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.includes('Casa dos Filtros Nova · NF 4521') && xlsx.includes('Loja Antiga · NF 77'), 'o fornecedor e a NF na planilha');
  // a coluna "Precisa de frete", a última: Sim ou Não em cada compra
  const linhasXlsx = xlsx.split('<row ').map(l => [...l.matchAll(/<t xml:space="preserve">([^<]*)<\/t>/g)].map(x => x[1]));
  assert.strictEqual(linhasXlsx.find(l => l.includes('Conta no saldo')).pop(), 'Precisa de frete');
  assert.deepStrictEqual(['Casa dos Filtros Nova · NF 4521', 'Casa dos Filtros Nova', 'Loja Antiga · NF 77'].map(det => linhasXlsx.find(l => l.includes(det)).pop()), ['Sim', 'Não', 'Não']);
  // corrigir a compra: a marca vem como foi gravada e dá para tirar
  await p.click(linhaMov(nova.id) + ' [data-acao="editar-mov"]');
  assert.strictEqual(await p.isChecked('#mov-frete'), true);
  await p.uncheck('#mov-frete');
  await salvar(p, 'Compra corrigida');
  assert.strictEqual((await compraDe(ctx, mid)).find(x => x.id === nova.id).precisaFrete, false);
  await p.waitForFunction(s => !document.querySelector(s), linhaMov(nova.id) + ' .pill', { timeout: 8000 });
  // saída e medição não pedem empresa nem fornecedor
  await p.selectOption('#mov-tipo', 'saida');
  for (const sel of ['#mov-emp', '#mov-forn', '#mov-nota', '#mov-arq', '#mov-frete']) assert.ok(!(await p.isVisible(sel)), sel + ' só na compra');
  await p.selectOption('#mov-mat', mid);
  await p.fill('#mov-qtd', '1');
  await salvar(p, 'Saída salva');
});

teste('Arquivo da NF: anexa e abre; vale para a outra compra da mesma nota; corrigir troca e tira; apagar a compra passa o arquivo para a outra', async () => {
  const ctx = await logado();
  const m1 = await material(ctx, 'Pastilha de freio'), m2 = await material(ctx, 'Disco de freio'), fid = await fornecedor(ctx, 'Freios Exemplo Ltda');
  const p = await abrir(ctx, '/estoque/');
  // tipo que não dá
  await preencher(p, { mat: m1, qtd: '4', vu: '80', emp: MD, forn: fid, nf: '900', arq: { name: 'nota.txt', mimeType: 'text/plain', buffer: Buffer.from('texto') } });
  await p.click('#f-mov button[type="submit"]');
  await esperarTexto(p, '#f-mov .f-msg', 'PDF ou foto');
  assert.strictEqual((await compraDe(ctx, m1)).length, 0);
  // anexa e abre
  await preencher(p, { arq: arquivoPdf('nf-900.pdf') });
  await salvar(p, 'Compra salva');
  const [c1] = await compraDe(ctx, m1);
  assert.match(c1.arquivo.id, /^arq-[0-9a-f]{32}$/);
  assert.deepStrictEqual([c1.arquivo.nome, c1.arquivo.tipo, c1.arquivo.tamanho], ['nf-900.pdf', 'application/pdf', PDF.length]);
  assert.strictEqual(await p.inputValue('#mov-arq'), '', 'o arquivo não fica no formulário para a próxima');
  await historico(p, m1);
  const link = cid => p.getAttribute(linhaMov(cid) + ' a.nf-arq', 'href');
  await p.waitForSelector(linhaMov(c1.id) + ' a.nf-arq');
  assert.strictEqual(await link(c1.id), 'api/arquivos/' + c1.arquivo.id);
  assert.deepStrictEqual([await p.getAttribute(linhaMov(c1.id) + ' a.nf-arq', 'target'), await texto(p, linhaMov(c1.id) + ' a.nf-arq')], ['_blank', 'Ver a NF']);
  assert.ok((await baixar(ctx, '/estoque/', await link(c1.id))).equals(PDF), 'o link abre o arquivo enviado');
  // outro material da mesma nota (mesmo fornecedor, mesmo número), sem anexar de novo
  await preencher(p, { mat: m2, qtd: '2', vu: '300' });
  await salvar(p, 'Compra salva');
  const [c2] = await compraDe(ctx, m2);
  assert.deepStrictEqual([c2.nota, c2.fornecedorId, c2.arquivo], ['900', fid, undefined], 'a segunda compra não guarda arquivo');
  await historico(p, m2);
  await p.waitForSelector(linhaMov(c2.id) + ' a.nf-arq');
  assert.strictEqual(await link(c2.id), 'api/arquivos/' + c1.arquivo.id, 'mostra o arquivo da outra compra da nota');
  // corrigir a que usa o arquivo da outra: o formulário diz de onde vem e não oferece tirar
  await p.click(linhaMov(c2.id) + ' [data-acao="editar-mov"]');
  await esperarTexto(p, '#mov-arq-dica', 'nf-900.pdf');
  assert.match(await texto(p, '#mov-arq-dica'), /outra compra/);
  assert.ok(!(await p.isVisible('#mov-arq-tirar')), 'só se tira o arquivo na compra que o guarda');
  assert.ok(await p.evaluate(() => document.querySelector('#f-mov').classList.contains('editando')));
  assert.deepStrictEqual([await p.inputValue('#mov-mat'), await p.inputValue('#mov-qtd'), await p.inputValue('#mov-vu'), await p.inputValue('#mov-emp'), await p.inputValue('#mov-forn'), await p.inputValue('#mov-nota'), await p.isDisabled('#mov-tipo')],
    [m2, '2', '300', 'emp-md', fid, '900', true]);
  await p.click('#f-mov [data-acao="cancelar-mov"]');
  assert.ok(!(await p.evaluate(() => document.querySelector('#f-mov').classList.contains('editando'))), 'cancelar sai da correção');
  assert.deepStrictEqual([await p.isDisabled('#mov-tipo'), await p.isVisible('#f-mov [data-acao="cancelar-mov"]')], [false, false]);
  // corrigir a que guarda o arquivo: trocar
  await historico(p, m1);
  await p.click(linhaMov(c1.id) + ' [data-acao="editar-mov"]');
  await esperarTexto(p, '#mov-arq-dica', 'nf-900.pdf');
  assert.ok(await p.isVisible('#mov-arq-tirar'));
  await preencher(p, { qtd: '5', arq: arquivoPdf('nf-900-certa.pdf', PDF2) });
  await salvar(p, 'Compra corrigida');
  const [c1b] = await compraDe(ctx, m1);
  assert.deepStrictEqual([c1b.id, c1b.criadoEm, c1b.qtd, c1b.valorUnit, c1b.nota, c1b.empresaId, c1b.arquivo.nome], [c1.id, c1.criadoEm, 5, 80, '900', 'emp-md', 'nf-900-certa.pdf']);
  assert.notStrictEqual(c1b.arquivo.id, c1.arquivo.id);
  assert.strictEqual((await compraDe(ctx, m1)).length, 1, 'corrigir não cria outra compra');
  await p.waitForFunction(([s, h]) => (document.querySelector(s) || {}).getAttribute && document.querySelector(s).getAttribute('href') === h, [linhaMov(c1.id) + ' a.nf-arq', 'api/arquivos/' + c1b.arquivo.id], { timeout: 8000 });
  assert.ok((await baixar(ctx, '/estoque/', await link(c1.id))).equals(PDF2), 'abre o arquivo novo');
  await historico(p, m2);
  assert.strictEqual(await link(c2.id), 'api/arquivos/' + c1b.arquivo.id, 'a outra compra da nota acompanha a troca');
  // tirar
  await historico(p, m1);
  await p.click(linhaMov(c1.id) + ' [data-acao="editar-mov"]');
  await p.check('#mov-arq-tirar');
  await salvar(p, 'Compra corrigida');
  assert.strictEqual((await compraDe(ctx, m1))[0].arquivo, undefined);
  await p.waitForFunction(s => !document.querySelector(s), linhaMov(c1.id) + ' a.nf-arq', { timeout: 8000 });
  await historico(p, m2);
  assert.strictEqual(await p.locator(linhaMov(c2.id) + ' a.nf-arq').count(), 0, 'sem o arquivo, a outra também fica sem link');
  // anexa de novo e apaga a compra que guarda o arquivo: ele passa para a outra da mesma nota
  await historico(p, m1);
  await p.click(linhaMov(c1.id) + ' [data-acao="editar-mov"]');
  await preencher(p, { arq: arquivoPdf('nf-900.pdf') });
  await salvar(p, 'Compra corrigida');
  const c1c = (await compraDe(ctx, m1))[0];
  await p.waitForSelector(linhaMov(c1.id) + ' a.nf-arq'); // a tela já mostra o arquivo novo
  await p.click(linhaMov(c1.id) + ' [data-acao="apagar-mov"]');
  await limparToast(p);
  await p.click(linhaMov(c1.id) + ' [data-acao="apagar-mov-sim"]');
  await esperarToast(p, 'Apagad');
  assert.strictEqual((await compraDe(ctx, m1)).length, 0);
  assert.strictEqual((await compraDe(ctx, m2))[0].arquivo.id, c1c.arquivo.id, 'a outra compra da nota ficou com o arquivo');
  await historico(p, m2);
  await p.waitForSelector(linhaMov(c2.id) + ' a.nf-arq');
  assert.ok((await baixar(ctx, '/estoque/', await link(c2.id))).equals(PDF));
  // o backup do sistema leva o arquivo
  const b = await pedir(ctx, 'GET', '/estoque/api/backup');
  assert.ok(Buffer.from(b.arquivos[c1c.arquivo.id].dados, 'base64').equals(PDF), 'a NF dentro do backup');
});

teste('Financeiro: a compra aparece com a empresa dela, o fornecedor, a NF e o link que abre o arquivo', async () => {
  const ctx = await logado();
  const mid = await material(ctx, 'Filtro de ar', { categoria: 'Filtros' }), fid = await fornecedor(ctx, 'Filtros Modelo Ltda');
  const up = await ctx.request.post(BASE + '/estoque/api/arquivos', { headers: { 'Content-Type': 'application/pdf', 'X-Nome-Arquivo': 'nf-4521.pdf' }, data: PDF });
  assert.strictEqual(up.status(), 200, 'enviar o arquivo');
  const arquivo = await up.json();
  const c1 = await compra(ctx, mid, { qtd: 4, valorUnit: 25, fornecedorId: fid, fornecedor: 'Filtros Modelo Ltda', nota: '4521', empresaId: 'emp-gp', empresa: GP, arquivo });
  const c2 = await compra(ctx, mid, { qtd: 1, valorUnit: 30, fornecedorId: fid, fornecedor: 'Filtros Modelo Ltda', nota: '4521', empresaId: 'emp-gp', empresa: GP });
  const linha = cid => `#t-contas tr[data-conta="auto:estoque:movimentos:${cid}"]`;
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarTexto(p, linha(c1), 'Filtro de ar');
  const t = await texto(p, linha(c1));
  assert.match(t, /Compra · Filtro de ar · NF 4521/);
  assert.match(t, /Filtros Modelo Ltda/);
  assert.match(t, /R\$\s?100,00/);
  assert.strictEqual(await texto(p, linha(c1) + ' td:nth-child(3)'), GP, 'a empresa da compra, sem "Escolher"');
  for (const cid of [c1, c2]) {
    const href = await p.getAttribute(linha(cid) + ' a.anexo', 'href');
    assert.strictEqual(href, 'api/arquivos/' + arquivo.id, 'as duas compras da nota abrem o mesmo arquivo');
    assert.ok((await baixar(ctx, '/financeiro/', href)).equals(PDF), 'o link abre a NF pelo Financeiro');
  }
  const conta = (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas.find(c => c.id === 'auto:estoque:movimentos:' + c1);
  assert.deepStrictEqual([conta.empresa, conta.pessoa, conta.nf, conta.situacao], [GP, 'Filtros Modelo Ltda', '4521', 'paga']);
});

teste('celular 375px: a compra, o histórico com a NF e os Fornecedores sem rolagem para o lado; o arquivo dá para escolher', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const mid = await material(ctx, 'Rolamento de roda dianteira com nome comprido'), fid = await fornecedor(ctx, 'Distribuidora de Rolamentos e Retentores Exemplo Ltda', { cnpj: '11444777000161', telefone: '(49) 99999-0000', cidade: 'Cidade de Teste do Oeste' });
  const up = await ctx.request.post(BASE + '/estoque/api/arquivos', { headers: { 'Content-Type': 'application/pdf', 'X-Nome-Arquivo': 'nf-123456789.pdf' }, data: PDF });
  const cid = await compra(ctx, mid, { fornecedorId: fid, nota: '123456789', obs: 'entregue no pátio', empresaId: 'emp-deconto', empresa: DEC, arquivo: await up.json() });
  const p = await abrir(ctx, '/estoque/');
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  await preencher(p, { mat: mid, emp: DEC, forn: fid, nf: '123456789' });
  for (const sel of ['#mov-emp', '#mov-forn', '#mov-nota', '#mov-arq', '#mov-frete']) assert.ok(await p.isVisible(sel), sel);
  assert.match(await p.getAttribute('#mov-arq', 'accept'), /application\/pdf.*image\/jpeg/, 'PDF ou foto (no celular, a câmera ou os arquivos)');
  assert.ok(await largura() <= 375, 'compra: ' + await largura());
  await historico(p, mid);
  await p.waitForSelector(linhaMov(cid) + ' a.nf-arq');
  assert.ok(await largura() <= 375, 'histórico: ' + await largura());
  await p.click(linhaMov(cid) + ' [data-acao="editar-mov"]');
  await esperarTexto(p, '#mov-arq-dica', 'nf-123456789.pdf');
  assert.ok(await largura() <= 375, 'corrigindo a compra: ' + await largura());
  await esperarTexto(p, linhaForn(fid), '11.444.777/0001-61');
  await p.click('[data-acao="novo-forn"]');
  await p.waitForSelector('#forn-nome', { state: 'visible' });
  assert.ok(await largura() <= 375, 'fornecedores: ' + await largura());
});

// ---------- por último ----------
teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
