'use strict';
/* Portal do cliente: o que o cliente vê do Controle de Operação. Só leitura e só o dele, pelo nome do
   cliente (o da operação, ou o da obra nos registros antigos), sem diferença de maiúscula, minúscula ou
   espaço. Cada linha é montada aqui campo a campo: observação, motorista, custos, ids e os outros
   clientes nunca saem. O vencimento é o mesmo do Financeiro (financeiro.js). */
const { PRAZO_RECEBER_DIAS, maisDias } = require('./financeiro');

const lista = x => (Array.isArray(x) ? x.filter(o => o && typeof o === 'object') : []);
const texto = v => (typeof v === 'string' ? v.trim() : '');
const numero = v => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const dataOk = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const r2 = n => Math.round(n * 100) / 100;
// "  Cliente   EXEMPLO " = "cliente exemplo"
const chaveCliente = s => texto(s).replace(/\s+/g, ' ').toLowerCase();

// as mesmas contas da tela do Controle (horasDe e kmDe em munck.html)
function horas(k) {
  const ini = numero(k.horimetroInicial), fim = numero(k.horimetroFinal);
  return r2(ini != null && fim != null ? Math.max(0, fim - ini) : numero(k.horas) || 0);
}
const km = k => r2(Math.max(0, (numero(k.kmFinal) || 0) - (numero(k.kmInicial) || 0)));

function portalDoCliente(op, cliente, hoje) {
  const d = op || {}, quem = chaveCliente(cliente);
  const obras = new Map(lista(d.obras).map(o => [o.id, o])), cams = new Map(lista(d.caminhoes).map(c => [c.id, c]));
  const doCliente = x => !!quem && dataOk(x.data) && chaveCliente(texto(x.cliente) || texto((obras.get(x.obraId) || {}).nome)) === quem;
  const comum = x => ({ data: x.data, placa: texto((cams.get(x.caminhaoId) || {}).placa), destinoA: texto(x.destinoA), destinoB: texto(x.destinoB) });

  // próximos serviços: os que terminam hoje ou depois, sem os cancelados e os já feitos
  const agenda = lista(d.agenda).filter(a => doCliente(a) && a.situacao !== 'cancelado' && a.situacao !== 'feito')
    .map(a => Object.assign(comum(a), dataOk(a.dataFim) && a.dataFim > a.data ? { dataFim: a.dataFim } : {}, { hora: texto(a.hora), servico: texto(a.servico), situacao: a.situacao === 'confirmado' ? 'confirmado' : 'agendado' }))
    .filter(a => (a.dataFim || a.data) >= hoje)
    .sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora));

  // operações: pago, ou em aberto com o vencimento do Financeiro; sem valor, sem situação
  const operacoes = lista(d.km).filter(doCliente).map(k => {
    const v = numero(k.valor), o = Object.assign(comum(k), { horas: horas(k), km: km(k), valor: v != null && v > 0 ? r2(v) : null });
    if (o.valor == null) return o;
    return Object.assign(o, k.pago === true ? { situacao: 'pago', recebidoEm: dataOk(k.recebidoEm) ? k.recebidoEm : '' } : { situacao: 'aberto', vencimento: maisDias(k.data, PRAZO_RECEBER_DIAS) });
  }).sort((a, b) => b.data.localeCompare(a.data));

  return { cliente: texto(cliente), hoje, agenda, operacoes };
}

module.exports = { portalDoCliente };
