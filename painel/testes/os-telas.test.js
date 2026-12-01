'use strict';
/* Testes de tela da Oficina do DECONTO (Playwright): abrir a ordem de serviço põe o veículo "Na oficina";
   itens (peças do Estoque, peças compradas fora e mão de obra); fechar vira uma manutenção com as peças
   (o saldo do Estoque baixa), o Financeiro lança mão de obra + peças de fora e o veículo volta à situação
   de antes; imprimir; avisos no Painel.
   Rodar: node --test painel/testes/os-telas.test.js
   Sobe o servidor num processo filho, com pastas temporárias e as páginas de verdade. */
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium } = require('playwright');

// o node --test roda os arquivos ao mesmo tempo: trinta e duas portas depois da do telas.test.js
const PORTA = (Number(process.env.PORTA_TESTE) || 3398) + 32;
const BASE = `http://127.0.0.1:${PORTA}`;
const RAIZ = path.join(__dirname, '..', '..');
const SERVIDOR = path.join(__dirname, '..', 'servidor', 'servidor.js');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'painel-os-'));
const PUBLICO = path.join(tmp, 'publico');
const SENHA = 'senhaTeste1';
fs.mkdirSync(PUBLICO, { recursive: true });
fs.copyFileSync(path.join(RAIZ, 'sistema-carlise', 'frota.html'), path.join(PUBLICO, 'frota.html'));
fs.copyFileSync(path.join(RAIZ, 'munck', 'munck.html'), path.join(PUBLICO, 'operacao.html'));
fs.copyFileSync(path.join(RAIZ, 'financeiro', 'financeiro.html'), path.join(PUBLICO, 'financeiro.html'));
fs.copyFileSync(path.join(RAIZ, 'estoque', 'estoque.html'), path.join(PUBLICO, 'estoque.html'));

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
async function logado(opc = {}) {
  const ctx = await navegador.newContext(Object.assign({ viewport: { width: 1280, height: 900 } }, opc));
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
const gravar = (ctx, sis, col, obj) => pedir(ctx, 'PUT', `/${sis}/api/dados/${col}/${obj.id}`, obj);
const frota = ctx => pedir(ctx, 'GET', '/frota/api/dados');
const saldo = async (ctx, mid) => (await pedir(ctx, 'GET', '/estoque/api/saldos')).materiais.find(m => m.id === mid).saldo;
/* data de hoje + n dias, no fuso do computador (o mesmo da página) */
function dia(n) { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
const br = s => s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4);
const semEspaco = s => String(s).replace(/\s+/g, ' ');
const esperarToast = (p, trecho) => p.waitForFunction(x => { const t = document.querySelector('#toast'); return !!t && !t.hidden && t.textContent.includes(x); }, trecho, { timeout: 15000 });
const esperarTexto = (p, sel, trecho, timeout = 8000) => p.waitForFunction(([s, x]) => { const el = document.querySelector(s); return !!el && el.textContent.replace(/\s/g, ' ').includes(x); }, [sel, trecho], { timeout });
// o aviso ao vivo do servidor pode mostrar o item antes de a gravação terminar: espera o formulário sair do "salvando"
const lancarItem = async p => { await p.click('#f-os-item button[type="submit"]'); await p.waitForFunction(() => !document.querySelector('#f-os-item').dataset.salvando, null, { timeout: 15000 }); };
const caminhao = (id, placa, extra) => Object.assign({ id, placa, tipo: 'Truck', situacao: 'rodando', categoria: '', empresa: 'Transportes Exemplo', criadoEm: '2026-11-01T10:00:00.000Z' }, extra);
const ordem = (id, extra) => Object.assign({ id, numero: 'OS-2026-9' + id.slice(-2), veiculoTipo: 'caminhao', veiculoId: 'cam-os3', data: dia(-1), km: null, pedido: 'Pedido ' + id, oficina: '', previsao: '', sinistroId: '',
  situacao: 'aberta', situacaoAntes: 'rodando', itens: [], criadoEm: '2026-11-01T10:00:00.000Z' }, extra);

teste('abrir OS: número OS-AAAA-NNN, o veículo fica Na oficina e a OS guarda a situação de antes; apagar a aberta devolve', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-os1', 'OSA1A01', { situacao: 'parado' }));
  await gravar(ctx, 'frota', 'semirreboques', { id: 'sr-os1', placa: 'OSB1B01', tipo: 'Graneleiro', situacao: 'rodando', empresa: 'Transportes Exemplo' });
  const p = await abrir(ctx, '/frota/#oficina');
  assert.strictEqual(await p.getAttribute('.aba[data-aba="oficina"]', 'aria-selected'), 'true');
  await p.selectOption('#os-veic', 'caminhao:cam-os1');
  await p.fill('#os-data', dia(-2));
  await p.fill('#os-km', '120.500');
  await p.fill('#os-pedido', 'Barulho na suspensão dianteira');
  await p.fill('#os-oficina', 'Oficina Exemplo');
  await p.fill('#os-previsao', dia(3));
  await p.click('#f-os button[type="submit"]');
  const numero = 'OS-' + dia(-2).slice(0, 4) + '-001';
  await esperarToast(p, numero);
  const d = await frota(ctx);
  const o = d.os.find(x => x.veiculoId === 'cam-os1');
  assert.ok(o, 'OS gravada');
  assert.deepStrictEqual([o.numero, o.veiculoTipo, o.data, o.km, o.pedido, o.oficina, o.previsao, o.situacao, o.situacaoAntes, o.itens],
    [numero, 'caminhao', dia(-2), 120500, 'Barulho na suspensão dianteira', 'Oficina Exemplo', dia(3), 'aberta', 'parado', []]);
  assert.strictEqual(d.caminhoes.find(c => c.id === 'cam-os1').situacao, 'oficina', 'o caminhão fica na oficina');
  await esperarTexto(p, '#t-os', numero);
  assert.match(semEspaco(await p.textContent('#t-os')), /OSA1A01.*Barulho na suspensão dianteira.*Oficina Exemplo.*Aberta/);
  // o mesmo veículo não abre outra
  await p.selectOption('#os-veic', 'caminhao:cam-os1');
  await p.fill('#os-pedido', 'Outra coisa');
  await p.click('#f-os button[type="submit"]');
  await esperarTexto(p, '#f-os .f-msg', numero);
  // semirreboque: a segunda OS do ano; apagar a aberta devolve a situação
  await p.selectOption('#os-veic', 'semirreboque:sr-os1');
  await p.fill('#os-data', dia(-1));
  await p.fill('#os-pedido', 'Lona rasgada');
  await p.click('#f-os button[type="submit"]');
  const num2 = 'OS-' + dia(-1).slice(0, 4) + '-' + (dia(-1).slice(0, 4) === dia(-2).slice(0, 4) ? '002' : '001');
  await esperarToast(p, num2);
  assert.strictEqual((await frota(ctx)).semirreboques.find(s => s.id === 'sr-os1').situacao, 'oficina');
  await p.goto(BASE + '/frota/#frota');
  await esperarTexto(p, '#t-cam', 'Na oficina');
  await p.goto(BASE + '/frota/#oficina');
  const o2 = (await frota(ctx)).os.find(x => x.veiculoId === 'sr-os1');
  await p.click(`#t-os [data-acao="os-apagar"][data-os="${o2.id}"]`);
  await p.click(`#t-os [data-acao="os-apagar-sim"][data-os="${o2.id}"]`);
  await esperarToast(p, 'apagada');
  const d2 = await frota(ctx);
  assert.ok(!d2.os.some(x => x.id === o2.id));
  assert.strictEqual(d2.semirreboques.find(s => s.id === 'sr-os1').situacao, 'rodando', 'o semirreboque volta');
});

