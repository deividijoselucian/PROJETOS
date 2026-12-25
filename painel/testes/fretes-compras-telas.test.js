'use strict';
/* Testes de tela da ligação Compras → FRETES BERTOLINI do DECONTO (Playwright): a aba Compras do DECONTO saiu; a compra
   marcada "Precisa de frete" no sistema Compras espera no topo da aba dos fretes, "Lançar frete" abre o frete com ela, e
   o valor de cada frete que vale é descontado da compra.
   Rodar: node --test painel/testes/fretes-compras-telas.test.js
   As compras entram pela API do sistema Compras, como a página dele grava. Empresas, pessoas, NFs e valores inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 117; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-fretes-compras-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-c1': { id: 'cam-c1', placa: 'CMP1A01', tipo: 'Truck', situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' } },
}));
{
  const usuario = (u, senha, extra) => { const sal = crypto.randomBytes(16).toString('hex'); return Object.assign({ usuario: u, nome: 'Pessoa ' + u, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }, extra); };
  // a ana cuida dos fretes: só abre o DECONTO, não o sistema Compras
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', SENHA, { admin: true }), usuario('ana', 'senhaAna1', { admin: false, sistemas: ['frota'] })]));
}

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
async function logado(opc = {}, usuario = 'admin', senha = SENHA) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario, senha } });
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
const gravar = (ctx, sis, col, obj) => pedir(ctx, 'PUT', `/${sis}/api/dados/${col}/${obj.id}`, obj);
const fretes = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).fretes;
const limparFretes = async ctx => { for (const f of await fretes(ctx)) await pedir(ctx, 'DELETE', '/frota/api/dados/fretes/' + f.id); };
const chaveDa = async (ctx, nf) => (await pedir(ctx, 'GET', '/frota/api/compras-frete')).find(c => c.nf === nf).chave;
const frete = (id, extra) => Object.assign({ id, data: dia(-1), prazo: dia(3), nf: '', cte: '', cidade: 'Joinville', caminhaoId: 'cam-c1', motoristaId: '', pedagio: null, valor: 300,
  horimetroInicial: null, horimetroFinal: null, situacao: 'agendado', saiuEm: '', entregueEm: '', recebedor: '', obs: '', criadoEm: '2026-12-01T10:00:00.000Z' }, extra);
const toast = (p, txt) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), txt, { timeout: 15000 });
const linhas = (p, t) => p.$$eval(t + ' tbody tr', trs => trs.map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const salvar = async p => { await p.evaluate(() => { document.querySelector('#toast').textContent = ''; }); await p.click('#f-frete button[type="submit"]'); };
const opcoesCompra = p => p.$$eval('#fre-compra option', os => os.map(o => o.textContent.replace(/\s+/g, ' ').trim()));
const esperando = p => p.evaluate(() => (document.querySelector('#fre-compras').hidden ? [] : Array.from(document.querySelectorAll('#t-compras-frete tbody tr'), tr => tr.textContent.replace(/\s+/g, ' ').trim())));
// na lista dos fretes, a compra fica numa linha embaixo do frete
const comprasDaLista = async p => (await linhas(p, '#t-fretes')).filter(l => l.startsWith('Compra NF'));
const esperarTexto = (p, sel, txt) => p.waitForFunction(([s, x]) => { const e = document.querySelector(s); return !!e && e.offsetParent !== null && e.textContent.replace(/\s+/g, ' ').includes(x); }, [sel, txt], { timeout: 5000 });

// as compras: NF 5120 da Madeireira Exemplo com dois materiais (só um marcado "Precisa de frete"); a NF 5121 não precisa de frete
const madeireira = { fornecedorId: 'forn-mad', fornecedor: 'Madeireira Exemplo', empresaId: 'emp-modelo', empresa: 'Transportes Modelo' };
async function comprasDeExemplo(ctx) {
  for (const [id, nome] of [['mat-cim', 'Cimento CP II'], ['mat-are', 'Areia média'], ['mat-tab', 'Tábua de pinus']]) await gravar(ctx, 'estoque', 'materiais', { id, nome, categoria: 'Materiais', unidade: 'un', ativo: true });
  const mov = extra => Object.assign({ tipo: 'entrada', data: dia(-2), criadoEm: '2026-12-20T10:00:00.000Z' }, madeireira, extra);
  await gravar(ctx, 'estoque', 'movimentos', mov({ id: 'mv-5120-a', materialId: 'mat-cim', nota: '5120', qtd: 10, valorUnit: 32.5, precisaFrete: true }));
  await gravar(ctx, 'estoque', 'movimentos', mov({ id: 'mv-5120-b', materialId: 'mat-are', nota: '5120', qtd: 4, valorUnit: 120, precisaFrete: false }));
  await gravar(ctx, 'estoque', 'movimentos', mov({ id: 'mv-5121', materialId: 'mat-tab', nota: '5121', qtd: 20, valorUnit: 15 }));
}

teste('a aba Compras do DECONTO saiu: FRETES BERTOLINI fica ao lado da Manutenção; sem compra esperando, o bloco não aparece', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  const abas = await p.$$eval('.aba', as => as.map(a => a.dataset.aba));
  assert.ok(!abas.includes('compras'), 'sem a aba Compras');
  assert.strictEqual(abas[abas.indexOf('manutencao') + 1], 'fretes');
  assert.ok(await p.$eval('.abas', n => n.scrollWidth <= n.clientWidth), 'as abas cabem na tela do computador');
  assert.strictEqual(await p.locator('#v-compras, #f-compra, #t-compras, #f-fornecedor').count(), 0);
  const d = await pedir(ctx, 'GET', '/frota/api/dados');
  assert.ok(!('compras' in d) && !('fornecedores' in d), 'o DECONTO não guarda mais compras nem empresas');
  await p.goto(BASE + '/frota/#compras');
  assert.ok(await p.isVisible('#v-painel'), 'o endereço antigo cai no Painel');
  await p.click('.aba[data-aba="fretes"]');
  assert.ok(await p.isHidden('#fre-compras'), 'sem compra esperando, o bloco fica escondido');
  assert.deepStrictEqual(await opcoesCompra(p), ['Sem compra']);
  assert.ok(await p.isHidden('#cont-fretes'));
});

teste('compra com "Precisa de frete" espera no topo; Lançar frete abre o frete com ela e a NF; salvo, sai da espera e o frete é descontado da compra', async () => {
  const ctx = await logado();
  await comprasDeExemplo(ctx);
  const chave = await chaveDa(ctx, '5120');
  const p = await abrir(ctx, '/frota/#fretes');
  await esperarTexto(p, '#fre-compras', '5120');
  assert.deepStrictEqual(await esperando(p), [`${br(dia(-2))} Lançar frete Madeireira Exemplo 5120 Transportes Modelo Areia média, Cimento CP II R$ 805,00`]);
  assert.ok(await p.$eval('#fre-compras', b => !!(b.compareDocumentPosition(document.querySelector('#t-entregas')) & Node.DOCUMENT_POSITION_FOLLOWING)), 'o bloco vem antes da Gerência de entrega');
  assert.strictEqual((await p.textContent('#cont-fretes')).trim(), '1', 'o número na aba');
  assert.match(await p.getAttribute('#cont-fretes', 'title'), /1 compra esperando frete/);
  assert.deepStrictEqual(await opcoesCompra(p), ['Sem compra', 'NF 5120 · Madeireira Exemplo · R$ 805,00'], 'a NF 5121 não precisa de frete');
  await p.click('#t-compras-frete [data-acao="compra-frete"]');
  assert.strictEqual(await p.inputValue('#fre-compra'), chave);
  assert.strictEqual(await p.inputValue('#fre-nf'), '5120', 'a NF da compra vai para o frete');
  await p.selectOption('#fre-cam', 'cam-c1');
  await p.fill('#fre-cidade', 'Joinville');
  await p.fill('#fre-valor', '300,00');
  await salvar(p);
  await toast(p, 'Frete salvo');
  const [f] = await fretes(ctx);
  assert.deepStrictEqual([f.compraChave, f.nf, f.valor], [chave, '5120', 300]);
  assert.ok(!('compraId' in f));
  assert.ok(await p.isHidden('#fre-compras'), 'a compra com frete sai da espera');
  assert.ok(await p.isHidden('#cont-fretes'));
  assert.deepStrictEqual(await opcoesCompra(p), ['Sem compra']);
  const conta = /Compra NF 5120 · Madeireira Exemplo Valor da compra R\$ 805,00 Fretes R\$ 300,00 Saldo R\$ 505,00/;
  assert.match((await linhas(p, '#t-entregas'))[0], conta);
  const lf = await linhas(p, '#t-fretes');
  assert.match(lf[0], /Joinville/); assert.doesNotMatch(lf[0], /Madeireira/);
  assert.match(lf[1], conta, 'embaixo do frete');
  // a planilha dos fretes leva a compra
  await p.selectOption('#ffre-mes', 'todos');
  const [baixa] = await Promise.all([p.waitForEvent('download'), p.click('[data-csv="fretes"]')]);
  const csv = fs.readFileSync(await baixa.path(), 'utf8').split('\r\n');
  assert.match(csv[0], /;NF;CT-e ou manifesto;NF da compra;Fornecedor da compra;Valor da compra \(R\$\);Saldo da compra \(R\$\);/);
  assert.match(csv[1], /;5120;;5120;Madeireira Exemplo;805,00;505,00;/);
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaTudo().arrayBuffer())));
  for (const t of ['NF da compra', 'Fornecedor da compra', 'Valor da compra', 'Saldo da compra', 'Madeireira Exemplo']) assert.ok(xlsx.includes(t), t + ' no Excel');
  await limparFretes(ctx);
});

teste('frete cancelado não desconta e devolve a compra para a espera; passou do valor; na correção a compra do frete aparece na lista', async () => {
  const ctx = await logado();
  await gravar(ctx, 'estoque', 'movimentos', { id: 'mv-6000', tipo: 'entrada', materialId: 'mat-tab', data: dia(-1), nota: '6000', fornecedor: 'Pinheiral Exemplo', qtd: 5, valorUnit: 20, precisaFrete: true, criadoEm: '2026-12-21T10:00:00.000Z' });
  const chave = await chaveDa(ctx, '5120');
  await gravar(ctx, 'frota', 'fretes', frete('fre-a', { nf: '5120', compraChave: chave, valor: 300 }));
  await gravar(ctx, 'frota', 'fretes', frete('fre-b', { nf: '5120', compraChave: chave, valor: 600 }));
  const p = await abrir(ctx, '/frota/#fretes');
  await esperarTexto(p, '#fre-compras', '6000');
  assert.deepStrictEqual((await esperando(p)).map(l => l.match(/5120|6000/)[0]), ['6000'], 'a 5120 tem frete');
  await p.selectOption('#ffre-mes', 'todos');
  assert.strictEqual((await comprasDaLista(p)).length, 2);
  for (const l of await comprasDaLista(p)) assert.match(l, /Fretes R\$ 900,00 Saldo -R\$ 95,00 Passou do valor/);
  // na correção, a compra do frete aparece junto das que esperam
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:fre-b"]');
  assert.strictEqual(await p.inputValue('#fre-compra'), chave);
  assert.deepStrictEqual(await opcoesCompra(p), ['Sem compra', 'NF 6000 · Pinheiral Exemplo · R$ 100,00', 'NF 5120 · Madeireira Exemplo · R$ 805,00']);
  await p.selectOption('#fre-sit', 'cancelado');
  await salvar(p);
  await toast(p, 'Frete salvo');
  assert.strictEqual((await comprasDaLista(p)).length, 2);
  for (const l of await comprasDaLista(p)) { assert.match(l, /Fretes R\$ 300,00 Saldo R\$ 505,00/); assert.doesNotMatch(l, /Passou do valor/); }
  assert.deepStrictEqual((await esperando(p)).map(l => l.match(/5120|6000/)[0]), ['6000'], 'ainda tem um frete que vale');
  // outra pessoa cancela o outro: a compra volta a esperar, na hora
  await gravar(ctx, 'frota', 'fretes', frete('fre-a', { nf: '5120', compraChave: chave, valor: 300, situacao: 'cancelado' }));
  await esperarTexto(p, '#fre-compras', '5120');
  assert.deepStrictEqual((await esperando(p)).map(l => l.match(/5120|6000/)[0]), ['5120', '6000']);
  assert.strictEqual((await p.textContent('#cont-fretes')).trim(), '2');
  assert.strictEqual((await comprasDaLista(p)).length, 2, 'o frete cancelado continua mostrando a compra');
  for (const l of await comprasDaLista(p)) assert.match(l, /Compra NF 5120 · Madeireira Exemplo Valor da compra R\$ 805,00 Fretes R\$ 0,00 Saldo R\$ 805,00/);
  await limparFretes(ctx);
});

teste('marcar "Precisa de frete" no sistema Compras aparece na hora para quem só abre o DECONTO; o arquivo da NF só para quem abre o sistema Compras', async () => {
  const adm = await logado(), ana = await logado({}, 'ana', 'senhaAna1');
  const pa = await abrir(ana, '/frota/#fretes'), pd = await abrir(adm, '/frota/#fretes');
  await esperarTexto(pa, '#fre-compras', '5120');
  await gravar(adm, 'estoque', 'movimentos', { id: 'mv-7300', tipo: 'entrada', materialId: 'mat-cim', data: dia(0), nota: '7300', fornecedorId: 'forn-mad', fornecedor: 'Madeireira Exemplo', qtd: 2, valorUnit: 40, precisaFrete: true,
    arquivo: { id: 'arq-nf-7300', nome: 'nf-7300.pdf', tipo: 'application/pdf', tamanho: 4096 }, criadoEm: '2026-12-22T10:00:00.000Z' });
  await esperarTexto(pa, '#fre-compras', '7300');
  await esperarTexto(pd, '#fre-compras', '7300');
  const link = 'a[href="/estoque/api/arquivos/arq-nf-7300"]';
  assert.strictEqual(await pa.locator(link).count(), 0, 'a ana vê só o número da NF');
  assert.strictEqual(await pd.locator('#t-compras-frete ' + link).count(), 1, 'quem abre o sistema Compras vê o arquivo da NF');
  // a ana lança o frete da 7300
  await pa.click('#t-compras-frete tr:has-text("7300") [data-acao="compra-frete"]');
  await pa.selectOption('#fre-cam', 'cam-c1');
  await pa.fill('#fre-cidade', 'Blumenau');
  await pa.fill('#fre-valor', '50');
  await salvar(pa);
  await toast(pa, 'Frete salvo');
  assert.match((await linhas(pa, '#t-fretes'))[1], /Compra NF 7300 · Madeireira Exemplo Valor da compra R\$ 80,00 Fretes R\$ 50,00 Saldo R\$ 30,00/);
  assert.strictEqual(await pa.locator(link).count(), 0);
  await esperarTexto(pd, '#t-fretes', 'Compra NF 7300');
  assert.strictEqual(await pd.locator('#t-fretes ' + link).count(), 1);
  assert.ok(!(await esperando(pd)).some(l => l.includes('7300')), 'a outra página também tira da espera');
  await limparFretes(adm);
});

teste('a correção não desfaz a compra que outra pessoa ligou ao frete com ela aberta', async () => {
  const ctx = await logado();
  const chave = await chaveDa(ctx, '6000');
  await gravar(ctx, 'frota', 'fretes', frete('fre-c', { nf: '' }));
  const p = await abrir(ctx, '/frota/#fretes');
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:fre-c"]');
  await gravar(ctx, 'frota', 'fretes', frete('fre-c', { nf: '6000', compraChave: chave }));
  await p.waitForFunction(() => D.fretes.get('fre-c').compraChave, null, { timeout: 5000 });
  await p.fill('#fre-obs', 'Descarga com munck');
  await salvar(p);
  await toast(p, 'Frete salvo');
  const f = (await fretes(ctx)).find(x => x.id === 'fre-c');
  assert.deepStrictEqual([f.compraChave, f.nf, f.obs], [chave, '6000', 'Descarga com munck']);
  await limparFretes(ctx);
});

teste('cabe no celular (375 px) com compras esperando e frete ligado; no computador o Apagar aparece', async () => {
  const adm = await logado();
  await gravar(adm, 'frota', 'fretes', frete('fre-d', { nf: '6000', compraChave: await chaveDa(adm, '6000'), cidade: 'São Bento do Sul' }));
  const ctx = await logado({ viewport: { width: 375, height: 800 } }), p = await abrir(ctx, '/frota/#fretes');
  await esperarTexto(p, '#fre-compras', '5120');
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(await largura() <= 375, 'sem rolagem de lado com compras esperando e frete ligado');
  const lancar = await p.locator('#t-compras-frete [data-acao="compra-frete"]').first().boundingBox();
  assert.ok(lancar.x + lancar.width <= 375, 'o Lançar frete aparece no celular sem rolar de lado');
  await p.click('#t-compras-frete [data-acao="compra-frete"]');
  assert.ok(await largura() <= 375, 'sem rolagem de lado com a compra escolhida no frete');
  const pc = await abrir(adm, '/frota/#fretes');
  await pc.selectOption('#ffre-mes', 'todos');
  assert.ok(await pc.$eval('#t-fretes', t => t.scrollWidth <= t.parentElement.clientWidth), 'no computador a lista cabe sem cortar o Apagar');
  const apagar = await pc.locator('#t-fretes [data-acao="apagar"]').first().boundingBox();
  assert.ok(apagar.x + apagar.width <= 1280, 'o Apagar aparece sem rolar de lado');
  await pc.click('#t-fretes [data-acao="apagar"]');
  assert.ok(await pc.$eval('#t-fretes', t => t.scrollWidth <= t.parentElement.clientWidth), 'com o "Apagar? Sim, apagar" aberto a lista continua cabendo');
  await limparFretes(adm);
});
