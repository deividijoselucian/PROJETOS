'use strict';
/* Testes de tela da aba Compras do DECONTO (Playwright): o cadastro das empresas, a compra com NF, o frete da
   Bertolini ligado à compra com o valor dele descontado, o que está sem transporte, filtros, planilhas, o que
   não pode ser apagado e o arquivo da NF (PDF ou foto) guardado na compra.
   Rodar: node --test painel/testes/compras-telas.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 109; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-compras-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
// a NF em arquivo: um PDF e uma foto (PNG de 1×1) bem pequenos, inventados
const PDF_NF = Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n');
const FOTO_NF = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
const ARQ_PDF = path.join(tmp, 'nf-5001.pdf'), ARQ_FOTO = path.join(tmp, 'nf-5001-foto.png');
fs.writeFileSync(ARQ_PDF, PDF_NF);
fs.writeFileSync(ARQ_FOTO, FOTO_NF);

/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ').trim();
const CRIADO = '2026-12-01T10:00:00.000Z';
// dados de antes da aba: o arquivo ainda não tem as compras nem as empresas, e os fretes não têm compra
const base = { situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' };
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-c1': { ...base, id: 'cam-c1', placa: 'CMP1A01', tipo: 'Truck', motoristaId: 'mot-c1' } },
  motoristas: { 'mot-c1': { id: 'mot-c1', nome: 'Motorista Teste', categoria: 'E', situacao: 'ativo' } },
}));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
const dados = ctx => pedir(ctx, 'GET', '/frota/api/dados');
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/frota/api/dados/${col}/${obj.id}`, obj);
const apagar = (ctx, col, id) => pedir(ctx, 'DELETE', `/frota/api/dados/${col}/${id}`);
const limpar = async ctx => { const d = await dados(ctx); for (const col of ['fretes', 'compras', 'fornecedores']) for (const x of d[col]) await apagar(ctx, col, x.id); };
// tudo inventado: empresas, NF e valores (os CNPJ são os de exemplo, com o dígito certo)
const empresa = (id, nome, cnpj = '') => ({ id, nome, cnpj, criadoEm: CRIADO });
const compra = (id, extra) => Object.assign({ id, data: dia(0), fornecedorId: 'emp-1', nf: id, descricao: 'Chapas de aço', valor: 5000, obs: '', criadoEm: CRIADO }, extra);
const frete = (id, extra) => Object.assign({ id, data: dia(-3), prazo: dia(2), nf: '', cte: '', cidade: 'Curitiba', caminhaoId: 'cam-c1', motoristaId: '', pedagio: null, valor: 1000,
  horimetroInicial: null, horimetroFinal: null, situacao: 'agendado', saiuEm: '', entregueEm: '', recebedor: '', obs: '', compraId: '', criadoEm: CRIADO }, extra);
const toast = (p, txt) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), txt, { timeout: 15000 });
const semToast = p => p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
const kpi = (p, k) => p.textContent(`#cmp-kpis [data-k="${k}"] .kpi-val`).then(semEspaco);
const linhas = (p, t, parte = 'tbody') => p.$$eval(`${t} ${parte} tr`, trs => trs.map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const linha = async (p, t, trecho) => (await linhas(p, t)).find(l => l.includes(trecho)) || '';
/* espera a linha que tem `id` mostrar `trecho` (a tela se atualiza sozinha) */
const naLinha = (p, t, id, trecho) => p.waitForFunction(([t, id, x]) => [...document.querySelectorAll(t + ' tbody tr')].some(tr => { const s = tr.textContent.replace(/\s+/g, ' '); return s.includes(id) && s.includes(x); }), [t, id, trecho], { timeout: 15000 });
const salvar = async (p, form) => { await semToast(p); await p.click(`${form} button[type="submit"]`); };
/* uma aba do Excel (o arquivo não é comprimido): cada linha vira { título da coluna: valor } */
function abaDoXlsx(xlsx, nome) {
  const nomes = [...xlsx.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
  const folha = [...xlsx.matchAll(/<sheetData>(.*?)<\/sheetData>/gs)][nomes.indexOf(nome)][1];
  const rows = [...folha.matchAll(/<row r="\d+">(.*?)<\/row>/gs)].map(r => Object.fromEntries([...r[1].matchAll(/<c r="([A-Z]+)\d+"[^>]*>(?:<v>([^<]*)<\/v>|<is><t[^>]*>([^<]*)<\/t><\/is>)<\/c>/g)].map(c => [c[1], c[3] != null ? c[3] : Number(c[2])])));
  return rows.slice(4).map(r => Object.fromEntries(Object.entries(rows[3]).map(([col, titulo]) => [titulo, r[col] === undefined ? '' : r[col]])));
}
const serial = d => Math.round((Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8, 10)) - Date.UTC(1899, 11, 30)) / 86400000); // a data como o Excel guarda
const contar = pasta => { const d = path.join(DADOS, pasta, 'frota'); return fs.existsSync(d) ? fs.readdirSync(d).filter(n => !n.endsWith('.json')).length : 0; };
const arquivosNoDisco = () => contar('arquivos'), naLixeira = () => contar('lixeira');
/* espera o disco ficar com n arquivos: a página tira o arquivo velho depois de gravar a compra, sem esperar por ele */
async function noDisco(n, msg) { for (let i = 0; i < 50 && arquivosNoDisco() !== n; i++) await new Promise(ok => setTimeout(ok, 100)); assert.strictEqual(arquivosNoDisco(), n, msg); }
/* clica no link do arquivo e devolve os bytes que a página abre (o Chrome do teste não mostra PDF: guarda o endereço que ela abriria) */
async function abrirPeloLink(p, seletor) {
  await p.evaluate(() => { window.__aberto = null; window.open = u => { window.__aberto = String(u); return {}; }; });
  await p.click(seletor);
  await p.waitForFunction(() => !!window.__aberto, null, { timeout: 10000 });
  return Buffer.from(await p.evaluate(async () => Array.from(new Uint8Array(await (await fetch(window.__aberto)).arrayBuffer()))));
}
const opcoesDe = (p, sel) => p.$$eval(sel + ' option', os => os.map(o => o.textContent.replace(/\s+/g, ' ').trim()));

