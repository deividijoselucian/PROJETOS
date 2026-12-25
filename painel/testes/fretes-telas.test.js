'use strict';
/* Testes de tela da aba FRETES BERTOLINI do DECONTO (Playwright): os campos do frete, a gerência de entrega
   (agendado, em viagem, entregue com comprovante), atrasos, filtros, planilha e o que não pode ser apagado.
   Rodar: node --test painel/testes/fretes-telas.test.js */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 101; // porta só deste arquivo
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-fretes-'));
const PUBLICO = path.join(tmp, 'publico'), DADOS = path.join(tmp, 'data');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.mkdirSync(DADOS, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
const ARQ_PDF = path.join(tmp, 'canhoto.pdf');
fs.writeFileSync(ARQ_PDF, Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n'));

/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
// dados de antes da aba: o arquivo ainda não tem a lista de fretes
const base = { situacao: 'rodando', categoria: '', criadoEm: '2026-11-01T10:00:00.000Z' };
fs.writeFileSync(path.join(DADOS, 'frota.json'), JSON.stringify({
  caminhoes: { 'cam-f1': { ...base, id: 'cam-f1', placa: 'FRT1A01', tipo: 'Cavalo mecânico', motoristaId: 'mot-f1' }, 'cam-f2': { ...base, id: 'cam-f2', placa: 'FRT2B02', tipo: 'Truck' } },
  motoristas: { 'mot-f1': { id: 'mot-f1', nome: 'Motorista Teste', categoria: 'E', situacao: 'ativo' } },
}));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: DADOS, PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
    let saida = '';
    proc.stdout.on('data', c => { saida += c; if (saida.includes('Painel Deconto em')) ok(); });
    proc.stderr.on('data', c => { saida += c; });
    proc.on('exit', code => falha(new Error('servidor saiu: ' + code + '\n' + saida)));
    setTimeout(() => falha(new Error('servidor não subiu:\n' + saida)), 15000);
  });
}
before(async () => {
  await subir();
  navegador = await chromium.launch(process.env.PW_CANAL ? { channel: process.env.PW_CANAL } : {});
});
after(async () => {
  if (navegador) await navegador.close().catch(() => {});
  if (proc) await new Promise(ok => { proc.removeAllListeners('exit'); proc.on('exit', () => ok()); proc.kill('SIGTERM'); });
  fs.rmSync(tmp, { recursive: true, force: true });
  assert.deepStrictEqual(errosDePagina, [], 'erros de JavaScript nas páginas');
});
function teste(nome, fn) {
  test(nome, { timeout: 180000 }, async t => {
    testeAtual = nome;
    try { await fn(t); } finally { for (const c of abertos.splice(0)) await c.close().catch(() => {}); }
  });
}
async function logado(opc = {}, usuario = 'admin', senha = SENHA) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 }, acceptDownloads: true }, opc));
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario, senha } });
  assert.strictEqual(r.status(), 200, 'login pela API');
  return ctx;
}
async function abrir(ctx, rota) {
  const p = await ctx.newPage();
  await p.goto(BASE + rota);
  await p.waitForFunction(() => { const e = document.querySelector('#estado'); return !!e && e.textContent.trim() === 'Salvo no servidor'; }, null, { timeout: 15000 });
  return p;
}

async function pedir(ctx, metodo, rota, corpo) {
  const r = await ctx.request.fetch(BASE + rota, { method: metodo, data: corpo });
  assert.strictEqual(r.status(), 200, metodo + ' ' + rota);
  return r.json();
}
const fretes = async ctx => (await pedir(ctx, 'GET', '/frota/api/dados')).fretes;
const gravar = (ctx, obj) => pedir(ctx, 'PUT', '/frota/api/dados/fretes/' + obj.id, obj);
const frete = (id, extra) => Object.assign({ id, data: dia(-3), prazo: dia(2), nf: id, cte: '', cidade: 'Curitiba', caminhaoId: 'cam-f1', motoristaId: '', pedagio: null, valor: 1000,
  horimetroInicial: null, horimetroFinal: null, situacao: 'agendado', saiuEm: '', entregueEm: '', recebedor: '', obs: '', criadoEm: '2026-12-01T10:00:00.000Z' }, extra);
