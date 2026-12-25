'use strict';
/* Testes de tela das empresas do Financeiro (Playwright): a tabela "Por empresa" do Painel, a aba Empresas,
   a empresa obrigatória na conta, na recorrente e na máquina, e a empresa escolhida para a conta automática.
   Rodar: node --test painel/testes/financeiro-empresas-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 107;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-empresas-telas-'));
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
// o "R$ 1.450,00" do Intl tem espaço que não quebra: compara com espaços comuns
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s+/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ').trim();
const celulas = (p, sel) => p.$$eval(sel, l => l.map(tr => [...tr.children].map(td => td.textContent.replace(/\s+/g, ' ').trim())));
const opcoes = (p, sel) => p.$$eval(sel + ' option', l => l.map(o => o.textContent));
async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const gravado = async (ctx, col, achar) => (await pedir(ctx, 'GET', '/financeiro/api/dados'))[col].find(achar);
const contaCalc = async (ctx, cid) => (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas.find(c => c.id === cid);
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = k => { const d = new Date(hojeSP() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const HOJE = hojeSP(), MES = HOJE.slice(0, 7);
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = n => brl.format(n).replace(/\s/g, ' ');
const DEC = 'Deconto Auto Socorro Transportes', GP = 'Prestadora GP', MD = 'MD Terraplanagem', SEM = 'Sem empresa';
const conta = (ctx, id, extra) => pedir(ctx, 'PUT', '/financeiro/api/dados/contas/' + id, Object.assign({ tipo: 'pagar', categoria: 'Outros', situacao: 'aberta', criadoEm: new Date().toISOString() }, extra));
const linhaConta = cid => `#t-contas tr[data-conta="${cid}"]`;
const empresaNaLinha = (p, cid) => texto(p, linhaConta(cid) + ' td:nth-child(3)');
const kpi = (p, k) => texto(p, `#pn-kpis .kpi[data-k="${k}"] strong`);

// ---------- o relatório geral ----------
teste('Painel: "Por empresa" com uma linha por empresa e o total igual aos cartões; clicar filtra; os filtros oferecem as do cadastro primeiro; Excel e PDF', async () => {
  const ctx = await logado();
  await conta(ctx, 'pe-1', { tipo: 'receber', empresaId: 'emp-deconto', descricao: 'Frete a receber', valor: 1000, vencimento: dia(5) });
  await conta(ctx, 'pe-2', { empresaId: 'emp-deconto', descricao: 'Diesel pago', valor: 400, vencimento: HOJE, situacao: 'paga', pagoEm: HOJE, valorPago: 400 });
  await conta(ctx, 'pe-3', { empresaId: 'emp-gp', descricao: 'Aluguel vencido', valor: 300, vencimento: dia(-3) });
  await conta(ctx, 'pe-4', { tipo: 'receber', empresaId: 'emp-gp', descricao: 'Serviço recebido', valor: 2000, vencimento: HOJE, situacao: 'paga', pagoEm: HOJE, valorPago: 2000 });
  await conta(ctx, 'pe-5', { empresa: 'Firma de Fora', descricao: 'Conta de fora', valor: 50, vencimento: dia(5) });
  await conta(ctx, 'pe-6', { tipo: 'receber', descricao: 'Conta antiga', valor: 70, vencimento: dia(5) });
  await conta(ctx, 'pe-7', { empresaId: 'emp-deconto', descricao: 'Cancelada', valor: 9999, vencimento: dia(5), situacao: 'cancelada' });
  await pedir(ctx, 'PUT', '/financeiro/api/dados/empresas/emp-parada', { nome: 'Parada Teste', ativa: false });
  const p = await abrir(ctx, '/financeiro/');
  await esperarTexto(p, '#pn-t-empresas', 'Firma de Fora');
  const z = R(0);
  // as do cadastro (a MD sem nada, com zeros; a desativada sem nada não aparece), o nome de fora e, por fim, "Sem empresa"
  assert.deepStrictEqual(await celulas(p, '#pn-t-empresas thead tr'), [['Empresa', 'A receber', 'A pagar', 'Recebido', 'Pago', 'Saldo do período']]);
  assert.deepStrictEqual(await celulas(p, '#pn-t-empresas tbody tr'), [
    [DEC, R(1000), z, z, R(400), R(-400)],
    [MD, z, z, z, z, z],
    [GP, z, R(300), R(2000), z, R(2000)],
    ['Firma de Fora', z, R(50), z, z, z],
    [SEM, R(70), z, z, z, z],
  ]);
  const total = (await celulas(p, '#pn-t-empresas tfoot tr'))[0];
  assert.deepStrictEqual(total, ['Todas as empresas', R(1070), R(350), R(2000), R(400), R(1600)]);
  assert.deepStrictEqual(total.slice(1), [await kpi(p, 'receber'), await kpi(p, 'pagar'), await kpi(p, 'recebido'), await kpi(p, 'pago'), await kpi(p, 'saldo')], 'o total é o dos cartões com todas as empresas');
  // os filtros: as do cadastro primeiro
  const esperadas = [DEC, MD, GP, 'Firma de Fora', SEM];
  assert.deepStrictEqual(await opcoes(p, '#pn-empresa'), ['Todas as empresas', ...esperadas]);
  assert.deepStrictEqual(await opcoes(p, '#f-empresa'), ['Todas as empresas', ...esperadas]);
  // clicar na empresa aplica o filtro de sempre; a tabela continua com todas e marca a escolhida
  await p.click(`#pn-t-empresas tbody [data-acao="pn-ver-empresa"][data-empresa="${GP}"]`);
  await esperarTexto(p, '#pn-kpis .kpi[data-k="pagar"] strong', R(300));
  assert.strictEqual(await p.inputValue('#pn-empresa'), GP);
  assert.deepStrictEqual([await kpi(p, 'receber'), await kpi(p, 'recebido'), await kpi(p, 'pago'), await kpi(p, 'saldo')], [z, R(2000), z, R(2000)]);
  assert.strictEqual((await celulas(p, '#pn-t-empresas tbody tr')).length, 5);
  assert.deepStrictEqual(await p.$$eval('#pn-t-empresas tbody tr[aria-current="true"]', l => l.map(tr => tr.dataset.empresa)), [GP]);
  assert.deepStrictEqual((await celulas(p, '#pn-t-empresas tfoot tr'))[0], total, 'o total não muda com o filtro');
  await p.click('#pn-t-empresas tfoot [data-acao="pn-ver-empresa"]');
  await esperarTexto(p, '#pn-kpis .kpi[data-k="pagar"] strong', R(350));
  assert.strictEqual(await p.inputValue('#pn-empresa'), '');
  // o período muda o recebido, o pago e o saldo; o aberto não
  await p.selectOption('#pn-periodo', 'passado');
  await esperarTexto(p, `#pn-t-empresas tr[data-empresa="${GP}"]`, [GP, z, R(300), z, z, z].join(''));
  assert.deepStrictEqual((await celulas(p, '#pn-t-empresas tbody tr'))[0], [DEC, R(1000), z, z, z, z]);
  await p.selectOption('#pn-periodo', 'mes');

  // Excel: a aba "Por empresa", com o total
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="pn-excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), `financeiro-painel-${MES}.xlsx`);
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.includes('name="Por empresa"'), 'a aba Por empresa');
  const aba = xlsx.split('<worksheet').find(x => x.includes('>Por empresa<')); // o título da aba, na 1ª linha
  for (const t of [DEC, MD, GP, 'Firma de Fora', SEM, 'Todas as empresas', '<v>1070</v>', '<v>1600</v>', '<v>-400</v>']) assert.ok(aba.includes(t), t + ' na aba Por empresa');
  assert.ok(!aba.includes('Parada Teste'), 'a desativada sem nada não vai');
  // PDF: a tabela vai na impressão do Painel
  await p.emulateMedia({ media: 'print' });
  assert.ok(await p.isVisible('#pn-t-empresas'), 'a tabela aparece na impressão');
  assert.ok(await p.isVisible('#pn-kpis'));
  await p.emulateMedia({ media: 'screen' });
  await pedir(ctx, 'DELETE', '/financeiro/api/dados/empresas/emp-parada');
});

// ---------- o cadastro ----------
teste('aba Empresas: as três já existem; nova, nome repetido, mudar o nome (o que já foi lançado acompanha), desativar e ativar', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#empresas');
  await p.waitForSelector('#aba-empresas', { state: 'visible' });
  assert.strictEqual(await p.getAttribute('nav.abas a[data-aba="empresas"]', 'aria-current'), 'page');
  for (const sel of ['#t-contas', '#aba-painel', '#aba-maquinas']) assert.ok(!(await p.isVisible(sel)), sel + ' fica escondido na aba Empresas');
  await esperarTexto(p, '#emp-t', GP);
  assert.deepStrictEqual((await celulas(p, '#emp-t tbody tr')).map(l => l.slice(0, 2)), [[DEC, 'Ativa'], [MD, 'Ativa'], [GP, 'Ativa']]);
  // nova: sem nome não vai; o mesmo nome com outra caixa, acento e espaços não vai
  await p.click('#emp-f button[type="submit"]');
  await esperarTexto(p, '#emp-f .f-msg', 'nome');
  await p.fill('#emp-nome', '  md   TERRAPLÁNAGEM ');
  await p.click('#emp-f button[type="submit"]');
  await esperarTexto(p, '#emp-f .f-msg', 'Já existe');
  await p.fill('#emp-nome', ' Locadora  Teste ');
  await limparToast(p);
  await p.click('#emp-f button[type="submit"]');
  await esperarToast(p, 'Locadora Teste');
  const nova = await gravado(ctx, 'empresas', e => e.nome === 'Locadora Teste');
  assert.ok(/^emp-/.test(nova.id) && nova.ativa === true, 'gravada com id e ativa');
  assert.strictEqual(await p.inputValue('#emp-nome'), '', 'o formulário fica limpo');
  await esperarTexto(p, `#emp-t tr[data-emp="${nova.id}"]`, 'Locadora Teste');
  // já dá para lançar nela; um caminhão do DECONTO com o nome escrito à mão também cai nela
  await p.waitForSelector(`#c-empresa option[value="${nova.id}"]`, { state: 'attached' });
  await conta(ctx, 'ce-1', { empresaId: nova.id, descricao: 'Conta da locadora', valor: 150, vencimento: dia(1) });
  await pedir(ctx, 'PUT', '/frota/api/dados/caminhoes/cam-ce', { placa: 'CEM1A23', empresa: 'locadora teste', situacao: 'rodando' });
  await pedir(ctx, 'PUT', '/frota/api/dados/abastecimentos/ab-ce', { data: HOJE, caminhaoId: 'cam-ce', litros: 100, valor: 500, posto: 'Posto Teste' });
  // mudar o nome: a conta e o caminhão (que continua com o nome antigo escrito) acompanham, sem mexer neles
  await p.click(`#emp-t tr[data-emp="${nova.id}"] [data-acao="emp-editar"]`);
  assert.strictEqual(await p.inputValue('#emp-nome'), 'Locadora Teste');
  await p.fill('#emp-nome', 'Locadora Nova');
  await limparToast(p);
  await p.click('#emp-f button[type="submit"]');
  await esperarToast(p, 'Locadora Nova');
  await esperarTexto(p, `#emp-t tr[data-emp="${nova.id}"]`, 'Locadora Nova');
  assert.strictEqual((await contaCalc(ctx, 'ce-1')).empresa, 'Locadora Nova');
  assert.strictEqual((await contaCalc(ctx, 'auto:frota:abastecimentos:ab-ce')).empresa, 'Locadora Nova');
  assert.strictEqual((await gravado(ctx, 'contas', c => c.id === 'ce-1')).empresaId, nova.id, 'a conta não foi regravada: guarda o id');
  assert.strictEqual((await gravado(ctx, 'empresas', e => e.id === nova.id)).criadoEm, nova.criadoEm, 'é a mesma empresa');
  await p.click('nav.abas a[data-aba="contas"]');
  await p.fill('#f-mes', dia(1).slice(0, 7));
  await esperarTexto(p, linhaConta('ce-1'), 'Locadora Nova');
  // desativar: sai da lista de lançar, o que já foi lançado continua (na conta e no filtro) e a correção da conta não perde a empresa
  await p.click('nav.abas a[data-aba="empresas"]');
  await limparToast(p);
  await p.click(`#emp-t tr[data-emp="${nova.id}"] [data-acao="emp-desativar"]`);
  await esperarToast(p, 'desativada');
  await esperarTexto(p, `#emp-t tr[data-emp="${nova.id}"]`, 'Desativada');
  assert.strictEqual((await gravado(ctx, 'empresas', e => e.id === nova.id)).ativa, false);
  await p.waitForSelector(`#c-empresa option[value="${nova.id}"]`, { state: 'detached' });
  assert.ok((await opcoes(p, '#f-empresa')).includes('Locadora Nova'), 'continua no filtro: tem conta');
  await p.click('nav.abas a[data-aba="contas"]');
  assert.strictEqual(await empresaNaLinha(p, 'ce-1'), 'Locadora Nova');
  await p.click(`${linhaConta('ce-1')} [data-acao="editar"]`);
  assert.strictEqual(await p.inputValue('#c-empresa'), nova.id, 'na correção a desativada continua escolhida');
  await p.fill('#c-valor', '160');
  await limparToast(p);
  await p.click('#f-conta button[type="submit"]');
  await esperarToast(p, 'corrigida');
  const c = await gravado(ctx, 'contas', x => x.id === 'ce-1');
  assert.deepStrictEqual([c.valor, c.empresaId], [160, nova.id]);
  assert.ok(!(await opcoes(p, '#c-empresa')).includes('Locadora Nova'), 'para conta nova ela não aparece');
  // ativar de novo
  await p.click('nav.abas a[data-aba="empresas"]');
  await p.click(`#emp-t tr[data-emp="${nova.id}"] [data-acao="emp-ativar"]`);
  await p.waitForSelector(`#c-empresa option[value="${nova.id}"]`, { state: 'attached' });
  assert.strictEqual((await gravado(ctx, 'empresas', e => e.id === nova.id)).ativa, true);
});

// ---------- cada lançamento é de uma empresa ----------
teste('conta: a empresa é obrigatória e vem da lista; a conta antiga sem empresa mostra "Sem empresa" e a correção pede a empresa', async () => {
  const ctx = await logado();
  await conta(ctx, 'co-sem', { descricao: 'Antiga sem empresa', valor: 80, vencimento: dia(2) });
  await conta(ctx, 'co-texto', { empresa: 'prestadora  gp', descricao: 'Antiga com o nome escrito', valor: 90, vencimento: dia(2) });
  await conta(ctx, 'co-fora', { empresa: 'Firma de Fora', descricao: 'Antiga de fora', valor: 60, vencimento: dia(2) });
  const p = await abrir(ctx, '/financeiro/#contas');
  assert.strictEqual(await p.evaluate(() => document.querySelector('#c-empresa').tagName), 'SELECT');
  const lista = await opcoes(p, '#c-empresa');
  assert.strictEqual(lista[0], 'Escolha a empresa');
  assert.deepStrictEqual(lista.filter(o => [DEC, MD, GP].includes(o)), [DEC, MD, GP]);
  await p.selectOption('#c-tipo', 'pagar'); // a aba abre em Entrada
  await p.fill('#c-desc', 'Conta sem escolher');
  await p.fill('#c-valor', '120');
  await p.fill('#c-venc', dia(2));
  await p.click('#f-conta button[type="submit"]');
  await esperarTexto(p, '#f-conta .f-msg', 'empresa');
  assert.strictEqual(await p.getAttribute('#c-empresa', 'aria-invalid'), 'true');
  assert.strictEqual(await gravado(ctx, 'contas', c => c.descricao === 'Conta sem escolher'), undefined, 'sem empresa não grava');
  await p.selectOption('#c-empresa', { label: GP });
  await limparToast(p);
  await p.click('#f-conta button[type="submit"]');
  await esperarToast(p, 'Conta sem escolher');
  const c = await gravado(ctx, 'contas', x => x.descricao === 'Conta sem escolher');
  assert.deepStrictEqual([c.empresaId, c.empresa, c.valor], ['emp-gp', GP, 120]);
  assert.strictEqual(await p.inputValue('#c-empresa'), '', 'a próxima conta pede a empresa de novo');
  // as antigas
  await p.fill('#f-mes', dia(2).slice(0, 7));
  await esperarTexto(p, linhaConta('co-sem'), 'Antiga sem empresa');
  await esperarTexto(p, linhaConta(c.id), 'Conta sem escolher');
  assert.deepStrictEqual([await empresaNaLinha(p, 'co-sem'), await empresaNaLinha(p, 'co-texto'), await empresaNaLinha(p, 'co-fora'), await empresaNaLinha(p, c.id)], [SEM, GP, 'Firma de Fora', GP]);
  // corrigir a sem empresa: pede a escolha
  await p.click(`${linhaConta('co-sem')} [data-acao="editar"]`);
  assert.strictEqual(await p.inputValue('#c-empresa'), '');
  await p.click('#f-conta button[type="submit"]');
  await esperarTexto(p, '#f-conta .f-msg', 'empresa');
  await p.selectOption('#c-empresa', { label: DEC });
  await limparToast(p);
  await p.click('#f-conta button[type="submit"]');
  await esperarToast(p, 'corrigida');
  assert.strictEqual((await gravado(ctx, 'contas', x => x.id === 'co-sem')).empresaId, 'emp-deconto');
  await esperarTexto(p, linhaConta('co-sem') + ' td:nth-child(3)', DEC);
  // a que tinha o nome escrito à mão igual ao do cadastro já vem escolhida; a de fora pede a escolha
  await p.click(`${linhaConta('co-texto')} [data-acao="editar"]`);
  assert.strictEqual(await p.inputValue('#c-empresa'), 'emp-gp');
  await p.click(`${linhaConta('co-fora')} [data-acao="editar"]`);
  assert.strictEqual(await p.inputValue('#c-empresa'), '');
  await p.click('#f-conta [data-acao="cancelar-edicao"]');
  // pagar a de fora não tira o nome dela
  await p.click(`${linhaConta('co-fora')} [data-acao="pagar"]`);
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Paga');
  const fora = await contaCalc(ctx, 'co-fora');
  assert.deepStrictEqual([fora.situacao, fora.empresa], ['paga', 'Firma de Fora']);
});

teste('recorrente e máquina pedem a empresa; o serviço da máquina conta na empresa dela', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#recorrentes');
  await p.fill('#recor-desc', 'Internet do pátio');
  await p.fill('#recor-valor', '199,90');
  await p.fill('#recor-dia', '10');
  await p.click('#f-recor button[type="submit"]');
  await esperarTexto(p, '#f-recor .f-msg', 'empresa');
  assert.strictEqual(await gravado(ctx, 'recorrentes', r => r.descricao === 'Internet do pátio'), undefined);
  await p.selectOption('#recor-empresa', { label: MD });
  await limparToast(p);
  await p.click('#f-recor button[type="submit"]');
  await esperarToast(p, 'Conta recorrente salva');
  const r = await gravado(ctx, 'recorrentes', x => x.descricao === 'Internet do pátio');
  assert.deepStrictEqual([r.empresaId, r.empresa], ['emp-md', MD]);
  await esperarTexto(p, `#t-recor tr[data-recor="${r.id}"]`, MD);
  assert.strictEqual((await contaCalc(ctx, `auto:financeiro:recorrentes:${r.id}:${MES}`)).empresa, MD);
  // a recorrente antiga, sem empresa: mostra "Sem empresa" e a correção pede a escolha
  await pedir(ctx, 'PUT', '/financeiro/api/dados/recorrentes/rc-antiga', { tipo: 'pagar', descricao: 'Recorrente antiga', valor: 50, dia: 5, inicio: MES, fim: '', parcelas: null });
  await esperarTexto(p, '#t-recor tr[data-recor="rc-antiga"]', SEM);
  await p.click('#t-recor tr[data-recor="rc-antiga"] [data-acao="recor-editar"]');
  assert.strictEqual(await p.inputValue('#recor-empresa'), '');
  await p.click('#f-recor button[type="submit"]');
  await esperarTexto(p, '#f-recor .f-msg', 'empresa');
  await p.selectOption('#recor-empresa', { label: GP });
  await limparToast(p);
  await p.click('#f-recor button[type="submit"]');
  await esperarToast(p, 'corrigida');
  assert.strictEqual((await gravado(ctx, 'recorrentes', x => x.id === 'rc-antiga')).empresaId, 'emp-gp');

  // máquina: o nome e depois a empresa
  await p.click('nav.abas a[data-aba="maquinas"]');
  await p.fill('#mq-maq-nome', 'Retro Empresa Teste');
  await p.click('#mq-f-maquina button[type="submit"]');
  await esperarTexto(p, '#mq-f-maquina .f-msg', 'empresa');
  await p.selectOption('#mq-maq-empresa', { label: MD });
  await limparToast(p);
  await p.click('#mq-f-maquina button[type="submit"]');
  await esperarToast(p, 'Máquina salva');
  const m = await gravado(ctx, 'maquinas', x => x.nome === 'Retro Empresa Teste');
  assert.strictEqual(m.empresaId, 'emp-md');
  await esperarTexto(p, `#mq-t-maquinas tr[data-maq="${m.id}"]`, MD);
  await p.click(`#mq-t-maquinas tr[data-maq="${m.id}"] [data-acao="mq-maq-editar"]`);
  assert.strictEqual(await p.inputValue('#mq-maq-empresa'), 'emp-md');
  await p.click('#mq-f-maquina [data-acao="mq-maq-cancelar"]');
  // a máquina antiga, sem empresa, e um serviço de cada: o da MD entra na linha dela; o outro, em "Sem empresa"
  await pedir(ctx, 'PUT', '/financeiro/api/dados/maquinas/maq-antiga', { nome: 'Caçamba antiga', tipo: 'Caçamba', placa: '' });
  const antes = (await celulas(p, '#pn-t-empresas tbody tr')).find(l => l[0] === MD);
  const servico = (id, maquinaId, horas) => pedir(ctx, 'PUT', '/financeiro/api/dados/servicos/' + id, { data: HOJE, cliente: 'Cliente da máquina', maquinaId, horas, valorHora: 100, deslocamento: 0, desconto: 0, pagamento: 0, dataPagamento: '', obs: '' });
  await servico('sv-md', m.id, 2);
  await servico('sv-antiga', 'maq-antiga', 3);
  await p.click('nav.abas a[data-aba="painel"]');
  const num = s => Number(s.replace(/[^\d,-]/g, '').replace(',', '.'));
  await p.waitForFunction(([nome, v]) => [...document.querySelectorAll('#pn-t-empresas tbody tr')].some(tr => tr.dataset.empresa === nome && tr.children[1].textContent.replace(/\s/g, ' ') === v), [MD, R(num(antes[1]) + 200)], { timeout: 8000 });
  await p.selectOption('#pn-empresa', SEM);
  await esperarTexto(p, '#pn-kpis .kpi[data-k="maquinas"] strong', R(300));
  await p.selectOption('#pn-empresa', MD);
  await esperarTexto(p, '#pn-kpis .kpi[data-k="maquinas"] strong', R(200));
});

teste('automática sem empresa: escolhe-se na tela, e a escolha continua com o "a prazo" e depois de tirar o "a prazo"; a do veículo vem dele', async () => {
  const ctx = await logado();
  await pedir(ctx, 'PUT', '/estoque/api/dados/materiais/mat-emp', { nome: 'Filtro de ar', categoria: 'Filtros', unidade: 'un', ativo: true });
  await pedir(ctx, 'PUT', '/estoque/api/dados/movimentos/mv-emp', { tipo: 'entrada', materialId: 'mat-emp', data: HOJE, qtd: 4, valorUnit: 25, fornecedor: 'Fornecedor Teste', criadoEm: new Date().toISOString() });
  await pedir(ctx, 'PUT', '/frota/api/dados/caminhoes/cam-e1', { placa: 'EMP1A11', empresa: ' prestadora   GP', situacao: 'rodando' });
  await pedir(ctx, 'PUT', '/frota/api/dados/caminhoes/cam-e2', { placa: 'EMP2B22', empresa: 'Transportes de Fora', situacao: 'rodando' });
  await pedir(ctx, 'PUT', '/frota/api/dados/abastecimentos/ab-e1', { data: HOJE, caminhaoId: 'cam-e1', litros: 100, valor: 510, posto: 'Posto Teste' });
  await pedir(ctx, 'PUT', '/frota/api/dados/abastecimentos/ab-e2', { data: HOJE, caminhaoId: 'cam-e2', litros: 100, valor: 520, posto: 'Posto Teste' });
  const MV = 'auto:estoque:movimentos:mv-emp', E1 = 'auto:frota:abastecimentos:ab-e1', E2 = 'auto:frota:abastecimentos:ab-e2', botao = cid => `${linhaConta(cid)} [data-acao="escolher-empresa"]`;
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarTexto(p, linhaConta(MV), 'Filtro de ar');
  // a do caminhão vem dele (o nome escrito de outro jeito cai na do cadastro; o de fora fica como está) e não se escolhe aqui
  assert.match(await empresaNaLinha(p, E1), new RegExp('^' + GP));
  assert.match(await empresaNaLinha(p, E2), /^Transportes de Fora/);
  assert.deepStrictEqual([await p.locator(botao(E1)).count(), await p.locator(botao(E2)).count()], [0, 0]);
  // a compra do Estoque vem sem empresa: escolhe-se aqui
  assert.match(await empresaNaLinha(p, MV), /^Sem empresa/);
  await p.click(botao(MV));
  await p.waitForSelector('#f-baixa', { state: 'visible' });
  assert.match(await texto(p, '#b-titulo'), /Empresa.*Filtro de ar/);
  assert.deepStrictEqual([await p.isVisible('#b-empresa'), await p.isVisible('#b-data'), await p.isVisible('#b-valor'), await p.isVisible('#b-venc')], [true, false, false, false]);
  await p.click('#f-baixa button[type="submit"]');
  await esperarTexto(p, '#f-baixa .f-msg', 'empresa');
  await p.selectOption('#b-empresa', { label: MD });
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, MD);
  await esperarTexto(p, linhaConta(MV) + ' td:nth-child(3)', MD);
  assert.ok(!(await p.isVisible('#f-baixa')), 'o formulário fecha');
  let c = await contaCalc(ctx, MV);
  assert.deepStrictEqual([c.empresa, c.situacao, c.pagoEm, c.aPrazo, c.valor], [MD, 'paga', HOJE, false, 100], 'só a empresa mudou');
  // "a prazo" não perde a empresa
  await p.click(`${linhaConta(MV)} [data-acao="prazo"]`);
  await p.fill('#b-venc', dia(3));
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'a prazo');
  c = await contaCalc(ctx, MV);
  assert.deepStrictEqual([c.empresa, c.situacao, c.vencimento, c.aPrazo], [MD, 'aberta', dia(3), true]);
  // trocar a empresa não perde o "a prazo"
  await p.fill('#f-mes', dia(3).slice(0, 7));
  await p.waitForSelector(`${linhaConta(MV)} [data-acao="tirar-prazo"]`);
  await p.click(botao(MV));
  assert.strictEqual(await p.inputValue('#b-empresa'), 'emp-md', 'a escolhida vem marcada');
  await p.selectOption('#b-empresa', { label: GP });
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, GP);
  c = await contaCalc(ctx, MV);
  assert.deepStrictEqual([c.empresa, c.situacao, c.vencimento, c.aPrazo], [GP, 'aberta', dia(3), true]);
  // tirar o "a prazo": volta a paga na data, e a empresa escolhida fica
  await p.click(`${linhaConta(MV)} [data-acao="tirar-prazo"]`);
  await p.waitForFunction(s => !document.querySelector(s), `${linhaConta(MV)} [data-acao="tirar-prazo"]`, { timeout: 8000 });
  c = await contaCalc(ctx, MV);
  assert.deepStrictEqual([c.empresa, c.situacao, c.pagoEm, c.aPrazo], [GP, 'paga', HOJE, false]);
  assert.strictEqual(await gravado(ctx, 'contas', x => x.id === MV), undefined, 'o registro do "a prazo" saiu');
  assert.strictEqual((await gravado(ctx, 'contas', x => x.id === 'empresa:estoque:movimentos:mv-emp')).empresaId, 'emp-gp', 'a empresa fica num registro à parte');
});

teste('celular 375px: o Painel com a tabela, a aba Empresas e o formulário da conta sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/financeiro/');
  await esperarTexto(p, '#pn-t-empresas', DEC);
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(await largura() <= 375, 'Painel: ' + await largura());
  await p.click('nav.abas a[data-aba="empresas"]');
  await p.waitForSelector('#emp-t', { state: 'visible' });
  assert.ok(await largura() <= 375, 'Empresas: ' + await largura());
  await p.click('nav.abas a[data-aba="contas"]');
  await p.waitForSelector('#c-empresa', { state: 'visible' });
  await p.selectOption('#c-empresa', { label: DEC });
  assert.ok(await largura() <= 375, 'Contas: ' + await largura());
});

// ---------- por último ----------
teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
