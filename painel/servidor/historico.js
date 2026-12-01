'use strict';
/* Histórico de alterações: toda gravação nos dados dos sistemas, com quem fez, quando e o que mudou.
   O banco.js avisa depois que a gravação está no disco (antes e depois de cada registro); aqui a conta e o
   acréscimo no arquivo ficam para depois, aos poucos, e um erro só vai para o log: o histórico nunca atrasa
   nem derruba a gravação de ninguém.
   Guardado em data/historico/AAAA-MM.jsonl (mês de Xanxerê), um registro por linha, só acrescentando:
   { em, quem, origem, sistema, col, id, acao: 'criou'|'mudou'|'apagou', antes, depois }.
   No "mudou", antes e depois levam só os campos que mudaram; gravar igual não entra. Texto maior que 2 KB
   vai cortado. Arquivo com mais de 24 meses é apagado. */
const fs = require('fs');
const path = require('path');

const HIST_TEXTO_MAX = 2048;
const HIST_MESES = 24;
const HIST_POR_PAGINA = 100;
const HIST_PEDACO = 500; // registros por vez: um lote de 20 mil não trava o servidor
const HIST_FUSO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
const histDia = em => HIST_FUSO.format(new Date(em)); // AAAA-MM-DD em Xanxerê
const HIST_ARQ = /^(\d{4}-\d{2})\.jsonl$/;
const histDataOk = s => /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));

function histCortar(v) {
  if (typeof v === 'string') return v.length > HIST_TEXTO_MAX ? v.slice(0, HIST_TEXTO_MAX) + `… (cortado: ${Math.ceil(v.length / 1024)} KB)` : v;
  if (Array.isArray(v)) return v.map(histCortar);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, histCortar(x)]));
  return v;
}
// uma linha do arquivo, ou null quando nada mudou
function histLinha(sistema, x) {
  if (!x.antes && !x.depois) return null;
  let antes = x.antes, depois = x.depois;
  const acao = !antes ? 'criou' : !depois ? 'apagou' : 'mudou';
  if (acao === 'mudou') {
    const a = [], d = [];
    for (const k of new Set([...Object.keys(antes), ...Object.keys(depois)])) {
      if (JSON.stringify(antes[k]) === JSON.stringify(depois[k])) continue;
      if (Object.hasOwn(antes, k)) a.push([k, antes[k]]);
      if (Object.hasOwn(depois, k)) d.push([k, depois[k]]);
    }
    if (!a.length && !d.length) return null;
    antes = Object.fromEntries(a);
    depois = Object.fromEntries(d);
  }
  const autor = x.autor || {};
  return { em: x.em, quem: String(autor.quem || '?'), origem: String(autor.origem || ''), sistema, col: x.col, id: x.id, acao, antes: histCortar(antes), depois: histCortar(depois) };
}

