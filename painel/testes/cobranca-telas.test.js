'use strict';
/* Testes de tela da Cobrança de atrasados (Financeiro, aba Cobrança): as contas a receber vencidas
   por cliente, o contato de cobrança, a mensagem do WhatsApp e o registro de cobrança com a promessa.
   Rodar: node --test painel/testes/cobranca-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade.
   O wa.me nunca é aberto: o teste confere o endereço do link (e o contexto bloqueia tudo que não é o servidor). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 44;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-cobranca-telas-'));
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
async function contexto(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort()); // nada de wa.me nem de fontes
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  return ctx;
}
async function logado(opc) {
  const ctx = await contexto(opc);
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  return p;
}
// pelo fetch do Node, com o cookie do admin (o request do Playwright reusa conexão parada que o servidor fecha)
async function pedir(ctx, metodo, rota, corpo) {
  const cookie = (await ctx.cookies(BASE)).map(c => `${c.name}=${c.value}`).join('; ');
  const r = await fetch(BASE + rota, { method: metodo, headers: { cookie, 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  const txt = await r.text();
  assert.strictEqual(r.status, 200, metodo + ' ' + rota + ': ' + txt);
  return JSON.parse(txt);
}
const dadosFin = ctx => pedir(ctx, 'GET', '/financeiro/api/dados');
const larguraDaPagina = p => p.evaluate(() => document.documentElement.scrollWidth);
const esperarServidor = p => p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.replace(/\s/g, ' ').includes(x); }, trecho, { timeout: 15000 });
// o "R$ 12,50" do Intl tem espaço que não quebra: compara com espaços comuns
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const texto = async (p, sel) => (await p.evaluate(s => (document.querySelector(s) || {}).textContent || '', sel)).replace(/\s+/g, ' ');
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = n => { const d = new Date(hojeSP() + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const grupo = chave => `#cob-lista [data-cob="${chave}"]`;
const EXEMPLO = grupo('cliente exemplo'), OUTRA = grupo('outra firma teste');
// telefone inventado: DDD 00 não existe
const TEL = '+55 (00) 90000-0001', WA = 'https://wa.me/5500900000001?text=';
const MENSAGEM = () => [
  'Olá, Cliente Exemplo! Tudo bem? Estas contas estão em aberto:',
  `- Aluguel do munck: R$ 1.000,00, venceu em ${br(dia(-40))}`,
  `- Operação · cliente  EXEMPLO: R$ 500,00, venceu em ${br(dia(-5))}`,
  'Total: R$ 1.500,00',
  'Pode nos dizer quando consegue pagar? Se já pagou, é só desconsiderar. Obrigado!',
].join('\n');

let preparado = null;
/* Cliente Exemplo: uma conta lançada (40 dias de atraso) e uma operação do Controle com o nome escrito diferente;
   Outra Firma Teste: uma conta (3 dias); o que não entra: a vencer, recebida, a pagar e cancelada. */
async function preparar() {
  if (preparado) return preparado;
  const adm = await logado();
  const conta = (id, extra) => pedir(adm, 'PUT', '/financeiro/api/dados/contas/' + id, Object.assign({ id, tipo: 'receber', situacao: 'aberta', empresa: 'Empresa Teste' }, extra));
  await conta('ct-cob1', { descricao: 'Aluguel do munck', pessoa: 'Cliente Exemplo', valor: 1000, vencimento: dia(-40) });
  await conta('ct-cob2', { descricao: 'Serviço avulso', pessoa: 'Outra Firma Teste', valor: 200, vencimento: dia(-3) });
  await conta('ct-cob3', { descricao: 'Ainda vai vencer', pessoa: 'Cliente Exemplo', valor: 70, vencimento: dia(5) });
  await conta('ct-cob4', { descricao: 'Já recebida', pessoa: 'Cliente Exemplo', valor: 80, vencimento: dia(-20), situacao: 'paga', pagoEm: dia(-19), valorPago: 80 });
  await conta('ct-cob5', { descricao: 'Conta de luz', tipo: 'pagar', pessoa: 'Fornecedor Teste', valor: 90, vencimento: dia(-10) });
  await conta('ct-cob6', { descricao: 'Cancelada', pessoa: 'Cliente Exemplo', valor: 60, vencimento: dia(-10), situacao: 'cancelada' });
  // a operação vence 30 dias depois da data
  await pedir(adm, 'PUT', '/operacao/api/dados/km/km-cob1', { id: 'km-cob1', data: dia(-35), cliente: ' cliente  EXEMPLO ', valor: 500 });
  preparado = true;
  return preparado;
}
async function abrirCobranca(ctx) {
  const p = await abrir(ctx, '/financeiro/');
  await esperarServidor(p);
  await p.click('nav.abas a[data-aba="cobranca"]');
  await p.waitForSelector('#aba-cobranca', { state: 'visible' });
  await p.waitForSelector(EXEMPLO);
  return p;
}

