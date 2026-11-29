'use strict';
/* Testes do checklist antes da operação. Rodar: node --test painel/testes/checklist-servidor.test.js
   Primeiro as regras (checklist.js, sem servidor); depois as rotas, com o servidor num processo filho
   e pastas temporárias. */
const { test } = require('node:test');
const assert = require('node:assert');
const { MODELOS_PADRAO, configChecklist, modelosDe, ligarMotorista, estadoChecklist, lerEnvio } = require('../servidor/checklist');

const PNG_INICIO = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]);
const FOTO = { FOTO_OK: { 'image/jpeg': b => b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF, 'image/png': b => b.subarray(0, 8).equals(PNG_INICIO) }, LIMITE_FOTO: 3 * 1024 * 1024 };
const JPEG = Buffer.concat([Buffer.from([0xFF, 0xD8, 0xFF, 0xE0]), Buffer.alloc(200, 7), Buffer.from([0xFF, 0xD9])]);

// ---------- regras ----------
test('modelo padrão: Caminhão e Munck com itens; doc salvo vale e item sem id ou sem texto sai', () => {
  const pad = configChecklist(null);
  assert.deepStrictEqual(pad.modelos.map(m => [m.id, m.nome]), [['caminhao', 'Caminhão'], ['munck', 'Munck']]);
  assert.ok(pad.modelos[0].itens.some(i => /Pneus/.test(i.texto)) && pad.modelos[0].itens.some(i => /Freios/.test(i.texto)) && pad.modelos[0].itens.some(i => /Extintor/.test(i.texto)));
  assert.ok(pad.modelos[1].itens.some(i => /Patolas/.test(i.texto)) && pad.modelos[1].itens.some(i => /Cabo de aço/.test(i.texto)) && pad.modelos[1].itens.some(i => /Limitador de carga/.test(i.texto)));
  assert.strictEqual(MODELOS_PADRAO.id, 'checklist');
  const salvo = configChecklist({ id: 'checklist', modelos: [{ id: 'caminhao', nome: 'Caminhão', itens: [{ id: 'x', texto: 'Item novo' }, { id: '', texto: 'sem id' }, { id: 'y', texto: '  ' }] }], porCaminhao: { c1: ['munck'] } });
  assert.deepStrictEqual(salvo.modelos, [{ id: 'caminhao', nome: 'Caminhão', itens: [{ id: 'x', texto: 'Item novo' }] }]);
  assert.deepStrictEqual(salvo.porCaminhao, { c1: ['munck'] });
  assert.deepStrictEqual(configChecklist({ id: 'checklist', modelos: 'lixo' }).modelos.map(m => m.id), ['caminhao', 'munck'], 'doc com defeito: o padrão');
});

test('modelos de cada caminhão: Caminhão; munck (placa no Controle) usa os dois; o que o dono marcou vence', () => {
  const cfg = configChecklist(null), c = { id: 'c1', placa: 'ABC1D23' };
  assert.deepStrictEqual(modelosDe(cfg, c, false).map(m => m.id), ['caminhao']);
  assert.deepStrictEqual(modelosDe(cfg, c, true).map(m => m.id), ['caminhao', 'munck']);
  assert.deepStrictEqual(modelosDe(Object.assign({}, cfg, { porCaminhao: { c1: ['munck'] } }), c, false).map(m => m.id), ['munck']);
  assert.deepStrictEqual(modelosDe(Object.assign({}, cfg, { porCaminhao: { c1: [] } }), c, true), [], 'o dono desmarcou os dois');
});

test('funcionário do RH acha o motorista do DECONTO pelo CPF ou pelo nome; sem ligação, vazio', () => {
  const mots = [
    { id: 'm1', nome: 'Jose da Silva', situacao: 'ativo' },
    { id: 'm2', nome: 'Outro Nome', cpf: '111.222.333-44', situacao: 'ativo' },
    { id: 'm3', nome: 'Pedro Desligado', situacao: 'desligado' },
  ];
  assert.strictEqual(ligarMotorista({ nome: 'Qualquer', cpf: '11122233344' }, mots), 'm2', 'pelo CPF');
  assert.strictEqual(ligarMotorista({ nome: 'JOSÉ  da silva ', cpf: '99999999999' }, mots), 'm1', 'pelo nome, sem acento e espaço');
  assert.strictEqual(ligarMotorista({ nome: 'Pedro Desligado', cpf: '' }, mots), '', 'desligado não liga');
  assert.strictEqual(ligarMotorista({ nome: 'Ajudante Novo', cpf: '12312312312' }, mots), '');
});