function criarHistorico(pastaDados) {
  const pasta = path.join(pastaDados, 'historico');
  fs.mkdirSync(pasta, { recursive: true, mode: 0o700 });
  const fila = []; // [sistema, { autor, col, id, antes, depois, em }]
  let vez = null; // a escrita em andamento (uma por vez, para as linhas ficarem na ordem)

  function textoPorMes(itens) {
    const porMes = {};
    for (const [sistema, x] of itens) {
      try {
        const l = histLinha(sistema, x);
        if (l) (porMes[histDia(l.em).slice(0, 7)] ||= []).push(JSON.stringify(l) + '\n');
      } catch (e) { console.error('Histórico: não consegui montar o registro de ' + sistema + '/' + x.col + '/' + x.id + ':', e.message); }
    }
    return porMes;
  }
  async function escrever() {
    while (fila.length) {
      await new Promise(r => setImmediate(r));
      const porMes = textoPorMes(fila.splice(0, HIST_PEDACO));
      for (const m in porMes) {
        try { await fs.promises.appendFile(path.join(pasta, m + '.jsonl'), porMes[m].join(''), { mode: 0o600 }); } catch (e) { console.error('Não consegui gravar o histórico de alterações:', e.message); }
      }
    }
  }
  // o banco.js chama depois de gravar no disco; só põe na fila
  function registrar(sistema, itens) {
    for (const x of itens) fila.push([sistema, x]);
    if (!vez) vez = escrever().catch(e => console.error('Histórico de alterações:', e.message)).finally(() => { vez = null; });
  }
  const esperar = () => vez || Promise.resolve();
  // ao desligar o painel: o que está na fila vai de uma vez
  function gravarJa() {
    const porMes = textoPorMes(fila.splice(0));
    for (const m in porMes) { try { fs.appendFileSync(path.join(pasta, m + '.jsonl'), porMes[m].join(''), { mode: 0o600 }); } catch (e) { console.error('Não consegui gravar o histórico de alterações:', e.message); } }
  }
  function limpar() {
    const hoje = histDia(Date.now()), d = new Date(Date.UTC(+hoje.slice(0, 4), +hoje.slice(5, 7) - 1 - HIST_MESES, 1));
    const limite = d.toISOString().slice(0, 7); // fica o mês de hoje e os 24 de antes
    let nomes = [];
    try { nomes = fs.readdirSync(pasta); } catch (e) { return; }
    for (const n of nomes) {
      const m = HIST_ARQ.exec(n);
      if (m && m[1] < limite) { try { fs.unlinkSync(path.join(pasta, n)); } catch (e) { console.error('Não consegui apagar o histórico ' + n + ':', e.message); } }
    }
  }
  /* Filtros: sistema, col (iguais), quem e id (contém, sem diferença de maiúscula), de e ate (AAAA-MM-DD,
     padrão os últimos 30 dias) e pagina. Lê só os arquivos dos meses do período. Mais novo primeiro. */
  async function ler(f) {
    const hoje = histDia(Date.now());
    const ate = f.ate || hoje, de = f.de || histDia(Date.parse(ate + 'T12:00:00Z') - 30 * 86400000);
    if (!histDataOk(de) || !histDataOk(ate)) return { erro: 'Confira as datas do período.' };
    await esperar();
    const quem = String(f.quem || '').trim().toLowerCase(), id = String(f.id || '').trim().toLowerCase();
    let nomes = [];
    try { nomes = await fs.promises.readdir(pasta); } catch (e) { /* sem pasta: sem histórico */ }
    const achados = [];
    for (const n of nomes) {
      const m = HIST_ARQ.exec(n);
      if (!m || m[1] < de.slice(0, 7) || m[1] > ate.slice(0, 7)) continue;
      let txt = '';
      try { txt = await fs.promises.readFile(path.join(pasta, n), 'utf8'); } catch (e) { console.error('Não consegui ler o histórico ' + n + ':', e.message); continue; }
      for (const linha of txt.split('\n')) {
        if (!linha) continue;
        let x;
        try { x = JSON.parse(linha); } catch (e) { continue; } // linha cortada (o painel caiu no meio): pula
        if (!x || typeof x.em !== 'string' || (f.sistema && x.sistema !== f.sistema) || (f.col && x.col !== f.col)) continue;
        if (quem && !String(x.quem).toLowerCase().includes(quem)) continue;
        if (id && !String(x.id).toLowerCase().includes(id)) continue;
        const dia = histDia(x.em);
        if (dia >= de && dia <= ate) achados.push(x);
      }
    }
    achados.sort((a, b) => (a.em < b.em ? 1 : a.em > b.em ? -1 : 0));
    const paginas = Math.max(1, Math.ceil(achados.length / HIST_POR_PAGINA));
    const pagina = Math.min(paginas, Math.max(1, Math.floor(Number(f.pagina)) || 1));
    return { de, ate, total: achados.length, pagina, paginas, registros: achados.slice((pagina - 1) * HIST_POR_PAGINA, pagina * HIST_POR_PAGINA) };
  }
  limpar();
  setInterval(limpar, 86400000).unref();
  return { registrar, esperar, gravarJa, ler };
}

module.exports = { criarHistorico, histLinha, histCortar };
