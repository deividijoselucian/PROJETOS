'use strict';
/* Backup de cada sistema: um .json no formato do "Salvar cópia de tudo" das páginas
   ({ app, versao, salvoEm, dados, arquivos } com os arquivos em base64), que carrega de volta pelo
   "Carregar uma cópia". Senha nunca vai junto, nem o hash: o backup não pode levar senhas para fora.
   Backup geral (só admin): um .zip com o backup de cada sistema e um LEIA-ME.txt.
   A resposta sai aos poucos: os dados de uma vez (já estão na memória) e depois um arquivo por vez;
   o PM2 reinicia o painel se ele passar de 200 MB, então nada é montado inteiro na memória. */
const fs = require('fs');
const zlib = require('zlib');
const { pipeline, Readable } = require('stream');
const deflateRaw = require('util').promisify(zlib.deflateRaw);

// é o nome que o "Carregar uma cópia" de cada página confere; sistema novo usa o próprio id
const APP = { frota: 'sistema-carlise', operacao: 'controle-operacao' };
const FATIA = 3 * 256 * 1024;
const DE_SENHA = k => /senha|hash|token/i.test(k) || /^sal$|Sal$/.test(k);
const FUSO = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
const agora = () => Object.fromEntries(FUSO.formatToParts(new Date()).map(x => [x.type, x.value])); // textos: { year: '2026', month: '11', … }
const hoje = (p = agora()) => `${p.year}-${p.month}-${p.day}`;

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
    yield (conta.arquivos++ ? ',' : '') + JSON.stringify(id) + ':' + JSON.stringify({ tipo: a.tipo, nome: a.nome }).slice(0, -1) + ',"dados":"';
    // base64 em fatias (múltiplo de 3 bytes, para as fatias emendarem): o arquivo não vira uma cópia inteira em texto
    for (let i = 0; i < buf.length; i += FATIA) yield buf.subarray(i, i + FATIA).toString('base64');
    yield '"}';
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

/* ---------- zip ---------- */
const TABELA_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(buf, crc = 0) { // o Node 18 não tem zlib.crc32
  let c = ~crc;
  for (let i = 0; i < buf.length; i++) c = TABELA_CRC[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
  return ~c >>> 0;
}
const LIMITE_ZIP = 0xFFFFFFFF;
const FIM_DEFLATE = Buffer.from([0x03, 0x00]); // bloco final vazio
/* Zip com uma entrada por { nome, pedacos }, sem saber o tamanho antes: cada pedaço vira blocos deflate
   (deflateRaw terminado em Z_SYNC_FLUSH, que juntos formam um deflate só), e o CRC32 e os tamanhos
   vão depois dos dados (bit 3) e no diretório central.
   shortcut: sem zip64, um backup geral de mais de 4 GB é cortado com erro; se chegar perto disso, passar para zip64. */
async function* zip(entradas) {
  const p = agora();
  const hora = (+p.hour << 11) | (+p.minute << 5) | (+p.second >> 1), data = ((+p.year - 1980) << 9) | (+p.month << 5) | +p.day;
  const dir = [];
  let pos = 0;
  for (const e of entradas) {
    const nome = Buffer.from(e.nome), local = Buffer.alloc(30), ini = pos;
    local.writeUInt32LE(0x04034B50, 0);
    local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0808, 6); local.writeUInt16LE(8, 8); // versão 2.0; bit 3 e nome em UTF-8; deflate
    local.writeUInt16LE(hora, 10); local.writeUInt16LE(data, 12); local.writeUInt16LE(nome.length, 26);
    yield Buffer.concat([local, nome]);
    let crc = 0, tam = 0, tamC = FIM_DEFLATE.length;
    for await (const pedaco of e.pedacos) {
      const b = Buffer.from(pedaco);
      crc = crc32(b, crc);
      tam += b.length;
      const c = await deflateRaw(b, { finishFlush: zlib.constants.Z_SYNC_FLUSH }); // fora da linha principal: os outros pedidos seguem
      tamC += c.length;
      yield c;
    }
    yield FIM_DEFLATE;
    pos += 30 + nome.length + tamC + 16;
    if (tam > LIMITE_ZIP || pos > LIMITE_ZIP) throw new Error('o backup geral passou de 4 GB');
    const desc = Buffer.alloc(16);
    desc.writeUInt32LE(0x08074B50, 0); desc.writeUInt32LE(crc, 4); desc.writeUInt32LE(tamC, 8); desc.writeUInt32LE(tam, 12);
    yield desc;
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014B50, 0);
    c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0808, 8); c.writeUInt16LE(8, 10);
    c.writeUInt16LE(hora, 12); c.writeUInt16LE(data, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(tamC, 20); c.writeUInt32LE(tam, 24);
    c.writeUInt16LE(nome.length, 28); c.writeUInt32LE(ini, 42);
    dir.push(c, nome);
  }
  const central = Buffer.concat(dir), fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054B50, 0);
  fim.writeUInt16LE(dir.length / 2, 8); fim.writeUInt16LE(dir.length / 2, 10); fim.writeUInt32LE(central.length, 12); fim.writeUInt32LE(pos, 16);
  yield Buffer.concat([central, fim]);
}

const plural = (n, um, varios) => `${n} ${n === 1 ? um : varios}`;
// CRLF e BOM: abre certo no Bloco de Notas
function leiaMe(fontes, contas) {
  const p = agora();
  return '﻿' + [
    'Backup geral do Painel Deconto',
    `Feito em ${p.day}/${p.month}/${p.year} às ${p.hour}:${p.minute} (horário de Brasília).`,
    '',
    'Um arquivo por sistema, no mesmo formato do "Baixar backup" de cada um, com os arquivos (PDFs e fotos) dentro.',
    'Para voltar os dados de um sistema: abra o sistema e use "Carregar uma cópia", onde houver.',
    'Senhas não vão no backup.',
    '',
    ...fontes.map((f, i) => `${f.sis.id}.json: ${f.sis.nome}, ${plural(contas[i].registros, 'registro', 'registros')} e ${plural(contas[i].arquivos, 'arquivo', 'arquivos')}`),
    '',
  ].join('\r\n');
}
// o LEIA-ME sai por último: só então se sabe quantos registros e arquivos foram em cada sistema
function* entradasGeral(fontes) {
  const contas = fontes.map(() => ({}));
  for (let i = 0; i < fontes.length; i++) yield { nome: fontes[i].sis.id + '.json', pedacos: partes(fontes[i], contas[i]) };
  yield { nome: 'LEIA-ME.txt', pedacos: [leiaMe(fontes, contas)] };
}
function mandarGeral(res, cabecalhos, fontes) {
  res.writeHead(200, Object.assign({ 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="backup-geral-painel-deconto-${hoje()}.zip"`, 'Cache-Control': 'no-store' }, cabecalhos));
  enviar(res, zip(entradasGeral(fontes)));
}

module.exports = { mandar, mandarGeral };