teste('itens e fechar: vira manutenção com as peças do Estoque (o saldo baixa), o Financeiro lança mão de obra + peças de fora, o veículo volta', async () => {
  const ctx = await logado();
  const mid = 'mat-os-filtro';
  await gravar(ctx, 'estoque', 'materiais', { id: mid, nome: 'Filtro OS', categoria: 'Filtros', unidade: 'un', minimo: null, ativo: true, criadoEm: new Date().toISOString() });
  await gravar(ctx, 'estoque', 'movimentos', { id: 'mv-os-1', tipo: 'entrada', materialId: mid, data: dia(-20), qtd: 3, valorUnit: 40, criadoEm: new Date().toISOString() });
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-os2', 'OSC2C02', { empresa: 'Transportes Exemplo' }));
  await gravar(ctx, 'frota', 'sinistros', { id: 'si-os2', veiculoTipo: 'caminhao', veiculoId: 'cam-os2', data: dia(-3), tipo: 'colisao', descricao: 'Batida leve', boletim: 'BO-OS2', seguro: false, situacao: 'conserto', criadoEm: '2026-11-01T10:00:00.000Z' });
  const p = await abrir(ctx, '/frota/#oficina');
  await p.waitForFunction(() => ESTOQUE.ok, null, { timeout: 6000 });
  await p.selectOption('#os-veic', 'caminhao:cam-os2');
  await p.fill('#os-data', dia(-1));
  await p.fill('#os-km', '50000');
  await p.fill('#os-pedido', 'Trocar filtro e correia');
  await p.selectOption('#os-sinistro', 'si-os2');
  await p.click('#f-os button[type="submit"]');
  await esperarToast(p, 'aberta');
  const o = (await frota(ctx)).os.find(x => x.veiculoId === 'cam-os2');
  await p.waitForSelector('#os-box:not([hidden])');
  await esperarTexto(p, '#os-tit', o.numero);
  // itens: peça do estoque (não passa do saldo), peça de fora e mão de obra
  await p.selectOption('#osi-tipo', 'estoque');
  await p.selectOption('#osi-mat', mid);
  await p.fill('#osi-qtd', '4');
  await lancarItem(p);
  await esperarTexto(p, '#f-os-item .f-msg', 'Em estoque: 3');
  await p.fill('#osi-qtd', '2');
  await lancarItem(p);
  await esperarTexto(p, '#t-os-itens', 'Filtro OS');
  await p.selectOption('#osi-tipo', 'fora');
  await p.fill('#osi-desc', 'Correia');
  await p.fill('#osi-valor', '80,00');
  await lancarItem(p);
  await esperarTexto(p, '#t-os-itens', 'Correia');
  await p.selectOption('#osi-tipo', 'mao');
  await p.fill('#osi-desc', 'Troca do filtro e da correia');
  await p.fill('#osi-valor', '150');
  await lancarItem(p);
  await esperarTexto(p, '#t-os-itens', 'Troca do filtro');
  await esperarTexto(p, '#t-os-itens', 'R$ 310,00');
  assert.strictEqual(await saldo(ctx, mid), 3, 'aberta, a OS ainda não tira do estoque');
  // situação: aguardando peça
  await p.selectOption('#osb-sit', 'peca');
  await esperarToast(p, 'aguardando peça');
  await esperarTexto(p, '#t-os', 'Aguardando peça');
  assert.strictEqual((await frota(ctx)).os.find(x => x.id === o.id).situacao, 'peca');
  // fechar
  await p.fill('#osf-data', dia(0));
  await p.fill('#osf-km', '49000');
  await p.click('#f-os-fechar button[type="submit"]');
  await esperarTexto(p, '#f-os-fechar .f-msg', 'menor');
  await p.fill('#osf-km', '50.120');
  await p.selectOption('#osf-tipo', 'Suspensão');
  await p.click('#f-os-fechar button[type="submit"]');
  await esperarToast(p, 'fechada');
  const d = await frota(ctx);
  const m = d.manutencoes.find(x => x.osId === o.id);
  assert.ok(m, 'manutenção com osId');
  assert.deepStrictEqual([m.data, m.veiculoTipo, m.veiculoId, m.tipo, m.km, m.servico, m.valor, m.oficina, m.sinistroId], [dia(0), 'caminhao', 'cam-os2', 'Suspensão', 50120, 150, 310, 'Oficina interna', 'si-os2']);
  assert.deepStrictEqual(m.pecas.map(x => [x.origem, x.materialId || '', x.nome, x.qtd, x.preco == null ? null : x.preco, x.valor == null ? null : x.valor]),
    [['estoque', mid, 'Filtro OS', 2, 40, null], ['comprada', '', 'Correia', 1, null, 80]]);
  assert.match(m.descricao, new RegExp(o.numero + '.*Trocar filtro e correia.*Troca do filtro e da correia'));
  const fechada = d.os.find(x => x.id === o.id);
  assert.deepStrictEqual([fechada.situacao, fechada.saida, fechada.kmSaida, fechada.manutencaoId], ['fechada', dia(0), 50120, m.id]);
  assert.strictEqual(d.caminhoes.find(c => c.id === 'cam-os2').situacao, 'rodando', 'o caminhão volta à situação de antes');
  assert.strictEqual(await saldo(ctx, mid), 1, 'o Estoque baixou as 2 peças');
  // fechada: só leitura
  await esperarTexto(p, '#t-os', 'Fechada');
  assert.strictEqual(await p.isVisible('#f-os-item'), false, 'sem lançar item');
  assert.strictEqual(await p.isVisible('#f-os-fechar'), false, 'sem fechar de novo');
  assert.strictEqual(await p.locator('#t-os-itens [data-acao="os-tirar-item"]').count(), 0);
  assert.strictEqual(await p.locator(`#t-os [data-acao="os-apagar"][data-os="${o.id}"]`).count(), 0, 'fechada não se apaga');
  // Financeiro: mão de obra + peça de fora (a do estoque saiu na compra)
  const f = await abrir(ctx, '/financeiro/');
  const sel = `#t-contas tr[data-conta="auto:frota:manutencoes:${m.id}"]`;
  await f.waitForSelector(sel);
  assert.match(semEspaco(await f.textContent(sel)), /Manutenção · Suspensão · OSC2C02.*Transportes Exemplo.*R\$\s?230,00/);
});

