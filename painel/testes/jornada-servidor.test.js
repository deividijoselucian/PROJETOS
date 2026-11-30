'use strict';
/* Testes da jornada do motorista (Lei 13.103). Rodar: node --test painel/testes/jornada-servidor.test.js
   Primeiro a conta (jornada.js, sem servidor); depois as rotas, com o servidor num processo filho,
   pastas temporárias e o intervalo de um minuto do ponto (o padrão do servidor). */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SITUACOES, LIMITES_PADRAO, limitesJornada, diasJornada, situacaoAgora, jornadaDoMes } = require('../servidor/jornada');

// ---------- a conta ----------
const L = limitesJornada(null);
// um dia: 'e 07:00' entrada, 's 18:00' saída, 'direcao 07:30' marcação
function dia(data, ...linhas) {
  const pontos = [], marcacoes = [];
  linhas.forEach((l, i) => {
    const [x, hora] = l.split(' '), em = `${data}T00:00:${String(i).padStart(2, '0')}Z`;
    if (x === 'e' || x === 's') pontos.push({ id: 'p' + data + i, tipo: x === 'e' ? 'entrada' : 'saida', data, hora, em });
    else marcacoes.push({ id: 'm' + data + i, situacao: x, data, hora, em });
  });
  return { pontos, marcacoes };
}
const conta = (d, lim = L) => diasJornada(d.pontos, d.marcacoes, lim);
const umDia = (...linhas) => conta(dia('2026-10-05', ...linhas))[0];
const tem = (d, re) => d.alertas.some(a => re.test(a));

test('situações e limites padrão (Lei 13.103); limite com defeito volta ao padrão', () => {
  assert.deepStrictEqual(Object.keys(SITUACOES), ['direcao', 'parado', 'espera', 'refeicao', 'descanso']);
  assert.deepStrictEqual(LIMITES_PADRAO, { direcaoContinua: 330, descanso: 30, cadaDirecao: 360, refeicao: 60, horaExtra: 120, interjornada: 660 });
  assert.deepStrictEqual(limitesJornada({ id: 'jornada', horaExtra: 240, refeicao: 'x', descanso: -5, interjornada: 2000, cadaDirecao: 1.5 }),
    Object.assign({}, LIMITES_PADRAO, { horaExtra: 240 }));
});

test('dia comum: os tempos de cada situação, jornada = direção + parado + espera, hora extra acima de 8 h, sem alerta', () => {
  const d = umDia('e 07:00', 'direcao 07:30', 'espera 10:00', 'direcao 10:45', 'refeicao 12:00', 'direcao 13:00', 'descanso 15:00', 'direcao 15:30', 'parado 17:00', 's 18:00');
  assert.strictEqual(d.data, '2026-10-05');
  assert.deepStrictEqual(d.totais, { direcao: 435, parado: 90, espera: 45, refeicao: 60, descanso: 30, jornada: 570, extra: 90 });
  assert.deepStrictEqual(d.alertas, []);
  assert.deepStrictEqual(d.faixas.slice(0, 3), [{ situacao: 'parado', ini: 420, fim: 450 }, { situacao: 'direcao', ini: 450, fim: 600 }, { situacao: 'espera', ini: 600, fim: 645 }]);
  assert.strictEqual(d.faixas.length, 9);
});

test('entre a Entrada e o primeiro toque é trabalho parado; toque repetido não parte a faixa; marcação fora da Entrada e da Saída não conta', () => {
  const d = umDia('direcao 06:00', 'e 07:00', 'direcao 08:00', 'direcao 09:00', 'refeicao 11:00', 's 12:00', 'direcao 13:00');
  assert.deepStrictEqual(d.faixas, [{ situacao: 'parado', ini: 420, fim: 480 }, { situacao: 'direcao', ini: 480, fim: 660 }, { situacao: 'refeicao', ini: 660, fim: 720 }]);
  assert.deepStrictEqual([d.totais.parado, d.totais.direcao, d.totais.jornada], [60, 180, 240]);
});

