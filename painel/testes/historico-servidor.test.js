'use strict';
/* Testes do Histórico de alterações no servidor. Rodar: node --test painel/testes/historico-servidor.test.js
   Sobe o servidor num processo filho, com dois usuários (admin e joao, que não é admin), um funcionário já logado
   no app do ponto e um boletim enviado para o Portal do cliente. Nomes inventados. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// o node --test pode rodar este arquivo junto do servidor.test.js: 40 portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 40;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-historico-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico'), PASTA_HIST = path.join(DADOS, 'historico');
// o mês de hoje (e os de antes) no fuso de Xanxerê, como o servidor grava
const MES = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7);
const mes = n => { const d = new Date(Date.UTC(+MES.slice(0, 4), +MES.slice(5, 7) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const ultimoDia = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).toISOString().slice(0, 10);
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const TOK = 'H'.repeat(43);
{
  const usuario = (u, senha, admin) => { const sal = crypto.randomBytes(16).toString('hex'); return { usuario: u, nome: u, admin, sal, hash: crypto.scryptSync(senha, sal, 32).toString('hex') }; };
  fs.mkdirSync(PASTA_HIST, { recursive: true });
  fs.mkdirSync(PUBLICO, { recursive: true });
  fs.writeFileSync(path.join(DADOS, 'usuarios.json'), JSON.stringify([usuario('admin', 'senhaAdmin1', true), usuario('joao', 'senhaJoao1', false)]));
  for (const [arq, nome] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle'], ['rh.html', 'RH'], ['historico.html', 'Histórico de alterações']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${nome}</title>\n<p>pagina ${arq}</p>`);
  fs.writeFileSync(path.join(DADOS, 'rh.json'), JSON.stringify({
    funcionarios: { 'f-h': { id: 'f-h', nome: 'Funcionario Historico', cpf: '00000000191', situacao: 'ativo' } },
    entregas: { 'en-h1': { id: 'en-h1', funcionarioId: 'f-h', epiId: 'ep-luva', epi: 'Luva de vaqueta', ca: '12345', quantidade: 1, data: '2026-11-20', motivo: 'primeira' } },
  }));
  fs.writeFileSync(path.join(DADOS, 'ponto-senhas.json'), JSON.stringify({ 'f-h': { hash: '00', sal: '00', trocar: false } }));
  fs.writeFileSync(path.join(DADOS, 'ponto-sessoes.json'), JSON.stringify({ [crypto.createHash('sha256').update(TOK).digest('hex')]: { fid: 'f-h', ate: Date.now() + 86400000 } }));
  fs.writeFileSync(path.join(DADOS, 'operacao.json'), JSON.stringify({ boletins: { 'b-h1': { id: 'b-h1', numero: 'BM-2026-001', cliente: 'Cliente Exemplo', de: '2026-11-01', ate: '2026-11-30', situacao: 'enviado', linhas: [], total: 0 } } }));
  // o histórico de antes: 25 meses atrás sai na subida; 24 meses e 3 meses atrás ficam
  const velho = (m, id) => JSON.stringify({ em: m + '-15T12:00:00.000Z', quem: 'admin', origem: 'tela', sistema: 'frota', col: 'caminhoes', id, acao: 'criou', antes: null, depois: { id, placa: 'OLD1A11' } }) + '\n';
  fs.writeFileSync(path.join(PASTA_HIST, mes(-25) + '.jsonl'), velho(mes(-25), 'muito-antigo'));
  fs.writeFileSync(path.join(PASTA_HIST, mes(-24) + '.jsonl'), velho(mes(-24), 'antigo-24'));
  fs.writeFileSync(path.join(PASTA_HIST, mes(-3) + '.jsonl'), velho(mes(-3), 'antigo-3') + '{linha cortada\n');
}

let proc = null;
const cookies = {};
before(() => new Promise((ok, falha) => {
  const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '', pronto = false;
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || pronto) return;
    pronto = true;
    for (const [u, senha] of [['admin', 'senhaAdmin1'], ['joao', 'senhaJoao1']]) {
      const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: u, senha }) });
      cookies[u] = r.headers.get('set-cookie').split(';')[0];
    }
    ok();
  });
  proc.stderr.on('data', c => { saida += c; });
  proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
  setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 8000);
}));
after(async () => {
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
});
const pedir = (metodo, rota, corpo, cookie = cookies.admin, extra = {}) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: Object.assign({ 'Content-Type': 'application/json', cookie }, extra), body: corpo === undefined ? undefined : JSON.stringify(corpo) });
async function hist(filtros, cookie) {
  const r = await pedir('GET', '/historico/api/registros?' + new URLSearchParams(filtros), undefined, cookie);
  assert.strictEqual(r.status, 200, 'GET registros');
  return r.json();
}

test('criar, mudar e apagar pela API comum: cada um com o usuário; o mudou leva só os campos que mudaram', async () => {
  assert.strictEqual((await pedir('PUT', '/frota/api/dados/caminhoes/cam-h1', { placa: 'HIS1A11', tipo: 'Truck', obs: 'igual' })).status, 200);
  assert.strictEqual((await pedir('PUT', '/frota/api/dados/caminhoes/cam-h1', { placa: 'HIS2B22', tipo: 'Truck', obs: 'igual', empresa: 'Empresa Nova' })).status, 200);
  assert.strictEqual((await pedir('PUT', '/frota/api/dados/caminhoes/cam-h1', { placa: 'HIS2B22', tipo: 'Truck', obs: 'igual', empresa: 'Empresa Nova' })).status, 200, 'gravar igual');
  assert.strictEqual((await pedir('DELETE', '/frota/api/dados/caminhoes/cam-h1')).status, 200);
  const r = await hist({ sistema: 'frota', id: 'cam-h1' });
  assert.deepStrictEqual(r.registros.map(x => x.acao), ['apagou', 'mudou', 'criou'], 'mais novo primeiro; gravar igual não entra');
  assert.ok(r.registros.every(x => x.quem === 'admin' && x.sistema === 'frota' && x.col === 'caminhoes' && x.id === 'cam-h1' && x.origem === 'tela'), JSON.stringify(r.registros));
  const [apagou, mudou, criou] = r.registros;
  assert.deepStrictEqual([criou.antes, criou.depois], [null, { placa: 'HIS1A11', tipo: 'Truck', obs: 'igual', id: 'cam-h1' }]);
  assert.deepStrictEqual([mudou.antes, mudou.depois], [{ placa: 'HIS1A11' }, { placa: 'HIS2B22', empresa: 'Empresa Nova' }]);
  assert.deepStrictEqual([apagou.antes, apagou.depois], [{ placa: 'HIS2B22', tipo: 'Truck', obs: 'igual', empresa: 'Empresa Nova', id: 'cam-h1' }, null]);
  assert.ok(r.registros.every(x => Math.abs(Date.parse(x.em) - Date.now()) < 60000), 'em: a hora da gravação');
  // no disco: data/historico/AAAA-MM.jsonl, uma linha por registro, com os campos do desenho
  const linhas = fs.readFileSync(path.join(PASTA_HIST, MES + '.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.deepStrictEqual(Object.keys(linhas.find(x => x.id === 'cam-h1')).sort(), ['acao', 'antes', 'col', 'depois', 'em', 'id', 'origem', 'quem', 'sistema']);
  // DELETE de quem não existe não entra
  assert.strictEqual((await pedir('DELETE', '/frota/api/dados/caminhoes/nao-existe')).status, 200);
  assert.strictEqual((await hist({ id: 'nao-existe' })).total, 0);
});

test('quem não é admin grava com o próprio nome e não abre o histórico (403 na API, volta ao Painel na tela)', async () => {
  assert.strictEqual((await pedir('PUT', '/frota/api/dados/motoristas/mot-h1', { nome: 'Motorista Teste' }, cookies.joao)).status, 200);
  const r = await hist({ quem: 'JOA' });
  assert.deepStrictEqual(r.registros.map(x => [x.quem, x.id, x.acao]), [['joao', 'mot-h1', 'criou']], 'o filtro quem não liga para maiúscula');
  assert.strictEqual((await pedir('GET', '/historico/api/registros', undefined, cookies.joao)).status, 403);
  const tela = await pedir('GET', '/historico/', undefined, cookies.joao);
  assert.strictEqual(tela.status, 302);
  assert.strictEqual(tela.headers.get('location'), '/');
  assert.strictEqual((await pedir('GET', '/historico/api/registros', undefined, '')).status, 401, 'sem login');
  const inicioAdmin = await (await pedir('GET', '/')).text(), inicioJoao = await (await pedir('GET', '/', undefined, cookies.joao)).text();
  assert.match(inicioAdmin, /<a class="cartao" href="\/historico\/"[^>]*>[\s\S]*?<h2>Histórico de alterações<\/h2>/);
  assert.ok(!inicioJoao.includes('/historico/'), 'joao não vê o cartão');
});

test('o app do ponto grava como "celular: <nome>"', async () => {
  const r = await pedir('POST', '/ponto/epi', { entregaId: 'en-h1', lat: -26.87, lon: -52.4, precisao: 10 }, 'ponto=' + TOK);
  assert.strictEqual(r.status, 200);
  const h = await hist({ sistema: 'rh', col: 'confirmacoesepi' });
  assert.strictEqual(h.total, 1);
  assert.deepStrictEqual([h.registros[0].quem, h.registros[0].origem, h.registros[0].acao, h.registros[0].depois.entregaId], ['celular: Funcionario Historico', 'epi', 'criou', 'en-h1']);
});

test('o Portal do cliente grava como "portal: <usuário>"', async () => {
  const a = await pedir('POST', '/operacao/api/acessos-clientes', { usuario: 'exemplo', cliente: 'Cliente Exemplo' });
  assert.strictEqual(a.status, 200);
  const e = await pedir('POST', '/cliente/entrar', { usuario: 'exemplo', senha: (await a.json()).senha }, '');
  assert.strictEqual(e.status, 200);
  const r = await pedir('POST', '/cliente/boletins/b-h1/assinar', { nome: 'Assinante Teste', imagem: PNG }, e.headers.get('set-cookie').split(';')[0]);
  assert.strictEqual(r.status, 200);
  const h = await hist({ sistema: 'operacao', col: 'boletins', id: 'b-h1' });
  assert.strictEqual(h.total, 1);
  assert.deepStrictEqual([h.registros[0].quem, h.registros[0].acao, h.registros[0].antes.situacao, h.registros[0].depois.situacao], ['portal: exemplo', 'mudou', 'enviado', 'assinado']);
});

test('texto maior que 2 KB vai cortado no histórico (os dados ficam inteiros)', async () => {
  const grande = 'data:image/png;base64,' + 'A'.repeat(5000);
  assert.strictEqual((await pedir('PUT', '/frota/api/dados/caminhoes/cam-longo', { placa: 'LON1A11', foto: grande, itens: [{ obs: 'x'.repeat(3000) }] })).status, 200);
  const x = (await hist({ id: 'cam-longo' })).registros[0];
  assert.ok(x.depois.foto.startsWith(grande.slice(0, 2048)) && x.depois.foto.length < 2100 && x.depois.foto.includes('cortado'), x.depois.foto.slice(-40));
  assert.ok(x.depois.itens[0].obs.length < 2100 && x.depois.itens[0].obs.includes('cortado'), 'dentro da lista também');
  assert.strictEqual(x.depois.placa, 'LON1A11');
  const f = await (await pedir('GET', '/frota/api/dados')).json();
  assert.strictEqual(f.caminhoes.find(c => c.id === 'cam-longo').foto, grande);
});

test('o lote entra registro por registro, com páginas de 100', async () => {
  const ops = Array.from({ length: 120 }, (_, i) => ({ tipo: 'set', col: 'agenda', obj: { id: 'ag-' + String(i).padStart(3, '0'), cliente: 'Cliente Exemplo', data: '2026-12-10' } }));
  assert.strictEqual((await pedir('POST', '/operacao/api/lote', { ops })).status, 200);
  const p1 = await hist({ sistema: 'operacao', col: 'agenda' });
  assert.deepStrictEqual([p1.total, p1.registros.length, p1.pagina, p1.paginas], [120, 100, 1, 2]);
  assert.ok(p1.registros.every(x => x.quem === 'admin' && x.origem === 'lote' && x.acao === 'criou'));
  const p2 = await hist({ sistema: 'operacao', col: 'agenda', pagina: 2 });
  assert.deepStrictEqual([p2.registros.length, p2.pagina], [20, 2]);
  assert.strictEqual(new Set([...p1.registros, ...p2.registros].map(x => x.id)).size, 120, 'sem repetir entre as páginas');
  // o mesmo lote de novo (como o "Carregar uma cópia" com os mesmos dados): nada mudou, nada entra
  assert.strictEqual((await pedir('POST', '/operacao/api/lote', { ops })).status, 200);
  assert.strictEqual((await hist({ sistema: 'operacao', col: 'agenda' })).total, 120);
  assert.ok(Array.isArray(p1.sistemas) && p1.sistemas.some(s => s.id === 'frota' && s.nome.startsWith('DECONTO') && s.cols.includes('caminhoes')), 'a lista de sistemas para o filtro');
});

test('período: lê só os meses pedidos; o padrão é os últimos 30 dias; arquivo com mais de 24 meses é apagado', async () => {
  const m3 = mes(-3);
  const antigo = await hist({ de: m3 + '-01', ate: ultimoDia(m3) });
  assert.deepStrictEqual(antigo.registros.map(x => x.id), ['antigo-3'], 'a linha cortada é pulada');
  assert.strictEqual((await hist({ id: 'antigo-3' })).total, 0, 'fora dos últimos 30 dias');
  assert.strictEqual((await hist({ de: MES + '-01', ate: ultimoDia(MES), id: 'antigo' })).total, 0);
  assert.strictEqual((await hist({ de: mes(-24) + '-01', ate: ultimoDia(mes(-24)) })).registros[0].id, 'antigo-24');
  assert.ok(!fs.existsSync(path.join(PASTA_HIST, mes(-25) + '.jsonl')), 'o de 25 meses saiu');
  assert.ok(fs.existsSync(path.join(PASTA_HIST, mes(-24) + '.jsonl')), 'o de 24 meses fica');
  assert.strictEqual((await pedir('GET', '/historico/api/registros?de=ontem')).status, 400);
});

test('o histórico que não grava não impede a gravação', async () => {
  const arq = path.join(PASTA_HIST, MES + '.jsonl');
  await hist({}); // espera o que estava na fila
  fs.renameSync(arq, arq + '.bak');
  fs.mkdirSync(arq); // no lugar do arquivo, uma pasta: o acréscimo falha
  try {
    assert.strictEqual((await pedir('PUT', '/frota/api/dados/caminhoes/cam-sem-hist', { placa: 'SEM1A11' })).status, 200);
    assert.ok((await (await pedir('GET', '/frota/api/dados')).json()).caminhoes.some(c => c.id === 'cam-sem-hist'), 'gravou');
    assert.strictEqual((await pedir('GET', '/historico/api/registros')).status, 200, 'a leitura também não cai');
  } finally {
    fs.rmdirSync(arq);
    fs.renameSync(arq + '.bak', arq);
  }
  assert.strictEqual((await pedir('PUT', '/frota/api/dados/caminhoes/cam-com-hist', { placa: 'COM1A11' })).status, 200);
  assert.strictEqual((await hist({ id: 'cam-com-hist' })).total, 1, 'volta a gravar');
});