const limparFretes = async ctx => { for (const f of await fretes(ctx)) await pedir(ctx, 'DELETE', '/frota/api/dados/fretes/' + f.id); };
const toast = (p, txt) => p.waitForFunction(x => document.querySelector('#toast').textContent.includes(x), txt, { timeout: 15000 });
const kpi = (p, k) => p.textContent(`#fre-kpis [data-k="${k}"] .kpi-val`).then(x => x.trim());
const linhas = (p, t) => p.$$eval(t + ' tbody tr', trs => trs.map(tr => tr.textContent.replace(/\s+/g, ' ').trim()));
const arquivosNoDisco = () => { const d = path.join(DADOS, 'arquivos', 'frota'); return fs.existsSync(d) ? fs.readdirSync(d).filter(n => !n.endsWith('.json')).length : 0; };
const salvar = async p => { await p.evaluate(() => { document.querySelector('#toast').textContent = ''; }); await p.click('#f-frete button[type="submit"]'); };

teste('a aba fica ao lado da Manutenção; o frete vai de agendado a entregue, com quem recebeu e o comprovante', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  const abas = await p.$$eval('.aba', as => as.map(a => a.dataset.aba));
  assert.strictEqual(abas[abas.indexOf('manutencao') + 1], 'fretes');
  assert.match(await p.textContent('.aba[data-aba="fretes"]'), /^FRETES BERTOLINI/);
  await p.click('.aba[data-aba="fretes"]');
  // sem os campos obrigatórios não grava
  const erro = async trecho => { await p.click('#f-frete button[type="submit"]'); assert.match(await p.textContent('#f-frete .f-msg'), trecho); };
  await erro(/caminhão/i);
  await p.selectOption('#fre-cam', 'cam-f1');
  assert.strictEqual(await p.inputValue('#fre-mot'), 'mot-f1', 'o motorista do caminhão');
  await erro(/cidade/i);
  await p.fill('#fre-cidade', 'Curitiba');
  await p.fill('#fre-nf', '12345');
  await p.fill('#fre-cte', 'CT-e 987');
  await p.fill('#fre-pedagio', '85,40');
  await p.fill('#fre-valor', '4.500,50');
  await p.fill('#fre-hi', '1.250,5');
  await p.fill('#fre-hf', '1.249');
  await erro(/horímetro final/i);
  await p.fill('#fre-hf', '1.258');
  assert.match(await p.textContent('#fre-calc'), /7,5\s*h/, 'as horas trabalhadas');
  await p.fill('#fre-data', dia(0));
  await p.fill('#fre-prazo', dia(-1));
  await erro(/prazo/i);
  assert.deepStrictEqual(await fretes(ctx), []);
  await p.fill('#fre-prazo', dia(2));
  await p.click('#f-frete button[type="submit"]');
  await toast(p, 'Frete salvo');
  let [f] = await fretes(ctx);
  assert.deepStrictEqual([f.data, f.caminhaoId, f.motoristaId, f.nf, f.cte, f.cidade, f.pedagio, f.valor, f.horimetroInicial, f.horimetroFinal, f.situacao],
    [dia(0), 'cam-f1', 'mot-f1', '12345', 'CT-e 987', 'Curitiba', 85.4, 4500.5, 1250.5, 1258, 'agendado']);
  assert.strictEqual(await kpi(p, 'agendado'), '1');
  // saiu: um clique
  await p.click('#t-entregas [data-acao="frete-saiu"]');
  await toast(p, 'Em viagem');
  [f] = await fretes(ctx);
  assert.deepStrictEqual([f.situacao, f.saiuEm], ['viagem', dia(0)]);
  assert.strictEqual(await kpi(p, 'viagem'), '1');
  // entregue: abre o frete já com a data de hoje; falta dizer quem recebeu e anexar o comprovante
  await p.click('#t-entregas [data-acao="frete-entregue"]');
  assert.strictEqual(await p.inputValue('#fre-sit'), 'entregue');
  assert.strictEqual(await p.inputValue('#fre-entregue'), dia(0));
  await p.fill('#fre-recebedor', 'Portaria');
  await p.setInputFiles('#fre-arquivo', ARQ_PDF);
  await p.click('#f-frete button[type="submit"]');
  await toast(p, 'Frete salvo');
  [f] = await fretes(ctx);
  assert.deepStrictEqual([f.situacao, f.entregueEm, f.recebedor, f.saiuEm, !!f.arquivo.id], ['entregue', dia(0), 'Portaria', dia(0), true]);
  assert.match((await linhas(p, '#t-entregas'))[0], /Nenhuma entrega em andamento/);
  await p.selectOption('#ffre-mes', 'todos');
  const [linha] = await linhas(p, '#t-fretes');
  for (const tem of [/FRT/, /12345/, /CT-e 987/, /Curitiba/, /Motorista Teste/, /85,40/, /4\.500,50/, /7,5 h/, /Portaria/, /Ver PDF/]) assert.match(linha, tem);
  assert.strictEqual(await kpi(p, 'sem-comprovante'), '0');
  await limparFretes(ctx);
});