test('Saída e Entrada no mesmo dia: o intervalo conta como refeição; dia só com Entrada e Saída avisa "sem marcações de jornada"', () => {
  const d = umDia('e 08:00', 's 12:00', 'e 13:00', 's 17:00');
  assert.deepStrictEqual(d.totais, { direcao: 0, parado: 480, espera: 0, refeicao: 60, descanso: 0, jornada: 480, extra: 0 });
  assert.deepStrictEqual(d.alertas, ['sem marcações de jornada']);
});

test('Entrada sem Saída: o que está aberto não soma e o dia avisa', () => {
  const d = umDia('e 08:00', 'direcao 09:00');
  assert.deepStrictEqual([d.totais.parado, d.totais.direcao], [60, 0]);
  assert.ok(tem(d, /^entrada sem saída$/), d.alertas);
});

test('direção contínua: 5:30 passa, 5:31 avisa; outra situação no meio interrompe', () => {
  assert.ok(!tem(umDia('e 06:00', 'direcao 06:00', 'refeicao 11:30', 'parado 12:30', 's 13:00'), /contínua/));
  const d = umDia('e 06:00', 'direcao 06:00', 'refeicao 11:31', 'parado 12:31', 's 13:00');
  assert.ok(d.alertas.includes('direção contínua de 5:31 (limite 5:30)'), d.alertas);
  assert.ok(!tem(umDia('e 06:00', 'direcao 06:00', 'espera 09:00', 'direcao 09:10', 'refeicao 12:00', 's 13:00'), /contínua/), 'parou para a espera');
});

test('descanso em cada 6 h de direção: 30 min (somados) dentro de 6 h passa; 29 min avisa', () => {
  // 3 h + 3 h de direção (a espera interrompe a contínua), descanso e mais 1 min de direção
  const base = m => umDia('e 06:00', 'direcao 06:00', 'espera 09:00', 'direcao 09:10', `descanso 12:10`, `direcao ${m}`, 'refeicao 12:41', 'parado 13:41', 's 14:00');
  assert.ok(!tem(base('12:40'), /descanso ou refeição/), 'descansou 30 min');
  const d = base('12:39');
  assert.ok(d.alertas.includes('menos de 0:30 de descanso ou refeição em 6:00 de direção'), d.alertas);
  // descanso em pedaços vale: 15 + 15 entre as 6 h
  assert.ok(!tem(umDia('e 06:00', 'direcao 06:00', 'descanso 09:00', 'direcao 09:15', 'descanso 11:00', 'direcao 11:15', 'espera 12:00', 'direcao 12:10', 'refeicao 14:00', 's 15:00'), /descanso ou refeição/));
});

test('refeição: 59 min avisa, 1 h passa; sem refeição avisa só com jornada acima de 6 h', () => {
  assert.ok(umDia('e 08:00', 'direcao 08:00', 'refeicao 12:00', 'direcao 12:59', 's 16:00').alertas.includes('refeição de 0:59 (mínimo 1:00)'));
  assert.ok(!tem(umDia('e 08:00', 'direcao 08:00', 'refeicao 12:00', 'direcao 13:00', 's 16:00'), /refeição/));
  assert.ok(umDia('e 08:00', 'parado 08:00', 's 14:01').alertas.includes('sem refeição (jornada acima de 6:00)'));
  assert.ok(!tem(umDia('e 08:00', 'parado 08:00', 's 14:00'), /refeição/), 'jornada de 6:00 em ponto');
});

test('hora extra: 2:00 passa, 2:01 avisa; com o limite de 4 h (convenção), 4:01 avisa', () => {
  const extra = fim => umDia('e 06:00', 'parado 06:00', 'refeicao 10:00', 'parado 11:00', `s ${fim}`);
  assert.strictEqual(extra('17:00').totais.extra, 120);
  assert.ok(!tem(extra('17:00'), /hora extra/));
  assert.ok(extra('17:01').alertas.includes('hora extra de 2:01 (limite 2:00)'));
  const L4 = limitesJornada({ horaExtra: 240 });
  assert.ok(!tem(conta(dia('2026-10-05', 'e 06:00', 'parado 06:00', 'refeicao 10:00', 'parado 11:00', 's 17:01'), L4)[0], /hora extra/));
  assert.ok(tem(conta(dia('2026-10-05', 'e 06:00', 'parado 06:00', 'refeicao 10:00', 'parado 11:00', 's 19:01'), L4)[0], /hora extra de 4:01/));
});

