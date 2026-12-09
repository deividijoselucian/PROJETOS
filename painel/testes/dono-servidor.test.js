'use strict';
/* Testes do Painel do dono no servidor. Rodar: node --test painel/testes/dono-servidor.test.js
   Primeiro a conta de dono.js (sem servidor), com um dia fixo; depois a rota GET /dono/api/resumo:
   só o admin abre, e os números saem dos dados de cada sistema. Nomes e números inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { donoResumo } = require('../servidor/dono');

const ZERO = {
  dinheiro: { receberVencido: { n: 0, total: 0 }, receber7: { n: 0, total: 0 }, pagarVencido: { n: 0, total: 0 }, pagar7: { n: 0, total: 0 } },
  frota: { rodando: 0, parado: 0, oficina: 0, fora: 0, osAbertas: 0, docsVencidos: 0, docsVencendo: 0, multasIndicacao: 0 },
  operacao: { agendaHoje: 0, agendaAmanha: 0, orcamentosEsperando: 0, boletinsSemAssinatura: 0 },
  pessoas: { ativos: 0, entradaHoje: 0, despesasAprovar: 0, feriasVencidas: 0 },
};
const semMes = r => { const d = Object.assign({}, r.dinheiro); delete d.mes; return Object.assign({}, r, { dinheiro: d }); };

// ---------- dono.js ----------
test('sem dado nenhum (ou com coleção estranha) tudo dá 0, sem erro', () => {
  const vazio = { hoje: '2026-12-10', ...ZERO };
  assert.deepStrictEqual(semMes(donoResumo({}, '2026-12-10')), vazio);
  assert.deepStrictEqual(semMes(donoResumo(undefined, '2026-12-10')), vazio);
  assert.deepStrictEqual(donoResumo({}, '2026-12-10').dinheiro.mes, { mes: '2026-12', recebido: 0, pago: 0, saldo: 0 });
  const torto = {
    frota: { caminhoes: null, os: 'x', documentos: [null, 1, { id: 'd' }, { id: 'e', veiculoTipo: 'caminhao', veiculoId: 'nada', vencimento: 20261201 }], multas: [{ situacao: 'aguardando', chegouEm: 'ontem' }] },
    operacao: { agenda: [{ data: 5 }, null], orcamentos: {}, boletins: [7] },
    rh: { funcionarios: [null, 1, { id: 'f', admissao: 'não sei' }], pontos: [{ funcionarioId: 'f' }], ferias: [{ funcionarioId: 'f', inicio: 'x', dias: 'y' }], multas: [null, 7, { situacao: 'aguardando', chegouEm: '' }] },
    financeiro: { contas: [{ id: 'c', tipo: 'receber', valor: 'muito', vencimento: '2026-12-01' }], despesas: 'nada' },
  };
  const r = donoResumo(torto, '2026-12-10');
  assert.deepStrictEqual(semMes(r), { hoje: '2026-12-10', ...ZERO, pessoas: Object.assign({}, ZERO.pessoas, { ativos: 1 }) });
});

// hoje = quinta, 10/12/2026; amanhã = 11/12; 7 dias = até 17/12; 30 dias = até 09/01/2027
function dados() {
  return {
    financeiro: {
      contas: [
        { id: 'c1', tipo: 'receber', valor: 100, vencimento: '2026-12-01', situacao: 'aberta' },
        { id: 'c2', tipo: 'receber', valor: 50.5, vencimento: '2026-12-09', situacao: 'aberta' },
        { id: 'c3', tipo: 'receber', valor: 200, vencimento: '2026-12-10', situacao: 'aberta' },
        { id: 'c4', tipo: 'receber', valor: 300, vencimento: '2026-12-17', situacao: 'aberta' },
        { id: 'c5', tipo: 'receber', valor: 999, vencimento: '2026-12-18', situacao: 'aberta' },
        { id: 'c6', tipo: 'receber', valor: 70, vencimento: '2026-12-05', situacao: 'paga', pagoEm: '2026-12-05' },
        { id: 'c7', tipo: 'pagar', valor: 40, vencimento: '2026-12-08', situacao: 'aberta' },
        { id: 'c8', tipo: 'pagar', valor: 25, vencimento: '2026-12-12', situacao: 'aberta' },
        { id: 'c9', tipo: 'pagar', valor: 10, vencimento: '2026-12-03', situacao: 'paga', pagoEm: '2026-12-03' },
        { id: 'c10', tipo: 'receber', valor: 500, vencimento: '2026-12-02', situacao: 'cancelada' },
        { id: 'c11', tipo: 'pagar', valor: 15, vencimento: '2026-11-03', situacao: 'paga', pagoEm: '2026-11-03' },
      ],
      despesas: [
        { id: 'dp1', funcionario: 'Motorista Teste', tipo: 'pedagio', valor: 12, data: '2026-12-09', situacao: 'pendente' },
        { id: 'dp2', funcionario: 'Motorista Teste', tipo: 'refeicao', valor: 30, data: '2026-12-09', situacao: 'pendente' },
        { id: 'dp3', funcionario: 'Motorista Teste', tipo: 'refeicao', valor: 30, data: '2026-12-02', situacao: 'aprovada' },
        { id: 'dp4', funcionario: 'Motorista Teste', tipo: 'outro', valor: 9, data: '2026-12-02', situacao: 'recusada' },
      ],
    },
    frota: {
      caminhoes: [
        { id: 'c-1', placa: 'TST1A11', situacao: 'rodando' }, { id: 'c-2', placa: 'TST2A22', situacao: 'rodando' }, { id: 'c-3', placa: 'TST3A33', situacao: 'parado' },
        { id: 'c-4', placa: 'TST4A44', situacao: 'oficina' }, { id: 'c-5', placa: 'TST5A55', situacao: 'fora' }, { id: 'c-6', placa: 'TST6A66' },
      ],
      semirreboques: [{ id: 's-1', placa: 'SMI1B11', situacao: 'rodando' }],
      os: [{ id: 'o1', situacao: 'aberta' }, { id: 'o2', situacao: 'andamento' }, { id: 'o3', situacao: 'peca' }, { id: 'o4', situacao: 'fechada' }],
      documentos: [
        { id: 'd1', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'CRLV (licenciamento)', vencimento: '2026-12-01' },
        { id: 'd2', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'Tacógrafo (Inmetro)', vencimento: '2027-01-09' },
        { id: 'd3', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'Seguro do veículo', vencimento: '2027-01-10' },
        { id: 'd4', veiculoTipo: 'caminhao', veiculoId: 'c-2', tipo: 'CRLV (licenciamento)', vencimento: '2026-11-01' },
        { id: 'd5', veiculoTipo: 'caminhao', veiculoId: 'c-2', tipo: 'CRLV (licenciamento)', vencimento: '2027-11-01', substitui: 'd4' },
        { id: 'd6', veiculoTipo: 'caminhao', veiculoId: 'c-2', tipo: 'ANTT', vencimento: '2026-10-01' },
        { id: 'd7', veiculoTipo: 'caminhao', veiculoId: 'c-2', tipo: 'ANTT', vencimento: '2027-10-01' },
        { id: 'd8', veiculoTipo: 'caminhao', veiculoId: 'c-5', tipo: 'CRLV (licenciamento)', vencimento: '2026-01-01' },
        { id: 'd9', veiculoTipo: 'semirreboque', veiculoId: 's-1', tipo: 'CRLV (licenciamento)', vencimento: '2026-12-20' },
        { id: 'd10', veiculoTipo: 'caminhao', veiculoId: 'c-3', tipo: 'Outro', nomeOutro: 'Laudo' },
        { id: 'd11', veiculoTipo: 'caminhao', veiculoId: 'apagado', tipo: 'CRLV (licenciamento)', vencimento: '2026-01-01' },
        { id: 'd12', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'Extintor', numero: '1', vencimento: '2026-12-05' },
        { id: 'd13', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'Extintor', numero: '2', vencimento: '2027-06-01' },
      ],
      // as multas são do RH; as antigas que ficaram aqui também contam (com o mesmo id, vale a do RH)
      multas: [
        { id: 'm2', situacao: 'aguardando', chegouEm: '2026-11-01' }, // prazo 01/12, já passou
        { id: 'm4', situacao: 'aguardando', chegouEm: '2026-11-15' }, // no RH está indicado
      ],
    },
    operacao: {
      km: [{ id: 'k1', data: '2026-10-01', cliente: 'Cliente Exemplo', valor: 120 }], // a receber, venceu em 31/10
      agenda: [
        { id: 'a1', data: '2026-12-10', situacao: 'agendado' }, { id: 'a2', data: '2026-12-09', dataFim: '2026-12-11', situacao: 'confirmado' },
        { id: 'a3', data: '2026-12-11', situacao: 'agendado' }, { id: 'a4', data: '2026-12-10', situacao: 'cancelado' },
        { id: 'a5', data: '2026-12-10', situacao: 'feito' }, { id: 'a6', data: '2026-12-12', situacao: 'agendado' },
      ],
      orcamentos: [
        { id: 'o1', situacao: 'enviado', validade: '2026-12-20' }, { id: 'o2', situacao: 'enviado' }, { id: 'o3', situacao: 'enviado', validade: '2026-12-01' },
        { id: 'o4', situacao: 'rascunho' }, { id: 'o5', situacao: 'aprovado' },
      ],
      boletins: [{ id: 'b1', situacao: 'enviado' }, { id: 'b2', situacao: 'assinado' }, { id: 'b3', situacao: 'rascunho' }, { id: 'b4', situacao: 'cancelado' }, { id: 'b5', situacao: 'enviado' }],
    },
    rh: {
      funcionarios: [
        { id: 'f1', nome: 'Funcionário Um', situacao: 'ativo', admissao: '2022-01-15' }, // três períodos vencidos: conta uma pessoa
        { id: 'f2', nome: 'Funcionário Dois', situacao: 'ativo', admissao: '2025-03-01' },
        { id: 'f3', nome: 'Funcionário Três', admissao: '2022-05-10' },
        { id: 'f4', nome: 'Funcionário Quatro', situacao: 'desligado', admissao: '2020-01-01' },
      ],
      pontos: [
        { id: 'p1', funcionarioId: 'f1', tipo: 'entrada', data: '2026-12-10', hora: '07:00' },
        { id: 'p2', funcionarioId: 'f1', tipo: 'saida', data: '2026-12-10', hora: '11:00' },
        { id: 'p3', funcionarioId: 'f1', tipo: 'entrada', data: '2026-12-10', hora: '13:00' },
        { id: 'p4', funcionarioId: 'f2', tipo: 'entrada', data: '2026-12-09', hora: '07:00' },
        { id: 'p5', funcionarioId: 'f3', tipo: 'entrada', data: '2026-12-10', hora: '07:00', anulado: true },
        { id: 'p6', funcionarioId: 'f4', tipo: 'entrada', data: '2026-12-10', hora: '07:00' },
        { id: 'p7', funcionarioId: 'f2', tipo: 'entrada', data: '2026-12-10', hora: '07:00' },
        { id: 'p8', funcionarioId: 'f2', tipo: 'saida', data: '2026-12-10', hora: '07:00', substitui: 'p7' },
      ],
      ferias: [
        { id: 'fe1', funcionarioId: 'f3', inicio: '2023-06-01', dias: 20, abono: true },
        { id: 'fe2', funcionarioId: 'f3', inicio: '2024-06-01', dias: 30 },
        { id: 'fe3', funcionarioId: 'f3', inicio: '2025-06-01', dias: 30 }, // o período de 10/05/2024 a 09/05/2025 venceria em 09/05/2026
      ],
      multas: [
        { id: 'm1', situacao: 'aguardando', chegouEm: '2026-11-15' }, // prazo 15/12
        { id: 'm3', situacao: 'aguardando', chegouEm: '2026-11-20' }, // prazo 20/12
        { id: 'm4', situacao: 'indicado', chegouEm: '2026-11-15' },
        { id: 'm5', situacao: 'aguardando' },
        { id: 'm6', situacao: 'aguardando', chegouEm: '2026-11-10' }, // prazo hoje
      ],
    },
  };
}

test('os números de cada cartão, com as contas do financeiro.js', () => {
  const r = donoResumo(dados(), '2026-12-10');
  assert.deepStrictEqual(r, {
    hoje: '2026-12-10',
    dinheiro: {
      receberVencido: { n: 3, total: 270.5 }, receber7: { n: 2, total: 500 }, pagarVencido: { n: 1, total: 40 }, pagar7: { n: 1, total: 25 },
      mes: { mes: '2026-12', recebido: 70, pago: 10, saldo: 60 },
    },
    frota: { rodando: 3, parado: 1, oficina: 1, fora: 1, osAbertas: 3, docsVencidos: 2, docsVencendo: 2, multasIndicacao: 3 },
    operacao: { agendaHoje: 3, agendaAmanha: 2, orcamentosEsperando: 2, boletinsSemAssinatura: 2 },
    pessoas: { ativos: 3, entradaHoje: 1, despesasAprovar: 2, feriasVencidas: 1 },
  });
});

// ---------- servidor ----------
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 36;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-dono-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const dia = n => { const d = new Date(hoje + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['dono.html', 'Painel do dono']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
{
  const porId = l => Object.fromEntries(l.map(x => [x.id, x]));
  const gravar = (sis, cols) => fs.writeFileSync(path.join(DADOS, sis + '.json'), JSON.stringify(Object.fromEntries(Object.entries(cols).map(([col, l]) => [col, porId(l)]))));
  gravar('financeiro', {
    contas: [{ id: 'c1', tipo: 'receber', valor: 100, vencimento: dia(-5), situacao: 'aberta' }, { id: 'c2', tipo: 'pagar', valor: 30, vencimento: dia(2), situacao: 'aberta' }],
    despesas: [{ id: 'dp1', funcionario: 'Motorista Teste', tipo: 'pedagio', valor: 12, data: hoje, situacao: 'pendente' }],
  });
  gravar('frota', {
    caminhoes: [{ id: 'c-1', placa: 'TST1A11', situacao: 'rodando' }, { id: 'c-2', placa: 'TST2A22', situacao: 'oficina' }],
    os: [{ id: 'o1', situacao: 'aberta' }],
    documentos: [{ id: 'd1', veiculoTipo: 'caminhao', veiculoId: 'c-1', tipo: 'CRLV (licenciamento)', vencimento: dia(-1) }],
    multas: [{ id: 'm1', situacao: 'aguardando', chegouEm: dia(-25) }],
  });
  gravar('operacao', { agenda: [{ id: 'a1', data: hoje, situacao: 'agendado' }], orcamentos: [{ id: 'o1', situacao: 'enviado' }], boletins: [{ id: 'b1', situacao: 'enviado' }] });
  gravar('rh', { funcionarios: [{ id: 'f1', nome: 'Funcionário Teste', situacao: 'ativo' }], pontos: [{ id: 'p1', funcionarioId: 'f1', tipo: 'entrada', data: hoje, hora: '07:00' }],
    multas: [{ id: 'm2', situacao: 'aguardando', chegouEm: dia(-28) }] }); // a do DECONTO (m1) é antiga e também conta
  const usu = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usu('admin', 'senhaAdmin1', true), usu('joao', 'senhaJoao1', false)]));
}
let proc = null;
const cookies = {};
async function entrar(u, senha) {
  const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: u, senha }) });
  assert.strictEqual(r.status, 200, 'entrou como ' + u);
  cookies[u] = r.headers.get('set-cookie').split(';')[0];
}
const pedir = (rota, u) => fetch(BASE + rota, { redirect: 'manual', headers: { cookie: cookies[u] || '' } });
before(async () => {
  await new Promise((ok, falha) => {
    const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
    proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
  });
  await entrar('admin', 'senhaAdmin1');
  await entrar('joao', 'senhaJoao1');
});
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('só o admin vê o cartão e abre o Painel do dono', async () => {
  const doAdmin = await (await pedir('/', 'admin')).text();
  assert.match(doAdmin, /<a class="cartao" href="\/dono\/"[^>]*>[\s\S]*?<h2>Painel do dono<\/h2>/);
  const doJoao = await (await pedir('/', 'joao')).text();
  assert.ok(doJoao.includes('href="/frota/"'), 'joao vê os outros sistemas');
  assert.ok(!doJoao.includes('/dono/') && !doJoao.includes('Painel do dono'), 'joao não vê o cartão');

  const pag = await pedir('/dono/', 'admin');
  assert.strictEqual(pag.status, 200);
  assert.match(await pag.text(), /window\.PAINEL = \{[^<]*"sistema":"dono"/);
  const pagJoao = await pedir('/dono/', 'joao');
  assert.strictEqual(pagJoao.status, 302);
  assert.strictEqual(pagJoao.headers.get('location'), '/');
  assert.strictEqual((await pedir('/dono/api/resumo', 'joao')).status, 403);
  assert.strictEqual((await pedir('/dono/api/resumo', null)).status, 401, 'sem login');
});

test('GET /dono/api/resumo junta os sistemas com a data de hoje', async () => {
  const r = await pedir('/dono/api/resumo', 'admin');
  assert.strictEqual(r.status, 200);
  const x = await r.json();
  assert.strictEqual(x.hoje, hoje);
  assert.deepStrictEqual(x.dinheiro.receberVencido, { n: 1, total: 100 });
  assert.deepStrictEqual(x.dinheiro.pagar7, { n: 1, total: 30 });
  assert.strictEqual(x.dinheiro.mes.mes, hoje.slice(0, 7));
  assert.deepStrictEqual(x.frota, { rodando: 1, parado: 0, oficina: 1, fora: 0, osAbertas: 1, docsVencidos: 1, docsVencendo: 0, multasIndicacao: 2 });
  assert.deepStrictEqual(x.operacao, { agendaHoje: 1, agendaAmanha: 0, orcamentosEsperando: 1, boletinsSemAssinatura: 1 });
  assert.deepStrictEqual(x.pessoas, { ativos: 1, entradaHoje: 1, despesasAprovar: 1, feriasVencidas: 0 });
  assert.strictEqual((await fetch(BASE + '/dono/api/resumo', { method: 'POST', headers: { cookie: cookies.admin, 'Content-Type': 'application/json' }, body: '{}' })).status, 404, 'só GET');
});