test('o que a tela do motorista recebe: só caminhões ativos (id, placa e apelido) e os modelos', () => {
  const est = estadoChecklist({
    caminhoes: [
      { id: 'c1', placa: 'ABC1D23', apelido: 'Munck 1', renavam: '12345678901', chassi: '9BWZZZ377VT004251', obs: 'segredo', motoristaId: 'm1', situacao: 'rodando' },
      { id: 'c2', placa: 'XYZ9A87', situacao: 'parado' },
      { id: 'c3', placa: 'FOR4A00', situacao: 'fora' },
    ],
    motoristas: [{ id: 'm1', nome: 'Jose da Silva', situacao: 'ativo' }],
    config: null,
    caminhoesControle: [{ id: 'op-1', placa: 'abc-1d23' }, { id: 'op-2', placa: 'XYZ9A87', situacao: 'fora' }],
  }, { id: 'f1', nome: 'José da Silva', cpf: '' });
  assert.strictEqual(est.nome, 'José da Silva');
  assert.deepStrictEqual(est.caminhoes, [
    { id: 'c1', rotulo: 'ABC1D23 · Munck 1', modelos: ['caminhao', 'munck'] },
    { id: 'c2', rotulo: 'XYZ9A87', modelos: ['caminhao'] },
  ]);
  assert.deepStrictEqual(est.modelos.map(m => m.id), ['caminhao', 'munck']);
  assert.strictEqual(est.sugerido, 'c1', 'o caminhão do motorista ligado');
  const txt = JSON.stringify(est);
  for (const x of ['12345678901', '9BWZZZ', 'segredo', 'FOR4A00', 'op-1']) assert.ok(!txt.includes(x), 'não traz ' + x);
});

// um envio que passa: tudo OK menos o primeiro, Não OK com foto e comentário
const MODELOS = configChecklist(null).modelos;
function envio(modelos = MODELOS.slice(0, 1), mudar) {
  const itens = modelos.flatMap(m => m.itens.map(i => ({ modelo: m.id, id: i.id, resp: 'ok' })));
  itens[0] = Object.assign(itens[0], { resp: 'nok', comentario: 'Pneu traseiro careca', foto: JPEG.toString('base64') });
  return Object.assign({ id: 'ck-abcdefghij12', caminhaoId: 'c1', km: 123456, lat: -26.87, lon: -52.4, precisao: 12, itens }, mudar || {});
}
const erroDe = (corpo, modelos = MODELOS.slice(0, 1)) => lerEnvio(corpo, modelos, FOTO);

test('envio certo: cada item com a resposta, o Não OK com o comentário e a foto', () => {
  const r = erroDe(envio());
  assert.ok(!r.erro, r.erro);
  assert.strictEqual(r.id, 'ck-abcdefghij12');
  assert.strictEqual(r.km, 123456);
  assert.strictEqual(r.horimetro, null);
  assert.deepStrictEqual([r.lat, r.lon, r.precisao], [-26.87, -52.4, 12]);
  assert.strictEqual(r.itens.length, MODELOS[0].itens.length);
  const nok = r.itens[0];
  assert.deepStrictEqual([nok.modelo, nok.id, nok.texto, nok.resp, nok.comentario, nok.tipo], ['caminhao', MODELOS[0].itens[0].id, MODELOS[0].itens[0].texto, 'nok', 'Pneu traseiro careca', 'image/jpeg']);
  assert.ok(nok.buf.equals(JPEG));
  assert.ok(r.itens.slice(1).every(i => i.resp === 'ok' && !i.buf));
});

test('envio errado é recusado com o motivo', () => {
  const casos = [
    [envio(undefined, { itens: envio().itens.slice(1) }), 400, /abra o checklist de novo/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { foto: '' }) : x)) }), 400, /foto/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { comentario: '  ' }) : x)) }), 400, /coment/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { foto: Buffer.from('não é foto').toString('base64') }) : x)) }), 415, /JPG ou PNG/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 0 ? Object.assign({}, x, { foto: Buffer.concat([JPEG, Buffer.alloc(3 * 1024 * 1024)]).toString('base64') }) : x)) }), 413, /3 MB/],
    [envio(undefined, { itens: envio().itens.map((x, i) => (i === 1 ? Object.assign({}, x, { resp: 'talvez' }) : x)) }), 400, /abra o checklist de novo/],
    [envio(undefined, { km: '' }), 400, /km/],
    [envio(undefined, { km: -5 }), 400, /km/],
    [envio(undefined, { lat: '' }), 400, /localiza/],
    [envio(undefined, { id: 'qualquer' }), 400, /./],
  ];
  for (const [corpo, status, msg] of casos) {
    const r = erroDe(corpo);
    assert.strictEqual(r.status, status, JSON.stringify(r));
    assert.match(r.erro, msg);
  }
  const munck = erroDe(envio(MODELOS), MODELOS);
  assert.strictEqual(munck.status, 400, 'munck sem horímetro');
  assert.match(munck.erro, /horímetro/);
  assert.strictEqual(erroDe(envio(MODELOS, { horimetro: 1520.5 }), MODELOS).horimetro, 1520.5);
  assert.strictEqual(erroDe(envio(undefined, { itens: [...envio().itens, { modelo: 'caminhao', id: 'nao-existe', resp: 'ok' }] })).itens.length, MODELOS[0].itens.length, 'item que não é do modelo fica de fora');
});