teste('a aba fica antes dos FRETES BERTOLINI; a empresa tem nome, CNPJ conferido e não repete; a compra pede empresa, NF e valor, e a NF não repete na mesma empresa', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  const abas = await p.$$eval('.aba', as => as.map(a => a.dataset.aba));
  assert.deepStrictEqual(abas.slice(abas.indexOf('manutencao'), abas.indexOf('manutencao') + 3), ['manutencao', 'compras', 'fretes']);
  assert.strictEqual(semEspaco(await p.textContent('.aba[data-aba="compras"]')), 'Compras');
  assert.ok(await p.$eval('.abas', n => n.scrollWidth <= n.clientWidth), 'as abas cabem na tela do computador');
  await p.click('.aba[data-aba="compras"]');
  assert.strictEqual(new URL(p.url()).hash, '#compras');
  await p.waitForSelector('#t-compras tbody tr'); // a aba é desenhada logo depois do clique, não nele
  assert.match((await linhas(p, '#t-compras'))[0], /Nenhuma compra/);
  assert.deepStrictEqual([await kpi(p, 'compras'), await kpi(p, 'sem')], ['0', '0']);
  const erro = async (form, trecho) => { await p.click(`${form} button[type="submit"]`); assert.match(await p.textContent(`${form} .f-msg`), trecho); };

  // a empresa: o cadastro fica dentro da aba
  assert.ok(await p.isHidden('#f-fornecedor'));
  await p.click('[data-acao="abrir-form"][data-form="f-fornecedor"]');
  await erro('#f-fornecedor', /nome/i);
  await p.fill('#forn-nome', 'Madeireira Exemplo');
  for (const ruim of ['123', '12.345.678/0001-00', '11.111.111/1111-11']) { await p.fill('#forn-cnpj', ruim); await erro('#f-fornecedor', /CNPJ/); }
  assert.deepStrictEqual((await dados(ctx)).fornecedores, [], 'nada foi gravado com erro');
  await p.fill('#forn-cnpj', '12345678000195');
  await p.press('#forn-cnpj', 'Tab');
  assert.strictEqual(await p.inputValue('#forn-cnpj'), '12.345.678/0001-95', 'ao sair do campo o CNPJ ganha os pontos');
  await salvar(p, '#f-fornecedor');
  await toast(p, 'Empresa salva');
  let emps = (await dados(ctx)).fornecedores;
  assert.match(emps[0].id, /^forn/);
  assert.deepStrictEqual([emps[0].nome, emps[0].cnpj], ['Madeireira Exemplo', '12345678000195']);
  assert.ok(await p.isHidden('#f-fornecedor'), 'o cadastro fecha depois de salvar');
  assert.match(await linha(p, '#t-fornecedores', 'Madeireira Exemplo'), /12\.345\.678\/0001-95/, 'o CNPJ aparece com os pontos');
  // nome ou CNPJ repetido não entra; sem CNPJ entra
  await p.click('[data-acao="abrir-form"][data-form="f-fornecedor"]');
  await p.fill('#forn-nome', 'madeireira exemplo');
  await erro('#f-fornecedor', /Já tem uma empresa com este nome/);
  await p.fill('#forn-nome', 'Aços Fictícios');
  await p.fill('#forn-cnpj', '12.345.678/0001-95');
  await erro('#f-fornecedor', /já tem este CNPJ/);
  await p.fill('#forn-cnpj', '');
  await salvar(p, '#f-fornecedor');
  await toast(p, 'Empresa salva');
  emps = (await dados(ctx)).fornecedores;
  assert.strictEqual(emps.length, 2);
  const [mad, acos] = ['Madeireira Exemplo', 'Aços Fictícios'].map(n => emps.find(e => e.nome === n).id);
  // o CNPJ com letras (das empresas novas) também é conferido
  assert.deepStrictEqual(await p.evaluate(() => ['12ABC34501DE35', '12ABC34501DE36', '11222333000181'].map(cnpjValido)), [true, false, true]);

  // a compra
  assert.strictEqual(await p.inputValue('#cmp-data'), dia(0), 'começa com a data de hoje');
  assert.deepStrictEqual(await opcoesDe(p, '#cmp-forn'), ['Escolha a empresa', 'Aços Fictícios', 'Madeireira Exemplo']);
  await p.fill('#cmp-data', '');
  await erro('#f-compra', /data/i);
  await p.fill('#cmp-data', dia(0));
  await erro('#f-compra', /empresa/i);
  await p.selectOption('#cmp-forn', mad);
  await erro('#f-compra', /NF/);
  await p.fill('#cmp-nf', '1001');
  for (const ruim of ['', '0', '-5', 'abc']) { await p.fill('#cmp-valor', ruim); await erro('#f-compra', /valor da compra/i); }
  assert.deepStrictEqual((await dados(ctx)).compras, [], 'nada foi gravado com erro');
  await p.fill('#cmp-valor', '10.000,50');
  await p.fill('#cmp-desc', 'Chapas de aço');
  await p.fill('#cmp-obs', 'Retirar no pátio');
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  let [c] = (await dados(ctx)).compras;
  assert.match(c.id, /^cmp/);
  assert.deepStrictEqual([c.data, c.fornecedorId, c.nf, c.descricao, c.valor, c.obs], [dia(0), mad, '1001', 'Chapas de aço', 10000.5, 'Retirar no pátio']);
  assert.strictEqual(await p.inputValue('#cmp-nf'), '', 'o formulário fica limpo para a próxima');
  const l = await linha(p, '#t-compras', '1001');
  for (const tem of [br(dia(0)), 'Madeireira Exemplo', 'Chapas de aço', 'Retirar no pátio', 'R$ 10.000,50', 'R$ 0,00', 'Em aberto', 'Sem transporte']) assert.ok(l.includes(tem), `a linha tem ${tem}: ${l}`);
  // a mesma NF na mesma empresa não entra; em outra empresa entra
  await p.selectOption('#cmp-forn', mad);
  await p.fill('#cmp-nf', '1001');
  await p.fill('#cmp-valor', '500');
  await erro('#f-compra', /já tem uma compra com a NF 1001/);
  await p.selectOption('#cmp-forn', acos);
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  assert.strictEqual((await dados(ctx)).compras.length, 2);
  assert.deepStrictEqual([await kpi(p, 'compras'), await kpi(p, 'valor'), await kpi(p, 'descontado'), await kpi(p, 'saldo'), await kpi(p, 'sem')], ['2', 'R$ 10.500,50', 'R$ 0,00', 'R$ 10.500,50', '2']);
  // corrigir: vem preenchida, muda o valor e continua a mesma compra
  const criadoEm = c.criadoEm;
  await p.click(`#t-compras [data-acao="editar"][data-alvo="compras:${c.id}"]`);
  assert.deepStrictEqual([await p.inputValue('#cmp-forn'), await p.inputValue('#cmp-nf'), await p.inputValue('#cmp-valor')], [mad, '1001', '10000,5']);
  await p.fill('#cmp-valor', '12.000');
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  const depois = (await dados(ctx)).compras;
  assert.strictEqual(depois.length, 2, 'corrigir não cria outra');
  c = depois.find(x => x.id === c.id);
  assert.deepStrictEqual([c.valor, c.nf, c.criadoEm], [12000, '1001', criadoEm]);
  await limpar(ctx);
});

