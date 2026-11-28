'use strict';
/* Testes do backup (cada sistema e o geral). Rodar: node --test painel/testes/backup-servidor.test.js
   Sobe o servidor num processo filho, com uma pasta de dados já preenchida: dois usuários (admin e
   joao, que não é admin), um PDF do DECONTO, uma foto do ponto do RH e campos de senha que não podem sair. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
  links: mapa([{ id: 'f-1', token: 'SEGREDO-8', criadoEm: '2026-11-01T10:00:00.000Z' }]),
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
  assert.deepStrictEqual(Object.keys(c.dados), SISTEMAS.find(s => s.id === 'frota').cols, 'todas as coleções');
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
  assert.deepStrictEqual(c.dados.links, [{ id: 'f-1', criadoEm: '2026-11-01T10:00:00.000Z' }]);
  assert.strictEqual(c.dados.pontos[0].foto.id, ARQ_FOTO);
  assert.ok(Buffer.from(c.arquivos[ARQ_FOTO].dados, 'base64').equals(FOTO), 'os bytes da foto são os do disco');
  semSenhas((await baixar('frota')).txt, 'backup do DECONTO');
  semSenhas((await baixar('operacao')).txt, 'backup do Controle');
});

test('quem não é admin também baixa o backup do sistema', async () => {
  const c = JSON.parse((await baixar('frota', 'joao')).txt);
  assert.strictEqual(c.app, 'sistema-carlise');
});