teste('aba Cobrança no fim: as vencidas a receber por cliente, com total, quantas e dias do atraso mais antigo', async () => {
  await preparar();
  const adm = await logado();
  const p = await abrir(adm, '/financeiro/');
  await esperarServidor(p);
  const abas = await p.$$eval('nav.abas a', l => l.map(a => a.dataset.aba));
  assert.deepStrictEqual(abas.slice(-3), ['cobranca', 'maquinas', 'empresas'], 'Cobrança vem antes de Máquinas e do cadastro das empresas, a última aba: ' + abas.join(', '));
  assert.ok(!(await p.isVisible('#aba-cobranca')), 'começa nas contas');
  await p.click('nav.abas a[data-aba="cobranca"]');
  await p.waitForSelector('#aba-cobranca', { state: 'visible' });
  assert.ok(!(await p.isVisible('#t-contas')), 'as contas ficam escondidas na aba Cobrança');
  assert.ok(!(await p.isVisible('#aba-despesas')), 'as despesas também');
  await p.waitForSelector(EXEMPLO);
  // um grupo por cliente, o atraso mais antigo primeiro; o nome escrito diferente cai no mesmo cliente
  assert.deepStrictEqual(await p.$$eval('#cob-lista [data-cob]', l => l.map(g => g.dataset.cob)), ['cliente exemplo', 'outra firma teste']);
  const ex = await texto(p, EXEMPLO + ' h3');
  assert.match(ex, /^Cliente Exemplo/);
  assert.match(ex, /2 contas · R\$ 1\.500,00 · 40 dias de atraso/);
  assert.strictEqual(await p.locator(EXEMPLO + ' [data-conta]').count(), 2, 'a lançada e a operação do Controle');
  assert.deepStrictEqual(await p.$$eval(EXEMPLO + ' [data-conta]', l => l.map(x => x.dataset.conta)), ['ct-cob1', 'auto:operacao:km:km-cob1'], 'a mais antiga primeiro');
  assert.match(await texto(p, OUTRA + ' h3'), /Outra Firma Teste 1 conta · R\$ 200,00 · 3 dias de atraso/);
  const tudo = await texto(p, '#cob-lista');
  for (const fora of ['Ainda vai vencer', 'Já recebida', 'Conta de luz', 'Cancelada']) assert.ok(!tudo.includes(fora), 'não entra: ' + fora);
  assert.match(await texto(p, '#cob-resumo'), /2 clientes · R\$ 1\.700,00/);
  // pelo endereço também abre direto na aba
  const p2 = await abrir(adm, '/financeiro/#cobranca');
  await p2.waitForSelector(EXEMPLO);
  assert.ok(await p2.isVisible('#aba-cobranca'));
  // no celular cabe sem rolar para o lado
  await p.setViewportSize({ width: 390, height: 844 });
  assert.ok(await larguraDaPagina(p) <= 390, 'sem rolagem para o lado');
});

