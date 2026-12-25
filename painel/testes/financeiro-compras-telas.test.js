'use strict';
/* Testes de tela da aba Compras do Financeiro (Playwright): as compras do sistema Compras aparecem sozinhas, uma linha por
   fornecedor e NF. Rodar: node --test painel/testes/financeiro-compras-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade.
   Empresas, fornecedores, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 125; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-compras-telas-'));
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
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s+/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ').trim();
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const DEC = 'Deconto Auto Socorro Transportes', GP = 'Prestadora GP', MD = 'MD Terraplanagem';
const HOJE = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const MES_PASSADO = (([a, m]) => new Date(Date.UTC(a, m - 2, 1)).toISOString().slice(0, 7))(HOJE.split('-').map(Number));
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)), Buffer.from('\n%%EOF\n')]);
let n = 0;
const id = p => p + '-' + Date.now().toString(36) + (++n);
async function material(ctx, nome) { const mid = id('mat'); await pedir(ctx, 'PUT', '/estoque/api/dados/materiais/' + mid, { nome, categoria: 'Peças', unidade: 'un', minimo: null, ativo: true, criadoEm: new Date().toISOString() }); return mid; }
async function fornecedor(ctx, nome) { const fid = id('forn'); await pedir(ctx, 'PUT', '/estoque/api/dados/fornecedores/' + fid, { nome, cnpj: '', telefone: '', cidade: '', criadoEm: new Date().toISOString() }); return fid; }
async function compra(ctx, materialId, extra) { const cid = id('mv'); await pedir(ctx, 'PUT', '/estoque/api/dados/movimentos/' + cid, Object.assign({ tipo: 'entrada', materialId, data: HOJE, qtd: 1, valorUnit: 10, nota: '', criadoEm: new Date().toISOString() }, extra)); return cid; }
async function anexo(ctx, nome) {
  const r = await ctx.request.post(BASE + '/estoque/api/arquivos', { headers: { 'Content-Type': 'application/pdf', 'X-Nome-Arquivo': nome }, data: PDF });
  assert.strictEqual(r.status(), 200, 'enviar o arquivo');
  return r.json();
}
const linha = cid => `#cmp-t tbody tr[data-contas~="auto:estoque:movimentos:${cid}"]`;
const linhas = p => p.$$eval('#cmp-t tbody tr[data-contas]', l => l.map(tr => tr.dataset.contas));
const abrirAba = async p => { await p.click('nav.abas a[data-aba="compras"]'); await p.waitForSelector('#aba-compras', { state: 'visible' }); };
// a planilha montada aqui (zip sem compressão): o texto e os números de cada linha
const linhasXlsx = xml => xml.split('<row ').slice(1).map(l => [...l.matchAll(/<t xml:space="preserve">([^<]*)<\/t>|<v>([^<]*)<\/v>/g)].map(x => x[1] != null ? x[1] : Number(x[2])));

teste('a aba Compras vem logo depois de Contas, abre pelo menu e pelo endereço; sem compra diz que elas aparecem sozinhas', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#contas');
  const abas = await p.$$eval('nav.abas a', l => l.map(a => a.dataset.aba));
  assert.strictEqual(abas.indexOf('compras'), abas.indexOf('contas') + 1, 'Compras logo depois de Contas: ' + abas.join(', '));
  assert.strictEqual(await texto(p, 'nav.abas a[data-aba="compras"]'), 'Compras');
  assert.ok(!(await p.isVisible('#aba-compras')), 'escondida nas Contas');
  await abrirAba(p);
  assert.strictEqual(await p.getAttribute('nav.abas a[data-aba="compras"]', 'aria-current'), 'page');
  for (const sel of ['#t-contas', '#f-conta', '#aba-painel', '#aba-despesas']) assert.ok(!(await p.isVisible(sel)), sel + ' fica escondido em Compras');
  assert.strictEqual(await p.inputValue('#cmp-mes'), HOJE.slice(0, 7), 'começa no mês de hoje');
  await esperarTexto(p, '#cmp-t', 'Nenhuma compra neste mês. As compras lançadas no sistema Compras aparecem aqui sozinhas.');
  await p.click('nav.abas a[data-aba="contas"]');
  await p.waitForSelector('#t-contas', { state: 'visible' });
  assert.ok(!(await p.isVisible('#aba-compras')));
  const q = await abrir(ctx, '/financeiro/#compras');
  assert.ok(await q.isVisible('#aba-compras'), 'abre pelo endereço');
});

teste('uma linha por fornecedor e NF com a soma; sem NF, uma linha por compra; arquivo só quando tem; link para Compras; filtros de mês e empresa; planilha', async () => {
  const ctx = await logado();
  const correia = await material(ctx, 'Correia dentada'), tensor = await material(ctx, 'Tensor da correia');
  const f1 = await fornecedor(ctx, 'Peças Exemplo Ltda'), f2 = await fornecedor(ctx, 'Loja Teste Sem Nota');
  const arq = await anexo(ctx, 'nf-1001.pdf');
  const c1 = await compra(ctx, correia, { qtd: 2, valorUnit: 50, fornecedorId: f1, nota: '1001', empresaId: 'emp-gp', empresa: GP, arquivo: arq });
  const c2 = await compra(ctx, tensor, { qtd: 1, valorUnit: 35.5, fornecedorId: f1, nota: '1001', empresaId: 'emp-gp', empresa: GP });
  const c3 = await compra(ctx, correia, { qtd: 3, valorUnit: 10, fornecedorId: f2, empresaId: 'emp-md', empresa: MD });
  const c4 = await compra(ctx, tensor, { qtd: 1, valorUnit: 20, fornecedorId: f2, empresaId: 'emp-md', empresa: MD });
  const c5 = await compra(ctx, correia, { qtd: 1, valorUnit: 40, fornecedorId: f1, nota: '2002', empresaId: 'emp-deconto', empresa: DEC });
  const c6 = await compra(ctx, tensor, { data: MES_PASSADO + '-10', qtd: 1, valorUnit: 77, fornecedorId: f1, nota: '3003', empresaId: 'emp-gp', empresa: GP });
  await compra(ctx, correia, { tipo: 'saida', qtd: 1, valorUnit: undefined }); // saída não é compra
  await pedir(ctx, 'PUT', '/financeiro/api/dados/contas/ct-aluguel', { id: 'ct-aluguel', tipo: 'pagar', descricao: 'Aluguel do pátio teste', empresaId: 'emp-gp', empresa: GP, valor: 999, vencimento: HOJE, situacao: 'aberta' });
  const p = await abrir(ctx, '/financeiro/#compras');
  await p.waitForSelector(linha(c1));
  assert.strictEqual((await linhas(p)).length, 4, 'a NF 1001 junta duas compras; as sem NF ficam uma por linha: ' + (await linhas(p)).join(' | '));
  // a NF com dois materiais: uma linha, a soma, o arquivo e o link para Compras
  assert.strictEqual(await p.$eval(linha(c1), tr => tr.dataset.contas), `auto:estoque:movimentos:${c1} auto:estoque:movimentos:${c2}`);
  const cab = await p.$$eval('#cmp-t thead th', l => l.map(th => th.textContent.trim()));
  assert.deepStrictEqual(cab, ['Data', 'Fornecedor', 'NF', 'Empresa', 'Materiais', 'Valor', '']);
  const cel = sel => p.$$eval(sel + ' td', l => l.map(td => td.textContent.replace(/\s+/g, ' ').trim()));
  const [data, forn, nota, emp, mats, valor, acao] = await cel(linha(c1));
  assert.deepStrictEqual([data, forn, emp, mats, acao], [HOJE.split('-').reverse().join('/'), 'Peças Exemplo Ltda', GP, 'Correia dentada, Tensor da correia', 'Abrir em Compras']);
  assert.match(nota, /^1001\s?Ver a NF$/);
  assert.match(valor, /^R\$\s?135,50$/);
  assert.strictEqual(await p.getAttribute(linha(c1) + ' a.anexo', 'href'), 'api/arquivos/' + arq.id);
  assert.strictEqual(await p.getAttribute(linha(c1) + ' a.anexo', 'target'), '_blank');
  assert.ok((await (await ctx.request.get(BASE + '/financeiro/api/arquivos/' + arq.id)).body()).equals(PDF), 'o link abre a NF');
  // sem NF: cada compra na sua linha; NF sem arquivo: sem link
  assert.notStrictEqual(await p.$eval(linha(c3), tr => tr.dataset.contas), await p.$eval(linha(c4), tr => tr.dataset.contas));
  assert.deepStrictEqual((await cel(linha(c3))).slice(1, 6).map(x => x.replace(/\s/g, ' ')), ['Loja Teste Sem Nota', 'sem NF', MD, 'Correia dentada', 'R$ 30,00']);
  assert.match((await cel(linha(c4)))[5], /^R\$\s?20,00$/);
  for (const cid of [c3, c4, c5]) assert.strictEqual(await p.locator(linha(cid) + ' a.anexo').count(), 0, 'sem arquivo, sem link: ' + cid);
  assert.match(await texto(p, linha(c5)), /2002/);
  // a conta lançada à mão, a saída e a compra do mês passado não aparecem
  const tudo = await texto(p, '#aba-compras');
  assert.ok(!tudo.includes('Aluguel do pátio teste') && !tudo.includes('3003'), 'só as compras do mês');
  // total e cartões
  assert.match(await texto(p, '#cmp-t tfoot'), /^Total.*R\$\s?225,50$/);
  const kpis = await p.$$eval('#cmp-kpis .kpi', l => l.map(k => [...k.children].map(x => x.textContent.trim()).join(' ')));
  assert.deepStrictEqual(kpis.map(k => k.replace(/\s/g, ' ')), ['Compras 4', 'Total gasto R$ 225,50', 'Com o arquivo da NF 1 de 4']);
  // o link abre o sistema Compras
  assert.strictEqual(await p.getAttribute(linha(c1) + ' a.origem', 'href'), '/estoque/');
  // filtro de empresa: só a da GP, sem a linha do total
  await p.selectOption('#cmp-empresa', { label: GP });
  await p.waitForFunction(() => document.querySelectorAll('#cmp-t tbody tr[data-contas]').length === 1);
  assert.ok(await p.isVisible(linha(c2)));
  assert.strictEqual(await p.locator('#cmp-t tfoot').count(), 0, 'uma linha só: sem total');
  await p.selectOption('#cmp-empresa', { label: MD });
  await p.waitForFunction(() => document.querySelectorAll('#cmp-t tbody tr[data-contas]').length === 2);
  assert.match(await texto(p, '#cmp-t tfoot'), /R\$\s?50,00$/);
  // a planilha: a aba Compras com o que está na tela (o filtro da empresa vale)
  await p.selectOption('#cmp-empresa', '');
  await p.waitForFunction(() => document.querySelectorAll('#cmp-t tbody tr[data-contas]').length === 4);
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="cmp-excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), `compras-${HOJE.slice(0, 7)}.xlsx`);
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.includes('<sheet name="Compras"'), 'a aba Compras na planilha');
  const lx = linhasXlsx(xlsx);
  assert.deepStrictEqual(lx.find(l => l[0] === 'Data'), ['Data', 'Fornecedor', 'NF', 'Empresa', 'Materiais', 'Valor', 'Arquivo da NF']);
  const nf1001 = lx.find(l => l.includes('1001'));
  assert.deepStrictEqual(nf1001.slice(1), ['Peças Exemplo Ltda', '1001', GP, 'Correia dentada, Tensor da correia', 135.5, 'Sim']);
  assert.ok(lx.filter(l => l.includes('Loja Teste Sem Nota')).length === 2, 'as duas sem NF, cada uma na sua linha');
  assert.deepStrictEqual(lx.find(l => l[0] === 'Total'), ['Total', 225.5]);
  // filtro de mês: a do mês passado aparece no mês dela
  await p.fill('#cmp-mes', MES_PASSADO);
  await p.waitForSelector(linha(c6));
  assert.deepStrictEqual(await linhas(p), [`auto:estoque:movimentos:${c6}`]);
  await p.fill('#cmp-mes', HOJE.slice(0, 7));
  await p.waitForSelector(linha(c1));
  // as Contas continuam iguais: cada compra é uma conta, nada a mais
  const contas = (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas.filter(c => c.origem && c.origem.sistema === 'estoque');
  assert.strictEqual(contas.length, 6);
  // e o link leva ao sistema Compras
  await p.click(linha(c1) + ' a.origem');
  await p.waitForURL(BASE + '/estoque/');
});

teste('ao vivo: a compra salva com o Financeiro aberto aparece sem recarregar, e o segundo material da mesma NF soma na linha', async () => {
  const ctx = await logado();
  const mid = await material(ctx, 'Óleo de câmbio'), fid = await fornecedor(ctx, 'Lubrificantes Modelo');
  const p = await abrir(ctx, '/financeiro/');
  await abrirAba(p);
  const antes = (await linhas(p)).length;
  const c1 = await compra(ctx, mid, { qtd: 2, valorUnit: 60, fornecedorId: fid, nota: '5005', empresaId: 'emp-gp', empresa: GP });
  await p.waitForSelector(linha(c1), { timeout: 8000 });
  assert.strictEqual((await linhas(p)).length, antes + 1);
  assert.match(await texto(p, linha(c1)), /Lubrificantes Modelo.*5005.*Óleo de câmbio.*R\$\s?120,00/);
  const outro = await material(ctx, 'Filtro de câmbio');
  const c2 = await compra(ctx, outro, { qtd: 1, valorUnit: 30, fornecedorId: fid, nota: '5005', empresaId: 'emp-gp', empresa: GP });
  await p.waitForSelector(linha(c2), { timeout: 8000 });
  assert.strictEqual((await linhas(p)).length, antes + 1, 'a mesma NF continua numa linha');
  assert.match(await texto(p, linha(c1)), /Óleo de câmbio, Filtro de câmbio.*R\$\s?150,00/);
});

teste('celular 375px sem rolagem para o lado; no computador (1280px) a última coluna aparece sem rolar', async () => {
  const pc = await logado();
  const mid = await material(pc, 'Rolamento de roda dianteira com nome bem comprido'), fid = await fornecedor(pc, 'Distribuidora de Rolamentos e Retentores Exemplo Ltda');
  const cid = await compra(pc, mid, { qtd: 4, valorUnit: 112.35, fornecedorId: fid, nota: '123456789', empresaId: 'emp-deconto', empresa: DEC, arquivo: await anexo(pc, 'nf-123456789.pdf') });
  const p = await abrir(pc, '/financeiro/#compras');
  await p.waitForSelector(linha(cid));
  const caixa = await p.$eval('#cmp-t', t => { const b = t.closest('.tabela-box'); return [b.scrollWidth, b.clientWidth]; });
  assert.ok(caixa[0] <= caixa[1], 'a tabela cabe na tela: ' + caixa);
  const fim = await p.$eval(linha(cid) + ' a.origem', a => a.getBoundingClientRect().right);
  assert.ok(fim <= 1280, 'o "Abrir em Compras" aparece: ' + fim);
  const cel = await logado({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const q = await abrir(cel, '/financeiro/#compras');
  await q.waitForSelector(linha(cid));
  const largura = await q.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(largura <= 375, 'sem rolagem para o lado: ' + largura);
  assert.ok(await q.isVisible('[data-acao="cmp-excel"]'));
});

// ---------- por último ----------
teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
