'use strict';
/* Testes do servidor dos Relatórios por empresa: só o admin vê o cartão e abre a página.
   Rodar: node --test painel/testes/relatorios-servidor.test.js
   Sobe o servidor num processo filho, com dois usuários (admin e joao, que não é admin). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const PORTA = Number(process.env.PORTA_TESTE_SRV) || 3395;
const BASE = `http://127.0.0.1:${PORTA}`;
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-relatorios-'));
const DADOS = path.join(tmp, 'data');
const PUBLICO = path.join(tmp, 'publico');
let proc = null;

const usuario = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', true), usuario('joao', 'senhaJoao1', false)]));
for (const [arq, nome] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle'], ['relatorios.html', 'Relatórios']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${nome}</title>\n<p>pagina ${arq}</p>`);

function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
  });
}
const cookies = {};
async function entrar(u, senha) {
  const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: u, senha }) });
  assert.strictEqual(r.status, 200, 'entrou como ' + u);
  cookies[u] = r.headers.get('set-cookie').split(';')[0];
}
const pedir = (rota, u) => fetch(BASE + rota, { redirect: 'manual', headers: { cookie: cookies[u] } });

before(async () => { await subir(); await entrar('admin', 'senhaAdmin1'); await entrar('joao', 'senhaJoao1'); });
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('só o admin vê o cartão Relatórios', async () => {
  const doAdmin = await (await pedir('/', 'admin')).text();
  assert.match(doAdmin, /<a class="cartao" href="\/relatorios\/"[^>]*>[\s\S]*?<h2>Relatórios<\/h2>/);
  assert.ok(doAdmin.indexOf('href="/relatorios/"') > doAdmin.indexOf('href="/estoque/"'), 'depois do Estoque');
  const doJoao = await (await pedir('/', 'joao')).text();
  assert.ok(doJoao.includes('href="/frota/"'), 'joao vê os outros sistemas');
  assert.ok(!doJoao.includes('/relatorios/') && !doJoao.includes('Relatórios'), 'joao não vê o cartão');
});

test('só o admin abre a página; quem não é admin volta para o Painel e a API dá 403', async () => {
  const semBarra = await pedir('/relatorios', 'admin');
  assert.strictEqual(semBarra.status, 301);
  assert.strictEqual(semBarra.headers.get('location'), '/relatorios/');
  const pag = await pedir('/relatorios/', 'admin');
  assert.strictEqual(pag.status, 200);
  const html = await pag.text();
  assert.match(html, /window\.PAINEL = \{[^<]*"sistema":"relatorios"/);
  assert.match(html, /<title>Relatórios<\/title>/);

  const doJoao = await pedir('/relatorios/', 'joao');
  assert.strictEqual(doJoao.status, 302);
  assert.strictEqual(doJoao.headers.get('location'), '/');
  assert.strictEqual((await pedir('/relatorios', 'joao')).status, 302, 'sem a barra também');
  assert.strictEqual((await pedir('/relatorios/api/dados', 'joao')).status, 403);
  assert.strictEqual((await pedir('/relatorios/api/backup', 'joao')).status, 403);
  assert.strictEqual((await pedir('/frota/api/dados', 'joao')).status, 200, 'joao continua lendo o DECONTO');
  assert.strictEqual((await fetch(BASE + '/relatorios/', { redirect: 'manual' })).status, 302, 'sem login vai para /entrar');
});