teste('atrasado aparece primeiro e no número da aba; entregue sem comprovante e entregue com atraso ficam marcados', async () => {
  const ctx = await logado();
  await gravar(ctx, frete('no-prazo', { prazo: dia(3) }));
  await gravar(ctx, frete('sem-prazo', { prazo: '' }));
  await gravar(ctx, frete('atrasado', { prazo: dia(-2), situacao: 'viagem', saiuEm: dia(-3) }));
  await gravar(ctx, frete('tarde', { prazo: dia(-2), situacao: 'entregue', saiuEm: dia(-3), entregueEm: dia(-1) }));
  await gravar(ctx, frete('cancelado', { prazo: dia(-2), situacao: 'cancelado' }));
  const p = await abrir(ctx, '/frota/#fretes');
  const abertas = await linhas(p, '#t-entregas');
  assert.deepStrictEqual(abertas.map(l => l.match(/no-prazo|sem-prazo|atrasado|tarde|cancelado/)[0]), ['atrasado', 'no-prazo', 'sem-prazo']);
  assert.match(abertas[0], /Atrasado há 2 dias/);
  assert.strictEqual(await kpi(p, 'atrasado'), '1');
  assert.strictEqual((await p.textContent('#cont-fretes')).trim(), '1');
  assert.strictEqual(await kpi(p, 'sem-comprovante'), '1');
  await p.selectOption('#ffre-mes', 'todos');
  await p.selectOption('#ffre-sit', 'entregue');
  const entregues = await linhas(p, '#t-fretes');
  assert.strictEqual(entregues.length, 1);
  assert.match(entregues[0], /1 dia de atraso/); assert.match(entregues[0], /Falta o comprovante/);
  await p.selectOption('#ffre-sit', '');
  assert.strictEqual(await p.locator('#t-fretes tbody tr').count(), 5);
  assert.ok(await p.$eval('#t-fretes', t => t.scrollWidth <= t.parentElement.clientWidth), 'no computador a lista cabe sem cortar o Apagar');
  // o total não conta o cancelado
  assert.match(semEspaco(await p.textContent('#fre-resumo')), /4\.000,00/);
  const [baixa] = await Promise.all([p.waitForEvent('download'), p.click('[data-csv="fretes"]')]);
  const planilha = fs.readFileSync(await baixa.path(), 'utf8');
  assert.match(baixa.suggestedFilename(), /^fretes-bertolini-/);
  assert.strictEqual(planilha.trim().split('\n').length, 6, 'o título e os 5 fretes');
  // voltar de entregue para em viagem limpa a entrega
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:tarde"]');
  await p.selectOption('#fre-sit', 'viagem');
  assert.ok(await p.isHidden('#fre-recebedor'));
  await p.click('#f-frete button[type="submit"]');
  await toast(p, 'Frete salvo');
  const volta = (await fretes(ctx)).find(f => f.id === 'tarde');
  assert.deepStrictEqual([volta.situacao, volta.entregueEm, volta.recebedor], ['viagem', '', '']);
  await limparFretes(ctx);
});

teste('caminhão e motorista com frete não são apagados; cabe no celular', async () => {
  const ctx = await logado({ viewport: { width: 375, height: 800 } });
  await gravar(ctx, frete('f-1', { motoristaId: 'mot-f1' }));
  const p = await abrir(ctx, '/frota/#fretes');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 375, 'sem rolagem de lado');
  const botao = await p.locator('#t-entregas [data-acao="frete-entregue"]').boundingBox();
  assert.ok(botao.x + botao.width <= 375, 'o botão Entregue aparece no celular sem rolar de lado');
  for (const [col, id] of [['caminhoes', 'cam-f1'], ['motoristas', 'mot-f1']]) {
    await p.evaluate(() => { document.querySelector('#toast').textContent = ''; });
    await p.evaluate(([c, i]) => apagarRegistro(c, i), [col, id]);
    await toast(p, '1 lançamento');
    assert.ok((await pedir(ctx, 'GET', '/frota/api/dados'))[col].some(x => x.id === id), col + ' continua');
  }
  // apagar o frete pede confirmação
  await p.selectOption('#ffre-mes', 'todos');
  await p.click('#t-fretes [data-acao="apagar"]');
  await p.click('#t-fretes [data-acao="apagar-sim"]');
  await toast(p, 'Apagado');
  assert.deepStrictEqual(await fretes(ctx), []);
});