teste('sem telefone o WhatsApp pede para cadastrar; com o contato, o link wa.me leva a mensagem pronta e "Copiar mensagem" copia', async () => {
  await preparar();
  const adm = await logado();
  await adm.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: BASE });
  const p = await abrirCobranca(adm);
  // sem telefone: nenhum link do WhatsApp; o botão abre o contato pedindo o telefone
  assert.strictEqual(await p.locator(OUTRA + ' a[href^="https://wa.me/"]').count(), 0);
  assert.match(await texto(p, OUTRA), /Sem telefone/);
  await p.click(OUTRA + ' [data-acao="cob-sem-telefone"]');
  await p.waitForSelector('#cob-f-contato', { state: 'visible' });
  assert.match(await texto(p, '#cob-ct-titulo'), /Outra Firma Teste/);
  assert.match(await texto(p, '#cob-f-contato .f-msg'), /Cadastre o telefone/);
  assert.strictEqual(await p.evaluate(() => document.activeElement.id), 'cob-ct-tel');
  await p.click('#cob-f-contato [data-acao="cob-fechar"]');
  assert.ok(!(await p.isVisible('#cob-f-contato')));
  // o contato do Cliente Exemplo: telefone sem DDD não vale
  await p.click(EXEMPLO + ' [data-acao="cob-contato"]');
  await p.waitForSelector('#cob-f-contato', { state: 'visible' });
  await p.fill('#cob-ct-tel', '9000-0001');
  await p.click('#cob-f-contato button[type="submit"]');
  await esperarTexto(p, '#cob-f-contato .f-msg', 'DDD');
  assert.strictEqual(await p.getAttribute('#cob-ct-tel', 'aria-invalid'), 'true');
  assert.strictEqual((await dadosFin(adm)).contatos.length, 0, 'não gravou');
  await p.fill('#cob-ct-tel', TEL);
  await p.fill('#cob-ct-email', 'cobranca@example.com');
  await p.fill('#cob-ct-obs', 'Falar com o financeiro, de manhã');
  await p.click('#cob-f-contato button[type="submit"]');
  await esperarToast(p, 'Contato salvo');
  assert.ok(!(await p.isVisible('#cob-f-contato')));
  const [ct] = (await dadosFin(adm)).contatos;
  assert.deepStrictEqual([ct.pessoa, ct.telefone, ct.email, ct.obs], ['Cliente Exemplo', '00900000001', 'cobranca@example.com', 'Falar com o financeiro, de manhã']);
  await esperarTexto(p, EXEMPLO, '(00) 90000-0001');
  assert.match(await texto(p, EXEMPLO), /cobranca@example\.com · Falar com o financeiro, de manhã/);
  // o link do WhatsApp: wa.me/55 + telefone, com a mensagem (contas, valores e total), numa aba nova
  const link = EXEMPLO + ' a[href^="https://wa.me/"]';
  const href = await p.getAttribute(link, 'href');
  assert.ok(href.startsWith(WA), href);
  assert.strictEqual(decodeURIComponent(href.slice(WA.length)), MENSAGEM());
  assert.strictEqual(href.slice(WA.length), encodeURIComponent(MENSAGEM()));
  assert.strictEqual(await p.getAttribute(link, 'target'), '_blank');
  assert.match(await p.getAttribute(link, 'rel'), /noopener/);
  // copiar a mesma mensagem
  await p.click(EXEMPLO + ' [data-acao="cob-copiar"]');
  await esperarToast(p, 'Mensagem copiada');
  assert.strictEqual((await p.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n'), MENSAGEM()); // o Windows põe \r\n
  // abrir de novo o contato traz o que foi salvo, e corrigir não cria outro
  await p.click(EXEMPLO + ' [data-acao="cob-contato"]');
  await p.waitForSelector('#cob-f-contato', { state: 'visible' });
  assert.strictEqual(await p.inputValue('#cob-ct-tel'), '(00) 90000-0001');
  await p.fill('#cob-ct-obs', 'Ligar depois das 9h');
  await p.click('#cob-f-contato button[type="submit"]');
  await esperarToast(p, 'Contato salvo');
  const cts = (await dadosFin(adm)).contatos;
  assert.deepStrictEqual(cts.map(x => [x.id, x.obs]), [[ct.id, 'Ligar depois das 9h']]);
});

