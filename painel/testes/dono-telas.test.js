'use strict';
/* Testes de tela do Painel do dono (Playwright). Rodar: node --test painel/testes/dono-telas.test.js
   Sobe o servidor num processo filho, com os dados de cada sistema já no disco (o ponto e as despesas
   só o servidor grava) e as páginas de verdade. Nomes, placas e números são inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 36;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-dono-telas-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'dono', 'dono.html'), path.join(PUBLICO, 'dono.html'));
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));

const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = n => { const d = new Date(hoje + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
{
  const porId = l => Object.fromEntries(l.map(x => [x.id, x]));
  const gravar = (sis, cols) => fs.writeFileSync(path.join(DADOS, sis + '.json'), JSON.stringify(Object.fromEntries(Object.entries(cols).map(([col, l]) => [col, porId(l)]))));
  gravar('financeiro', {
    contas: [
      { id: 'c1', tipo: 'receber', valor: 1500, vencimento: dia(-5), situacao: 'aberta' },
      { id: 'c2', tipo: 'receber', valor: 250.5, vencimento: dia(-1), situacao: 'aberta' },
      { id: 'c3', tipo: 'receber', valor: 800, vencimento: dia(3), situacao: 'aberta' },
      { id: 'c4', tipo: 'pagar', valor: 90, vencimento: dia(-2), situacao: 'aberta' },
      { id: 'c5', tipo: 'pagar', valor: 300, vencimento: dia(0), situacao: 'aberta' },
      { id: 'c6', tipo: 'pagar', valor: 45, vencimento: dia(6), situacao: 'aberta' },
      { id: 'c7', tipo: 'receber', valor: 1000, vencimento: hoje, situacao: 'paga', pagoEm: hoje },
      { id: 'c8', tipo: 'pagar', valor: 1200, vencimento: hoje, situacao: 'paga', pagoEm: hoje },
    ],
    despesas: [{ id: 'dp1', funcionario: 'Motorista Teste', tipo: 'pedagio', valor: 12, data: hoje, situacao: 'pendente' }],
  });
  gravar('frota', {
    caminhoes: [
      { id: 'c-1', placa: 'TST1A11', situacao: 'rodando' }, { id: 'c-2', placa: 'TST2A22', situacao: 'rodando' },
      { id: 'c-3', placa: 'TST3A33', situacao: 'parado' }, { id: 'c-4', placa: 'TST4A44', situacao: 'oficina' },
    ],
    os: [{ id: 'o1', numero: 'OS-2026-001', veiculoTipo: 'caminhao', veiculoId: 'c-4', data: dia(-3), previsao: dia(-1), pedido: 'Revisão', situacao: 'aberta', itens: [] }],
    documentos: [
      { id: 'd1', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'CRLV (licenciamento)', vencimento: dia(-1) },
      { id: 'd2', veiculoTipo: 'caminhao', veiculoId: 'c-2', tipo: 'CRLV (licenciamento)', vencimento: dia(10) },
    ],
    multas: [{ id: 'm1', veiculoTipo: 'caminhao', veiculoId: 'c-1', situacao: 'aguardando', chegouEm: dia(-25) }],
  });
  gravar('operacao', {
    agenda: [{ id: 'a1', data: hoje, situacao: 'agendado' }, { id: 'a2', data: dia(1), situacao: 'agendado' }, { id: 'a3', data: dia(1), situacao: 'confirmado' }],
    orcamentos: [{ id: 'o1', situacao: 'enviado' }],
    boletins: [{ id: 'b1', situacao: 'enviado' }, { id: 'b2', situacao: 'enviado' }],
  });
  gravar('rh', {
    funcionarios: [{ id: 'f1', nome: 'Funcionário Um', situacao: 'ativo', admissao: '2022-01-15' }, { id: 'f2', nome: 'Funcionário Dois', situacao: 'ativo' }],
    pontos: [{ id: 'p1', funcionarioId: 'f1', tipo: 'entrada', data: hoje, hora: '07:00' }],
  });
}

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
  assert.deepStrictEqual(errosDePagina, [], 'nenhum erro de JavaScript nas páginas');
});
function teste(nome, fn) {
  test(nome, { timeout: 120000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  assert.strictEqual((await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } })).status(), 200, 'login pela API');
  return ctx;
}
async function abrirDono(ctx) {
  const p = await ctx.newPage();
  await p.goto(BASE + '/dono/');
  await p.waitForSelector('#tudo:not([hidden]) [data-dono="feriasVencidas"]', { timeout: 15000 });
  return p;
}
const cartao = (p, k) => p.$eval(`[data-dono="${k}"]`, a => ({ href: a.getAttribute('href'), val: a.querySelector('.kpi-val').textContent.replace(/\s+/g, ' ').trim(), sub: (a.querySelector('.kpi-sub') || {}).textContent || '', atencao: a.classList.contains('atencao') }));

teste('os cartões mostram os números de cada sistema, cada um com o link da aba de onde vem', async () => {
  const ctx = await logado();
  const p = await abrirDono(ctx);
  const esperado = {
    receberVencido: ['/financeiro/#contas', 'R$ 1.750,50', '2 contas'], receber7: ['/financeiro/#contas', 'R$ 800,00', '1 conta'],
    pagarVencido: ['/financeiro/#contas', 'R$ 90,00', '1 conta'], pagar7: ['/financeiro/#contas', 'R$ 345,00', '2 contas'],
    mes: ['/financeiro/#contas', '-R$ 200,00', 'Recebido R$ 1.000,00 · pago R$ 1.200,00'],
    caminhoes: ['/frota/#frota', '2 rodando', '1 parado · 1 na oficina · 0 fora da frota'],
    docs: ['/frota/#documentos', '1', '1 vence em 30 dias'], multasIndicacao: ['/frota/#multas', '1', ''],
    agenda: ['/operacao/#agenda', '1 hoje', '2 amanhã'], orcamentosEsperando: ['/operacao/#orcamentos', '1', ''], boletinsSemAssinatura: ['/operacao/#boletins', '2', ''],
    entrada: ['/rh/#registros', '1 de 2', ''], despesasAprovar: ['/financeiro/#despesas', '1', ''], feriasVencidas: ['/rh/#ferias', '1', ''],
  };
  for (const [k, [href, val, sub]] of Object.entries(esperado)) {
    const c = await cartao(p, k);
    assert.strictEqual(c.href, href, k + ': link');
    assert.strictEqual(c.val.replace(/ /g, ' ').replace('−', '-'), val, k + ': número');
    if (sub) assert.ok(c.sub.replace(/ /g, ' ').includes(sub), `${k}: "${c.sub}" tem "${sub}"`);
  }
  // o que está atrasado chama a atenção; o que está em dia não
  for (const k of ['receberVencido', 'pagarVencido', 'docs', 'multasIndicacao', 'feriasVencidas']) assert.ok((await cartao(p, k)).atencao, k + ' em destaque');
  for (const k of ['receber7', 'pagar7', 'agenda']) assert.ok(!(await cartao(p, k)).atencao, k + ' sem destaque');
  assert.strictEqual(await p.$('[data-dono="osAbertas"]'), null, 'sem o cartão "OS abertas" (a aba Oficina saiu)');
  assert.match(await p.textContent('#titulo-dia'), new RegExp(String(Number(hoje.slice(8)))), 'o dia de hoje no título');
});

teste('o cartão leva para a aba certa do sistema', async () => {
  const ctx = await logado();
  const p = await abrirDono(ctx);
  await p.click('[data-dono="caminhoes"]');
  await p.waitForURL(BASE + '/frota/#frota');
  await p.waitForFunction(() => { const a = document.querySelector('.aba[data-aba="frota"]'); return !!a && a.getAttribute('aria-selected') === 'true'; }, null, { timeout: 15000 });
});

teste('a aba Oficina saiu do DECONTO: o link antigo abre o Painel, sem aviso de OS e sem erro, e a OS gravada continua', async () => {
  const ctx = await logado();
  const p = await ctx.newPage();
  await p.goto(BASE + '/frota/#oficina');
  await p.waitForFunction(() => { const a = document.querySelector('.aba[data-aba="painel"]'); return !!a && a.getAttribute('aria-selected') === 'true'; }, null, { timeout: 15000 });
  await p.waitForFunction(() => /venceu em/.test(document.querySelector('#alertas').textContent), null, { timeout: 15000 }); // os dados chegaram
  assert.deepStrictEqual(await p.evaluate(() => ['.aba[data-aba="oficina"]', '#v-oficina', '#os-impressao'].filter(s => document.querySelector(s))), [], 'sem aba, seção e impressão da Oficina');
  assert.ok(!(await p.textContent('#alertas')).includes('OS-2026-001'), 'sem aviso da OS no Painel');
  assert.deepStrictEqual((await (await ctx.request.get(BASE + '/frota/api/dados')).json()).os.map(o => o.numero), ['OS-2026-001'], 'a OS continua no servidor');
});

teste('Atualizar busca de novo, e no celular nada passa da largura da tela', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 812 } });
  const p = await abrirDono(ctx);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), 'sem rolagem para o lado');
  const [r] = await Promise.all([p.waitForResponse(x => x.url().endsWith('/dono/api/resumo'), { timeout: 15000 }), p.click('[data-acao="atualizar"]')]);
  assert.strictEqual(r.status(), 200, 'pediu o resumo de novo');
  await p.waitForFunction(() => document.querySelector('#estado').textContent.startsWith('Atualizado às'), null, { timeout: 15000 });
});
