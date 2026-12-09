'use strict';
/* Painel do dono: os números do dia de todos os sistemas, calculados na hora (nada é guardado).
   Função pura: recebe o todos() de cada sistema e a data de hoje (AAAA-MM-DD, no fuso de Xanxerê).
   Coleção que não existe ou vem torta conta como vazia: o resumo nunca quebra por falta de dado.
   O dinheiro vem das contas do financeiro.js (lançadas + automáticas), as mesmas da tela do Financeiro. */
const { calcularFinanceiro, fluxoDoMes, maisDias, mulTodas } = require('./financeiro');

const donoLista = x => (Array.isArray(x) ? x.filter(o => o && typeof o === 'object') : []);
const donoData = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
const donoConta = (l, f) => l.filter(f).length;

// as contas abertas de um tipo, num prazo do financeiro.js: quantas e o total (em centavos para não errar a soma)
function donoContas(contas, tipo, prazos) {
  const l = contas.filter(c => c.tipo === tipo && prazos.includes(c.prazo));
  return { n: l.length, total: l.reduce((t, c) => t + Math.round(c.valor * 100), 0) / 100 };
}

/* Documentos que valem agora, como na aba Documentos do DECONTO (docsAtuais em frota.html): sem os renovados
   (outro aponta para ele em "substitui") e só o mais novo de cada documento em cada veículo */
const DONO_DOC_VARIOS = new Set(['AET (autorização especial)', 'Licença ambiental', 'Extintor', 'Outro']);
const donoNomeDoc = d => (d.tipo === 'Outro' && d.nomeOutro ? d.nomeOutro : (d.tipo || 'Documento'));
const donoChaveDoc = d => d.veiculoTipo + ':' + d.veiculoId + ':' + String(donoNomeDoc(d)).toLowerCase()
  + (DONO_DOC_VARIOS.has(d.tipo) ? ':' + (String(d.numero || '').replace(/[^0-9a-z]/gi, '').toLowerCase() || d.id) : '');
function donoDocMaisNovo(a, b) {
  if (a.vencimento && b.vencimento && a.vencimento !== b.vencimento) return a.vencimento > b.vencimento;
  if (a.emissao && b.emissao && a.emissao !== b.emissao) return a.emissao > b.emissao;
  return (a.criadoEm || '') > (b.criadoEm || '');
}
function donoDocsAtuais(docs) {
  const renovados = new Set(docs.map(d => d.substitui).filter(Boolean)), m = new Map();
  for (const d of docs) { if (renovados.has(d.id)) continue; const k = donoChaveDoc(d), u = m.get(k); if (!u || donoDocMaisNovo(d, u)) m.set(k, d); }
  return [...m.values()];
}

/* Férias vencidas, como no RH (periodosFerias em rh.html): cada 12 meses desde a admissão dão 30 dias, a dar
   nos 12 meses seguintes; as férias marcadas (+10 do abono) descontam do período mais antigo com saldo.
   Vencida = período com saldo e o prazo para dar já passou. */
function donoFeriasVencidas(f, ferias, hoje) {
  if (!donoData(f.admissao)) return false;
  const [a, m, d] = f.admissao.split('-').map(Number), P = [];
  const aniv = k => new Date(Date.UTC(a + k, m - 1, d)).toISOString().slice(0, 10);
  const novo = () => { const k = P.length; P.push({ concFim: maisDias(aniv(k + 2), -1), tirados: 0 }); };
  do novo(); while (aniv(P.length) <= hoje);
  let i = 0;
  for (const x of ferias) {
    for (let resta = x.dias + (x.abono ? 10 : 0); resta > 0;) {
      while (i < P.length && P[i].tirados >= 30) i++;
      if (i === P.length) novo();
      const n = Math.min(resta, 30 - P[i].tirados);
      P[i].tirados += n;
      resta -= n;
    }
  }
  return P.some(p => p.tirados < 30 && p.concFim < hoje);
}