test('interjornada: 11 h entre a Saída e a Entrada seguinte passa; 10:59 avisa (também de um mês para o outro)', () => {
  const dois = entrada => {
    const a = dia('2026-09-30', 'e 12:00', 'direcao 12:00', 's 22:00'), b = dia('2026-10-01', `e ${entrada}`, 'direcao 09:30', 's 10:00');
    return diasJornada([...a.pontos, ...b.pontos], [...a.marcacoes, ...b.marcacoes], L);
  };
  assert.ok(!tem(dois('09:00')[1], /interjornada/));
  assert.ok(dois('08:59')[1].alertas.includes('interjornada de 10:59 (mínimo 11:00)'));
  assert.ok(!tem(dois('08:59')[0], /interjornada/), 'o primeiro dia não tem Saída antes');
});

test('situação de agora no app: depois da Entrada, trabalho parado; depois do toque, a marcação; depois da Saída, nenhuma', () => {
  const d = dia('2026-10-05', 'e 07:00', 'direcao 07:30', 'espera 09:00', 's 10:00');
  assert.strictEqual(situacaoAgora([], []), null);
  assert.deepStrictEqual(situacaoAgora(d.pontos.slice(0, 1), []), { situacao: 'parado', data: '2026-10-05', hora: '07:00' });
  assert.deepStrictEqual(situacaoAgora(d.pontos.slice(0, 1), d.marcacoes), { situacao: 'espera', data: '2026-10-05', hora: '09:00' });
  assert.strictEqual(situacaoAgora(d.pontos, d.marcacoes), null);
});

test('mês: os motoristas (caixa marcada ou com marcação no mês), os dias com Entrada e o total do mês', () => {
  const a = dia('2026-10-05', 'e 08:00', 'direcao 08:30', 'refeicao 12:00', 'direcao 13:00', 'espera 15:00', 's 17:00');
  const b = dia('2026-10-06', 'e 06:00', 'direcao 06:00', 'espera 11:31', 'direcao 11:41', 's 17:00');
  const fora = dia('2026-11-02', 'e 08:00', 's 09:00');
  const comFid = (l, fid) => l.map(x => Object.assign({ funcionarioId: fid }, x));
  const r = jornadaDoMes({
    funcionarios: [{ id: 'f2', nome: 'Zeca Motorista', controlaJornada: true }, { id: 'f1', nome: 'Ana Motorista', controlaJornada: true }, { id: 'f3', nome: 'Sem Caixa' }, { id: 'f4', nome: 'Desligado', controlaJornada: true, situacao: 'desligado' }, { id: 'f5', nome: 'Caixa Desmarcada' }],
    pontos: comFid([...a.pontos, ...b.pontos, ...fora.pontos], 'f1'),
    marcacoes: [...comFid([...a.marcacoes, ...b.marcacoes], 'f1'), ...comFid(dia('2026-10-07', 'direcao 08:00').marcacoes, 'f5')],
    config: { id: 'jornada', horaExtra: 240 },
  }, '2026-10');
  assert.strictEqual(r.mes, '2026-10');
  assert.strictEqual(r.limites.horaExtra, 240);
  assert.deepStrictEqual(r.motoristas.map(m => m.id), ['f1', 'f5', 'f2']);
  const ana = r.motoristas[0];
  assert.deepStrictEqual(ana.dias.map(x => x.data), ['2026-10-05', '2026-10-06']);
  assert.deepStrictEqual(ana.dias[0].alertas, []);
  assert.deepStrictEqual(ana.dias[1].totais, { direcao: 650, parado: 0, espera: 10, refeicao: 0, descanso: 0, jornada: 660, extra: 180 });
  assert.deepStrictEqual(ana.dias[1].alertas, ['direção contínua de 5:31 (limite 5:30)', 'menos de 0:30 de descanso ou refeição em 6:00 de direção', 'sem refeição (jornada acima de 6:00)']);
  assert.deepStrictEqual(ana.mes, { normais: 960, extras: 180, espera: 130, direcao: 980, alertas: 3 });
  assert.deepStrictEqual(r.motoristas[2].dias, []);
});

