'use strict';
/* Os guinchos do DECONTO no Financeiro, pelo servidor. Rodar: node --test painel/testes/guincho-financeiro-servidor.test.js
   Grava seguradoras, terceirizados, caminhões e guinchos pela API do DECONTO e lê as contas do Financeiro:
   o valor acordado (a receber), o que se paga ao terceiro (a pagar) e o reembolso (a receber), cada um com o seu id.
   Servidor num processo filho, com pastas temporárias. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mexeNoFinanceiro } = require('../servidor/financeiro');

const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 123;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-guincho-financeiro-'));
const PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['estoque.html', 'Estoque'], ['rh.html', 'RH'], ['financeiro.html', 'Financeiro']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
let proc = null, cookie = '';
before(() => new Promise((ok, falha) => {
  let saida = '', pronto = false;
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || pronto) return;
    pronto = true;
    const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: 'senhaTeste1' }) });
    cookie = r.headers.get('set-cookie').split(';')[0];
    clearTimeout(demora);
    ok();
  });
  proc.stderr.on('data', c => { saida += c; });
  proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
  const demora = setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
}));
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const pedir = async (metodo, rota, corpo) => {
  const r = await fetch(BASE + rota, { method: metodo, headers: { cookie, 'Content-Type': 'application/json' }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
  assert.strictEqual(r.status, 200, metodo + ' ' + rota + ': ' + await r.clone().text());
  return r.json();
};
const frota = (col, id, obj) => pedir('PUT', `/frota/api/dados/${col}/${id}`, obj);
const contas = async () => (await pedir('GET', '/financeiro/api/contas')).contas;
const doGuincho = (l, gid) => l.filter(c => c.id.startsWith(`auto:frota:guinchos:${gid}:`)).map(c => c.id).sort();
// o que interessa de cada conta, para comparar de uma vez
const resumo = c => c && { tipo: c.tipo, valor: c.valor, vencimento: c.vencimento, situacao: c.situacao, pagoEm: c.pagoEm, valorPago: c.valorPago,
  categoria: c.categoria, pessoa: c.pessoa, descricao: c.descricao, empresa: c.empresa, link: c.origem && c.origem.link };
const SEM = 'Sem empresa', GP = 'Prestadora GP', MD = 'MD Terraplanagem';
const guincho = (id, extra) => frota('guinchos', id, Object.assign({ data: '2026-11-10', seguradoraId: '', cliente: '', sinistro: '', veiculo: '', origem: 'Curitiba', destino: 'Ponta Grossa',
  km: 115, valorKm: null, valor: 0, quem: 'deconto', caminhaoId: '', motoristaId: '', terceiroId: '', motoristaTerceiro: '', valorTerceiro: null, terceiroPago: false, terceiroPagoEm: '',
  pago: false, pagoEm: '', reembolso: false, reembolsoEm: '', valorReembolso: null, obs: '' }, extra));

test('mexeNoFinanceiro: guincho, seguradora e terceirizado mudam as contas', () => {
  for (const col of ['guinchos', 'seguradoras', 'terceirizados']) assert.strictEqual(mexeNoFinanceiro('frota', { tipo: 'set', col }), true, col);
});

test('guinchos viram contas: a receber da seguradora ou do cliente, a pagar ao terceiro e o reembolso; cada uma com o seu id', { timeout: 60000 }, async () => {
  await frota('caminhoes', 'cam-g1', { placa: 'GUI1A11', empresa: 'Prestadora GP', situacao: 'rodando' });
  await frota('seguradoras', 'seg-1', { nome: 'Seguradora Exemplo', cnpj: '', telefone: '', email: '', contato: '', obs: '' });
  await frota('terceirizados', 'ter-1', { nome: 'Guinchos Fictícios Ltda', cnpj: '', telefone: '', contato: '', pix: '', obs: '' });
  // feito pela Deconto, com o caminhão da GP, para a seguradora, já pago
  await guincho('g1', { seguradoraId: 'seg-1', veiculo: 'Fiat Uno ABC1D23', valor: 850, caminhaoId: 'cam-g1', pago: true, pagoEm: '2026-11-28' });
  // passado ao terceiro, cliente particular, nada pago, reembolso com valor e sem data
  await guincho('g2', { data: '2026-11-12', cliente: 'Cliente Particular Teste', origem: 'Joinville', destino: 'Itajaí', valor: 1200, quem: 'terceiro', terceiroId: 'ter-1',
    motoristaTerceiro: 'Motorista Fictício', valorTerceiro: 700, reembolso: true, valorReembolso: 150 });
  // terceiro já pago; o reembolso sem valor vale o valor acordado e foi recebido na data
  await guincho('g3', { data: '2026-11-15', seguradoraId: 'seg-1', origem: 'Blumenau', destino: 'Gaspar', valor: 500, quem: 'terceiro', terceiroId: 'ter-1', valorTerceiro: 300,
    terceiroPago: true, terceiroPagoEm: '2026-11-20', reembolso: true, reembolsoEm: '2026-11-25' });
  // sem valor: nenhuma conta
  await guincho('g4', { valor: 0, caminhaoId: 'cam-g1' });

  const l = await contas(), c = id => resumo(l.find(x => x.id === 'auto:frota:guinchos:' + id));
  const LINK = '/frota/#guincho';
  // a receber vence 30 dias depois do serviço, como o frete do DECONTO
  assert.deepStrictEqual(c('g1:receber'), { tipo: 'receber', valor: 850, vencimento: '2026-12-10', situacao: 'paga', pagoEm: '2026-11-28', valorPago: 850, categoria: 'Guincho',
    pessoa: 'Seguradora Exemplo', descricao: 'Guincho · Curitiba → Ponta Grossa · Fiat Uno ABC1D23', empresa: GP, link: LINK });
  assert.deepStrictEqual(doGuincho(l, 'g1'), ['auto:frota:guinchos:g1:receber'], 'feito pela Deconto, sem reembolso: só a receber');
  assert.deepStrictEqual(c('g2:receber'), { tipo: 'receber', valor: 1200, vencimento: '2026-12-12', situacao: 'aberta', pagoEm: '', valorPago: null, categoria: 'Guincho',
    pessoa: 'Cliente Particular Teste', descricao: 'Guincho · Joinville → Itajaí', empresa: SEM, link: LINK });
  assert.deepStrictEqual(c('g2:terceiro'), { tipo: 'pagar', valor: 700, vencimento: '2026-11-12', situacao: 'aberta', pagoEm: '', valorPago: null, categoria: 'Guincho',
    pessoa: 'Guinchos Fictícios Ltda', descricao: 'Guincho terceirizado · Joinville → Itajaí', empresa: SEM, link: LINK });
  assert.deepStrictEqual(c('g2:reembolso'), { tipo: 'receber', valor: 150, vencimento: '2026-12-12', situacao: 'aberta', pagoEm: '', valorPago: null, categoria: 'Guincho · reembolso',
    pessoa: 'Cliente Particular Teste', descricao: 'Reembolso do guincho · Joinville → Itajaí', empresa: SEM, link: LINK });
  assert.deepStrictEqual([c('g3:terceiro').situacao, c('g3:terceiro').pagoEm, c('g3:terceiro').valorPago], ['paga', '2026-11-20', 300]);
  assert.deepStrictEqual([c('g3:reembolso').valor, c('g3:reembolso').situacao, c('g3:reembolso').pagoEm, c('g3:reembolso').pessoa], [500, 'paga', '2026-11-25', 'Seguradora Exemplo']);
  assert.deepStrictEqual([c('g3:receber').situacao, c('g3:receber').valor], ['aberta', 500]);
  assert.deepStrictEqual(doGuincho(l, 'g4'), [], 'valor 0: nenhuma conta');

  // a empresa escolhida na tela (registro à parte, como nas outras automáticas sem empresa) fica, mesmo depois de mudar o guincho
  await pedir('PUT', '/financeiro/api/dados/contas/empresa:frota:guinchos:g2:receber', { origem: 'empresa:frota:guinchos:g2:receber', empresaId: 'emp-md' });
  await guincho('g2', { data: '2026-11-12', cliente: 'Cliente Particular Teste', origem: 'Joinville', destino: 'Itajaí', valor: 1200, quem: 'terceiro', terceiroId: 'ter-1',
    valorTerceiro: 700, reembolso: true, valorReembolso: 150, pago: true, pagoEm: '2026-11-30' });
  const l2 = await contas(), c2 = id => resumo(l2.find(x => x.id === 'auto:frota:guinchos:' + id));
  assert.deepStrictEqual([c2('g2:receber').empresa, c2('g2:receber').situacao, c2('g2:receber').pagoEm], [MD, 'paga', '2026-11-30']);
  assert.strictEqual(c2('g2:terceiro').empresa, SEM, 'a escolha é de cada conta');
  // o nome da seguradora e do terceirizado vem do cadastro
  await frota('seguradoras', 'seg-1', { nome: 'Seguradora Exemplo Nova' });
  assert.strictEqual(resumo((await contas()).find(x => x.id === 'auto:frota:guinchos:g1:receber')).pessoa, 'Seguradora Exemplo Nova');

  // guincho apagado: as contas dele saem
  await pedir('DELETE', '/frota/api/dados/guinchos/g2');
  const l3 = await contas();
  assert.deepStrictEqual(doGuincho(l3, 'g2'), []);
  assert.deepStrictEqual(doGuincho(l3, 'g3'), ['auto:frota:guinchos:g3:receber', 'auto:frota:guinchos:g3:reembolso', 'auto:frota:guinchos:g3:terceiro'], 'os outros ficam');
});