teste('registrar a cobrança; promessa vencida sem pagamento dá aviso na aba; promessa nova tira o aviso; pago, o cliente sai', async () => {
  await preparar();
  const adm = await logado();
  const p = await abrirCobranca(adm);
  assert.ok(!(await p.isVisible('#cob-bloco-avisos')), 'sem promessa, sem aviso');
  assert.ok(!(await p.isVisible('#cob-cont')));
  await p.click(EXEMPLO + ' [data-acao="cob-registrar"]');
  await p.waitForSelector('#cob-f-registro', { state: 'visible' });
  assert.match(await texto(p, '#cob-rg-titulo'), /Cliente Exemplo/);
  assert.strictEqual(await p.inputValue('#cob-rg-data'), hojeSP(), 'a data começa em hoje');
  // a promessa não pode ser antes da cobrança
  await p.fill('#cob-rg-data', dia(-10));
  await p.selectOption('#cob-rg-como', 'ligacao');
  await p.fill('#cob-rg-obs', 'Falou com o financeiro');
  await p.fill('#cob-rg-promessa', dia(-12));
  await p.click('#cob-f-registro button[type="submit"]');
  await esperarTexto(p, '#cob-f-registro .f-msg', 'promessa');
  assert.strictEqual((await dadosFin(adm)).cobrancas.length, 0, 'não gravou');
  await p.fill('#cob-rg-promessa', dia(-2));
  await p.click('#cob-f-registro button[type="submit"]');
  await esperarToast(p, 'Cobrança registrada');
  assert.ok(!(await p.isVisible('#cob-f-registro')));
  const [r] = (await dadosFin(adm)).cobrancas;
  assert.deepStrictEqual([r.pessoa, r.data, r.como, r.obs, r.promessa], ['Cliente Exemplo', dia(-10), 'ligacao', 'Falou com o financeiro', dia(-2)]);
  // o histórico no cliente e o aviso da promessa vencida (na aba e no botão da aba)
  await esperarTexto(p, EXEMPLO, 'Ligação');
  assert.match(await texto(p, EXEMPLO), new RegExp(`${br(dia(-10)).replace(/\//g, '\\/')} · Ligação · prometeu pagar em ${br(dia(-2)).replace(/\//g, '\\/')} · Falou com o financeiro`));
  await p.waitForSelector('#cob-bloco-avisos', { state: 'visible' });
  assert.match(await texto(p, '#cob-avisos'), new RegExp(`Cliente Exemplo prometeu pagar em ${br(dia(-2)).replace(/\//g, '\\/')}`));
  assert.match(await texto(p, '#cob-avisos'), /R\$ 1\.500,00/);
  assert.strictEqual((await texto(p, '#cob-cont')).trim(), '1');
  assert.match(await texto(p, EXEMPLO + ' h3'), /Promessa vencida/);
  assert.ok(!(await texto(p, OUTRA + ' h3')).includes('Promessa vencida'));
  // nas outras abas o número continua no botão da aba
  await p.click('nav.abas a[data-aba="contas"]');
  assert.ok(await p.isVisible('#cob-cont'));
  await p.click('nav.abas a[data-aba="cobranca"]');
  // a cobrança de hoje, com promessa para daqui a 3 dias, vale no lugar da anterior: sai o aviso
  await p.click(EXEMPLO + ' [data-acao="cob-registrar"]');
  await p.waitForSelector('#cob-f-registro', { state: 'visible' });
  await p.selectOption('#cob-rg-como', 'whatsapp');
  await p.fill('#cob-rg-promessa', dia(3));
  await p.click('#cob-f-registro button[type="submit"]');
  await esperarToast(p, 'Cobrança registrada');
  await p.waitForSelector('#cob-bloco-avisos', { state: 'hidden' });
  assert.ok(!(await p.isVisible('#cob-cont')));
  assert.match(await texto(p, EXEMPLO), /WhatsApp · prometeu pagar em/);
  // pago, o cliente sai da lista (uma conta por vez)
  await pedir(adm, 'PUT', '/financeiro/api/dados/contas/ct-cob1', { id: 'ct-cob1', tipo: 'receber', descricao: 'Aluguel do munck', pessoa: 'Cliente Exemplo', empresa: 'Empresa Teste', valor: 1000, vencimento: dia(-40), situacao: 'paga', pagoEm: hojeSP(), valorPago: 1000 });
  await esperarTexto(p, EXEMPLO + ' h3', '1 conta · R$ 500,00 · 5 dias de atraso');
  await pedir(adm, 'POST', '/financeiro/api/receber/km-cob1', { pago: true, data: hojeSP() });
  await p.waitForSelector(EXEMPLO, { state: 'detached' });
  assert.deepStrictEqual(await p.$$eval('#cob-lista [data-cob]', l => l.map(g => g.dataset.cob)), ['outra firma teste']);
});

teste('sem erros de página', () => {
  assert.deepStrictEqual(errosDePagina, []);
});