teste('o frete escolhe a compra e a NF vem junto; o valor é descontado e aparece no outro navegador; cancelado não desconta; Quitada e Passou do valor', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await gravar(ctx, 'fornecedores', empresa('emp-1', 'Madeireira Exemplo', '12345678000195'));
  await gravar(ctx, 'compras', compra('c-a', { nf: '2001', valor: 5000 }));
  await gravar(ctx, 'compras', compra('c-b', { nf: '2002', valor: 1000, data: dia(-1) }));
  const p = await abrir(ctx, '/frota/#fretes');
  const outro = await abrir(await logado(), '/frota/#compras'); // outra pessoa, com a aba Compras aberta
  await p.selectOption('#ffre-mes', 'todos');
  assert.deepStrictEqual(await opcoesDe(p, '#fre-compra'), ['Sem compra', 'NF 2001 · Madeireira Exemplo · saldo R$ 5.000,00', 'NF 2002 · Madeireira Exemplo · saldo R$ 1.000,00']);
  // a NF escrita à mão fica; em branco, vem a da compra; escolheu a compra errada e trocou, a NF troca junto
  await p.fill('#fre-nf', '999');
  await p.selectOption('#fre-compra', 'c-b');
  assert.strictEqual(await p.inputValue('#fre-nf'), '999');
  await p.fill('#fre-nf', '');
  await p.selectOption('#fre-compra', 'c-b');
  assert.strictEqual(await p.inputValue('#fre-nf'), '2002', 'a NF da compra');
  await p.selectOption('#fre-compra', 'c-a');
  assert.strictEqual(await p.inputValue('#fre-nf'), '2001', 'a NF acompanha a compra escolhida');
  await p.selectOption('#fre-cam', 'cam-c1');
  await p.fill('#fre-cidade', 'Curitiba');
  await p.fill('#fre-valor', '1.500,00');
  await salvar(p, '#f-frete');
  await toast(p, 'Frete salvo');
  let [f] = (await dados(ctx)).fretes;
  assert.deepStrictEqual([f.compraId, f.nf, f.valor], ['c-a', '2001', 1500]);
  assert.strictEqual(await p.inputValue('#fre-compra'), '', 'o formulário fica sem compra para o próximo frete');
  // onde aparece a NF do frete aparece a compra
  for (const t of ['#t-entregas', '#t-fretes']) assert.match(await linha(p, t, 'Curitiba'), /NF 2001.*Compra NF 2001 · Madeireira Exemplo/, t);
  assert.ok((await opcoesDe(p, '#fre-compra')).includes('NF 2001 · Madeireira Exemplo · saldo R$ 3.500,00'), 'o saldo na escolha já vem descontado');
  // no outro navegador, sem recarregar: descontado, saldo e o transporte
  await naLinha(outro, '#t-compras', '2001', 'R$ 3.500,00');
  let l = await linha(outro, '#t-compras', '2001');
  for (const tem of ['R$ 5.000,00', 'R$ 1.500,00', 'R$ 3.500,00', 'Em aberto', br(f.data) + ' Agendado']) assert.ok(l.includes(tem), `a linha tem ${tem}: ${l}`);
  assert.doesNotMatch(l, /Sem transporte/);
  assert.match(await linha(outro, '#t-compras', '2002'), /Sem transporte/);
  assert.deepStrictEqual([await kpi(outro, 'valor'), await kpi(outro, 'descontado'), await kpi(outro, 'saldo'), await kpi(outro, 'sem')], ['R$ 6.000,00', 'R$ 1.500,00', 'R$ 4.500,00', '1']);
  // o segundo frete fecha a conta: Quitada, e a compra sai da escolha do frete novo
  await gravar(ctx, 'fretes', frete('fr-2', { compraId: 'c-a', valor: 3500, situacao: 'entregue', entregueEm: dia(-1) }));
  await naLinha(outro, '#t-compras', '2001', 'Quitada');
  assert.match(await linha(outro, '#t-compras', '2001'), /R\$ 5\.000,00 ?R\$ 5\.000,00 ?R\$ 0,00 ?Quitada/);
  await p.waitForFunction(() => ![...document.querySelectorAll('#fre-compra option')].some(o => o.value === 'c-a'));
  // um centavo a mais: Passou do valor, com o saldo negativo à vista (o frete não é barrado)
  await gravar(ctx, 'fretes', frete('fr-3', { compraId: 'c-a', valor: 0.01 }));
  await naLinha(outro, '#t-compras', '2001', 'Passou do valor');
  assert.match(await linha(outro, '#t-compras', '2001'), /-R\$ 0,01/);
  // cancelado não desconta
  await gravar(ctx, 'fretes', frete('fr-3', { compraId: 'c-a', valor: 0.01, situacao: 'cancelado' }));
  await naLinha(outro, '#t-compras', '2001', 'Quitada');
  await gravar(ctx, 'fretes', frete('fr-4', { compraId: 'c-b', valor: 400, situacao: 'cancelado' }));
  await naLinha(outro, '#t-compras', '2002', 'Cancelado');
  l = await linha(outro, '#t-compras', '2002');
  assert.match(l, /R\$ 1\.000,00 ?R\$ 0,00 ?R\$ 1\.000,00 ?Em aberto ?Sem transporte/, 'só com frete cancelado continua sem transporte: ' + l);
  // centavos: 0,10 + 0,20 quita a compra de 0,30
  await gravar(ctx, 'compras', compra('c-c', { nf: '2003', valor: 0.3 }));
  await gravar(ctx, 'fretes', frete('fr-5', { compraId: 'c-c', valor: 0.1 }));
  await gravar(ctx, 'fretes', frete('fr-6', { compraId: 'c-c', valor: 0.2 }));
  await naLinha(outro, '#t-compras', '2003', 'Quitada');
  // corrigir o frete de uma compra quitada: a compra continua escolhida e ligada
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:fr-2"]');
  assert.strictEqual(await p.inputValue('#fre-compra'), 'c-a');
  assert.strictEqual(semEspaco(await p.$eval('#fre-compra', s => s.selectedOptions[0].textContent)), 'NF 2001 · Madeireira Exemplo · saldo R$ 0,00');
  await p.fill('#fre-obs', 'Avaria na caixa');
  await salvar(p, '#f-frete');
  await toast(p, 'Frete salvo');
  f = (await dados(ctx)).fretes.find(x => x.id === 'fr-2');
  assert.deepStrictEqual([f.compraId, f.obs, f.situacao], ['c-a', 'Avaria na caixa', 'entregue']);
  // a correção aberta não desfaz a compra que outra pessoa ligou no frete
  await gravar(ctx, 'fretes', frete('fr-7', { cidade: 'Joinville' }));
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:fr-7"]');
  assert.strictEqual(await p.inputValue('#fre-compra'), '');
  await gravar(ctx, 'fretes', frete('fr-7', { cidade: 'Joinville', compraId: 'c-b' }));
  await p.waitForFunction(() => D.fretes.get('fr-7').compraId === 'c-b');
  await p.fill('#fre-obs', 'Espera para descarregar');
  await salvar(p, '#f-frete');
  await toast(p, 'Frete salvo');
  f = (await dados(ctx)).fretes.find(x => x.id === 'fr-7');
  assert.deepStrictEqual([f.compraId, f.obs], ['c-b', 'Espera para descarregar']);
  // tirar a compra do frete devolve o saldo
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:fr-7"]');
  await p.selectOption('#fre-compra', '');
  await salvar(p, '#f-frete');
  await toast(p, 'Frete salvo');
  assert.strictEqual((await dados(ctx)).fretes.find(x => x.id === 'fr-7').compraId, '');
  // na correção, trocar a compra troca a NF que era a da compra de antes
  await gravar(ctx, 'fretes', frete('fr-8', { cidade: 'Itajaí', compraId: 'c-a', nf: '2001' }));
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:fr-8"]');
  await p.selectOption('#fre-compra', 'c-b');
  assert.strictEqual(await p.inputValue('#fre-nf'), '2002');
  await limpar(ctx);
});

