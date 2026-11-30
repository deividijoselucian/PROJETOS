'use strict';
/* Testes de tela dos Orçamentos do Controle de Operação (Playwright): aba no fim, orçamento com a lista de
   clientes e a sugestão de cidade, valor calculado, vencido pela validade, Imprimir/PDF, Aprovado → Agendar
   e o valor pelo orçamento na operação. Rodar: node --test painel/testes/orcamentos-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e a página de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: oito portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 8;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-orcamentos-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));

let proc = null, navegador = null, testeAtual = '';
const errosDePagina = [], abertos = [];
function subir() {
  return new Promise((ok, falha) => {
    proc = spawn(process.execPath, [SERVIDOR], { env: Object.assign({}, process.env, { PORTA: String(PORTA), HOST: '127.0.0.1', PAINEL_SENHA: SENHA, PASTA_DADOS: path.join(tmp, 'data'), PASTA_PUBLICO: PUBLICO, PASTA_CARGA: path.join(tmp, 'carga') }), stdio: ['ignore', 'pipe', 'pipe'] });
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
async function logado() {
  const ctx = await navegador.newContext({ viewport: { width: 1280, height: 900 } });
  abertos.push(ctx);
  await ctx.route(u => /^https?:$/.test(u.protocol) && u.host !== `127.0.0.1:${PORTA}`, r => r.abort());
  ctx.on('page', p => p.on('pageerror', e => errosDePagina.push(`[${testeAtual}] ${p.url()}: ${e.message}`)));
  const r = await ctx.request.post(BASE + '/api/entrar', { data: { usuario: 'admin', senha: SENHA } });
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
const gravar = (ctx, col, obj) => pedir(ctx, 'PUT', `/operacao/api/dados/${col}/${obj.id}`, obj);
const dados = ctx => pedir(ctx, 'GET', '/operacao/api/dados');
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
const linhaOrc = async (p, id) => semEspaco(await p.locator('#t-orc tbody tr', { has: p.locator(`[data-alvo="orcamentos:${id}"]`) }).textContent());
const orc = (id, extra) => Object.assign({ id, cliente: 'Cliente Exemplo', contato: '', servico: 'Serviço de teste', caminhaoId: '', destinoA: '', destinoB: '', data: dia(3),
  precoHora: 300, horaMinima: 3, deslocamento: 150, valorFixo: null, validade: dia(10), situacao: 'rascunho', obs: '', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);

teste('aba Orçamentos no fim: novo orçamento com cliente da lista e cidade sugerida, valor calculado, situação e vencido pela validade', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', { id: 'cam-or1', placa: 'ORC1A11', apelido: 'Munck Orçamento', situacao: 'ativo' });
  await gravar(ctx, 'agenda', { id: 'ag-or0', data: dia(-20), caminhaoId: 'cam-or1', cliente: 'Cliente Exemplo', situacao: 'feito' });
  const p = await abrir(ctx, '/operacao/#orcamentos');
  const abas = await p.$$eval('.abas .aba', l => l.map(a => [a.dataset.aba, a.textContent.trim()]));
  assert.deepStrictEqual(abas[abas.length - 1], ['orcamentos', 'Orçamentos'], 'a aba nova é a última');
  await esperarTexto(p, '#t-orc', 'Nenhum orçamento');
  await p.click('[data-acao="abrir-form"][data-form="f-orc"]');
  assert.strictEqual(await p.getAttribute('#orc-cliente', 'list'), 'lista-clientes', 'a mesma lista de clientes');
  assert.ok(await p.$eval('#lista-clientes', d => Array.from(d.options).some(o => o.value === 'Cliente Exemplo')));
  assert.strictEqual(await p.inputValue('#orc-validade'), dia(15), 'validade padrão: 15 dias');
  assert.strictEqual(await p.inputValue('#orc-sit'), 'rascunho');
  await p.fill('#orc-cliente', 'Cliente Exemplo');
  await p.fill('#orc-contato', 'Contato Exemplo, (00) 0000-0000');
  await p.fill('#orc-serv', 'Içar transformador');
  await p.selectOption('#orc-cam', 'cam-or1');
  await p.locator('#orc-dest-a').pressSequentially('Joinv');
  await p.locator('#sug-destino li', { hasText: 'Joinville - SC' }).click();
  await p.fill('#orc-dest-b', 'Cidade Exemplo');
  await p.fill('#orc-data', dia(5));
  await p.fill('#orc-preco', '300,00');
  await p.fill('#orc-min', '3');
  await p.fill('#orc-desl', '150,00');
  await p.fill('#orc-validade', dia(10));
  await p.fill('#orc-obs', 'Inclui operador.');
  await p.click('#f-orc button[type="submit"]');
  await esperarToast(p, 'Orçamento salvo');
  const o = (await dados(ctx)).orcamentos.find(x => x.cliente === 'Cliente Exemplo');
  assert.ok(o && /^orc-/.test(o.id), 'gravado');
  assert.deepStrictEqual([o.contato, o.servico, o.caminhaoId, o.destinoA, o.destinoB, o.data, o.precoHora, o.horaMinima, o.deslocamento, o.valorFixo, o.validade, o.situacao, o.obs],
    ['Contato Exemplo, (00) 0000-0000', 'Içar transformador', 'cam-or1', 'Joinville - SC', 'Cidade Exemplo', dia(5), 300, 3, 150, null, dia(10), 'rascunho', 'Inclui operador.']);
  assert.strictEqual(await p.isVisible('#f-orc'), false, 'o formulário fecha');
  await esperarTexto(p, '#t-orc', 'Cliente Exemplo');
  assert.match(await linhaOrc(p, o.id), /Içar transformador.*Joinville - SC → Cidade Exemplo.*R\$ 1\.050,00.*R\$ 300,00 por hora, mínimo 3 h.*Rascunho/);

  // vencido é calculado pela validade (só rascunho ou enviado); valor fixo no lugar da conta por hora
  await gravar(ctx, 'orcamentos', orc('orc-venc', { cliente: 'Cliente Vencido', situacao: 'enviado', validade: dia(-1) }));
  await gravar(ctx, 'orcamentos', orc('orc-aprov', { cliente: 'Cliente Aprovado', situacao: 'aprovado', validade: dia(-1) }));
  await gravar(ctx, 'orcamentos', orc('orc-fixo', { cliente: 'Cliente Fixo', valorFixo: 2000, deslocamento: 100, situacao: 'recusado' }));
  await esperarTexto(p, '#t-orc', 'Cliente Fixo');
  assert.match(await linhaOrc(p, 'orc-venc'), /Vencido/);
  assert.match(await linhaOrc(p, 'orc-aprov'), /Aprovado/);
  assert.doesNotMatch(await linhaOrc(p, 'orc-aprov'), /Vencido/);
  assert.match(await linhaOrc(p, 'orc-fixo'), /R\$ 2\.100,00.*Valor fixo.*Recusado/);
  assert.strictEqual(await p.locator('#t-orc [data-acao="orc-agendar"]').count(), 1, '"Agendar" só no aprovado');
  assert.strictEqual(await p.locator('#t-orc [data-acao="orc-agendar"][data-alvo="orcamentos:orc-aprov"]').count(), 1);

  // editar: o formulário volta com os números; muda a situação
  await p.click(`#t-orc [data-acao="editar"][data-alvo="orcamentos:${o.id}"]`);
  assert.deepStrictEqual(await Promise.all(['#orc-preco', '#orc-min', '#orc-desl', '#orc-dest-a', '#orc-cam'].map(s => p.inputValue(s))), ['300,00', '3', '150,00', 'Joinville - SC', 'cam-or1']);
  await p.selectOption('#orc-sit', 'enviado');
  await p.click('#f-orc button[type="submit"]');
  await esperarToast(p, 'Orçamento salvo');
  const o2 = (await dados(ctx)).orcamentos.find(x => x.id === o.id);
  assert.deepStrictEqual([o2.situacao, o2.precoHora, o2.criadoEm], ['enviado', 300, o.criadoEm]);
  await esperarTexto(p, '#t-orc', 'Enviado');

  // sem cliente ou sem preço: não salva
  await p.click('[data-acao="abrir-form"][data-form="f-orc"]');
  await p.click('#f-orc button[type="submit"]');
  await esperarTexto(p, '#f-orc .f-msg', 'Escreva o cliente.');
  await p.fill('#orc-cliente', 'Cliente Sem Preço');
  await p.click('#f-orc button[type="submit"]');
  await esperarTexto(p, '#f-orc .f-msg', 'preço por hora ou o valor fixo');
  assert.ok(!(await dados(ctx)).orcamentos.some(x => x.cliente === 'Cliente Sem Preço'));
});

teste('Imprimir/PDF: a tela de impressão mostra só a proposta, com o valor e a validade', async () => {
  const ctx = await logado();
  await gravar(ctx, 'caminhoes', { id: 'cam-or2', placa: 'ORC2B22', situacao: 'ativo', munck: 'Munck Exemplo 30', capacidade: 8 });
  await gravar(ctx, 'orcamentos', orc('orc-imp', { cliente: 'Cliente Impresso', contato: 'Contato Exemplo', caminhaoId: 'cam-or2', destinoA: 'Joinville - SC', destinoB: 'Blumenau - SC',
    servico: 'Içar gerador', data: dia(3), precoHora: 280, horaMinima: 4, deslocamento: 200, validade: dia(7), obs: 'Pagamento em 30 dias.' }));
  const p = await abrir(ctx, '/operacao/#orcamentos');
  await esperarTexto(p, '#t-orc', 'Cliente Impresso');
  assert.strictEqual(await p.$eval('#orc-impressao', el => getComputedStyle(el).display), 'none', 'na tela, a proposta não aparece');
  await p.emulateMedia({ media: 'print' });
  await p.evaluate(() => {
    window.print = () => {
      const imp = document.querySelector('#orc-impressao'), d = s => getComputedStyle(document.querySelector(s)).display;
      window.impresso = { txt: imp.innerText, imp: d('#orc-impressao'), barra: d('.barra'), main: d('main') };
    };
  });
  await p.click('[data-acao="orc-imprimir"][data-alvo="orcamentos:orc-imp"]');
  await p.waitForFunction(() => !!window.impresso);
  const r = await p.evaluate(() => window.impresso);
  assert.deepStrictEqual([r.imp, r.barra, r.main], ['block', 'none', 'none'], 'no papel, só a proposta');
  const t = semEspaco(r.txt);
  for (const x of ['Orçamento', 'Cliente Impresso', 'Contato Exemplo', 'Içar gerador', 'Joinville - SC → Blumenau - SC', br(dia(3)), 'Munck Exemplo 30',
    'R$ 280,00', '4 h', 'R$ 200,00', 'R$ 1.320,00', 'Pagamento em 30 dias.', 'Proposta válida até ' + br(dia(7))]) assert.ok(t.includes(x), `"${x}" em: ${t}`);
  assert.ok(!t.includes('ORC2B22'), 'a placa não vai para o cliente');
  await p.waitForFunction(() => !document.body.classList.contains('imprimir-orc'), null, { timeout: 5000 });
});

teste('Aprovado → Agendar: agenda preenchida com o orçamento; na operação, o valor pelo orçamento vai para o campo valor', async () => {
  const ctx = await logado();
  await gravar(ctx, 'motoristas', { id: 'mot-or3', nome: 'Motorista Teste', situacao: 'ativo' });
  await gravar(ctx, 'caminhoes', { id: 'cam-or3', placa: 'ORC3C33', situacao: 'ativo', motoristaId: 'mot-or3', kmInicial: 5000 });
  await gravar(ctx, 'caminhoes', { id: 'cam-or4', placa: 'ORC4D44', situacao: 'ativo', kmInicial: 9000 });
  await gravar(ctx, 'agenda', { id: 'ag-sem-orc', data: dia(0), caminhaoId: 'cam-or4', cliente: 'Cliente Sem Orçamento', situacao: 'agendado' });
  await gravar(ctx, 'orcamentos', orc('orc-ag', { cliente: 'Cliente Agendado', contato: 'Contato Exemplo', caminhaoId: 'cam-or3', destinoA: 'Joinville - SC', destinoB: 'Itajaí - SC',
    servico: 'Içar caixa de água', data: dia(0), precoHora: 300, horaMinima: 3, deslocamento: 150, situacao: 'aprovado' }));
  const p = await abrir(ctx, '/operacao/#orcamentos');
  await p.click('#t-orc [data-acao="orc-agendar"][data-alvo="orcamentos:orc-ag"]');
  await p.waitForFunction(() => location.hash === '#agenda' && !document.querySelector('#f-ag').hidden);
  assert.deepStrictEqual(await Promise.all(['#ag-data', '#ag-cam', '#ag-mot', '#ag-cliente', '#ag-dest-a', '#ag-dest-b', '#ag-serv', '#ag-obs'].map(s => p.inputValue(s))),
    [dia(0), 'cam-or3', 'mot-or3', 'Cliente Agendado', 'Joinville - SC', 'Itajaí - SC', 'Içar caixa de água', 'Contato: Contato Exemplo']);
  await p.fill('#ag-hora', '08:00');
  await p.click('#f-ag button[type="submit"]');
  await esperarToast(p, 'Agendado');
  const ag = (await dados(ctx)).agenda.find(a => a.orcamentoId === 'orc-ag');
  assert.ok(ag, 'o item da agenda guarda o orcamentoId');
  assert.deepStrictEqual([ag.data, ag.hora, ag.caminhaoId, ag.motoristaId, ag.cliente, ag.situacao], [dia(0), '08:00', 'cam-or3', 'mot-or3', 'Cliente Agendado', 'agendado']);
  await p.click('.aba[data-aba="orcamentos"]');
  await esperarTexto(p, '#t-orc', 'Agendado para ' + br(dia(0)));
  assert.strictEqual(await p.locator('#t-orc [data-acao="orc-agendar"][data-alvo="orcamentos:orc-ag"]').count(), 0, 'agendado: o botão some');

  // operação de agendamento sem orçamento: nada de valor pelo orçamento
  await p.click('.aba[data-aba="agenda"]');
  await p.click('#t-agenda [data-acao="lancar-km"][data-alvo="agenda:ag-sem-orc"]');
  await p.waitForFunction(() => location.hash === '#operacao');
  await p.fill('#km-fin', '9.050');
  await esperarTexto(p, '#km-calc', 'rodados');
  assert.doesNotMatch(await p.textContent('#km-calc'), /orçamento/);

  // operação lançada do agendamento que veio do orçamento
  await p.click('.aba[data-aba="agenda"]');
  await p.click(`#t-agenda [data-acao="lancar-km"][data-alvo="agenda:${ag.id}"]`);
  await p.waitForFunction(() => location.hash === '#operacao' && document.querySelector('#km-cam').value === 'cam-or3');
  await p.fill('#km-fin', '5.120');
  await p.selectOption('#km-munck', 'sim');
  await p.fill('#km-hor-ini', '100');
  await p.fill('#km-hor-fin', '104,5');
  await esperarTexto(p, '#km-calc', 'Valor pelo orçamento: R$ 1.500,00 (4,5 h × R$ 300,00, mínimo 3 h, + deslocamento R$ 150,00)');
  await p.fill('#km-hor-fin', '101');
  await esperarTexto(p, '#km-calc', 'Valor pelo orçamento: R$ 1.050,00 (3 h × R$ 300,00, mínimo 3 h, + deslocamento R$ 150,00)');
  await p.fill('#km-hor-fin', '104,5');
  await esperarTexto(p, '#km-calc', 'R$ 1.500,00');
  assert.strictEqual(await p.inputValue('#km-valor'), '', 'a pessoa confere antes: o valor não entra sozinho');
  await p.click('#km-calc [data-acao="orc-usar-valor"]');
  assert.strictEqual(await p.inputValue('#km-valor'), '1.500,00');
  await p.click('#f-km button[type="submit"]');
  await esperarToast(p, 'Operação salva');
  const op = (await dados(ctx)).km.find(r => r.caminhaoId === 'cam-or3');
  assert.deepStrictEqual([op.valor, op.cliente, op.horimetroFinal], [1500, 'Cliente Agendado', 104.5]);
});
