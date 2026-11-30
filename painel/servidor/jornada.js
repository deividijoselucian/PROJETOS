'use strict';
/* Jornada do motorista (Lei 13.103): a conta de cada dia, sem servidor (testada em jornada-servidor.test.js).
   O motorista marca a situação no app do ponto entre a Entrada e a Saída (coleção marcacoes do RH);
   os limites dos alertas ficam no documento config/jornada do RH. Os registros chegam aqui já sem os
   corrigidos e os anulados. */

const SITUACOES = { direcao: 'Dirigindo', parado: 'Trabalhando parado', espera: 'Espera', refeicao: 'Refeição', descanso: 'Descanso' };
// minutos; o RH muda em Configurações (config/jornada)
const LIMITES_PADRAO = {
  direcaoContinua: 330, // CTB art. 67-C
  descanso: 30, cadaDirecao: 360, // CTB art. 67-C § 1º: 30 min (pode ser em pedaços) em cada 6 h de direção
  refeicao: 60, // CLT art. 235-C § 2º
  horaExtra: 120, // CLT art. 235-C: 2 h (até 4 h com convenção coletiva)
  interjornada: 660, // CLT art. 235-C § 3º
};
const JORNADA_NORMAL = 480; // CLT art. 235-C: 8 h por dia
const REFEICAO_ACIMA_DE = 360; // CLT art. 71: mais de 6 h de trabalho pede o intervalo

function limitesJornada(doc) {
  const L = {};
  for (const k in LIMITES_PADRAO) { const v = doc && doc[k]; L[k] = Number.isInteger(v) && v > 0 && v <= 1440 ? v : LIMITES_PADRAO[k]; }
  return L;
}
const minutos = h => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const hm = m => Math.floor(m / 60) + ':' + String(m % 60).padStart(2, '0');
const valido = r => /^\d{4}-\d{2}-\d{2}$/.test(String(r.data)) && /^([01]\d|2[0-3]):[0-5]\d$/.test(String(r.hora));
// no mesmo minuto: a Entrada antes das marcações e a Saída depois
const ORDEM_TIPO = { entrada: 0, saida: 2 };
const ordem = (a, b) => (a.data + a.hora).localeCompare(b.data + b.hora) || (ORDEM_TIPO[a.tipo] ?? 1) - (ORDEM_TIPO[b.tipo] ?? 1) || String(a.em || a.alteradoEm).localeCompare(String(b.em || b.alteradoEm));

/* A linha de um dia (eventos em ordem): antes do primeiro toque, trabalho parado; entre uma Saída e
   outra Entrada no mesmo dia, refeição (o intervalo do ponto); marcação fora da Entrada e da Saída não
   conta. estado no fim: a situação ainda aberta ('fora' depois da Saída, null sem Entrada). */
function andar(eventos) {
  const faixas = [];
  let estado = null, desde = null, marcadas = 0;
  for (const e of eventos) {
    let novo;
    if (e.tipo === 'entrada') novo = 'parado';
    else if (e.tipo === 'saida') novo = estado ? 'fora' : null;
    else if (estado && estado !== 'fora' && Object.hasOwn(SITUACOES, e.situacao)) { novo = e.situacao; marcadas++; }
    else continue;
    const t = minutos(e.hora);
    if (estado && t > minutos(desde.hora)) {
      const s = estado === 'fora' ? 'refeicao' : estado, ini = minutos(desde.hora), ult = faixas[faixas.length - 1];
      if (ult && ult.situacao === s && ult.fim === ini) ult.fim = t; else faixas.push({ situacao: s, ini, fim: t });
    }
    estado = novo; desde = e;
  }
  return { faixas, estado, desde, marcadas };
}