teste('a correção não desfaz o que mudou com ela aberta: a entrega marcada por outra pessoa, o Saiu, o frete apagado', async () => {
  const ctx = await logado();
  await limparFretes(ctx);
  for (const id of ['f-a', 'f-b', 'f-c']) await gravar(ctx, frete(id));
  const p = await abrir(ctx, '/frota/#fretes');
  await p.selectOption('#ffre-mes', 'todos');
  const naTela = (id, sit) => p.waitForFunction(([i, s]) => (todos('fretes').find(f => f.id === i) || { situacao: 'apagado' }).situacao === s, [id, sit], { timeout: 15000 });
  const um = async id => (await fretes(ctx)).find(f => f.id === id);
  // (a) outra pessoa entrega enquanto a correção está aberta; aqui só muda a observação
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:f-a"]');
  const entregue = frete('f-a', { situacao: 'entregue', saiuEm: dia(-2), entregueEm: dia(-1), recebedor: 'Portaria' });
  await gravar(ctx, entregue);
  await naTela('f-a', 'entregue');
  await p.fill('#fre-obs', 'Avaria na caixa');
  await salvar(p);
  await toast(p, 'Frete salvo');
  assert.deepStrictEqual(await um('f-a'), Object.assign({}, entregue, { obs: 'Avaria na caixa', compraChave: '' })); // o frete de antes da ligação com o sistema Compras ganha o campo, em branco
  // (b) a mesma pessoa clica em Saiu com a correção aberta
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:f-b"]');
  await p.click('#t-entregas [data-acao="frete-saiu"][data-alvo="fretes:f-b"]');
  await naTela('f-b', 'viagem');
  await p.fill('#fre-obs', 'Espera para descarregar');
  await salvar(p);
  await toast(p, 'Frete salvo');
  const b = await um('f-b');
  assert.deepStrictEqual([b.situacao, b.saiuEm, b.obs], ['viagem', dia(0), 'Espera para descarregar']);
  // a conferência olha o que está gravado: o atendimento não pode passar da entrega que a outra pessoa marcou
  await p.click('#t-fretes [data-acao="editar"][data-alvo="fretes:f-c"]');
  await gravar(ctx, frete('f-c', { situacao: 'entregue', entregueEm: dia(-2), recebedor: 'Portaria' }));
  await naTela('f-c', 'entregue');
  await p.fill('#fre-data', dia(-1));
  await salvar(p);
  assert.match(await p.textContent('#f-frete .f-msg'), /antes do atendimento/);
  assert.strictEqual((await um('f-c')).data, dia(-3));
  // (c) apagado por outra pessoa: salvar não cria o frete de novo
  await pedir(ctx, 'DELETE', '/frota/api/dados/fretes/f-c');
  await naTela('f-c', 'apagado');
  await p.fill('#fre-data', dia(-3));
  await salvar(p);
  assert.match(await p.textContent('#f-frete .f-msg'), /foi apagado/);
  await p.waitForTimeout(500);
  assert.strictEqual(await um('f-c'), undefined);
});

teste('comprovante escolhido por engano não fica no frete que não foi entregue; o que já está guardado dá para tirar', async () => {
  const ctx = await logado(), antes = arquivosNoDisco();
  await limparFretes(ctx);
  await gravar(ctx, frete('f-eng', { situacao: 'viagem', saiuEm: dia(-1) }));
  const p = await abrir(ctx, '/frota/#fretes');
  await p.selectOption('#ffre-mes', 'todos');
  await p.click('#t-entregas [data-acao="frete-entregue"]');
  await p.setInputFiles('#fre-arquivo', ARQ_PDF);
  await p.selectOption('#fre-sit', 'viagem');
  await salvar(p);
  await toast(p, 'Frete salvo');
  let [f] = await fretes(ctx);
  assert.deepStrictEqual([f.situacao, f.arquivo || null], ['viagem', null]);
  assert.strictEqual(arquivosNoDisco(), antes, 'nenhum arquivo foi para o disco');
  // entregue com comprovante e de volta para em viagem: o arquivo fica, e à vista para tirar
  await p.click('#t-entregas [data-acao="frete-entregue"]');
  await p.fill('#fre-recebedor', 'Portaria');
  await p.setInputFiles('#fre-arquivo', ARQ_PDF);
  await salvar(p);
  await toast(p, 'Frete salvo');
  await p.click('#t-fretes [data-acao="editar"]');
  await p.selectOption('#fre-sit', 'viagem');
  assert.ok(await p.isVisible('#f-frete-tirar'), 'Tirar o arquivo continua à vista ao sair de entregue');
  await salvar(p);
  await toast(p, 'Frete salvo');
  [f] = await fretes(ctx);
  assert.deepStrictEqual([f.situacao, !!f.arquivo.id], ['viagem', true]);
  await p.click('#t-fretes [data-acao="editar"]');
  assert.ok(await p.isVisible('#f-frete-tirar'), 'Tirar o arquivo aparece no frete em viagem');
  await p.check('#f-frete-tirar');
  await salvar(p);
  await toast(p, 'Frete salvo');
  [f] = await fretes(ctx);
  assert.ok(!f.arquivo, 'o arquivo saiu do frete');
});