// ---------- servidor: o app do ponto marca, o RH confere ----------
// o node --test pode rodar este arquivo junto do servidor.test.js: seis portas depois da dele
const PORTA = (Number(process.env.PORTA_TESTE_SRV) || 3399) + 6;
const BASE = `http://127.0.0.1:${PORTA}`;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-jornada-'));
const DADOS = path.join(tmp, 'data'), PUBLICO = path.join(tmp, 'publico');
fs.mkdirSync(DADOS, { recursive: true });
fs.mkdirSync(PUBLICO, { recursive: true });
for (const [arq, txt] of [['frota.html', 'DECONTO'], ['operacao.html', 'Controle de Operação'], ['rh.html', 'RH']]) fs.writeFileSync(path.join(PUBLICO, arq), `<title>${txt}</title>\n<p>pagina ${txt}</p>`);
const noFuso = () => Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date()).map(x => [x.type, x.value]));
const hoje = () => { const p = noFuso(); return `${p.year}-${p.month}-${p.day}`; };
// já logados no app (senha trocada): f-mot e f-dup controlam a jornada, f-sem não, f-cap já marcou 40 vezes hoje
const TOK = { 'f-mot': 'M'.repeat(43), 'f-sem': 'S'.repeat(43), 'f-cap': 'C'.repeat(43), 'f-dup': 'D'.repeat(43) };
const ck = fid => 'ponto=' + TOK[fid];
{
  const dHoje = hoje(), antes = new Date(Date.now() - 600000).toISOString();
  const marcacoes = {};
  for (let i = 0; i < 40; i++) marcacoes['mc-cap' + i] = { id: 'mc-cap' + i, funcionarioId: 'f-cap', situacao: i % 2 ? 'direcao' : 'espera', data: dHoje, hora: '00:00', em: antes, lat: -26.8, lon: -52.4, origem: 'celular' };
  const entradaHoje = fid => ({ id: 'pt-' + fid, funcionarioId: fid, tipo: 'entrada', data: dHoje, hora: '00:00', em: antes, origem: 'celular' });
  fs.writeFileSync(path.join(DADOS, 'rh.json'), JSON.stringify({
    funcionarios: {
      'f-mot': { id: 'f-mot', nome: 'Motorista Teste', cpf: '00000000191', situacao: 'ativo', controlaJornada: true },
      'f-sem': { id: 'f-sem', nome: 'Ajudante Teste', cpf: '00000000272', situacao: 'ativo' },
      'f-cap': { id: 'f-cap', nome: 'Limite Teste', cpf: '00000000353', situacao: 'ativo', controlaJornada: true },
      'f-dup': { id: 'f-dup', nome: 'Toque Duplo', cpf: '00000000434', situacao: 'ativo', controlaJornada: true },
      'f-mes': { id: 'f-mes', nome: 'Mes Teste', cpf: '00000000515', situacao: 'ativo', controlaJornada: true },
    },
    pontos: { 'pt-f-cap': entradaHoje('f-cap'), 'pt-f-dup': entradaHoje('f-dup'), 'pt-f-sem': entradaHoje('f-sem') },
    marcacoes,
  }));
  const acesso = { hash: '00', sal: '00', trocar: false }, ate = Date.now() + 86400000;
  fs.writeFileSync(path.join(DADOS, 'ponto-senhas.json'), JSON.stringify(Object.fromEntries(Object.keys(TOK).map(f => [f, acesso]))));
  fs.writeFileSync(path.join(DADOS, 'ponto-sessoes.json'), JSON.stringify(Object.fromEntries(Object.entries(TOK).map(([fid, t]) => [crypto.createHash('sha256').update(t).digest('hex'), { fid, ate }]))));
}
let proc = null, cookie = '';
before(() => new Promise((ok, falha) => {
  const env = Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: 'senhaTeste1', PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') });
  delete env.PONTO_INTERVALO_S; // o padrão: um toque por minuto
  proc = spawn(process.execPath, [path.join(__dirname, '..', 'servidor', 'servidor.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let saida = '';
  proc.stdout.on('data', async c => {
    saida += c;
    if (!saida.includes('Painel Deconto em') || cookie) return;
    const r = await fetch(BASE + '/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', senha: 'senhaTeste1' }) });
    cookie = r.headers.get('set-cookie').split(';')[0];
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
const json = (metodo, rota, corpo, c = cookie) => fetch(BASE + rota, { method: metodo, redirect: 'manual', headers: { 'Content-Type': 'application/json', cookie: c }, body: corpo === undefined ? undefined : JSON.stringify(corpo) });
const rh = async () => (await json('GET', '/rh/api/dados')).json();
const minhas = async fid => (await rh()).marcacoes.filter(m => m.funcionarioId === fid);
const LOCAL = { lat: -26.8766, lon: -52.4036, precisao: 12 };
const marcar = (fid, corpo) => json('POST', '/ponto/marcar', Object.assign({}, LOCAL, corpo), ck(fid));
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);

test('marcar: sem a sessão do ponto, 401 (nem com o cookie do painel)', async () => {
  assert.strictEqual((await json('POST', '/ponto/marcar', Object.assign({ situacao: 'direcao' }, LOCAL), '')).status, 401);
  assert.strictEqual((await json('POST', '/ponto/marcar', Object.assign({ situacao: 'direcao' }, LOCAL))).status, 401);
});

test('marcar: funcionário sem a caixa "controla jornada", 403, mesmo depois da Entrada; nada é gravado', async () => {
  const r = await marcar('f-sem', { situacao: 'direcao' });
  assert.strictEqual(r.status, 403);
  assert.match((await r.json()).erro, /RH/);
  assert.deepStrictEqual(await minhas('f-sem'), []);
});

test('marcar: antes da Entrada de hoje, recusado', async () => {
  const r = await marcar('f-mot', { situacao: 'direcao' });
  assert.strictEqual(r.status, 409);
  assert.match((await r.json()).erro, /entrada/i);
  assert.deepStrictEqual(await minhas('f-mot'), []);
});

test('marcar: sem GPS 400, situação que não existe 400, sem JSON 415', async () => {
  for (const sem of [{ lat: '', lon: '' }, { lat: null }, { lon: 'abc' }, { lat: -95 }, { lon: 181 }]) {
    const r = await marcar('f-dup', Object.assign({ situacao: 'direcao' }, sem));
    assert.strictEqual(r.status, 400, JSON.stringify(sem));
    assert.match((await r.json()).erro, /localiza/);
  }
  assert.strictEqual((await marcar('f-dup', { situacao: 'voando' })).status, 400);
  assert.strictEqual((await marcar('f-dup', {})).status, 400);
  assert.strictEqual((await fetch(BASE + '/ponto/marcar', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', cookie: ck('f-dup') }, body: 'situacao=direcao' })).status, 415);
  assert.deepStrictEqual(await minhas('f-dup'), []);
});

test('marcar depois da Entrada: grava em nome de quem está logado, com a hora do servidor; um toque por minuto', async () => {
  const e = await fetch(BASE + '/ponto/registrar', { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'X-Lat': '-26.8', 'X-Lon': '-52.4', cookie: ck('f-mot') }, body: JPEG });
  assert.strictEqual(e.status, 200, 'entrada');
  const r = await marcar('f-mot', { situacao: 'direcao', funcionarioId: 'f-sem', data: '2000-01-01', hora: '00:00', em: '2000-01-01T00:00:00Z', origem: 'rh', id: 'mc-meu' });
  assert.strictEqual(r.status, 200, await r.clone().text());
  const resp = await r.json();
  assert.deepStrictEqual([resp.situacao, resp.data], ['direcao', hoje()]);
  const [m, ...outras] = await minhas('f-mot');
  assert.deepStrictEqual(outras, []);
  assert.deepStrictEqual([m.funcionarioId, m.situacao, m.data, m.hora, m.origem, m.lat, m.lon, m.precisao], ['f-mot', 'direcao', hoje(), resp.hora, 'celular', LOCAL.lat, LOCAL.lon, 12]);
  assert.notStrictEqual(m.id, 'mc-meu');
  assert.ok(Math.abs(Date.parse(m.em) - Date.now()) < 60000, 'a hora é a do servidor');
  assert.ok(!('foto' in m), 'sem foto');
  const de2 = await marcar('f-mot', { situacao: 'espera' });
  assert.strictEqual(de2.status, 409);
  assert.match((await de2.json()).erro, /Dirigindo às \d{2}:\d{2}.*espere um minuto/);
  // dois toques ao mesmo tempo: um só grava
  const st = (await Promise.all([marcar('f-dup', { situacao: 'espera' }), marcar('f-dup', { situacao: 'direcao' })])).map(x => x.status).sort();
  assert.deepStrictEqual(st, [200, 409]);
  assert.strictEqual((await minhas('f-dup')).length, 1);
  // a tela do app mostra a situação de agora
  const tela = await (await json('GET', '/ponto/', undefined, ck('f-mot'))).text();
  assert.match(tela, /"jornada":\{"situacao":"direcao"/);
});

test('marcar depois da Saída de hoje, recusado', async () => {
  const ent = (await rh()).pontos.find(p => p.funcionarioId === 'f-mot');
  assert.strictEqual((await json('POST', '/rh/api/pontos', { funcionarioId: 'f-mot', tipo: 'saida', data: ent.data, hora: ent.hora, justificativa: 'Teste da saída' })).status, 200);
  const r = await marcar('f-mot', { situacao: 'descanso' });
  assert.strictEqual(r.status, 409);
  assert.match((await r.json()).erro, /entrada/i);
  assert.strictEqual((await minhas('f-mot')).length, 1);
  assert.match(await (await json('GET', '/ponto/', undefined, ck('f-mot'))).text(), /"jornada":null/);
});

test('no máximo 40 marcações pelo celular por dia', async () => {
  const r = await marcar('f-cap', { situacao: 'descanso' });
  assert.strictEqual(r.status, 429);
  assert.match((await r.json()).erro, /RH/);
  assert.strictEqual((await minhas('f-cap')).length, 40);
});

test('o app mostra os botões de situação só para quem controla a jornada', async () => {
  const mot = await (await json('GET', '/ponto/', undefined, ck('f-dup'))).text();
  assert.match(mot, /id="jornada"/);
  for (const nome of Object.values(SITUACOES)) assert.ok(mot.includes(nome), nome);
  const sem = await (await json('GET', '/ponto/', undefined, ck('f-sem'))).text();
  assert.doesNotMatch(sem, /id="jornada"/);
  assert.doesNotMatch(sem, /Dirigindo/);
  assert.match(mot, /local daquele momento, sem foto/, 'o aviso de privacidade fala da marcação');
});

test('marcações só o servidor grava (403 pela API de dados e pelo lote)', async () => {
  assert.strictEqual((await json('PUT', '/rh/api/dados/marcacoes/x1', { funcionarioId: 'f-mot', situacao: 'direcao' })).status, 403);
  assert.strictEqual((await json('DELETE', '/rh/api/dados/marcacoes/mc-cap1')).status, 403);
  assert.strictEqual((await json('POST', '/rh/api/lote', { ops: [{ tipo: 'set', col: 'marcacoes', obj: { id: 'x1' } }] })).status, 403);
});

test('o RH inclui e corrige marcação com justificativa; o original não muda', async () => {
  const incluir = corpo => json('POST', '/rh/api/marcacoes', Object.assign({ funcionarioId: 'f-mes', data: '2026-09-10', justificativa: 'Esqueceu de marcar' }, corpo));
  assert.strictEqual((await incluir({ situacao: 'direcao', hora: '08:00', justificativa: ' ' })).status, 400);
  assert.strictEqual((await incluir({ situacao: 'voando', hora: '08:00' })).status, 400);
  assert.strictEqual((await incluir({ situacao: 'direcao', hora: '25:00' })).status, 400);
  assert.strictEqual((await incluir({ situacao: 'direcao', hora: '08:00', funcionarioId: 'f-nao-existe' })).status, 404);
  const r = await incluir({ situacao: 'direcao', hora: '08:00' });
  assert.strictEqual(r.status, 200);
  const nova = (await r.json()).marcacao;
  assert.deepStrictEqual([nova.funcionarioId, nova.situacao, nova.data, nova.hora, nova.origem, nova.por], ['f-mes', 'direcao', '2026-09-10', '08:00', 'rh', 'admin']);
  const cel = (await minhas('f-mot'))[0];
  const c = await json('POST', '/rh/api/marcacoes', { substitui: cel.id, situacao: 'espera', data: cel.data, hora: cel.hora, justificativa: 'Estava na fila da balança' });
  assert.strictEqual(c.status, 200);
  const cor = (await c.json()).marcacao;
  assert.deepStrictEqual([cor.substitui, cor.funcionarioId, cor.situacao, cor.lat, cor.lon], [cel.id, 'f-mot', 'espera', cel.lat, cel.lon]);
  assert.strictEqual((await json('POST', '/rh/api/marcacoes', { substitui: cel.id, anulado: true, justificativa: 'de novo' })).status, 409);
  const an = await json('POST', '/rh/api/marcacoes', { substitui: cor.id, anulado: true, justificativa: 'Toque sem querer' });
  assert.strictEqual(an.status, 200);
  assert.strictEqual((await an.json()).marcacao.anulado, true);
  assert.deepStrictEqual((await minhas('f-mot')).find(m => m.id === cel.id), cel, 'o original não mudou');
  // o ponto continua corrigindo igual
  assert.strictEqual((await json('POST', '/rh/api/pontos', { funcionarioId: 'f-mes', tipo: 'direcao', data: '2026-09-10', hora: '08:00', justificativa: 'x' })).status, 400);
});

test('a conta do mês no RH: totais e alertas por motorista; o limite de hora extra das Configurações vale; o celular não lê', async () => {
  const incluir = (col, data, x, hora) => json('POST', '/rh/api/' + col, Object.assign({ funcionarioId: 'f-mes', data, hora, justificativa: 'Teste do mês' }, col === 'pontos' ? { tipo: x } : { situacao: x }));
  for (const [data, linhas] of [['2026-10-05', ['e 08:00', 'direcao 08:30', 'refeicao 12:00', 'direcao 13:00', 'espera 15:00', 's 17:00']], ['2026-10-06', ['e 06:00', 'direcao 06:00', 'espera 11:31', 'direcao 11:41', 's 17:00']]]) {
    for (const l of linhas) {
      const [x, hora] = l.split(' ');
      const r = await incluir(x === 'e' || x === 's' ? 'pontos' : 'marcacoes', data, x === 'e' ? 'entrada' : x === 's' ? 'saida' : x, hora);
      assert.strictEqual(r.status, 200, l);
    }
  }
  const ler = async q => { const r = await json('GET', '/rh/api/jornada' + q); assert.strictEqual(r.status, 200); return r.json(); };
  let j = await ler('?mes=2026-10');
  assert.strictEqual(j.mes, '2026-10');
  assert.deepStrictEqual(j.limites, LIMITES_PADRAO);
  assert.deepStrictEqual(j.motoristas.map(m => m.id), ['f-cap', 'f-mes', 'f-mot', 'f-dup'], 'quem controla a jornada, pelo nome');
  let m = j.motoristas.find(x => x.id === 'f-mes');
  assert.deepStrictEqual(m.dias.map(d => d.data), ['2026-10-05', '2026-10-06']);
  assert.deepStrictEqual(m.dias[1].alertas, ['direção contínua de 5:31 (limite 5:30)', 'menos de 0:30 de descanso ou refeição em 6:00 de direção', 'sem refeição (jornada acima de 6:00)', 'hora extra de 3:00 (limite 2:00)']);
  assert.deepStrictEqual(m.mes, { normais: 960, extras: 180, espera: 130, direcao: 980, alertas: 4 });
  // convenção coletiva: até 4 h de hora extra
  assert.strictEqual((await json('PUT', '/rh/api/dados/config/jornada', { horaExtra: 240 })).status, 200);
  j = await ler('?mes=2026-10');
  assert.strictEqual(j.limites.horaExtra, 240);
  assert.strictEqual(j.motoristas.find(x => x.id === 'f-mes').mes.alertas, 3);
  assert.strictEqual((await ler('?mes=lixo')).mes, hoje().slice(0, 7), 'mês inválido: o de agora');
  assert.strictEqual((await json('GET', '/rh/api/jornada?mes=2026-10', undefined, ck('f-mot'))).status, 401, 'a sessão do ponto não lê');
  assert.strictEqual((await json('GET', '/ponto/jornada', undefined, ck('f-mot'))).status, 410);
});
