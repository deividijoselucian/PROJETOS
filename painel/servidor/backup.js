'use strict';
/* Backup de cada sistema: um .json no formato do "Salvar cópia de tudo" das páginas
   ({ app, versao, salvoEm, dados, arquivos } com os arquivos em base64), que carrega de volta pelo
   "Carregar uma cópia". Senha nunca vai junto, nem o hash: o backup não pode levar senhas para fora.
   A resposta sai aos poucos: os dados de uma vez (já estão na memória) e depois um arquivo por vez. */
const fs = require('fs');
const { pipeline, Readable } = require('stream');

// é o nome que o "Carregar uma cópia" de cada página confere; sistema novo usa o próprio id
const APP = { frota: 'sistema-carlise', operacao: 'controle-operacao' };
const DE_SENHA = k => /senha|hash|token/i.test(k) || /^sal$|Sal$/.test(k);
const FUSO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' });
function hoje() {
  const p = Object.fromEntries(FUSO.formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

// cópia sem as chaves de senha, em qualquer nível; anota os arquivos (objetos com id "arq-…") que os registros usam
function semSenhas(v, ids) {
  if (Array.isArray(v)) return v.map(x => semSenhas(x, ids));
  if (!v || typeof v !== 'object') return v;
  if (typeof v.id === 'string' && v.id.startsWith('arq-')) ids.add(v.id);
  return Object.fromEntries(Object.entries(v).filter(([k]) => !DE_SENHA(k)).map(([k, x]) => [k, semSenhas(x, ids)]));
}

// O backup de um sistema em pedaços de texto. conta recebe quantos registros e arquivos foram.
async function* partes({ sis, banco, arquivos }, conta = {}) {
  const ids = new Set();
  const dados = semSenhas(banco.todos(), ids);
  conta.registros = Object.values(dados).reduce((n, l) => n + l.length, 0);
  conta.arquivos = 0;
  yield `{"app":${JSON.stringify(APP[sis.id] || sis.id)},"versao":1,"salvoEm":"${new Date().toISOString()}","dados":${JSON.stringify(dados)},"arquivos":{`;
  for (const id of ids) {
    const a = arquivos && arquivos.abrir(id);
    if (!a) continue;
    let buf;
    try { buf = await fs.promises.readFile(a.caminho); } catch (e) { continue; } // sumiu nesse meio tempo: segue sem ele
    yield (conta.arquivos++ ? ',' : '') + JSON.stringify(id) + ':' + JSON.stringify({ tipo: a.tipo, nome: a.nome, dados: buf.toString('base64') });
  }
  yield '}}';
}

// Erro no meio do envio corta a conexão: o navegador mostra a falha em vez de um arquivo pela metade.
function enviar(res, pedacos) {
  pipeline(Readable.from(pedacos), res, e => { if (e && e.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error('Backup interrompido:', e.message); });
}

function mandar(res, cabecalhos, fonte) {
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': `attachment; filename="backup-${fonte.sis.id}-${hoje()}.json"`, 'Cache-Control': 'no-store' }, cabecalhos));
  enviar(res, partes(fonte));
}

module.exports = { mandar };