teste('trocar o caminhão tira o motorista que veio do caminhão anterior; o escolhido à mão fica', async () => {
  const ctx = await logado(), p = await abrir(ctx, '/frota/');
  for (const [aba, x] of [['abastecer', 'ab'], ['fretes', 'fre']]) {
    await p.click(`.aba[data-aba="${aba}"]`);
    await p.selectOption(`#${x}-cam`, 'cam-f1');
    assert.strictEqual(await p.inputValue(`#${x}-mot`), 'mot-f1', aba + ': o motorista do caminhão');
    await p.selectOption(`#${x}-cam`, 'cam-f2');
    assert.strictEqual(await p.inputValue(`#${x}-mot`), '', aba + ': o caminhão novo não tem motorista');
    // escolhido à mão fica, mesmo sendo o que antes tinha vindo sozinho
    await p.selectOption(`#${x}-cam`, 'cam-f1');
    await p.selectOption(`#${x}-mot`, '');
    await p.selectOption(`#${x}-mot`, 'mot-f1');
    await p.selectOption(`#${x}-cam`, 'cam-f2');
    assert.strictEqual(await p.inputValue(`#${x}-mot`), 'mot-f1', aba + ': o motorista escolhido à mão fica');
  }
});

teste('a entrega não pode ser depois de hoje, nem antes da saída', async () => {
  const ctx = await logado();
  await limparFretes(ctx);
  await gravar(ctx, frete('f-dat', { situacao: 'viagem', saiuEm: dia(-1) }));
  const p = await abrir(ctx, '/frota/#fretes');
  await p.click('#t-entregas [data-acao="frete-entregue"]');
  await p.fill('#fre-recebedor', 'Portaria');
  await p.fill('#fre-entregue', dia(1));
  await salvar(p);
  assert.match(await p.textContent('#f-frete .f-msg'), /depois de hoje/);
  await p.fill('#fre-entregue', dia(-2));
  await salvar(p);
  assert.match(await p.textContent('#f-frete .f-msg'), /antes da saída/);
  await p.waitForTimeout(500);
  assert.strictEqual((await fretes(ctx))[0].situacao, 'viagem', 'nada foi gravado');
});

teste('carregar a cópia salva não guarda de novo o comprovante que o frete já tem', async () => {
  const ctx = await logado();
  await limparFretes(ctx);
  await gravar(ctx, frete('f-cop', { situacao: 'viagem', saiuEm: dia(-1) }));
  const p = await abrir(ctx, '/frota/#fretes');
  await p.click('#t-entregas [data-acao="frete-entregue"]');
  await p.fill('#fre-recebedor', 'Portaria');
  await p.setInputFiles('#fre-arquivo', ARQ_PDF);
  await salvar(p);
  await toast(p, 'Frete salvo');
  const [antes] = await fretes(ctx), noDisco = arquivosNoDisco();
  assert.ok(antes.arquivo.id);
  await p.click('.aba[data-aba="frota"]');
  const [baixa] = await Promise.all([p.waitForEvent('download', { timeout: 30000 }), p.click('#sec-dados [data-acao="backup"]')]);
  const buffer = fs.readFileSync(await baixa.path());
  assert.ok(JSON.parse(buffer).arquivos[antes.arquivo.id], 'a cópia leva o comprovante');
  await p.setInputFiles('#arquivo-copia', { name: 'copia-teste.json', mimeType: 'application/json', buffer });
  await toast(p, 'Cópia carregada');
  await p.waitForTimeout(500);
  const [depois] = await fretes(ctx);
  assert.strictEqual(depois.arquivo.id, antes.arquivo.id, 'o frete continua com o mesmo arquivo');
  assert.strictEqual(arquivosNoDisco(), noDisco, 'nenhum arquivo novo no disco');
});