// saidaAntes: minutos (desde 1970) da última Saída de um dia anterior, para a interjornada
function contaDoDia(eventos, L, saidaAntes) {
  const { faixas, estado, marcadas } = andar(eventos);
  const totais = { direcao: 0, parado: 0, espera: 0, refeicao: 0, descanso: 0 };
  for (const f of faixas) totais[f.situacao] += f.fim - f.ini;
  totais.jornada = totais.direcao + totais.parado + totais.espera; // a espera conta (STF, ADI 5322)
  totais.extra = Math.max(0, totais.jornada - JORNADA_NORMAL);
  // direção contínua: qualquer outra situação interrompe; o descanso de 30 min pode ser somado em pedaços
  let corrida = 0, maior = 0, direcao = 0, pausa = 0, semPausa = false;
  for (const f of faixas) {
    const d = f.fim - f.ini;
    if (f.situacao === 'direcao') {
      corrida += d; maior = Math.max(maior, corrida); direcao += d;
      if (direcao > L.cadaDirecao && pausa < L.descanso) semPausa = true;
    } else {
      corrida = 0;
      if (f.situacao === 'refeicao' || f.situacao === 'descanso') { pausa += d; if (pausa >= L.descanso) { direcao = 0; pausa = 0; } }
    }
  }
  const alertas = [];
  if (maior > L.direcaoContinua) alertas.push(`direção contínua de ${hm(maior)} (limite ${hm(L.direcaoContinua)})`);
  if (semPausa) alertas.push(`menos de ${hm(L.descanso)} de descanso ou refeição em ${hm(L.cadaDirecao)} de direção`);
  if (totais.refeicao && totais.refeicao < L.refeicao) alertas.push(`refeição de ${hm(totais.refeicao)} (mínimo ${hm(L.refeicao)})`);
  if (!totais.refeicao && totais.jornada > REFEICAO_ACIMA_DE) alertas.push(`sem refeição (jornada acima de ${hm(REFEICAO_ACIMA_DE)})`);
  if (totais.extra > L.horaExtra) alertas.push(`hora extra de ${hm(totais.extra)} (limite ${hm(L.horaExtra)})`);
  const entrada = eventos.find(e => e.tipo === 'entrada');
  if (entrada && saidaAntes != null) {
    const intervalo = absoluto(entrada) - saidaAntes;
    if (intervalo < L.interjornada) alertas.push(`interjornada de ${hm(intervalo)} (mínimo ${hm(L.interjornada)})`);
  }
  if (!marcadas) alertas.push('sem marcações de jornada');
  if (estado && estado !== 'fora') alertas.push('entrada sem saída');
  return { faixas, totais, alertas };
}
const absoluto = e => Date.parse(e.data + 'T00:00:00Z') / 60000 + minutos(e.hora);

/* Os dias de um funcionário que têm Entrada ou Saída, em ordem, cada um com as faixas (minutos do dia),
   os totais e os alertas. O dia não passa da meia-noite (como o ponto). */
function diasJornada(pontos, marcacoes, L) {
  const porDia = new Map();
  for (const r of [...pontos, ...marcacoes]) {
    if (!valido(r)) continue;
    if (!porDia.has(r.data)) porDia.set(r.data, []);
    porDia.get(r.data).push(r);
  }
  const dias = [];
  let saidaAntes = null;
  for (const data of [...porDia.keys()].sort()) {
    const eventos = porDia.get(data).sort(ordem);
    if (!eventos.some(e => e.tipo === 'entrada' || e.tipo === 'saida')) continue; // só marcação: não é dia de trabalho
    dias.push(Object.assign({ data }, contaDoDia(eventos, L, saidaAntes)));
    const saidas = eventos.filter(e => e.tipo === 'saida');
    if (saidas.length) saidaAntes = absoluto(saidas[saidas.length - 1]);
  }
  return dias;
}

// a situação de agora no app (com os registros de hoje): depois da Entrada, a última marcação; depois da Saída, nenhuma
function situacaoAgora(pontosHoje, marcacoesHoje) {
  const { estado, desde } = andar([...pontosHoje, ...marcacoesHoje].filter(valido).sort(ordem));
  return estado && estado !== 'fora' ? { situacao: estado, data: desde.data, hora: desde.hora } : null;
}

/* A tela Jornada do RH: os motoristas (caixa marcada, ou com marcação no mês), os dias do mês com
   Entrada ou Saída e o total do mês. A interjornada do dia 1 olha o mês anterior. */
function jornadaDoMes({ funcionarios, pontos, marcacoes, config }, mes) {
  const L = limitesJornada(config), ate = mes + '-31';
  const de = (lista, fid) => lista.filter(r => r.funcionarioId === fid && String(r.data) <= ate);
  const comMarcacao = new Set(marcacoes.filter(m => String(m.data).startsWith(mes)).map(m => m.funcionarioId));
  const motoristas = funcionarios.filter(f => (f.controlaJornada === true && f.situacao !== 'desligado') || comMarcacao.has(f.id))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
    .map(f => {
      const dias = diasJornada(de(pontos, f.id), de(marcacoes, f.id), L).filter(d => d.data.startsWith(mes));
      const soma = k => dias.reduce((t, d) => t + d.totais[k], 0);
      return { id: f.id, nome: f.nome, dias, mes: { normais: soma('jornada') - soma('extra'), extras: soma('extra'), espera: soma('espera'), direcao: soma('direcao'), alertas: dias.reduce((t, d) => t + d.alertas.length, 0) } };
    });
  return { mes, limites: L, motoristas };
}

module.exports = { SITUACOES, LIMITES_PADRAO, limitesJornada, diasJornada, situacaoAgora, jornadaDoMes };