function donoResumo(dados, hoje) {
  const D = dados || {}, fr = D.frota || {}, op = D.operacao || {}, rh = D.rh || {}, fin = D.financeiro || {};
  const amanha = maisDias(hoje, 1);

  const { contas } = calcularFinanceiro(D, hoje);
  const fluxo = fluxoDoMes(contas, hoje.slice(0, 7), '').totais;
  const dinheiro = {
    receberVencido: donoContas(contas, 'receber', ['vencida']), receber7: donoContas(contas, 'receber', ['hoje', 'semana']),
    pagarVencido: donoContas(contas, 'pagar', ['vencida']), pagar7: donoContas(contas, 'pagar', ['hoje', 'semana']),
    mes: { mes: hoje.slice(0, 7), recebido: fluxo.entradas, pago: fluxo.saidas, saldo: Math.round((fluxo.entradas - fluxo.saidas) * 100) / 100 },
  };

  // caminhão sem situação é "rodando" (o padrão do cadastro no DECONTO)
  const cams = donoLista(fr.caminhoes), sitCam = c => c.situacao || 'rodando';
  const veiculos = new Map([...cams.map(c => ['caminhao:' + c.id, c]), ...donoLista(fr.semirreboques).map(s => ['semirreboque:' + s.id, s])]);
  // documentos de veículo que ainda existe e não saiu da frota; vencendo = em até 30 dias
  const docs = donoDocsAtuais(donoLista(fr.documentos)).filter(d => donoData(d.vencimento) && (veiculos.get(d.veiculoTipo + ':' + d.veiculoId) || { situacao: 'fora' }).situacao !== 'fora');
  const em30 = maisDias(hoje, 30), em7 = maisDias(hoje, 7);
  const frota = {
    rodando: donoConta(cams, c => sitCam(c) === 'rodando'), parado: donoConta(cams, c => sitCam(c) === 'parado'),
    oficina: donoConta(cams, c => sitCam(c) === 'oficina'), fora: donoConta(cams, c => sitCam(c) === 'fora'),
    osAbertas: donoConta(donoLista(fr.os), o => o.situacao !== 'fechada'),
    docsVencidos: donoConta(docs, d => d.vencimento < hoje), docsVencendo: donoConta(docs, d => d.vencimento >= hoje && d.vencimento <= em30),
    // prazo da indicação do condutor: 30 dias depois que a notificação chegou (o mesmo das Multas, no RH); conta também o que já passou
    multasIndicacao: donoConta(mulTodas(D), m => m.situacao === 'aguardando' && donoData(m.chegouEm) && maisDias(m.chegouEm, 30) <= em7),
  };

  // agenda: o serviço de vários dias conta em cada dia que ele cobre; o cancelado não conta
  const cobre = (a, dia) => donoData(a.data) && a.data <= dia && dia <= (donoData(a.dataFim) && a.dataFim > a.data ? a.dataFim : a.data);
  const agenda = donoLista(op.agenda).filter(a => a.situacao !== 'cancelado');
  const operacao = {
    agendaHoje: donoConta(agenda, a => cobre(a, hoje)), agendaAmanha: donoConta(agenda, a => cobre(a, amanha)),
    // enviado com a validade já passada aparece como "vencido" no Controle: não está mais esperando resposta
    orcamentosEsperando: donoConta(donoLista(op.orcamentos), o => o.situacao === 'enviado' && !(o.validade && o.validade < hoje)),
    boletinsSemAssinatura: donoConta(donoLista(op.boletins), b => b.situacao === 'enviado'),
  };

  const ativos = donoLista(rh.funcionarios).filter(f => f.situacao !== 'desligado');
  // pontos que valem: sem os corrigidos (outro aponta para eles) e sem os anulados, como no servidor
  const pontos = donoLista(rh.pontos), trocados = new Set(pontos.map(p => p.substitui).filter(Boolean));
  const entraram = new Set(pontos.filter(p => !trocados.has(p.id) && !p.anulado && p.tipo === 'entrada' && p.data === hoje).map(p => p.funcionarioId));
  const ferias = donoLista(rh.ferias).filter(x => donoData(x.inicio) && Number.isInteger(x.dias) && x.dias > 0 && x.dias <= 30).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const pessoas = {
    ativos: ativos.length, entradaHoje: donoConta(ativos, f => entraram.has(f.id)),
    despesasAprovar: donoConta(donoLista(fin.despesas), x => x.situacao === 'pendente'),
    feriasVencidas: donoConta(ativos, f => donoFeriasVencidas(f, ferias.filter(x => x.funcionarioId === f.id), hoje)),
  };

  return { hoje, dinheiro, frota, operacao, pessoas };
}

module.exports = { donoResumo };