teste('imprimir: no papel, só a OS com o veículo, o pedido e os itens', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-os4', 'OSD4D04', { situacao: 'oficina' }));
  await gravar(ctx, 'frota', 'os', ordem('os-imp', { numero: 'OS-2026-777', veiculoId: 'cam-os4', km: 81000, pedido: 'Freio puxando para a direita', oficina: 'Oficina Exemplo', previsao: dia(2),
    itens: [{ id: 'it1', tipo: 'fora', descricao: 'Pastilha de freio', valor: 320 }, { id: 'it2', tipo: 'mao', descricao: 'Regular o freio', valor: 180 }] }));
  const p = await abrir(ctx, '/frota/#oficina');
  await esperarTexto(p, '#t-os', 'OS-2026-777');
  assert.strictEqual(await p.$eval('#os-impressao', el => getComputedStyle(el).display), 'none', 'na tela, a OS impressa não aparece');
  await p.emulateMedia({ media: 'print' });
  await p.evaluate(() => {
    window.print = () => {
      const imp = document.querySelector('#os-impressao'), d = s => getComputedStyle(document.querySelector(s)).display;
      window.impresso = { txt: imp.innerText, imp: d('#os-impressao'), barra: d('.barra'), main: d('main') };
    };
  });
  await p.click('#t-os [data-acao="os-ver"][data-os="os-imp"]');
  await p.click('#os-box [data-acao="os-imprimir"]');
  await p.waitForFunction(() => !!window.impresso);
  const r = await p.evaluate(() => window.impresso);
  assert.deepStrictEqual([r.imp, r.barra, r.main], ['block', 'none', 'none'], 'no papel, só a OS');
  const t = semEspaco(r.txt);
  for (const x of ['Ordem de serviço OS-2026-777', 'OSD4D04', '81.000 km', 'Freio puxando para a direita', 'Oficina Exemplo', br(dia(2)), 'Pastilha de freio', 'Regular o freio', 'R$ 500,00'])
    assert.ok(t.includes(x), `"${x}" em: ${t}`);
  await p.waitForFunction(() => !document.body.classList.contains('imprimir-os'), null, { timeout: 5000 });
});