teste('filtros por empresa, situação e mês, linha de total, planilha .csv e Excel; os fretes levam a NF e a empresa da compra; no computador o Apagar aparece', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await gravar(ctx, 'fornecedores', empresa('emp-1', 'Madeireira Exemplo', '12345678000195'));
  await gravar(ctx, 'fornecedores', empresa('emp-2', 'Aços Fictícios'));
  await gravar(ctx, 'compras', compra('c-aberta', { nf: '3001', valor: 5000, obs: 'Retirar no pátio', arquivo: { id: 'arq-' + '0'.repeat(32), nome: 'nf-3001.pdf', tipo: 'application/pdf', tamanho: 345678, onde: 'servidor' } }));
  await gravar(ctx, 'compras', compra('c-sem', { nf: '3002', valor: 1000, fornecedorId: 'emp-2' }));
  await gravar(ctx, 'compras', compra('c-quitada', { nf: '3003', valor: 2000 }));
  await gravar(ctx, 'compras', compra('c-passou', { nf: '3004', valor: 300, descricao: 'Parafusos e arruelas para a montagem da estrutura do galpão novo' }));
  await gravar(ctx, 'compras', compra('c-antiga', { nf: '3005', valor: 700, fornecedorId: 'emp-2', data: dia(-40) }));
  await gravar(ctx, 'fretes', frete('fr-a', { compraId: 'c-aberta', valor: 1500, nf: '3001', situacao: 'viagem', saiuEm: dia(-2) }));
  await gravar(ctx, 'fretes', frete('fr-q', { compraId: 'c-quitada', valor: 2000 }));
  await gravar(ctx, 'fretes', frete('fr-p', { compraId: 'c-passou', valor: 400 }));
  await gravar(ctx, 'fretes', frete('fr-solto', { valor: 900, nf: '77' }));
  const p = await abrir(ctx, '/frota/#compras');
  const nfs = async () => (await linhas(p, '#t-compras')).map(l => (l.match(/300\d/) || ['—'])[0]).sort();
  // começa com todos os meses: compra antiga sem transporte não fica escondida
  assert.strictEqual(await p.inputValue('#fcmp-mes'), 'todos');
  assert.deepStrictEqual(await nfs(), ['3001', '3002', '3003', '3004', '3005']);
  assert.match((await linhas(p, '#t-compras', 'tfoot'))[0], /Total ?R\$ 9\.000,00 ?R\$ 3\.900,00 ?R\$ 5\.100,00/);
  assert.deepStrictEqual([await kpi(p, 'compras'), await kpi(p, 'valor'), await kpi(p, 'descontado'), await kpi(p, 'saldo'), await kpi(p, 'sem')], ['4', 'R$ 9.000,00', 'R$ 3.900,00', 'R$ 5.100,00', '2']);
  assert.match(await linha(p, '#t-compras', '3001'), /3001 ?Ver PDF/, 'o link da NF na linha');
  assert.match(await linha(p, '#t-compras', '3002'), /3002 ?sem arquivo/);
  assert.ok(await p.$eval('#t-compras', t => t.scrollWidth <= t.parentElement.clientWidth), 'no computador a lista cabe sem cortar o Apagar');
  const apagarBtn = await p.locator('#t-compras [data-acao="apagar"]').first().boundingBox();
  assert.ok(apagarBtn.x + apagarBtn.width <= 1280, 'o Apagar aparece sem rolar de lado');
  await p.click('#t-compras [data-acao="apagar"][data-alvo="compras:c-aberta"]');
  await p.waitForSelector('#t-compras [data-acao="apagar-nao"]');
  assert.ok(await p.$eval('#t-compras', t => t.scrollWidth <= t.parentElement.clientWidth), 'com o "Apagar? Sim, apagar" aberto a lista continua cabendo');
  await p.click('#t-compras [data-acao="apagar-nao"]');
  await p.selectOption('#fcmp-mes', dia(0).slice(0, 7));
  assert.deepStrictEqual(await nfs(), ['3001', '3002', '3003', '3004']);
  await p.selectOption('#fcmp-mes', 'todos');
  await p.selectOption('#fcmp-forn', 'emp-2');
  assert.deepStrictEqual(await nfs(), ['3002', '3005']);
  await p.selectOption('#fcmp-forn', '');
  for (const [sit, quais] of [['sem', ['3002', '3005']], ['aberto', ['3001', '3002', '3005']], ['quitada', ['3003']], ['passou', ['3004']]]) {
    await p.selectOption('#fcmp-sit', sit);
    assert.deepStrictEqual(await nfs(), quais, 'situação ' + sit);
  }
  assert.strictEqual(await kpi(p, 'saldo'), 'R$ 5.100,00', 'os cartões não mudam com o filtro');
  // planilha .csv: o que está na lista
  const baixar = async seletor => { const [b] = await Promise.all([p.waitForEvent('download'), p.click(seletor)]); return [b.suggestedFilename(), fs.readFileSync(await b.path(), 'utf8').replace(/^\uFEFF/, '').trim().split('\r\n')]; };
  let [nome, csv] = await baixar('[data-csv="compras"]');
  assert.match(nome, /^compras-\d{4}-\d{2}-\d{2}\.csv$/);
  assert.deepStrictEqual(csv, ['Data;Empresa;CNPJ;NF;Descrição;Valor da compra (R$);Descontado em fretes (R$);Saldo (R$);Situação;Transporte;Arquivo da NF;Observação',
    `${br(dia(0))};Madeireira Exemplo;12.345.678/0001-95;3004;Parafusos e arruelas para a montagem da estrutura do galpão novo;300,00;400,00;-100,00;Passou do valor;${br(dia(-3))} Agendado;Não;`]);
  await p.selectOption('#fcmp-sit', '');
  [nome, csv] = await baixar('[data-csv="compras"]');
  assert.strictEqual(csv.length, 6, 'o título e as 5 compras');
  assert.ok(csv.includes(`${br(dia(0))};Madeireira Exemplo;12.345.678/0001-95;3001;Chapas de aço;5000,00;1500,00;3500,00;Em aberto;${br(dia(-3))} Em viagem;Sim;Retirar no pátio`), csv.join('\n'));
  assert.ok(csv.includes(`${br(dia(-40))};Aços Fictícios;;3005;Chapas de aço;700,00;0,00;700,00;Sem transporte;;Não;`), csv.join('\n'));
  // Excel com tudo: a aba Compras, e a aba dos fretes com a NF e a empresa da compra
  const xlsx = await p.evaluate(async () => new TextDecoder().decode(new Uint8Array(await planilhaTudo().arrayBuffer())));
  const nomesAbas = [...xlsx.matchAll(/<sheet name="([^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(nomesAbas[nomesAbas.indexOf('Fretes Bertolini') - 1], 'Compras', 'a aba Compras fica antes da dos fretes: ' + nomesAbas);
  const xc = abaDoXlsx(xlsx, 'Compras'), xf = abaDoXlsx(xlsx, 'Fretes Bertolini');
  assert.strictEqual(xc.length, 5, 'as 5 compras');
  assert.deepStrictEqual(xc.find(r => r.NF === '3001'), { Data: serial(dia(0)), Empresa: 'Madeireira Exemplo', CNPJ: '12.345.678/0001-95', NF: '3001', 'Descrição': 'Chapas de aço', 'Valor da compra': 5000,
    'Descontado em fretes': 1500, Saldo: 3500, 'Situação': 'Em aberto', Transporte: br(dia(-3)) + ' Em viagem', 'Arquivo da NF': 'Sim', 'Observação': 'Retirar no pátio' });
  assert.deepStrictEqual(xc.map(r => [r.NF, r['Arquivo da NF']]).sort(), [['3001', 'Sim'], ['3002', 'Não'], ['3003', 'Não'], ['3004', 'Não'], ['3005', 'Não']]);
  assert.deepStrictEqual(xc.map(r => [r.NF, r.Saldo, r['Situação']]).sort(), [['3001', 3500, 'Em aberto'], ['3002', 1000, 'Sem transporte'], ['3003', 0, 'Quitada'], ['3004', -100, 'Passou do valor'], ['3005', 700, 'Sem transporte']]);
  assert.deepStrictEqual(xf.map(r => [r['NF da compra'], r['Empresa da compra']]).sort(), [['', ''], ['3001', 'Madeireira Exemplo'], ['3003', 'Madeireira Exemplo'], ['3004', 'Madeireira Exemplo']]);
  // a planilha dos fretes também
  await p.click('.aba[data-aba="fretes"]');
  await p.selectOption('#ffre-mes', 'todos');
  [nome, csv] = await baixar('[data-csv="fretes"]');
  const cab = csv[0].split(';'), jNf = cab.indexOf('NF da compra'), jEmp = cab.indexOf('Empresa da compra');
  assert.ok(jNf > 0 && jEmp > 0, 'as colunas da compra na planilha dos fretes: ' + csv[0]);
  assert.deepStrictEqual(csv.slice(1).map(l => l.split(';')).map(c => [c[jNf], c[jEmp]]).sort(), [['', ''], ['3001', 'Madeireira Exemplo'], ['3003', 'Madeireira Exemplo'], ['3004', 'Madeireira Exemplo']]);
  await limpar(ctx);
});

teste('empresa com compra e compra com frete não são apagadas; Lançar frete abre o frete com a compra escolhida; cabe no celular', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  await limpar(ctx);
  await gravar(ctx, 'fornecedores', empresa('emp-1', 'Madeireira Exemplo', '12345678000195'));
  await gravar(ctx, 'compras', compra('c-1', { nf: '4001', valor: 5000, descricao: 'Parafusos e arruelas para a montagem da estrutura do galpão novo' }));
  await gravar(ctx, 'fretes', frete('fr-1', { compraId: 'c-1', valor: 1500 }));
  await gravar(ctx, 'fretes', frete('fr-2', { compraId: 'c-1', valor: 100, situacao: 'cancelado' }));
  const p = await abrir(ctx, '/frota/#compras');
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  assert.strictEqual(await p.locator('#t-compras tbody tr').count(), 1);
  assert.ok(await largura() <= 375, 'sem rolagem de lado na aba Compras');
  // a compra com frete (o cancelado também está ligado nela) não sai
  await semToast(p);
  await p.click('#t-compras [data-acao="apagar"]');
  await p.click('#t-compras [data-acao="apagar-sim"]');
  await toast(p, '2 fretes');
  assert.strictEqual((await dados(ctx)).compras.length, 1, 'a compra continua');
  // a empresa com compra não sai
  await semToast(p);
  await p.click('#t-fornecedores [data-acao="apagar"]');
  await p.click('#t-fornecedores [data-acao="apagar-sim"]');
  await toast(p, '1 compra');
  assert.strictEqual((await dados(ctx)).fornecedores.length, 1, 'a empresa continua');
  // Lançar frete: abre o frete com a compra e a NF dela
  await p.click('#t-compras [data-acao="compra-frete"]');
  assert.strictEqual(new URL(p.url()).hash, '#fretes');
  assert.deepStrictEqual([await p.inputValue('#fre-compra'), await p.inputValue('#fre-nf')], ['c-1', '4001']);
  assert.ok(await p.isVisible('#fre-compra'));
  assert.ok(await largura() <= 375, 'sem rolagem de lado no frete com a compra escolhida');
  await p.selectOption('#fre-cam', 'cam-c1');
  await p.fill('#fre-cidade', 'Itajaí');
  await p.fill('#fre-valor', '3.500');
  await salvar(p, '#f-frete');
  await toast(p, 'Frete salvo');
  const novo = (await dados(ctx)).fretes.find(f => f.cidade === 'Itajaí');
  assert.deepStrictEqual([novo.compraId, novo.nf, novo.valor], ['c-1', '4001', 3500]);
  // sem os fretes a compra sai; sem a compra a empresa sai
  for (const f of (await dados(ctx)).fretes) await apagar(ctx, 'fretes', f.id);
  await p.click('.aba[data-aba="compras"]');
  await naLinha(p, '#t-compras', '4001', 'Sem transporte');
  await semToast(p);
  await p.click('#t-compras [data-acao="apagar"]');
  await p.click('#t-compras [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  assert.deepStrictEqual((await dados(ctx)).compras, []);
  await semToast(p);
  await p.click('#t-fornecedores [data-acao="apagar"]');
  await p.click('#t-fornecedores [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  assert.deepStrictEqual((await dados(ctx)).fornecedores, []);
});

teste('a NF em PDF ou foto fica na compra e abre pelo link, na compra e nos fretes dela; a compra recusada não guarda arquivo; trocar, tirar e apagar a compra tiram o arquivo do disco', async () => {
  const ctx = await logado();
  await limpar(ctx);
  await gravar(ctx, 'fornecedores', empresa('emp-1', 'Madeireira Exemplo', '12345678000195'));
  await gravar(ctx, 'compras', compra('c-sem', { nf: '5000', data: dia(-1) }));
  const p = await abrir(ctx, '/frota/#compras');
  const outro = await abrir(await logado(), '/frota/#compras'); // outra pessoa, com a aba Compras aberta
  const antes = arquivosNoDisco(), lixo = naLixeira();
  const daApi = async (id, c = ctx) => { const r = await c.request.get(`${BASE}/frota/api/arquivos/${id}`); return [r.status(), r.headers()['content-type'], r.status() === 200 ? await r.body() : null]; };
  const aCompra = async () => (await dados(ctx)).compras.find(x => x.nf === '5001');
  const link = id => `[data-acao="abrir-arquivo"][data-alvo="compras:${id}"]`;
  // o campo: os mesmos tipos do comprovante do frete (no celular abre a câmera ou os arquivos)
  assert.strictEqual(semEspaco(await p.textContent('label[for="cmp-arquivo"]')), 'Arquivo da NF (PDF ou foto)');
  assert.strictEqual(await p.getAttribute('#cmp-arquivo', 'accept'), await p.getAttribute('#fre-arquivo', 'accept'));
  assert.ok(await p.isHidden('#f-compra .arq-atual'), 'a compra nova não tem arquivo guardado');
  // a compra recusada (sem valor, depois com a NF repetida) não deixa o arquivo no disco
  await p.selectOption('#cmp-forn', 'emp-1');
  await p.fill('#cmp-nf', '5000');
  await p.setInputFiles('#cmp-arquivo', ARQ_PDF);
  await p.click('#f-compra button[type="submit"]');
  assert.match(await p.textContent('#f-compra .f-msg'), /valor da compra/i);
  await p.fill('#cmp-valor', '8.000');
  await p.click('#f-compra button[type="submit"]');
  assert.match(await p.textContent('#f-compra .f-msg'), /já tem uma compra com a NF 5000/);
  await p.waitForTimeout(500);
  assert.strictEqual(arquivosNoDisco(), antes, 'a compra recusada não guarda arquivo');
  // com tudo certo, o PDF vai para o servidor junto com a compra
  await p.fill('#cmp-nf', '5001');
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  let c = await aCompra();
  assert.ok(c.arquivo, 'a compra tem o arquivo');
  assert.match(c.arquivo.id, /^arq-[0-9a-f]{32}$/);
  assert.deepStrictEqual([c.arquivo.onde, c.arquivo.nome, c.arquivo.tipo, c.arquivo.tamanho], ['servidor', 'nf-5001.pdf', 'application/pdf', PDF_NF.length]);
  assert.strictEqual(arquivosNoDisco(), antes + 1);
  const pdf = c.arquivo.id, editar = () => p.click(`#t-compras [data-acao="editar"][data-alvo="compras:${c.id}"]`);
  const [status, tipo, bytes] = await daApi(pdf);
  assert.deepStrictEqual([status, tipo], [200, 'application/pdf']);
  assert.ok(bytes.equals(PDF_NF), 'o servidor devolve os mesmos bytes');
  const fora = await navegador.newContext();
  abertos.push(fora);
  assert.strictEqual((await daApi(pdf, fora))[0], 401, 'sem entrar no painel o arquivo não sai');
  assert.strictEqual(await p.inputValue('#cmp-arquivo'), '', 'o formulário fica sem arquivo para a próxima compra');
  // na lista: o link junto da NF; a compra sem arquivo diz isso
  assert.match(await linha(p, '#t-compras', '5001'), /5001 ?Ver PDF/);
  assert.match(await linha(p, '#t-compras', '5000'), /5000 ?sem arquivo/);
  assert.ok((await abrirPeloLink(p, '#t-compras ' + link(c.id))).equals(PDF_NF), 'o link abre o PDF que foi anexado');
  assert.ok(await p.$eval('#t-compras', t => t.scrollWidth <= t.parentElement.clientWidth), 'com o link, a lista cabe no computador');
  const apagarBtn = await p.locator('#t-compras [data-acao="apagar"]').first().boundingBox();
  assert.ok(apagarBtn.x + apagarBtn.width <= 1280, 'o Apagar aparece sem rolar de lado');
  // no outro navegador o link aparece sem recarregar
  await outro.waitForSelector('#t-compras ' + link(c.id));
  assert.ok((await abrirPeloLink(outro, '#t-compras ' + link(c.id))).equals(PDF_NF), 'o outro navegador abre a mesma NF');
  // no frete da compra, na Gerência de entrega e na lista: o link da NF da compra; a compra sem arquivo não ganha nada
  await gravar(ctx, 'fretes', frete('fr-nf', { compraId: c.id, nf: '5001' }));
  await gravar(ctx, 'fretes', frete('fr-sem', { compraId: 'c-sem', nf: '5000', cidade: 'Joinville' }));
  await outro.click('.aba[data-aba="fretes"]');
  await outro.selectOption('#ffre-mes', 'todos');
  await naLinha(outro, '#t-fretes', 'Joinville', 'Compra NF 5000');
  for (const t of ['#t-entregas', '#t-fretes']) {
    assert.match(await linha(outro, t, 'Curitiba'), /Compra NF 5001 · Madeireira Exemplo ?Ver PDF/, t);
    assert.doesNotMatch(await linha(outro, t, 'Joinville'), /Ver PDF|sem arquivo/, t + ': a compra sem arquivo não ganha link');
    assert.ok((await abrirPeloLink(outro, `${t} ${link(c.id)}`)).equals(PDF_NF), t + ': o link abre a NF da compra');
  }
  await apagar(ctx, 'fretes', 'fr-nf');
  await apagar(ctx, 'fretes', 'fr-sem');
  await outro.click('.aba[data-aba="compras"]');
  // corrigir: o arquivo guardado aparece com Tirar o arquivo; escolher a foto troca o PDF, que sai do disco
  await editar();
  assert.match(semEspaco(await p.textContent('#f-compra .arq-atual')), /Arquivo guardado: nf-5001\.pdf ?Ver PDF.*Tirar o arquivo/);
  await p.setInputFiles('#cmp-arquivo', ARQ_FOTO);
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  c = await aCompra();
  assert.deepStrictEqual([c.arquivo.nome, c.arquivo.tipo, c.valor], ['nf-5001-foto.png', 'image/png', 8000]);
  await noDisco(antes + 1, 'a foto entrou e o PDF saiu');
  assert.strictEqual((await daApi(pdf))[0], 404, 'o PDF trocado não abre mais');
  assert.strictEqual(naLixeira(), lixo + 1, 'o PDF trocado fica na lixeira do servidor');
  await naLinha(outro, '#t-compras', '5001', 'Ver foto');
  assert.ok((await abrirPeloLink(p, '#t-compras ' + link(c.id))).equals(FOTO_NF), 'o link abre a foto');
  // corrigir outra coisa não mexe no arquivo
  const foto = c.arquivo.id;
  await editar();
  await p.fill('#cmp-obs', 'Conferida');
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  c = await aCompra();
  assert.deepStrictEqual([c.arquivo.id, c.obs], [foto, 'Conferida']);
  // Tirar o arquivo
  await editar();
  await p.check('#f-compra-tirar');
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  c = await aCompra();
  assert.ok(!c.arquivo, 'a compra ficou sem arquivo');
  await noDisco(antes, 'o arquivo tirado saiu do disco');
  assert.match(await linha(p, '#t-compras', '5001'), /5001 ?sem arquivo/);
  await naLinha(outro, '#t-compras', '5001', 'sem arquivo');
  // apagar a compra leva o arquivo dela
  await editar();
  assert.ok(await p.isHidden('#f-compra .arq-atual'), 'sem arquivo guardado não tem o que tirar');
  await p.setInputFiles('#cmp-arquivo', ARQ_PDF);
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  await noDisco(antes + 1, 'a compra voltou a ter arquivo');
  await semToast(p);
  await p.click(`#t-compras [data-acao="apagar"][data-alvo="compras:${c.id}"]`);
  await p.click('#t-compras [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  await noDisco(antes, 'apagar a compra tira o arquivo dela do disco');
  assert.strictEqual(naLixeira(), lixo + 3, 'os três arquivos que saíram ficam na lixeira do servidor');
  await limpar(ctx);
});

teste('o backup do sistema e a cópia salva levam o arquivo da NF; carregar a cópia de volta não guarda o arquivo de novo, e traz o que sumiu; cabe no celular', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  await limpar(ctx);
  await gravar(ctx, 'fornecedores', empresa('emp-1', 'Madeireira Exemplo', '12345678000195'));
  const p = await abrir(ctx, '/frota/#compras');
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  const carregar = async buffer => { await semToast(p); await p.setInputFiles('#arquivo-copia', { name: 'copia-teste.json', mimeType: 'application/json', buffer }); await toast(p, 'Cópia carregada'); await p.waitForTimeout(500); };
  // pelo celular: a compra com a foto da NF
  await p.selectOption('#cmp-forn', 'emp-1');
  await p.fill('#cmp-nf', '6001');
  await p.fill('#cmp-valor', '2.500');
  await p.setInputFiles('#cmp-arquivo', ARQ_FOTO);
  assert.ok(await largura() <= 375, 'sem rolagem de lado com o arquivo escolhido');
  await salvar(p, '#f-compra');
  await toast(p, 'Compra salva');
  const [antes] = (await dados(ctx)).compras, tinha = arquivosNoDisco();
  assert.ok(antes.arquivo && antes.arquivo.id, 'a compra tem o arquivo');
  assert.match(await linha(p, '#t-compras', '6001'), /6001 ?Ver foto/);
  assert.ok(await largura() <= 375, 'sem rolagem de lado na lista com o link');
  await p.click('#t-compras [data-acao="editar"]');
  assert.ok(await p.isVisible('#f-compra-tirar'), 'Tirar o arquivo aparece na correção');
  assert.ok(await largura() <= 375, 'sem rolagem de lado na correção com o arquivo guardado');
  await p.click('#f-compra [data-acao="cancelar-edicao"]');
  await gravar(ctx, 'fretes', frete('fr-cop', { compraId: antes.id, nf: '6001' }));
  await p.click('.aba[data-aba="fretes"]');
  await p.waitForSelector(`#t-entregas [data-acao="abrir-arquivo"][data-alvo="compras:${antes.id}"]`);
  assert.ok(await largura() <= 375, 'sem rolagem de lado nos fretes com o link da NF');
  // o backup do sistema, feito pelo servidor, leva o arquivo da compra
  const bk = await pedir(ctx, 'GET', '/frota/api/backup');
  assert.strictEqual(bk.dados.compras[0].arquivo.id, antes.arquivo.id);
  assert.ok(Buffer.from(bk.arquivos[antes.arquivo.id].dados, 'base64').equals(FOTO_NF), 'o backup do sistema leva a foto da NF');
  // a cópia salva pela página também; carregada de volta, a compra continua com o mesmo arquivo
  await p.click('.aba[data-aba="frota"]');
  const [baixa] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#sec-dados [data-acao="backup"]')]);
  const buffer = fs.readFileSync(await baixa.path());
  assert.ok(Buffer.from(JSON.parse(buffer).arquivos[antes.arquivo.id].dados, 'base64').equals(FOTO_NF), 'a cópia leva a foto da NF');
  await carregar(buffer);
  assert.strictEqual((await dados(ctx)).compras[0].arquivo.id, antes.arquivo.id, 'a compra continua com o mesmo arquivo');
  assert.strictEqual(arquivosNoDisco(), tinha, 'nenhum arquivo novo no disco');
  // a compra e o arquivo somem; a cópia traz os dois de volta
  await apagar(ctx, 'fretes', 'fr-cop');
  await apagar(ctx, 'compras', antes.id);
  await pedir(ctx, 'DELETE', '/frota/api/arquivos/' + antes.arquivo.id);
  await p.waitForFunction(() => !D.compras.size);
  await carregar(buffer);
  const [volta] = (await dados(ctx)).compras;
  assert.ok(volta.arquivo && volta.arquivo.onde === 'servidor', 'a compra voltou com o arquivo no servidor');
  assert.ok((await (await ctx.request.get(`${BASE}/frota/api/arquivos/${volta.arquivo.id}`)).body()).equals(FOTO_NF), 'a foto que voltou tem os mesmos bytes');
  await limpar(ctx);
});
