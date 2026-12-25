'use strict';
/* Testes do backup (cada sistema e o geral). Rodar: node --test painel/testes/backup-servidor.test.js
   Sobe o servidor num processo filho, com uma pasta de dados já preenchida: dois usuários (admin e
   joao, que não é admin), um PDF do DECONTO, uma foto do ponto do RH e campos de senha que não podem sair. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn, spawnSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const SISTEMAS = require('../servidor/sistemas');

const PORTA = Number(process.env.PORTA_TESTE_SRV) || 3397;
const BASE = `http://127.0.0.1:${PORTA}`;
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-backup-'));
const DADOS = path.join(tmp, 'data');
const PUBLICO = path.join(tmp, 'publico');
const CARGA = path.join(tmp, 'carga');
let proc = null;

const usuario = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };
const USUARIOS = [usuario('admin', 'senhaAdmin1', true), usuario('joao', 'senhaJoao1', false)];
const arqId = () => 'arq-' + crypto.randomBytes(16).toString('hex');
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.from(Array.from({ length: 256 }, (_, i) => i)), Buffer.from('\n%%EOF\n')]);
const FOTO = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), crypto.randomBytes(2000)]);
const ARQ_PDF = arqId(), ARQ_FOTO = arqId(), ARQ_SUMIU = arqId();
const mapa = lista => Object.fromEntries(lista.map(x => [x.id, x]));
function guardarArquivo(sis, id, buf, nome, tipo) {
  const pasta = path.join(DADOS, 'arquivos', sis);
  fs.mkdirSync(pasta, { recursive: true });
  fs.writeFileSync(path.join(pasta, id), buf);
  fs.writeFileSync(path.join(pasta, id + '.json'), JSON.stringify({ nome, tipo }));
}

fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(CARGA, { recursive: true });
for (const s of SISTEMAS.filter(x => x.pronto)) fs.writeFileSync(path.join(PUBLICO, s.pagina), `<title>${s.nome}</title>\n<p>pagina</p>`);
fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify(USUARIOS));
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: mapa([{ id: 'cam-1', placa: 'BKP1A00' }]),
  documentos: mapa([
    { id: 'doc-1', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'CRLV (licenciamento)', arquivo: { id: ARQ_PDF, nome: 'CRLV-BKP1A00.pdf', tipo: 'application/pdf', tamanho: PDF.length, onde: 'servidor' } },
    { id: 'doc-2', veiculoTipo: 'caminhao', veiculoId: 'cam-1', tipo: 'Tacógrafo', arquivo: { id: ARQ_SUMIU, nome: 'sumiu.pdf', tipo: 'application/pdf', tamanho: 10, onde: 'servidor' } },
  ]),
}));
guardarArquivo('frota', ARQ_PDF, PDF, 'CRLV-BKP1A00.pdf', 'application/pdf');
fs.writeFileSync(path.join(DADOS, 'operacao.json'), JSON.stringify({ caminhoes: mapa([{ id: 'cam-op-1', placa: 'MUN1C00' }]) }));
fs.writeFileSync(path.join(DADOS, 'rh.json'), JSON.stringify({
  funcionarios: mapa([{ id: 'f-1', nome: 'Ana', cpf: '00000000191', salario: 3200, senhaHash: 'SEGREDO-1', senhaSal: 'SEGREDO-2', hash: 'SEGREDO-3', sal: 'SEGREDO-4', senha: 'SEGREDO-5', acesso: { senhaInicial: 'SEGREDO-6', tokens: ['SEGREDO-7'] } }]),
  pontos: mapa([{ id: 'pt-1', funcionarioId: 'f-1', tipo: 'entrada', data: '2026-11-27', hora: '07:30', foto: { id: ARQ_FOTO, nome: 'ponto.jpg', tipo: 'image/jpeg', tamanho: FOTO.length, onde: 'servidor' }, origem: 'celular' }]),
}));
guardarArquivo('rh', ARQ_FOTO, FOTO, 'ponto.jpg', 'image/jpeg');
const SEGREDOS = ['SEGREDO-1', 'SEGREDO-2', 'SEGREDO-3', 'SEGREDO-4', 'SEGREDO-5', 'SEGREDO-6', 'SEGREDO-7', 'SEGREDO-8', ...USUARIOS.flatMap(u => [u.hash, u.sal])];

function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: CARGA }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
  });
}
function descer() { return new Promise(ok => { if (!proc) return ok(); proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); }); }
const cookies = {};
async function entrar(u, senha) {
  const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: u, senha }) });
  assert.strictEqual(r.status, 200, 'entrou como ' + u);
  cookies[u] = r.headers.get('set-cookie').split(';')[0];
}
const pedir = (rota, u = 'admin') => fetch(BASE + rota, { headers: u ? { cookie: cookies[u] } : {} });
const hoje = () => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(x => [x.type, x.value])); return `${p.year}-${p.month}-${p.day}`; };
async function baixar(sis, u = 'admin') {
  const r = await pedir(`/${sis}/api/backup`, u);
  assert.strictEqual(r.status, 200);
  return { r, txt: await r.text() };
}
// toda chave, em qualquer nível, que guarda senha ou parte dela
function chavesDeSenha(v, achadas = []) {
  if (v && typeof v === 'object') for (const k of Object.keys(v)) { if (/senha|hash|token/i.test(k) || /^sal$|Sal$/.test(k)) achadas.push(k); chavesDeSenha(v[k], achadas); }
  return achadas;
}
function semSenhas(txt, onde) {
  assert.deepStrictEqual(chavesDeSenha(JSON.parse(txt)), [], 'nenhuma chave de senha em ' + onde);
  for (const s of SEGREDOS) assert.ok(!txt.includes(s), `${onde} não tem o segredo ${s.slice(0, 12)}`);
}

before(async () => { await subir(); await entrar('admin', 'senhaAdmin1'); await entrar('joao', 'senhaJoao1'); });
after(async () => { await descer(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('sem login, o backup de um sistema dá 401', async () => {
  for (const s of ['frota', 'operacao', 'rh']) assert.strictEqual((await pedir(`/${s}/api/backup`, null)).status, 401, s);
});

test('backup do DECONTO: formato, nome do arquivo e o PDF com os mesmos bytes', async () => {
  const { r, txt } = await baixar('frota');
  assert.match(r.headers.get('content-type'), /^application\/json/);
  assert.strictEqual(r.headers.get('content-disposition'), `attachment; filename="backup-frota-${hoje()}.json"`);
  assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
  const c = JSON.parse(txt);
  assert.strictEqual(c.app, 'sistema-carlise');
  assert.strictEqual(c.versao, 1);
  assert.ok(Math.abs(Date.parse(c.salvoEm) - Date.now()) < 60000, 'salvoEm é agora');
  const fr = SISTEMAS.find(s => s.id === 'frota');
  assert.deepStrictEqual(Object.keys(c.dados), [...fr.cols, ...(fr.antigas || [])], 'todas as coleções, com as antigas (o que ficou gravado não se perde)');
  assert.deepStrictEqual(c.dados.caminhoes, [{ id: 'cam-1', placa: 'BKP1A00' }]);
  assert.deepStrictEqual(c.dados.documentos.map(d => d.id), ['doc-1', 'doc-2']);
  const e = c.arquivos[ARQ_PDF];
  assert.strictEqual(e.nome, 'CRLV-BKP1A00.pdf');
  assert.strictEqual(e.tipo, 'application/pdf');
  assert.ok(Buffer.from(e.dados, 'base64').equals(PDF), 'os bytes do PDF são os do disco');
});

test('arquivo que sumiu do disco fica de fora e o backup sai assim mesmo', async () => {
  const c = JSON.parse((await baixar('frota')).txt);
  assert.deepStrictEqual(Object.keys(c.arquivos), [ARQ_PDF]);
  assert.ok(c.dados.documentos.some(d => d.id === 'doc-2'), 'o documento continua');
});

test('backup do Controle: app controle-operacao e arquivos vazio', async () => {
  const { r, txt } = await baixar('operacao');
  assert.strictEqual(r.headers.get('content-disposition'), `attachment; filename="backup-operacao-${hoje()}.json"`);
  const c = JSON.parse(txt);
  assert.strictEqual(c.app, 'controle-operacao');
  assert.deepStrictEqual(c.dados.caminhoes, [{ id: 'cam-op-1', placa: 'MUN1C00' }]);
  assert.deepStrictEqual(c.arquivos, {});
});

test('backup do RH: a foto do ponto vai junto, nenhuma senha nem hash, e o resto fica', async () => {
  const { r, txt } = await baixar('rh');
  assert.strictEqual(r.headers.get('content-disposition'), `attachment; filename="backup-rh-${hoje()}.json"`);
  semSenhas(txt, 'backup do RH');
  const c = JSON.parse(txt);
  assert.strictEqual(c.app, 'rh');
  assert.deepStrictEqual(c.dados.funcionarios, [{ id: 'f-1', nome: 'Ana', cpf: '00000000191', salario: 3200, acesso: {} }]);
  assert.strictEqual(c.dados.links, undefined, 'o link pessoal saiu (app do ponto)');
  assert.strictEqual(c.dados.pontos[0].foto.id, ARQ_FOTO);
  assert.ok(Buffer.from(c.arquivos[ARQ_FOTO].dados, 'base64').equals(FOTO), 'os bytes da foto são os do disco');
  semSenhas((await baixar('frota')).txt, 'backup do DECONTO');
  semSenhas((await baixar('operacao')).txt, 'backup do Controle');
});

test('quem não é admin também baixa o backup do sistema', async () => {
  const c = JSON.parse((await baixar('frota', 'joao')).txt);
  assert.strictEqual(c.app, 'sistema-carlise');
});

// ---------- backup geral (zip) ----------
// CRC32 bit a bit, à parte do servidor (que usa tabela)
const crc32 = b => { let c = ~0; for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
// Leitor de zip só para o teste: acha o fim do diretório central, percorre as entradas, abre cada uma e confere o CRC32.
function lerZip(buf) {
  const fim = buf.lastIndexOf(Buffer.from([0x50, 0x4B, 0x05, 0x06]));
  assert.ok(fim >= 0, 'tem o fim do diretório central');
  const n = buf.readUInt16LE(fim + 10), tamDir = buf.readUInt32LE(fim + 12);
  let p = buf.readUInt32LE(fim + 16);
  assert.strictEqual(p + tamDir, fim, 'o diretório central acaba onde começa o fim');
  const out = {};
  for (let i = 0; i < n; i++) {
    assert.strictEqual(buf.readUInt32LE(p), 0x02014B50, 'entrada do diretório central');
    const metodo = buf.readUInt16LE(p + 10), crc = buf.readUInt32LE(p + 16), tamC = buf.readUInt32LE(p + 20), tam = buf.readUInt32LE(p + 24);
    const lNome = buf.readUInt16LE(p + 28), lExtra = buf.readUInt16LE(p + 30), lComent = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + lNome);
    assert.strictEqual(buf.readUInt32LE(local), 0x04034B50, 'cabeçalho local de ' + nome);
    const lNomeLocal = buf.readUInt16LE(local + 26), ini = local + 30 + lNomeLocal + buf.readUInt16LE(local + 28);
    assert.strictEqual(buf.toString('utf8', local + 30, local + 30 + lNomeLocal), nome, 'mesmo nome no cabeçalho local');
    const bruto = buf.subarray(ini, ini + tamC);
    const dados = metodo === 8 ? zlib.inflateRawSync(bruto) : bruto;
    assert.strictEqual(dados.length, tam, 'tamanho de ' + nome);
    assert.strictEqual(crc32(dados), crc, 'CRC32 de ' + nome);
    out[nome] = dados;
    p += 46 + lNome + lExtra + lComent;
  }
  return out;
}

// ---------- direto no backup.js, com uma resposta falsa ----------
const backup = require('../servidor/backup');
const { PassThrough } = require('node:stream');
const GRANDE = crypto.randomBytes(12 * 1024 * 1024);
const ARQ_GRANDE = path.join(tmp, 'grande.pdf');
fs.writeFileSync(ARQ_GRANDE, GRANDE);
const fonteGrande = (id, n) => ({
  sis: { id, nome: id },
  banco: { todos: () => ({ documentos: Array.from({ length: n }, (_, i) => ({ id: 'd' + i, arquivo: { id: 'arq-' + i } })) }) },
  arquivos: { abrir: x => ({ caminho: ARQ_GRANDE, tipo: 'application/pdf', nome: x + '.pdf' }) },
});
// junta o que sai na resposta; maior = o maior pedaço escrito de uma vez
function respostaFalsa() {
  const res = new PassThrough(), partes = [];
  res.writeHead = () => {};
  const fim = new Promise(ok => { res.on('data', c => partes.push(c)); res.on('end', () => ok({ corpo: Buffer.concat(partes), maior: Math.max(...partes.map(c => c.length)) })); });
  return { res, fim };
}

test('um arquivo grande sai em pedaços pequenos, sem a cópia dele inteiro em base64 na memória', async () => {
  const { res, fim } = respostaFalsa();
  backup.mandar(res, {}, fonteGrande('frota', 1));
  const { corpo, maior } = await fim;
  assert.ok(maior < 2 * 1024 * 1024, 'maior pedaço: ' + maior);
  assert.ok(Buffer.from(JSON.parse(corpo).arquivos['arq-0'].dados, 'base64').equals(GRANDE), 'o arquivo inteiro, com os mesmos bytes');
});

test('o backup geral não trava o servidor enquanto compacta', async () => {
  const { res, fim } = respostaFalsa();
  let antes = Date.now(), pior = 0;
  const relogio = setInterval(() => { const t = Date.now(); pior = Math.max(pior, t - antes); antes = t; }, 5);
  backup.mandarGeral(res, {}, [fonteGrande('frota', 3)]);
  const { corpo } = await fim;
  clearInterval(relogio);
  assert.ok(pior < 250, `o servidor ficou ${pior} ms sem responder`);
  assert.ok(Buffer.from(JSON.parse(lerZip(corpo)['frota.json']).arquivos['arq-2'].dados, 'base64').equals(GRANDE), 'o arquivo dentro do zip');
});

test('backup geral: sem login dá 401 e quem não é admin recebe 403', async () => {
  assert.strictEqual((await pedir('/api/backup-geral', null)).status, 401);
  assert.strictEqual((await pedir('/api/backup-geral', 'joao')).status, 403);
});

test('backup geral: zip que abre, com um .json por sistema e o LEIA-ME.txt', async t => {
  const r = await pedir('/api/backup-geral');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('content-type'), 'application/zip');
  assert.strictEqual(r.headers.get('content-disposition'), `attachment; filename="backup-geral-painel-deconto-${hoje()}.zip"`);
  const buf = Buffer.from(await r.arrayBuffer());
  const z = lerZip(buf);
  const prontos = require('../servidor/sistemas.js').filter(x => x.pronto).map(x => x.id + '.json');
  assert.deepStrictEqual(Object.keys(z).sort(), ['LEIA-ME.txt', ...prontos].sort(), 'um .json por sistema pronto');
  for (const s of ['frota', 'operacao', 'rh']) {
    const doZip = JSON.parse(z[s + '.json'].toString('utf8')), sozinho = JSON.parse((await baixar(s)).txt);
    delete doZip.salvoEm; delete sozinho.salvoEm;
    assert.deepStrictEqual(doZip, sozinho, s + '.json é o backup do sistema');
    semSenhas(z[s + '.json'].toString('utf8'), s + '.json do backup geral');
  }
  assert.ok(Buffer.from(JSON.parse(z['frota.json']).arquivos[ARQ_PDF].dados, 'base64').equals(PDF), 'o PDF dentro do zip');
  const leia = z['LEIA-ME.txt'].toString('utf8');
  const [a, m, d] = hoje().split('-');
  assert.ok(leia.includes(`${d}/${m}/${a}`), 'LEIA-ME com a data');
  assert.ok(leia.includes(`frota.json: ${SISTEMAS.find(s => s.id === 'frota').nome}, 3 registros e 1 arquivo`), leia);
  assert.ok(leia.includes('operacao.json: Controle de Operação, 1 registro e 0 arquivos'), leia);
  assert.ok(leia.includes('rh.json: RH, 2 registros e 1 arquivo'), leia);
  for (const s of SEGREDOS) assert.ok(!buf.includes(s) && !leia.includes(s), 'o zip não tem ' + s.slice(0, 12));
  // um leitor de zip de verdade, se a máquina tiver
  const arq = path.join(tmp, 'geral.zip');
  fs.writeFileSync(arq, buf);
  const u = spawnSync('unzip', ['-t', arq], { encoding: 'utf8' });
  if (u.error) t.diagnostic('sem unzip nesta máquina');
  else assert.strictEqual(u.status, 0, 'unzip -t: ' + u.stdout + u.stderr);
});
