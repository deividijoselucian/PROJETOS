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

/* ---------- Boletim de medição (o escritório gera no Controle de Operação; coleção boletins) ----------
   No portal: só o enviado (para assinar) e o assinado do próprio cliente; rascunho e cancelado nunca saem.
   As linhas são as que o boletim congelou, montadas de novo campo a campo (sem o id da operação). */
const BOL_TXT = ['data', 'placa', 'destinoA', 'destinoB'];
const BOL_NUM = ['horimetroInicial', 'horimetroFinal', 'horas', 'horasCobradas', 'km', 'deslocamento', 'valor'];
const bolDoCliente = (b, cliente) => !!chaveCliente(cliente) && chaveCliente(b.cliente) === chaveCliente(cliente);
function bolDoPortal(op, cliente) {
  return lista((op || {}).boletins).filter(b => bolDoCliente(b, cliente) && (b.situacao === 'enviado' || b.situacao === 'assinado')).map(b => {
    const o = { id: b.id, numero: texto(b.numero), de: texto(b.de), ate: texto(b.ate), situacao: b.situacao, total: numero(b.total),
      linhas: lista(b.linhas).map(l => Object.assign(Object.fromEntries(BOL_TXT.map(k => [k, texto(l[k])])), Object.fromEntries(BOL_NUM.map(k => [k, numero(l[k])])))) };
    const a = b.situacao === 'assinado' && b.assinatura;
    if (a) o.assinatura = { nome: texto(a.nome), em: texto(a.em), origem: a.origem === 'portal' ? 'portal' : 'presencial' };
    return o;
  }).sort((a, b) => b.numero.localeCompare(a.numero));
}
// a assinatura desenhada: PNG de verdade em data URL, até 200 KB (o texto inteiro)
const BOL_IMAGEM_MAX = 200 * 1024;
const BOL_PNG = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
function bolImagemOk(s) {
  const m = typeof s === 'string' && s.length <= BOL_IMAGEM_MAX && /^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/.exec(s);
  return !!m && Buffer.from(m[1], 'base64').subarray(0, 8).equals(BOL_PNG);
}
/* Assinatura pelo portal: o boletim tem de ser do cliente da sessão, estar enviado e sem assinatura. A hora e o IP
   vêm do servidor. Devolve { obj } ou { status, erro }; o de outro cliente, o rascunho e o cancelado são "não encontrado". */
function bolAssinarPortal(b, cliente, corpo, em, ip) {
  if (!b || !bolDoCliente(b, cliente) || (b.situacao !== 'enviado' && b.situacao !== 'assinado')) return { status: 404, erro: 'Boletim não encontrado. Abra o portal de novo.' };
  if (b.situacao !== 'enviado' || b.assinatura) return { status: 409, erro: 'Esse boletim já foi assinado.' };
  const nome = texto(corpo.nome).replace(/\s+/g, ' ').slice(0, 120);
  if (!nome) return { status: 400, erro: 'Escreva o seu nome.' };
  if (typeof corpo.imagem === 'string' && corpo.imagem.length > BOL_IMAGEM_MAX) return { status: 413, erro: 'A assinatura passou de 200 KB. Limpe e assine de novo.' };
  if (!bolImagemOk(corpo.imagem)) return { status: 400, erro: 'Faça a assinatura no quadro.' };
  return { obj: Object.assign({}, b, { situacao: 'assinado', assinatura: { imagem: corpo.imagem, nome, em, origem: 'portal', ip }, alteradoEm: em }) };
}
/* O Controle grava o boletim pela rota comum. O que já foi enviado fica como foi: número, cliente, período, linhas e
   total não mudam, a assinatura feita não sai nem muda, e a situação só anda (enviado → assinado → cancelado).
   Assinar (na tela) pede o desenho e o nome. Devolve o erro ou ''. */
const BOL_PASSO = { enviado: ['enviado', 'assinado', 'cancelado'], assinado: ['assinado', 'cancelado'], cancelado: ['cancelado'] };
const BOL_FIXO = ['numero', 'cliente', 'de', 'ate', 'linhas', 'total'];
function bolTravado(antes, depois) {
  const passo = antes && Object.hasOwn(BOL_PASSO, antes.situacao) && BOL_PASSO[antes.situacao];
  if (passo) {
    if (!depois) return 'Boletim enviado não se apaga: use Cancelar.';
    const igual = k => JSON.stringify(antes[k]) === JSON.stringify(depois[k]);
    if (!passo.includes(depois.situacao) || !BOL_FIXO.every(igual) || (antes.assinatura && !igual('assinatura'))) return 'Esse boletim já foi enviado e não muda mais. Abra a página de novo.';
  }
  if (depois && depois.situacao === 'assinado' && !(antes && antes.situacao === 'assinado')) {
    const a = depois.assinatura || {};
    if (!texto(a.nome) || !bolImagemOk(a.imagem)) return 'A assinatura precisa do desenho e do nome.';
  }
  return '';
}

module.exports = { portalDoCliente, bolDoPortal, bolImagemOk, bolAssinarPortal, bolTravado };
