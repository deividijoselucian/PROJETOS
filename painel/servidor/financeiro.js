'use strict';
/* Financeiro: contas a pagar e a receber. As lançadas ficam em financeiro.contas; as que entram
   sozinhas são calculadas na hora a partir dos outros sistemas, nada é copiado:
   - a receber: operações do Controle (km) com valor; "pago" e "recebidoEm" vêm da própria operação;
   - a receber: dias do DECONTO com valor; "recebidoEm" vem do próprio dia;
   - a pagar, já pagas na data: manutenções do DECONTO e do Controle (sem as peças do estoque, cujo
     dinheiro saiu na compra), abastecimentos no posto do DECONTO (o do tanque foi pago na compra)
     e compras do Estoque;
   - a pagar, aberta até ser paga: multas do RH que a empresa paga (e as antigas que ficaram no DECONTO).
   - sinistros do DECONTO: a franquia (a pagar) e o valor a receber, abertos até a data no sinistro.
   - guinchos do DECONTO: o valor acordado e o reembolso (a receber) e o que se paga ao terceiro (a pagar).
   Despesa automática marcada "a prazo": registro em financeiro.contas com o mesmo id
   (auto:<sistema>:<col>:<id>) e "origem"; o valor continua vindo da origem. */

// os dados vêm das páginas: número que não é número e data que não é data ficam de fora, sem erro
const numero = v => { const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() ? Number(v) : NaN; return Number.isFinite(n) ? n : null; };
const positivo = v => { const n = numero(v); return n != null && n > 0 ? n : null; };
const dataOk = s => { if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false; const d = new Date(s + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === s; };
const lista = x => (Array.isArray(x) ? x.filter(o => o && typeof o === 'object') : []);
const texto = v => (typeof v === 'string' ? v.trim() : '');
const temId = r => typeof r.id === 'string' && r.id !== '';
const centavos = n => Math.round(n * 100);
const r2 = n => Math.round(n * 100) / 100;
const PRAZO_RECEBER_DIAS = 30;
const { arquivosDasNotas } = require('./estoque'); // o arquivo da NF de cada compra
function maisDias(data, n) { const d = new Date(data + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

const SEM_EMPRESA = 'Sem empresa';
/* Empresas do Financeiro (coleção empresas): cada lançamento guarda o id da sua (empresaId), então mudar o nome no
   cadastro muda em tudo. O nome escrito à mão (o do caminhão no DECONTO, o das contas antigas) cai na empresa do
   cadastro sem diferença de maiúscula, acento ou espaço; o que não bate com nenhuma fica com o próprio nome. */
const EMPRESAS_INICIAIS = [['emp-deconto', 'Deconto Auto Socorro Transportes'], ['emp-gp', 'Prestadora GP'], ['emp-md', 'MD Terraplanagem']];
const chaveEmpresa = s => texto(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').toLowerCase();
const CATEGORIA_DO_ESTOQUE = { 'Combustível': 'Combustível', EPI: 'Outros', Outros: 'Outros' }; // o resto é peça
const LINK = { 'operacao:km': '/operacao/#operacao', 'operacao:manutencoes': '/operacao/#manutencao', 'frota:manutencoes': '/frota/#manutencao', 'frota:abastecimentos': '/frota/#abastecer', 'rh:multas': '/rh/#multas', 'frota:sinistros': '/frota/#sinistros', 'estoque:movimentos': '/estoque/' };
LINK['financeiro:despesas'] = '/financeiro/#despesas';
LINK['frota:dias'] = '/frota/#dia'; // receita do DECONTO: o valor faturado do dia
LINK['operacao:contratos'] = '/operacao/#contratos'; // contrato mensal de locação: o mês fechado
LINK['frota:guinchos'] = '/frota/#guincho'; // aba Guincho do DECONTO
LINK['frota:fretes'] = '/frota/#fretes'; // FRETES BERTOLINI do DECONTO
// despesas de viagem mandadas pelo app do ponto (o servidor confere o tipo; o nome vai na descrição da conta)
const TIPOS_DESPESA = { pedagio: 'Pedágio', refeicao: 'Refeição', borracharia: 'Borracharia', hospedagem: 'Hospedagem', outro: 'Outro' };
const fimDoMes = data => { const [a, m] = data.split('-').map(Number); return new Date(Date.UTC(a, m, 0)).toISOString().slice(0, 10); };

// situação, data e valor pagos e o prazo (só das abertas): o mesmo para lançadas e automáticas
function fechar(c, hoje) {
  if (c.situacao === 'paga') {
    const vp = numero(c.valorPago);
    c.pagoEm = dataOk(c.pagoEm) ? c.pagoEm : c.vencimento;
    c.valorPago = vp != null && vp >= 0 ? r2(vp) : c.valor;
  } else {
    if (c.situacao !== 'cancelada') c.situacao = 'aberta';
    c.pagoEm = '';
    c.valorPago = null;
  }
  c.prazo = c.situacao !== 'aberta' ? '' : c.vencimento < hoje ? 'vencida' : c.vencimento === hoje ? 'hoje' : c.vencimento <= maisDias(hoje, 7) ? 'semana' : '';
  return c;
}

// contas recorrentes (aba Recorrentes): meses no formato AAAA-MM
LINK['financeiro:recorrentes'] = '/financeiro/#recorrentes';
const recorMesOk = s => typeof s === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(s);
const recorMes = (mes, n) => { const [a, m] = mes.split('-').map(Number); return new Date(Date.UTC(a, m - 1 + n, 1)).toISOString().slice(0, 7); };

// as multas do RH e as antigas que ficaram gravadas no DECONTO (com o mesmo id, vale a do RH)
function mulTodas(dados) {
  const rh = lista(((dados || {}).rh || {}).multas).filter(temId), ids = new Set(rh.map(m => m.id));
  return rh.concat(lista(((dados || {}).frota || {}).multas).filter(m => temId(m) && !ids.has(m.id)));
}

function calcularFinanceiro(dados, hoje) {
  const fin = dados.financeiro || {}, fr = dados.frota || {}, op = dados.operacao || {}, est = dados.estoque || {};
  const cams = lista(fr.caminhoes), semis = lista(fr.semirreboques);
  const camPorId = new Map(cams.map(c => [c.id, c])), semiPorId = new Map(semis.map(s => [s.id, s]));
  const camPorPlaca = new Map(cams.filter(c => c.placa).map(c => [c.placa, c]));
  const camOper = new Map(lista(op.caminhoes).map(c => [c.id, c]));
  // Controle: o mesmo id do DECONTO (os caminhões vieram de lá); senão, pela placa
  const doControle = id => camPorId.get(id) || camPorPlaca.get((camOper.get(id) || {}).placa) || camOper.get(id);
  const cad = lista(fin.empresas).filter(e => temId(e) && texto(e.nome)).sort((a, b) => texto(a.nome).localeCompare(texto(b.nome), 'pt-BR'));
  const cadPorId = new Map(cad.map(e => [e.id, texto(e.nome)])), cadPorChave = new Map();
  // o nome de antes de uma empresa renomeada continua valendo (o caminhão ainda está com ele); o nome de hoje de outra ganha dele
  for (const e of cad) for (const n of Array.isArray(e.nomesAntigos) ? e.nomesAntigos : []) cadPorChave.set(chaveEmpresa(n), texto(e.nome));
  for (const e of cad) cadPorChave.set(chaveEmpresa(e.nome), texto(e.nome));
  // de um veículo, uma conta, uma recorrente ou uma máquina: a do cadastro pelo id; senão o nome escrito; senão "Sem empresa"
  const empresaDe = v => { const t = texto(v && v.empresa); return cadPorId.get(v && v.empresaId) || cadPorChave.get(chaveEmpresa(t)) || t || SEM_EMPRESA; };
  const placa = v => texto(v && v.placa);
  const obras = new Map(lista(op.obras).map(o => [o.id, o]));
  const mats = new Map(lista(est.materiais).map(m => [m.id, m]));
  const nomeForn = new Map(lista(est.fornecedores).map(f => [f.id, texto(f.nome)])), arquivoNF = arquivosDasNotas(est.movimentos);
  const registros = lista(fin.contas).filter(temId);
  const aPrazo = new Map(registros.filter(c => typeof c.origem === 'string').map(c => [c.origem, c]));
  const contas = [];

  for (const c of registros) {
    if (c.origem != null) continue;
    const valor = positivo(c.valor);
    if (!['pagar', 'receber'].includes(c.tipo) || valor == null || !dataOk(c.vencimento)) continue;
    contas.push(fechar(Object.assign({}, c, {
      descricao: texto(c.descricao), empresa: empresaDe(c), categoria: texto(c.categoria), pessoa: texto(c.pessoa),
      valor: r2(valor), forma: texto(c.forma), obs: texto(c.obs), origem: null, aPrazo: false,
    }), hoje));
  }

  const auto = (sistema, col, reg, c) => {
    const chave = `${sistema}:${col}:${reg.id}`, sobre = c.tipo === 'pagar' ? aPrazo.get(chave) : null, escolha = aPrazo.get('empresa:' + chave);
    Object.assign(c, { id: 'auto:' + chave, origem: { sistema, col, id: reg.id, link: LINK[sistema + ':' + col] }, valor: r2(c.valor), vencimento: c.vencimento || reg.data, forma: '', obs: '', aPrazo: false });
    if (sobre && dataOk(sobre.vencimento)) {
      Object.assign(c, { vencimento: sobre.vencimento, situacao: sobre.situacao === 'paga' ? 'paga' : 'aberta', pagoEm: sobre.pagoEm, valorPago: sobre.valorPago, forma: texto(sobre.forma), aPrazo: true });
    }
    // a que veio sem empresa (compra do Estoque, despesa de viagem, veículo sem empresa): vale a escolhida na tela, num registro
    // à parte (origem "empresa:<chave>"), para o "a prazo" e o pagamento não mexerem nela
    if (c.empresa === SEM_EMPRESA && escolha && cadPorId.has(escolha.empresaId)) Object.assign(c, { empresa: cadPorId.get(escolha.empresaId), empresaId: escolha.empresaId });
    contas.push(fechar(c, hoje));
  };
  const valido = reg => temId(reg) && dataOk(reg.data);
  // despesa automática: já paga na data, com o valor da origem
  const paga = (valor, extra) => Object.assign({ tipo: 'pagar', valor, situacao: 'paga', valorPago: valor }, extra);
  const ctrDe = ctrAchar(op); // contrato mensal: a operação dentro dele entra no fechamento do mês (bloco logo abaixo)

  for (const k of lista(op.km).filter(valido)) {
    const valor = positivo(k.valor);
    if (valor == null) continue;
    if (ctrDe(k)) continue;
    const cliente = texto(k.cliente) || texto((obras.get(k.obraId) || {}).nome);
    const rota = [texto(k.destinoA), texto(k.destinoB)].filter(Boolean).join(' → ');
    auto('operacao', 'km', k, {
      tipo: 'receber', valor, descricao: ['Operação', cliente, rota, placa(doControle(k.caminhaoId))].filter(Boolean).join(' · '),
      empresa: empresaDe(doControle(k.caminhaoId)), categoria: 'Serviços', pessoa: cliente,
      vencimento: maisDias(k.data, PRAZO_RECEBER_DIAS), // dono: a operação vence 30 dias depois
      situacao: k.pago === true ? 'paga' : 'aberta', pagoEm: k.recebidoEm || k.data, valorPago: valor,
    });
  }
  // contrato mensal de locação: cada mês fechado vira conta a receber, vencendo no dia escolhido do mês seguinte;
  // fica recebida com a data gravada no próprio contrato (aba Contratos do Controle). Id: <contrato>:<AAAA-MM>
  for (const c of ctrValidos(op)) {
    const v = doControle(c.caminhaoId), ops = lista(op.km).filter(k => valido(k) && ctrDe(k) === c), recebidos = c.recebidos && typeof c.recebidos === 'object' ? c.recebidos : {};
    for (const m of ctrMeses(c, ops, hoje)) {
      if (!m.fechado || !(m.valor > 0)) continue;
      auto('operacao', 'contratos', { id: c.id + ':' + m.mes }, { tipo: 'receber', valor: m.valor, vencimento: m.vencimento,
        descricao: ['Contrato', texto(c.cliente), m.mes.slice(5) + '/' + m.mes.slice(0, 4), placa(v)].filter(Boolean).join(' · '), empresa: empresaDe(v), categoria: 'Locação', pessoa: texto(c.cliente),
        situacao: dataOk(recebidos[m.mes]) ? 'paga' : 'aberta', pagoEm: recebidos[m.mes], valorPago: m.valor });
    }
  }
  // o que custaram as peças do estoque já saiu do caixa na compra
  const semPecasDoEstoque = m => {
    const valor = numero(m.valor);
    if (valor == null) return null;
    const pecas = lista(m.pecas).filter(p => p.origem === 'estoque').reduce((t, p) => t + centavos((positivo(p.qtd) || 0) * (numero(p.preco) || 0)), 0);
    const c = centavos(valor) - pecas;
    return c > 0 ? c / 100 : null;
  };
  const manutencao = (sistema, m, veiculo) => {
    const valor = semPecasDoEstoque(m);
    if (valor != null) auto(sistema, 'manutencoes', m, paga(valor, { descricao: ['Manutenção', texto(m.tipo), placa(veiculo)].filter(Boolean).join(' · '), empresa: empresaDe(veiculo), categoria: 'Manutenção', pessoa: texto(m.oficina), pagoEm: m.data }));
  };
  for (const m of lista(fr.manutencoes).filter(valido)) manutencao('frota', m, m.veiculoTipo === 'semirreboque' ? semiPorId.get(m.veiculoId) : camPorId.get(m.veiculoId));
  for (const m of lista(op.manutencoes).filter(valido)) manutencao('operacao', m, doControle(m.caminhaoId));
  for (const a of lista(fr.abastecimentos).filter(valido)) {
    const valor = positivo(a.valor), cam = camPorId.get(a.caminhaoId);
    if (a.tanqueId || valor == null) continue;
    auto('frota', 'abastecimentos', a, paga(valor, { descricao: ['Abastecimento', placa(cam), texto(a.combustivel)].filter(Boolean).join(' · '), empresa: empresaDe(cam), categoria: 'Combustível', pessoa: texto(a.posto), pagoEm: a.data }));
  }
  // multa que a empresa paga: aberta até ser marcada paga na própria multa, no RH (data e valor pagos vêm de lá)
  for (const m of mulTodas(dados)) {
    const valor = positivo(m.valor), v = m.veiculoTipo === 'semirreboque' ? semiPorId.get(m.veiculoId) : camPorId.get(m.veiculoId);
    if (m.quemPaga !== 'empresa' || m.situacao === 'cancelada' || valor == null || !dataOk(m.vencimento)) continue;
    auto('rh', 'multas', m, { tipo: 'pagar', valor, descricao: ['Multa', texto(m.infracao), placa(v)].filter(Boolean).join(' · '), empresa: empresaDe(v), categoria: 'Multas', pessoa: texto(m.orgao),
      vencimento: m.vencimento, situacao: m.situacao === 'paga' ? 'paga' : 'aberta', pagoEm: m.pagoEm, valorPago: m.valorPago });
  }
  // sinistro: a franquia (a pagar) e o que o terceiro ou a seguradora paga (a receber), abertas até ter a data no próprio sinistro.
  // Duas contas do mesmo registro: o id leva ":franquia" ou ":receber" (o conserto já entra como manutenção)
  for (const s of lista(fr.sinistros).filter(valido)) {
    const v = s.veiculoTipo === 'semirreboque' ? semiPorId.get(s.veiculoId) : camPorId.get(s.veiculoId), franquia = positivo(s.franquia), receber = positivo(s.valorReceber);
    const conta = (sufixo, extra) => auto('frota', 'sinistros', { id: s.id + sufixo, data: s.data }, Object.assign({ empresa: empresaDe(v), categoria: 'Sinistros' }, extra));
    if (franquia != null) conta(':franquia', { tipo: 'pagar', valor: franquia, descricao: ['Sinistro', 'franquia', placa(v)].filter(Boolean).join(' · '), pessoa: '',
      vencimento: dataOk(s.franquiaVence) ? s.franquiaVence : s.data, situacao: dataOk(s.franquiaPagaEm) ? 'paga' : 'aberta', pagoEm: s.franquiaPagaEm, valorPago: franquia });
    if (receber != null) conta(':receber', { tipo: 'receber', valor: receber, descricao: ['Sinistro', 'a receber', placa(v)].filter(Boolean).join(' · '), pessoa: texto(s.terceiro),
      vencimento: dataOk(s.previsaoReceber) ? s.previsaoReceber : maisDias(s.data, PRAZO_RECEBER_DIAS), situacao: dataOk(s.recebidoEm) ? 'paga' : 'aberta', pagoEm: s.recebidoEm, valorPago: receber });
  }
  for (const x of lista(est.movimentos).filter(valido)) {
    const q = positivo(x.qtd), vu = positivo(x.valorUnit), mat = mats.get(x.materialId) || {};
    if (x.tipo !== 'entrada' || q == null || vu == null) continue;
    // a empresa é a da compra (a antiga, sem empresa, ainda se escolhe aqui); o fornecedor é o do cadastro, ou o escrito na
    // compra antiga; o arquivo da NF fica nos arquivos de lá e abre pelo Financeiro (servidor.js)
    const nf = texto(x.nota), arquivo = arquivoNF(x);
    auto('estoque', 'movimentos', x, paga(q * vu, Object.assign({
      descricao: ['Compra', texto(mat.nome) || 'no sistema Compras', nf ? 'NF ' + nf : ''].filter(Boolean).join(' · '),
      empresa: empresaDe(x), categoria: CATEGORIA_DO_ESTOQUE[mat.categoria] || 'Peças', pessoa: nomeForn.get(x.fornecedorId) || texto(x.fornecedor), nf, pagoEm: x.data,
    }, arquivo ? { arquivo } : {})));
  }
  // despesa de viagem aprovada: reembolso ao funcionário, aberto até ser pago aqui (o registro "a prazo" com a
  // origem); vence no fim do mês da despesa, no acerto do mês. O funcionário não tem empresa no RH.
  for (const d of lista(fin.despesas).filter(valido)) {
    const valor = positivo(d.valor);
    if (d.situacao !== 'aprovada' || valor == null) continue;
    auto('financeiro', 'despesas', d, { tipo: 'pagar', valor, descricao: ['Despesa de viagem', TIPOS_DESPESA[d.tipo] || texto(d.tipo)].filter(Boolean).join(' · '),
      empresa: SEM_EMPRESA, categoria: 'Despesas de viagem', pessoa: texto(d.funcionario), vencimento: fimDoMes(d.data), situacao: 'aberta' });
  }
  // conta recorrente: uma conta por mês, do início até o mês que vem (ou até o fim ou a última parcela, o que vier
  // antes); dia 31 em mês curto vence no último dia. Paga-se pelo registro "a prazo" de cada mês, que guarda o
  // valor pago: mudar o valor só muda os meses não pagos, e o mês pago fica mesmo fora do período
  for (const r of lista(fin.recorrentes).filter(temId)) {
    const valor = positivo(r.valor), dia = numero(r.dia), n = numero(r.parcelas), prefixo = `financeiro:recorrentes:${r.id}:`;
    if (!['pagar', 'receber'].includes(r.tipo) || valor == null || !Number.isInteger(dia) || dia < 1 || dia > 31 || !recorMesOk(r.inicio)) continue;
    let ate = recorMes(hoje.slice(0, 7), 1);
    if (recorMesOk(r.fim) && r.fim < ate) ate = r.fim;
    if (Number.isInteger(n) && n > 0 && recorMes(r.inicio, n - 1) < ate) ate = recorMes(r.inicio, n - 1);
    const meses = new Map(); // mês → parcela (0: mês pago fora do período)
    for (let i = 0, m = r.inicio; m <= ate; m = recorMes(r.inicio, ++i)) meses.set(m, i + 1);
    for (const [k, s] of aPrazo) { const mes = k.slice(prefixo.length); if (k.startsWith(prefixo) && s.situacao === 'paga' && recorMesOk(mes) && !meses.has(mes)) meses.set(mes, 0); }
    for (const [mes, parcela] of meses) {
      const sobre = aPrazo.get(prefixo + mes), paga = !!sobre && sobre.situacao === 'paga';
      const venc = mes + '-' + String(Math.min(dia, Number(fimDoMes(mes + '-01').slice(8)))).padStart(2, '0');
      auto('financeiro', 'recorrentes', { id: r.id + ':' + mes }, Object.assign({ tipo: r.tipo, valor: (paga && positivo(sobre.valorPago)) || valor, descricao: texto(r.descricao),
        empresa: empresaDe(r), categoria: texto(r.categoria), pessoa: texto(r.pessoa), vencimento: paga && dataOk(sobre.vencimento) ? sobre.vencimento : venc,
        situacao: paga ? 'paga' : 'aberta', pagoEm: paga ? sobre.pagoEm : '', valorPago: paga ? sobre.valorPago : null }, n > 1 && parcela ? { parcela, parcelas: n } : {}));
    }
  }

  // receita do DECONTO: dia com valor faturado vira conta a receber, como a operação do Controle;
  // fica recebida quando o dia tem "recebido em" (a data e o valor vêm do dia)
  for (const d of lista(fr.dias).filter(valido)) {
    const valor = positivo(d.valor), cam = camPorId.get(d.caminhaoId);
    if (valor == null) continue;
    const rota = [texto(d.origem), texto(d.destino)].filter(Boolean).join(' → ');
    auto('frota', 'dias', d, { tipo: 'receber', valor, descricao: ['Frete', texto(d.cliente), rota, placa(cam)].filter(Boolean).join(' · '),
      empresa: empresaDe(cam), categoria: 'Fretes', pessoa: texto(d.cliente), vencimento: maisDias(d.data, PRAZO_RECEBER_DIAS),
      situacao: dataOk(d.recebidoEm) ? 'paga' : 'aberta', pagoEm: d.recebidoEm, valorPago: valor });
  }
  // guincho do DECONTO: o valor acordado a receber da seguradora (ou do cliente), vencendo como o frete; o que se paga à outra
  // empresa de guincho (a pagar, no dia do serviço) e o reembolso (a receber), cada um pago na data gravada no próprio guincho.
  // Feito pelo terceiro: sem empresa (escolhe-se na tela). Até três contas do mesmo guincho: o id leva ":receber", ":terceiro" ou ":reembolso"
  const segPorId = new Map(lista(fr.seguradoras).map(s => [s.id, s])), terPorId = new Map(lista(fr.terceirizados).map(t => [t.id, t]));
  for (const g of lista(fr.guinchos).filter(valido)) {
    const valor = positivo(g.valor), valorTer = positivo(g.valorTerceiro), reembolso = positivo(g.valorReembolso) || valor;
    const rota = [texto(g.origem), texto(g.destino)].filter(Boolean).join(' → ');
    const conta = (sufixo, nome, extra) => auto('frota', 'guinchos', { id: g.id + sufixo, data: g.data }, Object.assign({ descricao: [nome, rota, texto(g.veiculo)].filter(Boolean).join(' · '),
      empresa: g.quem === 'deconto' ? empresaDe(camPorId.get(g.caminhaoId)) : SEM_EMPRESA, categoria: 'Guincho', pessoa: texto((segPorId.get(g.seguradoraId) || {}).nome) || texto(g.cliente) }, extra));
    if (valor != null) conta(':receber', 'Guincho', { tipo: 'receber', valor, vencimento: maisDias(g.data, PRAZO_RECEBER_DIAS), situacao: g.pago === true ? 'paga' : 'aberta', pagoEm: g.pagoEm || g.data, valorPago: valor });
    if (g.quem === 'terceiro' && valorTer != null) conta(':terceiro', 'Guincho terceirizado', { tipo: 'pagar', valor: valorTer, pessoa: texto((terPorId.get(g.terceiroId) || {}).nome),
      situacao: g.terceiroPago === true ? 'paga' : 'aberta', pagoEm: g.terceiroPagoEm || g.data, valorPago: valorTer });
    if (g.reembolso === true && reembolso != null) conta(':reembolso', 'Reembolso do guincho', { tipo: 'receber', valor: reembolso, categoria: 'Guincho · reembolso',
      vencimento: maisDias(g.data, PRAZO_RECEBER_DIAS), situacao: dataOk(g.reembolsoEm) ? 'paga' : 'aberta', pagoEm: g.reembolsoEm, valorPago: reembolso });
  }

  // FRETES BERTOLINI do DECONTO: a Deconto paga o frete (dono). Como o abastecimento no posto: já pago na data do frete, com o
  // pedágio junto; "A prazo" vira conta aberta. O cancelado e o sem valor não viram conta; a compra que o frete leva fica com o
  // valor todo. Todos vão para a aba Fretes (fretes), com a empresa da conta; a compra de cada um entra no servidor.js (comprasFrete)
  const motPorId = new Map(lista(fr.motoristas).map(m => [m.id, m])), fretes = [];
  for (const r of lista(fr.fretes).filter(valido)) {
    const cam = camPorId.get(r.caminhaoId), valor = positivo(r.valor), ped = positivo(r.pedagio) || 0, nf = texto(r.nf);
    const f = { id: r.id, data: r.data, placa: placa(cam), motorista: texto((motPorId.get(r.motoristaId) || {}).nome), cidade: texto(r.cidade), nf, cte: texto(r.cte), valor: numero(r.valor),
      pedagio: numero(r.pedagio), situacao: ['viagem', 'entregue', 'cancelado'].includes(r.situacao) ? r.situacao : 'agendado', empresa: empresaDe(cam), compraChave: texto(r.compraChave) };
    fretes.push(f);
    if (f.situacao === 'cancelado' || valor == null) continue;
    auto('frota', 'fretes', r, paga(valor + ped, { descricao: ['Frete', f.cidade, nf ? 'NF ' + nf : '', ped ? 'pedágio ' + ped.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : ''].filter(Boolean).join(' · '),
      empresa: f.empresa, categoria: 'Fretes', pessoa: 'Bertolini', pagoEm: r.data }));
    f.empresa = contas[contas.length - 1].empresa; // a escolhida na conta (Escolher), para o caminhão sem empresa
  }

  // para os filtros: as do cadastro primeiro (a desativada só enquanto tiver alguma coisa), depois os nomes de fora dele e, por fim, "Sem empresa"
  const nomes = new Set([...contas.map(c => c.empresa), ...lista(fin.maquinas).map(empresaDe), ...[...cams, ...semis].map(empresaDe).filter(n => n !== SEM_EMPRESA)]);
  const doCadastro = cad.filter(e => e.ativa !== false || nomes.has(texto(e.nome))).map(e => texto(e.nome));
  const empresas = doCadastro.concat([...nomes].filter(n => n !== SEM_EMPRESA && !cadPorChave.has(chaveEmpresa(n))).sort((a, b) => a.localeCompare(b, 'pt-BR')));
  if (nomes.has(SEM_EMPRESA)) empresas.push(SEM_EMPRESA);
  contas.sort((a, b) => a.vencimento.localeCompare(b.vencimento) || a.id.localeCompare(b.id));
  return { hoje, contas, empresas, fretes };
}

/* ---------- Contrato mensal de locação (Controle de Operação, coleção contratos) ----------
   As mesmas contas da aba Contratos (munck.html) e dos Relatórios (relatorios.html). Um mês: dias do contrato
   no mês ÷ dias do mês dá a parte do mensal e das horas incluídas; as horas usadas são as do horímetro das
   operações do cliente com o caminhão; a hora que passa das incluídas soma a hora excedente. */
const ctrChave = s => texto(s).replace(/\s+/g, ' ').toLowerCase(); // o mesmo nome do cliente que o Portal usa (portal.js)
const ctrHoras = k => { const i = numero(k.horimetroInicial), f = numero(k.horimetroFinal); return i != null && f != null ? Math.max(0, f - i) : numero(k.horas) || 0; };
const ctrDias = (de, ate) => Math.round((Date.parse(ate) - Date.parse(de)) / 86400000) + 1;
function ctrValidos(op) {
  return lista(op.contratos).filter(c => temId(c) && ctrChave(c.cliente) && texto(c.caminhaoId) && dataOk(c.inicio) && (!c.fim || (dataOk(c.fim) && c.fim >= c.inicio)) && numero(c.valorMensal) != null && numero(c.valorMensal) >= 0);
}
// o contrato que cobre a operação: mesmo cliente (o da operação, ou o da obra nos registros antigos) e caminhão, data no período
function ctrAchar(op) {
  const contratos = ctrValidos(op), obras = new Map(lista(op.obras).map(o => [o.id, o]));
  return k => {
    const quem = ctrChave(texto(k.cliente) || texto((obras.get(k.obraId) || {}).nome));
    return (quem && contratos.find(c => c.caminhaoId === k.caminhaoId && ctrChave(c.cliente) === quem && k.data >= c.inicio && (!c.fim || k.data <= c.fim))) || null;
  };
}
// o fechamento de cada mês, do início até o mês de hoje (ou o do fim); ops = as operações do contrato
function ctrMeses(c, ops, hoje) {
  const out = [], ultimo = (c.fim && c.fim < hoje ? c.fim : hoje).slice(0, 7), dia = Math.min(31, Math.max(1, Math.round(numero(c.diaVencimento) || 10)));
  for (let mes = c.inicio.slice(0, 7); mes <= ultimo; mes = maisDias(fimDoMes(mes + '-01'), 1).slice(0, 7)) {
    const fim = fimDoMes(mes + '-01'), de = c.inicio > mes + '-01' ? c.inicio : mes + '-01', ate = c.fim && c.fim < fim ? c.fim : fim;
    const parte = ctrDias(de, ate) / Number(fim.slice(8)), prox = maisDias(fim, 1).slice(0, 7);
    const usadas = r2(ops.filter(k => k.data >= de && k.data <= ate).reduce((t, k) => t + ctrHoras(k), 0));
    const incluidas = r2((numero(c.horasIncluidas) || 0) * parte), excedente = r2(Math.max(0, usadas - incluidas)), mensal = r2(numero(c.valorMensal) * parte);
    out.push({ mes, de, ate, mensal, incluidas, usadas, excedente, valor: r2(mensal + excedente * (numero(c.valorHoraExcedente) || 0)), fechado: fim < hoje,
      vencimento: prox + '-' + String(Math.min(dia, Number(fimDoMes(prox + '-01').slice(8)))).padStart(2, '0') });
  }
  return out;
}

/* Fluxo de caixa do mês: a conta paga entra no dia em que foi paga, com o valor pago (realizado);
   a aberta, no vencimento, com o valor (previsto); a cancelada não entra. O saldo acumulado começa
   em 0 no mês e soma o realizado e o previsto. empresa '' = todas. */
function fluxoDoMes(contas, mes, empresa) {
  const porDia = new Map();
  for (const c of contas) {
    if (c.situacao === 'cancelada' || (empresa && c.empresa !== empresa)) continue;
    const pago = c.situacao === 'paga', data = pago ? c.pagoEm : c.vencimento;
    if (!data || data.slice(0, 7) !== mes) continue;
    if (!porDia.has(data)) porDia.set(data, { data, entradas: 0, saidas: 0, entradasPrev: 0, saidasPrev: 0 });
    porDia.get(data)[(c.tipo === 'receber' ? 'entradas' : 'saidas') + (pago ? '' : 'Prev')] += centavos(pago ? c.valorPago : c.valor);
  }
  const tot = { entradas: 0, saidas: 0, entradasPrev: 0, saidasPrev: 0 };
  let saldo = 0;
  const emReais = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? v / 100 : v]));
  const dias = [...porDia.values()].sort((a, b) => a.data.localeCompare(b.data)).map(d => {
    for (const k in tot) tot[k] += d[k];
    saldo += d.entradas + d.entradasPrev - d.saidas - d.saidasPrev;
    return emReais(Object.assign({}, d, { saldo }));
  });
  return { mes, empresa, dias, totais: emReais(Object.assign(tot, { saldo })) };
}

/* "A pagar: 2 vencidas, 1 hoje, 3 em 7 dias · A receber: 12 atrasadas" (só o que tem). Separados porque
   toda operação do Controle sem pagamento fica atrasada no dia seguinte: não podem esconder a conta a pagar. */
function avisoPainel(contas) {
  const parte = (tipo, rotulo, atraso) => {
    const [v, h, s] = ['vencida', 'hoje', 'semana'].map(p => contas.filter(c => c.tipo === tipo && c.prazo === p).length);
    const l = [v && `${v} ${atraso}${v === 1 ? '' : 's'}`, h && `${h} hoje`, s && `${s} em 7 dias`].filter(Boolean);
    return l.length ? `${rotulo}: ${l.join(', ')}` : '';
  };
  return [parte('pagar', 'A pagar', 'vencida'), parte('receber', 'A receber', 'atrasada')].filter(Boolean).join(' · ');
}

// gravações dos outros sistemas que mudam as contas (as do próprio Financeiro já chegam a quem ouve)
const MEXE_NO_FINANCEIRO = { frota: ['abastecimentos', 'manutencoes', 'sinistros', 'caminhoes', 'semirreboques'], operacao: ['km', 'manutencoes', 'caminhoes', 'obras'], estoque: ['movimentos', 'materiais', 'fornecedores'] };
MEXE_NO_FINANCEIRO.frota.push('dias'); // receita do DECONTO
MEXE_NO_FINANCEIRO.frota.push('guinchos', 'seguradoras', 'terceirizados'); // aba Guincho do DECONTO
MEXE_NO_FINANCEIRO.operacao.push('contratos'); // contrato mensal de locação
MEXE_NO_FINANCEIRO.frota.push('fretes', 'motoristas'); // FRETES BERTOLINI: as contas e a aba Fretes (o nome do motorista)
MEXE_NO_FINANCEIRO.rh = ['multas']; // as multas foram do DECONTO para o RH
function mexeNoFinanceiro(sisId, msg) {
  const cols = MEXE_NO_FINANCEIRO[sisId];
  return !!cols && !!msg && (msg.tipo === 'lote' ? lista(msg.ops) : [msg]).some(o => cols.includes(o.col));
}

/* "Receber" uma operação do Controle pelo Financeiro: grava pago (e a data) na própria operação,
   para não haver duas verdades. Desfazer tira a data. Devolve { obj } ou { status, erro }. */
function operacaoRecebida(reg, corpo, hoje) {
  const c = corpo || {};
  if (!reg) return { status: 404, erro: 'Operação não encontrada.' };
  if (positivo(reg.valor) == null) return { status: 400, erro: 'Essa operação não tem valor para receber.' };
  if (typeof c.pago !== 'boolean') return { status: 400, erro: 'Diga se a operação foi recebida.' };
  const obj = Object.assign({}, reg, { pago: c.pago });
  if (!c.pago) { delete obj.recebidoEm; return { obj }; }
  const data = c.data == null || c.data === '' ? hoje : c.data;
  if (!dataOk(data)) return { status: 400, erro: 'Confira a data do recebimento.' };
  obj.recebidoEm = data;
  return { obj };
}

/* "Receber" um dia do DECONTO pelo Financeiro: o mesmo da operação, mas o dia só tem "recebido em" */
function diaRecebido(reg, corpo, hoje) {
  if (!reg) return { status: 404, erro: 'Dia não encontrado.' };
  if (positivo(reg.valor) == null) return { status: 400, erro: 'Esse dia não tem valor para receber.' };
  const r = operacaoRecebida(reg, corpo, hoje);
  if (r.obj) delete r.obj.pago;
  return r;
}

module.exports = { calcularFinanceiro, fluxoDoMes, avisoPainel, mexeNoFinanceiro, operacaoRecebida, TIPOS_DESPESA };
module.exports.PRAZO_RECEBER_DIAS = PRAZO_RECEBER_DIAS; // o Portal do cliente mostra o mesmo vencimento (portal.js)
module.exports.maisDias = maisDias;
module.exports.diaRecebido = diaRecebido;
module.exports.EMPRESAS_INICIAIS = EMPRESAS_INICIAIS;
