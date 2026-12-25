'use strict';
/* Testes de tela da aba Máquinas do Financeiro (Playwright): as máquinas alugadas por hora (retroescavadeira,
   caçambas), os serviços de cada uma, o geral do ano (como a aba Gerencial da planilha), os gráficos e o Excel.
   Rodar: node --test painel/testes/maquinas-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. Nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 16;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-maquinas-telas-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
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
// pelo fetch do Node, com o cookie do admin (o request do Playwright reusa conexão parada que o servidor fecha)
async function api(ctx, rota) {
  const cookie = (await ctx.cookies(BASE)).map(c => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(BASE + '/financeiro/api/' + rota, { headers: { cookie } });
  assert.strictEqual(r.status, 200);
  return r.json();
}
const dados = ctx => api(ctx, 'dados');
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.replace(/\s/g, ' ').includes(x); }, trecho, { timeout: 15000 });
// o "R$ 12,50" do Intl tem espaço que não quebra: compara com espaços comuns
const esperarTexto = (p, sel, trecho) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout: 8000 });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ').trim();
// uma linha da tabela, célula por célula (o textContent junta as células sem espaço)
const linha = (p, sel) => p.$$eval(sel + ' > *', l => l.map(td => td.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' '));
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const diasEntre = (de, ate) => Math.round((Date.parse(ate + 'T00:00:00Z') - Date.parse(de + 'T00:00:00Z')) / 86400000);
const esperarAte = async (fn, msg) => { for (let i = 0; i < 60; i++) { if (await fn()) return; await new Promise(r => setTimeout(r, 150)); } assert.fail(msg); };
const nf1 = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const diasTxt = n => nf1.format(n) + (n === 1 ? ' dia' : ' dias');
const kpi = (p, k) => texto(p, `#mq-kpis .kpi[data-k="${k}"] strong`);

// o ano passado: as datas já passaram, os dias de atraso dos não pagos contam até hoje
const ANO = Number(hojeSP().slice(0, 4)) - 1;
const A = String(ANO);

async function lancar(p, s) {
  await p.fill('#mq-data', s.data);
  await p.fill('#mq-cliente', s.cliente);
  await p.selectOption('#mq-maquina', s.maquina);
  for (const [sel, v] of [['#mq-horas', s.horas], ['#mq-valor-hora', s.valorHora], ['#mq-desloc', s.desloc], ['#mq-desconto', s.desconto], ['#mq-pagamento', s.pagamento], ['#mq-data-pag', s.dataPag], ['#mq-obs', s.obs]]) await p.fill(sel, v || '');
  await p.click('#mq-f-servico button[type="submit"]');
}

teste('api/contas devolve as máquinas e os serviços', async () => {
  const ctx = await logado();
  const r = await api(ctx, 'contas');
  assert.ok(Array.isArray(r.maquinas), 'maquinas na resposta');
  assert.ok(Array.isArray(r.servicos), 'servicos na resposta');
});

teste('aba Máquinas: cadastro, serviços de duas máquinas, geral do ano por máquina, em aberto, receber, corrigir, apagar, gráficos e Excel', async () => {
  const ctx = await logado();
  const p = await ctx.newPage();
  await p.goto(BASE + '/financeiro/');
  await esperarServidor(p);
  assert.ok(!(await p.isVisible('#aba-maquinas')), 'começa nas contas');
  await p.click('nav.abas a[data-aba="maquinas"]');
  await p.waitForSelector('#aba-maquinas', { state: 'visible' });
  assert.ok(!(await p.isVisible('#t-contas')), 'as contas ficam escondidas na aba Máquinas');
  assert.strictEqual(await p.inputValue('#mq-ano'), hojeSP().slice(0, 4), 'o ano de hoje');

  // cadastro das máquinas: sem nome não vai
  await p.click('#mq-f-maquina button[type="submit"]');
  await esperarTexto(p, '#mq-f-maquina .f-msg', 'nome');
  for (const [nome, tipo, placa] of [['Retro Teste', 'Retroescavadeira', ''], ['Caçamba Teste 1', 'Caçamba', 'AAA1A11'], ['Caçamba Teste 2', 'Caçamba', 'BBB2B22']]) {
    await p.fill('#mq-maq-nome', nome);
    await p.selectOption('#mq-maq-empresa', { label: 'MD Terraplanagem' });
    await p.selectOption('#mq-maq-tipo', tipo);
    await p.fill('#mq-maq-placa', placa);
    await p.click('#mq-f-maquina button[type="submit"]');
    await esperarToast(p, 'Máquina salva');
    await esperarTexto(p, '#mq-t-maquinas', nome);
  }
  const maqs = (await dados(ctx)).maquinas;
  assert.strictEqual(maqs.length, 3);
  const id = nome => maqs.find(m => m.nome === nome).id;
  const RETRO = id('Retro Teste'), C1 = id('Caçamba Teste 1'), C2 = id('Caçamba Teste 2');
  assert.ok([RETRO, C1, C2].every(x => /^maq-/.test(x)));
  assert.deepStrictEqual(maqs.find(m => m.id === C1).tipo, 'Caçamba');
  await esperarTexto(p, '#mq-filtro', 'Caçamba Teste 1 · AAA1A11');
  await esperarTexto(p, '#mq-maquina', 'Retro Teste');

  // lançar: a máquina é obrigatória; pagamento pede a data; total zero não vai
  await lancar(p, { data: `${A}-01-10`, cliente: 'Cliente Alfa', maquina: '', horas: '5', valorHora: '150' });
  await esperarTexto(p, '#mq-f-servico .f-msg', 'máquina');
  await lancar(p, { data: `${A}-01-10`, cliente: 'Cliente Alfa', maquina: RETRO, horas: '5', valorHora: '150', desloc: '50', pagamento: '800' });
  await esperarTexto(p, '#mq-f-servico .f-msg', 'data do pagamento');
  await lancar(p, { data: `${A}-01-10`, cliente: 'Cliente Alfa', maquina: RETRO, horas: '0', valorHora: '150' });
  await esperarTexto(p, '#mq-f-servico .f-msg', 'maior que zero');
  assert.deepStrictEqual((await dados(ctx)).servicos, [], 'nada foi gravado');

  // s1 pago (10 dias depois), s2 com desconto e sem pagamento, s3 pago em parte
  await lancar(p, { data: `${A}-01-10`, cliente: 'Cliente Alfa', maquina: RETRO, horas: '5', valorHora: '150', desloc: '50', pagamento: '800', dataPag: `${A}-01-20` });
  await esperarToast(p, 'Serviço salvo: Cliente Alfa, Retro Teste, R$ 800,00');
  await lancar(p, { data: `${A}-01-15`, cliente: 'Cliente Beta', maquina: C1, horas: '3', valorHora: '120', desconto: '60' });
  await esperarToast(p, 'Serviço salvo: Cliente Beta');
  await esperarTexto(p, '#mq-t-servicos', 'Cliente Beta'); // a página já tem o serviço novo
  // o valor hora vem do último serviço da máquina
  await p.selectOption('#mq-maquina', C1);
  assert.strictEqual(await p.inputValue('#mq-valor-hora'), '120,00');
  await lancar(p, { data: `${A}-03-05`, cliente: 'Cliente Alfa', maquina: C1, horas: '2,5', valorHora: '200', pagamento: '200', dataPag: `${A}-03-10`, obs: 'Aterro' });
  await esperarToast(p, 'Serviço salvo: Cliente Alfa, Caçamba Teste 1 · AAA1A11, R$ 500,00');
  await esperarAte(async () => (await dados(ctx)).servicos.length === 3, 'gravou os 3 serviços');
  const svs = (await dados(ctx)).servicos;
  const s1 = svs.find(s => s.data === `${A}-01-10`), s2 = svs.find(s => s.data === `${A}-01-15`), s3 = svs.find(s => s.data === `${A}-03-05`);
  assert.ok(/^sv-/.test(s1.id));
  assert.deepStrictEqual([s3.cliente, s3.maquinaId, s3.horas, s3.valorHora, s3.deslocamento, s3.desconto, s3.pagamento, s3.dataPagamento, s3.obs], ['Cliente Alfa', C1, 2.5, 200, 0, 0, 200, `${A}-03-10`, 'Aterro']);
  assert.strictEqual(s2.dataPagamento, '');

  // geral do ano passado, todas as máquinas
  await p.selectOption('#mq-ano', A);
  const d2 = diasEntre(`${A}-01-15`, hojeSP());
  await esperarTexto(p, '#mq-kpis', 'R$ 1.660,00');
  assert.strictEqual(await kpi(p, 'horas'), '10,5');
  assert.strictEqual(await kpi(p, 'fat'), 'R$ 1.660,00');
  assert.strictEqual(await kpi(p, 'rec'), 'R$ 1.000,00');
  assert.strictEqual(await kpi(p, 'saldo'), 'R$ 600,00');
  assert.strictEqual(await kpi(p, 'inad'), '37,5%'); // 600 / (1.660 − 60)
  assert.strictEqual(await kpi(p, 'prazo'), diasTxt(((10 + d2) / 2 + 5) / 2)); // a média das médias de cada mês
  const jan = await linha(p, `#mq-t-meses tr[data-mes="${A}-01"]`);
  assert.match(jan, /Janeiro 2 8 R\$ 50,00 R\$ 1\.160,00 R\$ 60,00 R\$ 800,00 R\$ 300,00 72,7%/);
  assert.match(await linha(p, `#mq-t-meses tr[data-mes="${A}-02"]`), /Fevereiro 0/);
  assert.match(await linha(p, '#mq-t-meses tfoot tr'), /Total 3 10,5 R\$ 50,00 R\$ 1\.660,00 R\$ 60,00 R\$ 1\.000,00 R\$ 600,00 62,5%/);
  // por máquina: o ano todo, todas
  assert.match(await linha(p, `#mq-t-por-maq tr[data-maq="${RETRO}"]`), /Retro Teste 1 5 R\$ 50,00 R\$ 800,00 R\$ 0,00 R\$ 800,00 R\$ 0,00 100%/);
  assert.match(await linha(p, `#mq-t-por-maq tr[data-maq="${C1}"]`), /Caçamba Teste 1 · AAA1A11 2 5,5 R\$ 0,00 R\$ 860,00 R\$ 60,00 R\$ 200,00 R\$ 600,00 25%/);
  assert.match(await linha(p, `#mq-t-por-maq tr[data-maq="${C2}"]`), /Caçamba Teste 2 · BBB2B22 0/);
  // em aberto: s2 e s3, pela data
  assert.deepStrictEqual(await p.$$eval('#mq-t-aberto tbody tr[data-sv]', l => l.map(tr => tr.dataset.sv)), [s2.id, s3.id]);
  assert.match(await linha(p, `#mq-t-aberto tr[data-sv="${s2.id}"]`), new RegExp(`Janeiro 15/01/${A} Cliente Beta Caçamba Teste 1 · AAA1A11 3 R\\$ 360,00 R\\$ 300,00 ${d2} Atrasado`));
  assert.match(await linha(p, '#mq-t-aberto tfoot tr'), /R\$ 600,00/);

  // uma máquina só: a Caçamba 1
  await p.selectOption('#mq-filtro', C1);
  await esperarTexto(p, '#mq-kpis', 'R$ 860,00');
  assert.strictEqual(await kpi(p, 'horas'), '5,5');
  assert.strictEqual(await kpi(p, 'rec'), 'R$ 200,00');
  assert.strictEqual(await kpi(p, 'saldo'), 'R$ 600,00');
  assert.strictEqual(await kpi(p, 'inad'), '75%'); // 600 / (860 − 60)
  assert.strictEqual(await kpi(p, 'prazo'), diasTxt((d2 + 5) / 2));
  assert.strictEqual(await p.locator('#mq-t-por-maq tbody tr[data-maq]').count(), 3, 'por máquina não segue o filtro');

  // gráficos: uma coluna por mês; uma por máquina
  await p.selectOption('#mq-filtro', '');
  await esperarTexto(p, '#mq-kpis', 'R$ 1.660,00');
  assert.strictEqual(await p.locator('#mq-g-meses svg g.col').count(), 12);
  assert.ok(await p.getAttribute('#mq-g-meses svg', 'aria-label'), 'o gráfico tem nome');
  assert.strictEqual(await p.locator('#mq-g-maq svg g.col').count(), 3);

  // clicar no mês abre os serviços dele
  await p.click(`#mq-t-meses tr[data-mes="${A}-01"] [data-acao="mq-ver-mes"]`);
  assert.strictEqual(await p.inputValue('#mq-mes'), `${A}-01`);
  await esperarTexto(p, '#mq-mes-titulo', `janeiro de ${A}`);
  assert.deepStrictEqual(await p.$$eval('#mq-t-servicos tbody tr[data-sv]', l => l.map(tr => tr.dataset.sv)), [s1.id, s2.id]);
  assert.match(await linha(p, `#mq-t-servicos tr[data-sv="${s1.id}"]`), new RegExp(`10/01/${A} Cliente Alfa Retro Teste 5 R\\$ 150,00 R\\$ 50,00 R\\$ 800,00 R\\$ 0,00 R\\$ 800,00 20/01/${A} R\\$ 0,00 10 Pago`));
  assert.match(await linha(p, '#mq-t-servicos tfoot tr'), /Total 8 R\$ 50,00 R\$ 1\.160,00 R\$ 60,00 R\$ 800,00 R\$ 300,00/);

  // receber o s2: sai do em aberto
  await p.click(`#mq-t-aberto [data-acao="mq-receber"][data-sv="${s2.id}"]`);
  await p.waitForSelector('#mq-f-receber', { state: 'visible' });
  assert.strictEqual(await p.inputValue('#mq-rec-valor'), '300,00');
  assert.strictEqual(await p.inputValue('#mq-rec-data'), hojeSP());
  await p.click('#mq-f-receber button[type="submit"]');
  await esperarToast(p, 'Recebido');
  await esperarAte(async () => (await dados(ctx)).servicos.find(s => s.id === s2.id).pagamento === 300, 'gravou o pagamento');
  assert.strictEqual((await dados(ctx)).servicos.find(s => s.id === s2.id).dataPagamento, hojeSP());
  await esperarAte(async () => (await p.locator(`#mq-t-aberto tr[data-sv="${s2.id}"]`).count()) === 0, 's2 saiu do em aberto');
  await esperarTexto(p, `#mq-t-servicos tr[data-sv="${s2.id}"]`, 'Pago');
  assert.strictEqual(await kpi(p, 'saldo'), 'R$ 300,00');

  // corrigir o s3: 3 horas
  await p.fill('#mq-mes', `${A}-03`);
  await p.dispatchEvent('#mq-mes', 'change');
  await esperarTexto(p, '#mq-t-servicos', 'Aterro');
  await p.click(`#mq-t-servicos [data-acao="mq-editar"][data-sv="${s3.id}"]`);
  assert.strictEqual(await p.inputValue('#mq-cliente'), 'Cliente Alfa');
  assert.strictEqual(await p.inputValue('#mq-maquina'), C1);
  await p.fill('#mq-horas', '3');
  await p.click('#mq-f-servico button[type="submit"]');
  await esperarToast(p, 'corrigido');
  await esperarTexto(p, `#mq-t-servicos tr[data-sv="${s3.id}"]`, 'R$ 600,00');
  assert.match(await linha(p, `#mq-t-servicos tr[data-sv="${s3.id}"]`), /R\$ 600,00 R\$ 0,00 R\$ 200,00 .* R\$ 400,00 5 Atrasado/);
  const s3b = (await dados(ctx)).servicos.find(s => s.id === s3.id);
  assert.deepStrictEqual([s3b.horas, s3b.criadoEm, (await dados(ctx)).servicos.length], [3, s3.criadoEm, 3], 'corrigiu sem criar outro');

  // apagar o s1 (Janeiro)
  await p.fill('#mq-mes', `${A}-01`);
  await p.dispatchEvent('#mq-mes', 'change');
  await p.click(`#mq-t-servicos [data-acao="mq-apagar"][data-sv="${s1.id}"]`);
  await p.click(`#mq-t-servicos [data-acao="mq-apagar-sim"][data-sv="${s1.id}"]`);
  await esperarToast(p, 'apagado');
  await esperarAte(async () => (await dados(ctx)).servicos.length === 2, 'apagou o s1');

  // máquina com serviço não se apaga; sem serviço, sim
  await p.click(`#mq-t-maquinas [data-acao="mq-maq-apagar"][data-maq="${C1}"]`);
  await esperarToast(p, 'não dá para apagar');
  assert.strictEqual((await dados(ctx)).maquinas.length, 3);
  await p.click(`#mq-t-maquinas [data-acao="mq-maq-apagar"][data-maq="${C2}"]`);
  await p.click(`#mq-t-maquinas [data-acao="mq-maq-apagar-sim"][data-maq="${C2}"]`);
  await esperarToast(p, 'apagada');
  await esperarAte(async () => (await dados(ctx)).maquinas.length === 2, 'apagou a Caçamba 2');
  // corrigir a máquina
  await p.click(`#mq-t-maquinas [data-acao="mq-maq-editar"][data-maq="${RETRO}"]`);
  assert.strictEqual(await p.inputValue('#mq-maq-nome'), 'Retro Teste');
  await p.fill('#mq-maq-placa', '01');
  await p.click('#mq-f-maquina button[type="submit"]');
  await esperarToast(p, 'Máquina salva');
  await esperarTexto(p, '#mq-filtro', 'Retro Teste · 01');
  assert.strictEqual((await dados(ctx)).maquinas.length, 2);

  // Excel: Gerencial e um mês por aba
  const [baixado] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="mq-excel"]')]);
  assert.strictEqual(baixado.suggestedFilename(), `maquinas-${A}-todas.xlsx`);
  const xlsx = fs.readFileSync(await baixado.path()).toString('utf8');
  assert.ok(xlsx.startsWith('PK'), 'é um zip');
  assert.ok(xlsx.includes('name="Gerencial"') && xlsx.includes('name="Janeiro"') && xlsx.includes('name="Março"'), 'abas Gerencial, Janeiro e Março');
  assert.ok(!xlsx.includes('name="Fevereiro"'), 'mês sem serviço não tem aba');
  assert.ok(xlsx.includes(`CONTROLE FINANCEIRO E DIAS DE ATRASO — MARÇO / ${A}`), 'título da aba do mês');
  assert.ok(xlsx.includes('Cliente Beta') && xlsx.includes('Caçamba Teste 1 · AAA1A11') && xlsx.includes('Máquinas: todas as máquinas'), 'os dados na planilha');
  assert.ok(xlsx.includes('<mergeCell ref="A1:K1"/>') && xlsx.includes('<f>ROUND(D7*E7+F7,2)</f>') && xlsx.includes('PAINEL GERENCIAL — CONTROLE FINANCEIRO E INADIMPLÊNCIA'), 'no modelo da planilha CONTROLE FINANCEIRO: título mesclado e fórmulas');
  // filtrado por máquina: o nome do arquivo diz qual (a placa)
  await p.selectOption('#mq-filtro', C1);
  const [b2] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="mq-excel"]')]);
  assert.strictEqual(b2.suggestedFilename(), `maquinas-${A}-aaa1a11.xlsx`);

  // no celular cabe sem rolar para o lado (as tabelas rolam dentro da caixa)
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
});

// as abas de cada mês da planilha (a 1ª é a Gerencial): o zip não é comprimido, o XML está em texto
const abasDoMes = xlsx => xlsx.split('<worksheet').slice(2);

teste('filtro por tipo (só as caçambas, só a retroescavadeira): geral, Excel só com o filtro, PDF pela impressão', async () => {
  const ctx = await logado();
  const p = await ctx.newPage();
  await p.goto(BASE + '/financeiro/#maquinas');
  await esperarServidor(p);
  await p.waitForSelector('#aba-maquinas', { state: 'visible' });
  // do teste de antes ficaram a Retro Teste e a Caçamba Teste 1; mais uma caçamba
  await p.fill('#mq-maq-nome', 'Caçamba Teste 3');
  await p.selectOption('#mq-maq-empresa', { label: 'MD Terraplanagem' });
  await p.selectOption('#mq-maq-tipo', 'Caçamba');
  await p.fill('#mq-maq-placa', 'CCC3C33');
  await p.click('#mq-f-maquina button[type="submit"]');
  await esperarToast(p, 'Máquina salva');
  await esperarAte(async () => (await dados(ctx)).maquinas.length === 3, 'gravou a Caçamba 3');
  const maqs = (await dados(ctx)).maquinas, id = nome => maqs.find(m => m.nome === nome).id;
  const RETRO = id('Retro Teste'), C1 = id('Caçamba Teste 1'), C3 = id('Caçamba Teste 3');

  // dois anos atrás: só estes serviços
  const B = String(ANO - 1);
  for (const [data, cliente, maquina, horas, valorHora, desloc, pagamento, dataPag] of [[`${B}-02-10`, 'Cliente Delta', RETRO, '2', '100', '', '200', `${B}-02-10`], [`${B}-02-12`, 'Cliente Eco', C1, '3', '100', '', '', ''], [`${B}-05-03`, 'Cliente Foxtrot', C3, '1', '150', '50', '50', `${B}-05-04`]]) {
    await lancar(p, { data, cliente, maquina, horas, valorHora, desloc, pagamento, dataPag });
    await esperarToast(p, 'Serviço salvo: ' + cliente);
  }
  await esperarAte(async () => (await dados(ctx)).servicos.filter(s => s.data.startsWith(B)).length === 3, 'gravou os 3 serviços');
  await p.selectOption('#mq-ano', B);
  await esperarTexto(p, '#mq-kpis', 'R$ 700,00'); // a página já tem os 3 serviços

  // as opções: todas, os tipos, e cada máquina num grupo
  assert.deepStrictEqual(await p.$$eval('#mq-filtro > option', l => l.map(o => o.textContent)), ['Todas as máquinas', 'Só as caçambas (2)', 'Só a retroescavadeira (1)']);
  assert.strictEqual(await p.getAttribute('#mq-filtro optgroup', 'label'), 'Uma máquina');
  assert.deepStrictEqual(await p.$$eval('#mq-filtro optgroup option', l => l.map(o => o.textContent)), ['Caçamba Teste 1 · AAA1A11', 'Caçamba Teste 3 · CCC3C33', 'Retro Teste · 01']);

  // só as caçambas = a soma das duas caçambas
  const fatDe = async valor => { await p.selectOption('#mq-filtro', valor); return kpi(p, 'fat'); };
  await p.selectOption('#mq-filtro', { label: 'Só as caçambas (2)' });
  await esperarTexto(p, '#mq-geral-titulo', 'só as caçambas');
  assert.strictEqual(await kpi(p, 'fat'), 'R$ 500,00');
  assert.strictEqual(await kpi(p, 'horas'), '4');
  assert.strictEqual(await kpi(p, 'saldo'), 'R$ 450,00');
  assert.deepStrictEqual(await p.$$eval('#mq-t-aberto tbody tr[data-sv] td:nth-child(3)', l => l.map(td => td.textContent)), ['Cliente Eco', 'Cliente Foxtrot']);
  assert.strictEqual(await fatDe(C1), 'R$ 300,00');
  assert.strictEqual(await fatDe(C3), 'R$ 200,00');
  assert.strictEqual(await fatDe('tipo:Retroescavadeira'), 'R$ 200,00');
  assert.strictEqual(await fatDe(''), 'R$ 700,00');

  // o ano todo na lista de serviços, com o filtro
  await p.selectOption('#mq-filtro', 'tipo:Caçamba');
  await p.check('#mq-ano-todo');
  await esperarTexto(p, '#mq-mes-titulo', `Serviços de ${B} (todos os meses)`);
  assert.deepStrictEqual(await p.$$eval('#mq-t-servicos tbody tr[data-sv] td:nth-child(2) .forte', l => l.map(x => x.textContent)), ['Cliente Eco', 'Cliente Foxtrot']);

  // Excel só das caçambas: as abas dos meses sem a retroescavadeira
  const [b1] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="mq-excel"]')]);
  assert.strictEqual(b1.suggestedFilename(), `maquinas-${B}-cacambas.xlsx`);
  const xlsx = fs.readFileSync(await b1.path()).toString('utf8');
  assert.ok(xlsx.includes('Máquinas: só as caçambas'), 'a Gerencial diz o filtro');
  assert.ok(xlsx.includes('name="Fevereiro"') && xlsx.includes('name="Maio"'));
  const meses = abasDoMes(xlsx);
  assert.strictEqual(meses.length, 2);
  assert.ok(meses.some(x => x.includes('Cliente Eco')) && meses.some(x => x.includes('Cliente Foxtrot')));
  assert.ok(meses.every(x => !x.includes('Cliente Delta') && !x.includes('Retro Teste')), 'nenhum serviço da retroescavadeira nas abas dos meses');
  assert.ok(!xlsx.includes('Cliente Delta'), 'nem no em aberto');
  await p.selectOption('#mq-filtro', 'tipo:Retroescavadeira');
  const [b2] = await Promise.all([p.waitForEvent('download'), p.click('[data-acao="mq-excel"]')]);
  assert.strictEqual(b2.suggestedFilename(), `maquinas-${B}-retroescavadeira.xlsx`);
  const x2 = fs.readFileSync(await b2.path()).toString('utf8');
  assert.ok(abasDoMes(x2).length === 1 && x2.includes('Cliente Delta') && !x2.includes('Cliente Eco'));

  // PDF: o botão abre a impressão; na impressão só o relatório filtrado
  await p.selectOption('#mq-filtro', 'tipo:Caçamba');
  await esperarTexto(p, '#mq-geral-titulo', 'só as caçambas');
  assert.match(await p.getAttribute('[data-acao="mq-pdf"]', 'title'), /Salvar como PDF/);
  await p.evaluate(() => { window.print = () => { window.__imprimiu = (window.__imprimiu || 0) + 1; }; });
  await p.click('[data-acao="mq-pdf"]');
  await p.waitForFunction(() => window.__imprimiu === 1, null, { timeout: 5000 });
  assert.ok(await p.evaluate(() => [...document.styleSheets].some(ss => { try { return [...ss.cssRules].some(r => r.media && /print/.test(r.media.mediaText)); } catch (e) { return false; } })), 'a folha de impressão existe');
  await p.emulateMedia({ media: 'print' });
  assert.strictEqual(await texto(p, '#mq-imp-titulo'), `Controle financeiro das máquinas — Só as caçambas — ${B}`);
  assert.match(await texto(p, '#mq-imp-ref'), new RegExp('Data de referência: ' + hojeSP().split('-').reverse().join('/')));
  for (const sel of ['#mq-imp-titulo', '#mq-kpis', '#mq-t-meses', '#mq-t-por-maq', '#mq-t-aberto', '#mq-t-servicos', '#mq-g-meses svg']) assert.ok(await p.isVisible(sel), sel + ' aparece na impressão');
  for (const sel of ['nav.abas', '.barra', '#mq-f-servico', '#mq-f-maquina', '[data-acao="mq-excel"]', '[data-acao="mq-pdf"]', '#mq-t-maquinas', '#mq-filtro']) assert.ok(!(await p.isVisible(sel)), sel + ' some na impressão');
  const pdf = await p.pdf({ format: 'A4', landscape: true });
  assert.ok(pdf.length > 5000 && pdf.subarray(0, 4).toString() === '%PDF', 'gerou o PDF');
  await p.emulateMedia({ media: 'screen' });
  assert.ok(!(await p.isVisible('#mq-imp-titulo')), 'o título da impressão só na impressão');
});

teste('sem erros de página', () => {
  assert.deepStrictEqual(errosDePagina, []);
});
