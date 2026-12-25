'use strict';
/* Testes de tela da entrada e da saída do Financeiro (Playwright): o dinheiro que já entrou ou já saiu, lançado direto
   no formulário da conta, e o número da nota fiscal nas quatro opções.
   Rodar: node --test painel/testes/financeiro-entrada-saida-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 113;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-financeiro-entrada-saida-telas-'));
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
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await esperarServidor(p);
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
const gravadas = async (ctx, achar) => ((await pedir(ctx, 'GET', '/financeiro/api/dados')).contas || []).filter(achar);
const gravada = async (ctx, descricao) => (await gravadas(ctx, c => c.descricao === descricao))[0];
const contaCalc = async (ctx, cid) => (await pedir(ctx, 'GET', '/financeiro/api/contas')).contas.find(c => c.id === cid);
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = k => { const d = new Date(hojeSP() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };
const HOJE = hojeSP();
const dm = d => d.slice(8) + '/' + d.slice(5, 7), dma = d => dm(d) + '/' + d.slice(0, 4);
const brl = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const R = n => brl.format(n).replace(/\s/g, ' ');
const DEC = 'Deconto Auto Socorro Transportes', GP = 'Prestadora GP', MD = 'MD Terraplanagem';
const conta = (ctx, id, extra) => pedir(ctx, 'PUT', '/financeiro/api/dados/contas/' + id, Object.assign({ tipo: 'pagar', categoria: 'Outros', situacao: 'aberta', criadoEm: new Date().toISOString() }, extra));
const linhaConta = cid => `#t-contas tr[data-conta="${cid}"]`;
const botoes = (p, cid) => p.$$eval(linhaConta(cid) + ' [data-acao]', l => l.map(b => b.dataset.acao));
const kpi = (p, k) => texto(p, `#pn-kpis .kpi[data-k="${k}"] strong`);
// a lista mostra um mês: o da data pedida (o dia de ontem pode ser do mês passado)
const noMes = (p, data) => p.fill('#f-mes', data.slice(0, 7));
// o formulário da conta, na ordem dada (o tipo antes da data); a empresa é obrigatória, escolhida do cadastro
async function preencher(p, campos) {
  for (const [sel, v] of Object.entries(Object.assign({ '#c-empresa': GP }, campos))) {
    if (sel === '#c-empresa') await p.selectOption(sel, { label: v }); else if (sel === '#c-tipo' || sel === '#c-forma') await p.selectOption(sel, v); else await p.fill(sel, v);
  }
}
async function salvar(p, aviso) {
  await limparToast(p);
  await p.click('#f-conta button[type="submit"]');
  await esperarToast(p, aviso);
}
async function lancar(p, campos, aviso) { await preencher(p, campos); await salvar(p, aviso); }
// o que o formulário mostra para a data: o rótulo, o valor, o limite e se as Parcelas aparecem
const campoData = async p => [await texto(p, '#c-venc-rot'), await p.inputValue('#c-venc'), await p.getAttribute('#c-venc', 'max') || '', await p.isVisible('#c-parcelas')];

// ---------- o primeiro teste roda com o Financeiro vazio: os números do Painel são só os dele ----------
teste('entrada e saída: gravam já recebida e paga na data, com o valor todo, e contam no Painel, em "Por empresa", no fluxo do dia e no Excel', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#contas');
  // à primeira vista: o título, o texto e as duas opções em primeiro lugar; a aba abre em Entrada, com a data de hoje e sem Parcelas
  assert.match(await texto(p, '#c-titulo'), /Lançar conta, entrada ou saída/);
  assert.match(await texto(p, '#f-conta .hint'), /Entrada.*Saída.*já/);
  assert.deepStrictEqual(await opcoes(p, '#c-tipo'), ['Entrada (dinheiro que entrou)', 'Saída (dinheiro que saiu)', 'A pagar', 'A receber']);
  assert.strictEqual(await p.inputValue('#c-tipo'), 'entrada');
  assert.deepStrictEqual(await campoData(p), ['Data', HOJE, HOJE, false]);
  assert.strictEqual(await texto(p, '#c-pessoa-rot'), 'Cliente');
  assert.strictEqual(await texto(p, 'label[for="c-nf"]'), 'Nº da nota fiscal');
  // "Outras despesas" já é sugestão de categoria, sem nenhuma conta com ela
  assert.deepStrictEqual(await gravadas(ctx, () => true), []);
  assert.strictEqual(await p.locator('#lista-categorias option[value="Outras despesas"]').count(), 1);

  // a entrada: sem categoria (não é obrigatória), com a nota
  await lancar(p, { '#c-desc': 'Venda de sucata', '#c-pessoa': 'Ferro Velho Teste', '#c-valor': '500,00', '#c-nf': ' 001234 ', '#c-forma': 'Pix' }, 'Entrada salva');
  const e = await gravada(ctx, 'Venda de sucata');
  assert.deepStrictEqual([e.tipo, e.situacao, e.pagoEm, e.valorPago, e.valor, e.vencimento, e.nf, e.direto, e.empresaId, e.empresa, e.forma, e.categoria],
    ['receber', 'paga', HOJE, 500, 500, HOJE, '001234', true, 'emp-gp', GP, 'Pix', '']);
  assert.ok(!e.grupo && !e.parcelas, 'sem parcelas');
  // o formulário continua em Entrada, limpo, com a data de hoje
  assert.deepStrictEqual([await p.inputValue('#c-tipo'), await p.inputValue('#c-desc'), await p.inputValue('#c-nf')], ['entrada', '', '']);
  assert.deepStrictEqual(await campoData(p), ['Data', HOJE, HOJE, false]);
  // a saída: outra despesa, sem nota
  await p.selectOption('#c-tipo', 'saida');
  assert.deepStrictEqual(await campoData(p), ['Data', HOJE, HOJE, false]);
  assert.strictEqual(await texto(p, '#c-pessoa-rot'), 'Fornecedor');
  await lancar(p, { '#c-empresa': DEC, '#c-desc': 'Lanche da equipe', '#c-cat': 'Outras despesas', '#c-valor': '80' }, 'Saída salva');
  const s = await gravada(ctx, 'Lanche da equipe');
  assert.deepStrictEqual([s.tipo, s.situacao, s.pagoEm, s.valorPago, s.valor, s.vencimento, s.nf, s.direto, s.empresaId, s.categoria],
    ['pagar', 'paga', HOJE, 80, 80, HOJE, '', true, 'emp-deconto', 'Outras despesas']);
  // para o servidor são contas pagas como as outras
  assert.deepStrictEqual([(await contaCalc(ctx, e.id)).situacao, (await contaCalc(ctx, s.id)).situacao, (await contaCalc(ctx, s.id)).prazo], ['paga', 'paga', '']);

  // a lista: "Entrada" e "Saída", a nota ao lado da descrição, "Entrou em" e "Saiu em"; corrige-se e apaga-se, não se reabre
  await esperarTexto(p, linhaConta(s.id), 'Lanche da equipe');
  const le = await texto(p, linhaConta(e.id)), ls = await texto(p, linhaConta(s.id));
  assert.ok(le.includes('Entrada Venda de sucata NF 001234') && le.includes('Entrou em ' + dm(HOJE)) && le.includes(R(500)), le);
  assert.ok(!le.includes('A receber') && !le.includes('Recebida'), le);
  assert.ok(ls.includes('Saída Lanche da equipe') && ls.includes('Saiu em ' + dm(HOJE)) && ls.includes('Outras despesas') && !ls.includes('NF') && !ls.includes('A pagar') && !ls.includes('Paga'), ls);
  assert.deepStrictEqual([await botoes(p, e.id), await botoes(p, s.id)], [['editar', 'apagar'], ['editar', 'apagar']]);
  assert.strictEqual(await p.locator('#avisos li[data-conta]').count(), 0, 'nada a vencer');
  assert.ok((await texto(p, '#contas-resumo')).includes(': 0 contas a pagar e 0 a receber, 1 entrada e 1 saída. '), await texto(p, '#contas-resumo'));
  // o fluxo de caixa do dia
  await esperarTexto(p, `#t-fluxo tr[data-dia="${HOJE}"]`, R(420));
  assert.deepStrictEqual(await celulas(p, `#t-fluxo tr[data-dia="${HOJE}"]`), [[dma(HOJE), R(500), '—', R(80), '—', R(420)]]);
  assert.deepStrictEqual((await celulas(p, '#fluxo-resumo .kpi')).map(l => l[1]), [R(500), R(0), R(80), R(0), R(420)]);

  // Excel das contas: o tipo, e a nota numa coluna só dela (texto: os zeros da frente ficam)
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="excel"]')]);
  const aba = fs.readFileSync(await baixado.path()).toString('utf8').split('<worksheet').find(x => x.includes('>Contas do mês<'));
  const col = (aba.match(/<c r="([A-Z]+)4"[^>]*><is><t[^>]*>Nº da nota fiscal</) || [])[1];
  assert.ok(col, 'a coluna "Nº da nota fiscal" no cabeçalho');
  const daColuna = [...aba.matchAll(new RegExp(`<c r="${col}(\\d+)"[^>]*><is><t[^>]*>([^<]*)<`, 'g'))].map(m => m[2]);
  assert.deepStrictEqual(daColuna, ['Nº da nota fiscal', '001234']);
  for (const t of ['>Entrada<', '>Saída<', '>Venda de sucata<', '>Lanche da equipe<', '>Outras despesas<']) assert.ok(aba.includes(t), t + ' na planilha');
  assert.ok(!aba.includes('>A receber<') && !aba.includes('>A pagar<'), 'entrada e saída não são contas a receber e a pagar');

  // o Painel: recebido e pago do mês, e cada uma na linha da sua empresa
  await p.click('nav.abas a[data-aba="painel"]');
  await esperarTexto(p, '#pn-kpis .kpi[data-k="pago"] strong', R(80));
  const z = R(0);
  assert.deepStrictEqual([await kpi(p, 'receber'), await kpi(p, 'pagar'), await kpi(p, 'recebido'), await kpi(p, 'pago'), await kpi(p, 'saldo')], [z, z, R(500), R(80), R(420)]);
  assert.deepStrictEqual(await celulas(p, '#pn-t-empresas tbody tr'), [[DEC, z, z, z, R(80), R(-80)], [MD, z, z, z, z, z], [GP, z, z, R(500), z, R(500)]]);
  assert.deepStrictEqual((await celulas(p, '#pn-t-empresas tfoot tr'))[0], ['Todas as empresas', z, z, R(500), R(80), R(420)]);
});

teste('entrada e saída: a data não pode ser depois de hoje nem ficar em branco; um dia que já passou vale; a conta com vencimento continua como era', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#contas');
  for (const tipo of ['entrada', 'saida']) {
    await preencher(p, { '#c-tipo': tipo, '#c-empresa': MD, '#c-desc': 'No futuro ' + tipo, '#c-valor': '10', '#c-venc': dia(1) });
    await p.click('#f-conta button[type="submit"]');
    await esperarTexto(p, '#f-conta .f-msg', 'ainda não chegou');
    assert.strictEqual(await p.getAttribute('#c-venc', 'aria-invalid'), 'true');
    assert.strictEqual(await gravada(ctx, 'No futuro ' + tipo), undefined, 'não grava');
  }
  // o aviso manda escolher "A pagar": trocado, a data que ainda não chegou fica como vencimento e o aviso some
  await p.selectOption('#c-tipo', 'pagar');
  assert.deepStrictEqual(await campoData(p), ['Vencimento', dia(1), '', true]);
  assert.deepStrictEqual([await texto(p, '#f-conta .f-msg'), await p.getAttribute('#c-venc', 'aria-invalid')], ['', null]);
  await p.selectOption('#c-tipo', 'saida');
  assert.deepStrictEqual(await campoData(p), ['Data', HOJE, HOJE, false]);
  await p.fill('#c-venc', '');
  await p.click('#f-conta button[type="submit"]');
  await esperarTexto(p, '#f-conta .f-msg', 'Escolha a data');
  assert.strictEqual(await gravada(ctx, 'No futuro saida'), undefined, 'sem data não grava');
  await p.fill('#c-venc', dia(-1));
  await salvar(p, 'Saída salva');
  const s = await gravada(ctx, 'No futuro saida');
  assert.deepStrictEqual([s.tipo, s.situacao, s.pagoEm, s.vencimento, s.valorPago, s.direto], ['pagar', 'paga', dia(-1), dia(-1), 10, true]);
  await noMes(p, dia(-1));
  await esperarTexto(p, linhaConta(s.id), 'Saiu em ' + dm(dia(-1)));

  // A pagar: o vencimento em branco (o "hoje" da saída não fica), com Parcelas e sem limite; a data futura vale e a conta fica aberta
  await p.selectOption('#c-tipo', 'pagar');
  assert.deepStrictEqual(await campoData(p), ['Vencimento', '', '', true]);
  await lancar(p, { '#c-desc': 'Conta de amanhã', '#c-valor': '90', '#c-venc': dia(1) }, 'Conta a pagar salva');
  const c = await gravada(ctx, 'Conta de amanhã');
  assert.deepStrictEqual([c.tipo, c.situacao, c.vencimento, c.valor, 'pagoEm' in c, 'valorPago' in c, 'direto' in c], ['pagar', 'aberta', dia(1), 90, false, false, false]);
  // de volta para Entrada: o vencimento que ainda não chegou vira a data de hoje, sem Parcelas; entre Entrada e Saída a data escolhida fica
  await p.fill('#c-venc', dia(3));
  await p.selectOption('#c-tipo', 'entrada');
  assert.deepStrictEqual(await campoData(p), ['Data', HOJE, HOJE, false]);
  await p.fill('#c-venc', dia(-2));
  await p.selectOption('#c-tipo', 'saida');
  assert.deepStrictEqual(await campoData(p), ['Data', dia(-2), HOJE, false]);
  // a conta vencida continua podendo ser lançada: o vencimento que já passou não some ao escrever o valor, e serve de data se virar Saída
  await p.selectOption('#c-tipo', 'pagar');
  assert.deepStrictEqual(await campoData(p), ['Vencimento', '', '', true]);
  await p.fill('#c-venc', dia(-3));
  await p.fill('#c-valor', '55');
  assert.deepStrictEqual(await campoData(p), ['Vencimento', dia(-3), '', true]);
  await p.selectOption('#c-tipo', 'saida');
  assert.deepStrictEqual(await campoData(p), ['Data', dia(-3), HOJE, false]);
});

teste('nota fiscal nas contas a pagar e a receber: vai em cada parcela e não se perde ao pagar; a conta paga depois continua "Paga", com o Reabrir; a aba lembra a última opção', async () => {
  const ctx = await logado();
  const p = await abrir(ctx, '/financeiro/#contas');
  await lancar(p, { '#c-tipo': 'pagar', '#c-desc': 'Peças com nota', '#c-valor': '300', '#c-nf': '000987', '#c-venc': HOJE, '#c-parcelas': '2' }, 'Peças com nota');
  const ps = (await gravadas(ctx, c => c.descricao === 'Peças com nota')).sort((a, b) => a.parcela - b.parcela);
  assert.deepStrictEqual(ps.map(c => [c.tipo, c.situacao, c.valor, c.parcelas, c.nf, 'direto' in c, 'pagoEm' in c]), [['pagar', 'aberta', 150, 2, '000987', false, false], ['pagar', 'aberta', 150, 2, '000987', false, false]]);
  await lancar(p, { '#c-tipo': 'receber', '#c-desc': 'Serviço com nota', '#c-valor': '700', '#c-nf': '42', '#c-venc': HOJE }, 'Conta a receber salva');
  const r = await gravada(ctx, 'Serviço com nota');
  assert.deepStrictEqual([r.tipo, r.situacao, r.valor, r.vencimento, r.nf, 'direto' in r], ['receber', 'aberta', 700, HOJE, '42', false]);
  await esperarTexto(p, linhaConta(r.id), 'A receber Serviço com nota NF 42');
  await esperarTexto(p, linhaConta(ps[0].id), 'A pagar Peças com nota (1/2) NF 000987');
  // pagar pelo botão de sempre: a nota fica, e a conta é "Paga em", não "Saiu em"; o Reabrir continua valendo
  await p.click(`${linhaConta(ps[0].id)} [data-acao="pagar"]`);
  await limparToast(p);
  await p.click('#f-baixa button[type="submit"]');
  await esperarToast(p, 'Paga');
  await esperarTexto(p, linhaConta(ps[0].id), 'Paga em ' + dm(HOJE));
  let c = (await gravadas(ctx, x => x.id === ps[0].id))[0];
  assert.deepStrictEqual([c.situacao, c.pagoEm, c.valorPago, c.nf, 'direto' in c], ['paga', HOJE, 150, '000987', false]);
  const linha = await texto(p, linhaConta(c.id));
  assert.ok(linha.includes('A pagar Peças com nota (1/2) NF 000987') && !linha.includes('Saiu em'), linha);
  assert.deepStrictEqual(await botoes(p, c.id), ['reabrir', 'editar', 'apagar']);
  await p.click(`${linhaConta(c.id)} [data-acao="reabrir"]`);
  await p.waitForSelector(`${linhaConta(c.id)} [data-acao="pagar"]`);
  c = (await gravadas(ctx, x => x.id === ps[0].id))[0];
  assert.deepStrictEqual([c.situacao, 'pagoEm' in c, c.nf], ['aberta', false, '000987']);
  // corrigir uma conta a pagar: a nota vem no formulário e troca-se
  await p.click(`${linhaConta(c.id)} [data-acao="editar"]`);
  assert.deepStrictEqual([await p.inputValue('#c-tipo'), await p.inputValue('#c-nf'), await p.inputValue('#c-venc')], ['pagar', '000987', HOJE]);
  await p.fill('#c-nf', '000988');
  await salvar(p, 'corrigida');
  c = (await gravadas(ctx, x => x.id === ps[0].id))[0];
  assert.deepStrictEqual([c.tipo, c.situacao, c.nf, c.vencimento, 'direto' in c], ['pagar', 'aberta', '000988', HOJE, false]);
  // a aba abre com a opção do último lançamento (a correção não conta)
  await p.reload();
  await esperarServidor(p);
  assert.strictEqual(await p.inputValue('#c-tipo'), 'receber');
  assert.deepStrictEqual(await campoData(p), ['Vencimento', '', '', true]);
});

teste('corrigir uma entrada: continua entrada, com a data dela; o valor e a data novos valem como recebidos; trocada para "A receber", vira conta aberta', async () => {
  const ctx = await logado();
  await conta(ctx, 'es-ed', { tipo: 'receber', empresaId: 'emp-md', descricao: 'Aluguel da retro', valor: 900, vencimento: dia(-1), situacao: 'paga', pagoEm: dia(-1), valorPago: 900, direto: true, nf: '77' });
  const p = await abrir(ctx, '/financeiro/#contas');
  const editar = async () => { await p.click(`${linhaConta('es-ed')} [data-acao="editar"]`); };
  const lida = async () => (await gravadas(ctx, x => x.id === 'es-ed'))[0];
  await noMes(p, dia(-1));
  await esperarTexto(p, linhaConta('es-ed'), 'Entrou em ' + dm(dia(-1)));
  await editar();
  assert.match(await texto(p, '#c-titulo'), /Corrigir Aluguel da retro/);
  assert.deepStrictEqual([await p.inputValue('#c-tipo'), await p.inputValue('#c-nf'), await p.inputValue('#c-valor')], ['entrada', '77', '900,00']);
  assert.deepStrictEqual(await campoData(p), ['Data', dia(-1), HOJE, false]);
  await p.fill('#c-valor', '950');
  await p.fill('#c-nf', '78');
  await salvar(p, 'corrigida');
  let c = await lida();
  assert.deepStrictEqual([c.tipo, c.direto, c.situacao, c.valor, c.valorPago, c.pagoEm, c.vencimento, c.nf, c.empresaId], ['receber', true, 'paga', 950, 950, dia(-1), dia(-1), '78', 'emp-md']);
  await esperarTexto(p, linhaConta('es-ed'), R(950));
  assert.ok(!(await texto(p, linhaConta('es-ed'))).includes('recebido'), 'o valor recebido é o valor: sem a linha "recebido R$ 900,00"');
  // a data nova é a do recebimento; no futuro não vai
  await editar();
  await p.fill('#c-venc', dia(1));
  await p.click('#f-conta button[type="submit"]');
  await esperarTexto(p, '#f-conta .f-msg', 'ainda não chegou');
  await p.fill('#c-venc', dia(-2));
  await salvar(p, 'corrigida');
  c = await lida();
  assert.deepStrictEqual([c.direto, c.situacao, c.pagoEm, c.vencimento, c.valorPago], [true, 'paga', dia(-2), dia(-2), 950]);
  await noMes(p, dia(-2));
  await esperarTexto(p, linhaConta('es-ed'), 'Entrou em ' + dm(dia(-2)));
  // trocar para "A receber": conta aberta com vencimento, sem recebimento; volta a ter o Receber
  await editar();
  await p.selectOption('#c-tipo', 'receber');
  assert.deepStrictEqual(await campoData(p), ['Vencimento', dia(-2), '', false]);
  await p.fill('#c-venc', dia(5));
  await salvar(p, 'corrigida');
  c = await lida();
  assert.deepStrictEqual([c.tipo, c.situacao, c.vencimento, c.valor, c.nf, 'direto' in c, 'pagoEm' in c, 'valorPago' in c], ['receber', 'aberta', dia(5), 950, '78', false, false, false]);
  await noMes(p, dia(5));
  await esperarTexto(p, linhaConta('es-ed'), 'A receber Aluguel da retro NF 78');
  assert.deepStrictEqual(await botoes(p, 'es-ed'), ['pagar', 'editar', 'cancelar', 'apagar']);
  // e uma conta aberta corrigida para Saída sai na data escolhida, com o valor todo
  await conta(ctx, 'es-ab', { empresaId: 'emp-gp', descricao: 'Frete do correio', valor: 35, vencimento: dia(5) });
  await esperarTexto(p, linhaConta('es-ab'), 'Frete do correio');
  await p.click(`${linhaConta('es-ab')} [data-acao="editar"]`);
  assert.strictEqual(await p.inputValue('#c-tipo'), 'pagar');
  await p.selectOption('#c-tipo', 'saida');
  await p.fill('#c-venc', HOJE);
  await salvar(p, 'corrigida');
  c = (await gravadas(ctx, x => x.id === 'es-ab'))[0];
  assert.deepStrictEqual([c.tipo, c.direto, c.situacao, c.pagoEm, c.vencimento, c.valorPago], ['pagar', true, 'paga', HOJE, HOJE, 35]);
});

teste('celular 375px: o formulário em Entrada e a lista com entrada, saída e nota sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const direta = (id, extra) => conta(ctx, id, Object.assign({ empresaId: 'emp-deconto', vencimento: HOJE, situacao: 'paga', pagoEm: HOJE, direto: true }, extra, { valorPago: extra.valor }));
  await direta('es-c1', { tipo: 'receber', descricao: 'Entrada com uma descrição bem comprida para o celular', pessoa: 'Cliente de nome comprido Ltda', valor: 12345.67, nf: '000123456789' });
  await direta('es-c2', { descricao: 'Saída com uma descrição bem comprida para o celular', categoria: 'Outras despesas', valor: 98765.43, nf: '987654321000' });
  const p = await abrir(ctx, '/financeiro/#contas');
  await esperarTexto(p, linhaConta('es-c2'), 'NF 987654321000');
  const largura = () => p.evaluate(() => document.documentElement.scrollWidth);
  assert.strictEqual(await p.inputValue('#c-tipo'), 'entrada');
  await preencher(p, { '#c-empresa': DEC, '#c-desc': 'Venda no balcão', '#c-valor': '1.234,56', '#c-nf': '000123456789' });
  assert.ok(await largura() <= 375, 'Contas: ' + await largura());
  assert.ok(await p.evaluate(() => { const r = document.querySelector('#c-nf').getBoundingClientRect(); return r.left >= 0 && r.right <= 375; }), 'o campo da nota cabe na tela');
});

// ---------- por último ----------
teste('nenhum erro de página (pageerror) em nenhum teste', async () => {
  assert.deepStrictEqual(errosDePagina, []);
});