teste('avisos no Painel: OS aberta há mais de 7 dias e previsão de saída vencida; fechada não avisa', async () => {
  const ctx = await logado();
  await gravar(ctx, 'frota', 'caminhoes', caminhao('cam-os3', 'OSE3E03', { situacao: 'oficina' }));
  for (const o of [
    ordem('os-a1', { data: dia(-9) }),
    ordem('os-a2', { data: dia(-2), previsao: dia(-1) }),
    ordem('os-a3', { data: dia(-7), previsao: dia(0) }),
    ordem('os-a4', { data: dia(-30), previsao: dia(-20), situacao: 'fechada', saida: dia(-19) }),
  ]) await gravar(ctx, 'frota', 'os', o);
  const p = await abrir(ctx, '/frota/#painel');
  await esperarTexto(p, '#alertas', 'OSE3E03');
  const al = semEspaco(await p.textContent('#alertas'));
  assert.match(al, new RegExp('OS-2026-9a1 do OSE3E03 está aberta há 9 dias \\(desde ' + br(dia(-9)) + '\\)'));
  assert.match(al, new RegExp('OS-2026-9a2 do OSE3E03: a previsão de saída era ' + br(dia(-1))));
  assert.strictEqual((al.match(/OS-2026-9a\d do OSE3E03/g) || []).length, 2, 'a de 7 dias, a que sai hoje e a fechada não avisam');
});

teste('celular 390px: aba Oficina sem rolagem para o lado', async () => {
  const ctx = await logado({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
  const p = await abrir(ctx, '/frota/#oficina');
  await esperarTexto(p, '#t-os', 'OS-2026-777');
  await p.click('#t-os [data-acao="os-ver"][data-os="os-imp"]');
  await p.waitForSelector('#os-box:not([hidden])');
  await p.waitForTimeout(300);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth) <= 390);
});
