'use strict';
/* Páginas do Painel Deconto: login, tela inicial com os sistemas e a moldura de cada sistema. */
const { SITUACOES } = require('./jornada');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const MARCA = '<svg width="34" height="34" viewBox="0 0 34 34" aria-hidden="true"><rect x="0.5" y="0.5" width="33" height="33" rx="7" fill="#1F3E9C"/><circle cx="17" cy="17" r="10.6" fill="none" stroke="#FFFFFF" stroke-width="4.2"/><path d="M18.6 9.6L12.6 18.2H16.4L15.2 24.6L21.6 15.4H17.8Z" fill="#F2C230"/></svg>';

/* Ícone da aba do navegador: a mesma logo. */
const ICONE = '<link rel="icon" href="data:image/svg+xml,' + encodeURIComponent(MARCA.replace(' aria-hidden="true"', ' xmlns="http://www.w3.org/2000/svg"')) + '">';

const ESTILO = `
:root {
  /* Painel: barra escura com o nome do grupo; cartões dos sistemas numa grade, cada um com a cor do seu sistema. */
  --bg: #EEF1F5; --surface: #FFFFFF; --sunk: #E4E8EF; --ink: #151A23; --muted: #535E72; --line: #D3D9E3;
  --accent: #1C47B5; --accent-hover: #15398F; --accent-ink: #FFFFFF; --ok: #0B7550; --bad: #BA2E29;
  --barra: #171C24; --barra-ink: #F3F5F8; --barra-muted: #A9B2C1; --barra-line: #2C3441; --faixa: #F2C230;
  --display: "Barlow Condensed", "Arial Narrow", system-ui, sans-serif; --body: "Barlow", system-ui, -apple-system, "Segoe UI", sans-serif;
  color-scheme: light;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #0E1117; --surface: #161B24; --sunk: #1D2430; --ink: #E7EBF2; --muted: #9CA6B8; --line: #2B3443;
    --accent: #87A3FF; --accent-hover: #A9BEFF; --accent-ink: #0E1117; --ok: #4FCB96; --bad: #FF8F87; --barra: #0A0D12; --barra-line: #232A35; color-scheme: dark; }
}
* { box-sizing: border-box; }
[hidden] { display: none !important; }
body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--ink); font: 16px/1.5 var(--body); }
h1, h2, p { margin: 0; }
.barra { background: var(--barra); color: var(--barra-ink); border-bottom: 1px solid var(--barra-line); }
.barra-in, .wrap { max-width: 1100px; margin: 0 auto; padding-left: max(16px, env(safe-area-inset-left, 0px)); padding-right: max(16px, env(safe-area-inset-right, 0px)); }
.barra-in { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-block: 12px; }
.marca { display: flex; align-items: center; gap: 10px; }
.marca strong { display: block; font: 700 1.4rem/1.1 var(--display); }
.marca span { font-size: 0.82rem; color: var(--barra-muted); }
.quem { display: flex; align-items: center; gap: 10px; font-size: 0.9rem; color: var(--barra-muted); }
.quem button { font: 600 0.88rem var(--body); color: var(--barra-ink); background: transparent; border: 1px solid var(--barra-line); border-radius: 8px; padding: 6px 12px; min-height: 36px; cursor: pointer; }
.quem button:hover { border-color: var(--faixa); }
.wrap { padding-block: 28px 56px; display: flex; flex-direction: column; gap: 22px; }
.h1 { font: 700 1.9rem/1.1 var(--display); }
.hint { color: var(--muted); font-size: 0.95rem; }
.cartoes { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); gap: 14px; }
.cartao { position: relative; display: flex; flex-direction: column; gap: 8px; background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 18px 18px 18px 22px; color: inherit; text-decoration: none; min-width: 0; overflow: hidden; }
.cartao::before { content: ""; position: absolute; inset: 0 auto 0 0; width: 6px; background: var(--cor); }
a.cartao:hover { border-color: var(--cor); box-shadow: 0 6px 18px rgba(21, 26, 35, 0.08); }
a.cartao:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
.cartao .num { font: 700 0.78rem var(--body); letter-spacing: 0.08em; text-transform: uppercase; color: var(--muted); }
.cartao h2 { font: 700 1.5rem/1.1 var(--display); }
.cartao .linha { margin-top: -4px; font-size: 0.8rem; font-weight: 600; color: var(--muted); }
.cartao p { color: var(--muted); font-size: 0.95rem; }
.cartao .abrir { margin-top: auto; align-self: flex-start; font-weight: 700; color: var(--accent); }
.cartao .aviso { font-weight: 700; font-size: 0.92rem; color: var(--bad); }
.cartao.breve { opacity: 0.7; border-style: dashed; }
.cartao.breve .abrir { color: var(--muted); }
.bloco { background: var(--surface); border: 1px solid var(--line); border-radius: 14px; padding: 18px; display: flex; flex-direction: column; gap: 12px; max-width: 560px; }
.bloco h2 { font: 600 1.25rem var(--display); }
.campos { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 12px; }
label { display: flex; flex-direction: column; gap: 5px; font-weight: 600; font-size: 0.92rem; }
input { font: inherit; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; min-height: 44px; width: 100%; }
input:focus { outline: 2px solid var(--accent); border-color: var(--accent); }
.btn { font: 700 1rem var(--body); color: var(--accent-ink); background: var(--accent); border: 0; border-radius: 9px; min-height: 44px; padding: 10px 18px; cursor: pointer; }
.btn:hover { background: var(--accent-hover); }
.btn:disabled { opacity: 0.6; cursor: wait; }
a.btn { display: inline-flex; align-items: center; text-decoration: none; }
.msg { min-height: 1.4em; font-weight: 600; font-size: 0.92rem; }
.msg.erro { color: var(--bad); } .msg.ok { color: var(--ok); }
`;
const FONTES = '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Barlow:wght@400;500;600;700&family=Barlow+Condensed:wght@600;700&display=swap">';
const cabeca = titulo => `<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n<title>${esc(titulo)}</title>\n${ICONE}\n${FONTES}\n<style>${ESTILO}</style>\n</head>\n`;

function paginaEntrar() {
  return cabeca('Painel Deconto · Entrar') + `<body>
<header class="barra"><div class="barra-in"><div class="marca">${MARCA}<div><strong>Painel Deconto</strong><span>Sistemas do grupo Deconto</span></div></div></div></header>
<main class="wrap" style="max-width:420px">
  <form class="bloco" id="f" novalidate>
    <h2>Entrar</h2>
    <label>Usuário <input id="usuario" autocomplete="username" autocapitalize="none" autofocus></label>
    <label>Senha <input id="senha" type="password" autocomplete="current-password"></label>
    <button class="btn" id="ir" type="submit">Entrar</button>
    <p class="msg erro" id="msg" role="status"></p>
  </form>
</main>
<script>
document.getElementById('f').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = document.getElementById('msg'), ir = document.getElementById('ir');
  msg.textContent = ''; ir.disabled = true;
  try {
    const r = await fetch('/api/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ usuario: document.getElementById('usuario').value, senha: document.getElementById('senha').value }) });
    const d = await r.json().catch(() => ({}));
    if (r.ok) { location.href = '/'; return; }
    msg.textContent = d.erro || 'Não consegui entrar. Tente de novo.';
  } catch (er) { msg.textContent = 'O servidor não respondeu. Confira a internet.'; }
  ir.disabled = false;
});
</script>
</body>
</html>
`;
}

// avisos: { <id do sistema>: 'texto' } aparece no cartão (ex.: contas vencendo no Financeiro)
function paginaInicial(u, sistemas, avisos = {}) {
  const cartoes = sistemas.filter(s => !s.soAdmin || u.admin).map(s => s.pronto
    ? `<a class="cartao" href="/${esc(s.id)}/" style="--cor:${esc(s.cor)}"><span class="num">Sistema ${s.numero}</span><h2>${esc(s.nome)}</h2>${s.linha ? `<span class="linha">${esc(s.linha)}</span>` : ''}<p>${esc(s.descricao)}</p>${avisos[s.id] ? `<span class="aviso">${esc(avisos[s.id])}</span>` : ''}<span class="abrir">Abrir →</span></a>`
    : `<div class="cartao breve" style="--cor:${esc(s.cor)}" aria-disabled="true"><span class="num">Sistema ${s.numero}</span><h2>${esc(s.nome)}</h2><p>Em desenvolvimento.</p><span class="abrir">Em breve</span></div>`).join('\n    ');
  // sem nenhum sistema liberado (só acontece com quem não é admin): o recado no lugar dos cartões
  if (!cartoes) return moldura(u, 'Painel Deconto', '<div><h1 class="h1">Sistemas</h1><p class="hint">Você ainda não tem nenhum sistema liberado. Peça o acesso ao administrador.</p></div>');
  return moldura(u, 'Painel Deconto', `<div><h1 class="h1">Sistemas</h1><p class="hint">Escolha o sistema que vai usar.</p></div>
  <div class="cartoes">
    ${cartoes}
  </div>
  ${u.admin ? `<section class="bloco">
    <h2>Backup</h2>
    <p class="hint">Um .zip com os dados e os arquivos (PDFs e fotos) de todos os sistemas, para guardar fora do servidor. Senhas não vão junto.</p>
    <div><a class="btn" id="baixar-backup-geral" href="/api/backup-geral" download>Baixar backup geral</a></div>
  </section>` : ''}
  ${u.admin ? usuBloco(sistemas) : ''}`);
}
/* /senha: só o "Trocar a minha senha". É o caminho de quem tem um setor só, que não vê a tela inicial
   (a "/" manda direto para o setor, e a página do setor leva "Minha senha" no lugar da volta ao painel). */
const paginaSenha = u => moldura(u, 'Painel Deconto · Minha senha', '<div><h1 class="h1">Minha senha</h1><p class="hint"><a href="/" style="color:var(--accent);font-weight:700">← Voltar</a></p></div>');
// a moldura da tela inicial e da /senha: a barra, o miolo de cada uma, o "Trocar a minha senha" e o script (Sair e a troca)
function moldura(u, titulo, miolo) {
  return cabeca(titulo) + `<body>
<header class="barra"><div class="barra-in"><div class="marca">${MARCA}<div><strong>Painel Deconto</strong><span>Sistemas do grupo Deconto</span></div></div>
  <div class="quem"><span>${esc(u.nome || u.usuario)}</span><button type="button" id="sair">Sair</button></div></div></header>
<main class="wrap">
  ${miolo}
  <form class="bloco" id="f-senha" novalidate>
    <h2>Trocar a minha senha</h2>
    <div class="campos">
      <label>Senha atual <input id="atual" type="password" autocomplete="current-password"></label>
      <label>Senha nova <input id="nova" type="password" autocomplete="new-password"></label>
    </div>
    <div><button class="btn" type="submit">Trocar a senha</button></div>
    <p class="msg" id="msg-senha" role="status"></p>
  </form>
</main>
<script>
document.getElementById('sair').addEventListener('click', async () => {
  try { await fetch('/api/sair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' }); } catch (e) { /* sai assim mesmo */ }
  location.href = '/entrar';
});
document.getElementById('f-senha').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = document.getElementById('msg-senha');
  const atual = document.getElementById('atual').value, nova = document.getElementById('nova').value;
  if (nova.length < 6) { msg.className = 'msg erro'; msg.textContent = 'A senha nova precisa ter pelo menos 6 letras ou números.'; return; }
  try {
    const r = await fetch('/api/minha-senha', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ atual, nova }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { location.href = '/entrar'; return; }
    msg.className = 'msg ' + (r.ok ? 'ok' : 'erro');
    msg.textContent = r.ok ? 'Senha trocada.' : (d.erro || 'Não consegui trocar a senha.');
    if (r.ok) { document.getElementById('atual').value = ''; document.getElementById('nova').value = ''; }
  } catch (er) { msg.className = 'msg erro'; msg.textContent = 'O servidor não respondeu. Confira a internet.'; }
});
</script>
</body>
</html>
`;
}

/* Usuários (só o admin, na página inicial, depois do backup): a lista com os sistemas de cada um (marcar ou
   desmarcar grava na hora), desligar e religar, admin, senha nova e o usuário novo (que começa sem nenhum
   sistema marcado, para ninguém ganhar todos sem querer). A senha vem do servidor (/api/usuarios) e aparece
   aqui uma vez só. */
function usuBloco(sistemas) {
  const escolhiveis = sistemas.filter(s => s.pronto && !s.soAdmin).map(s => [s.id, s.nome]);
  const cks = escolhiveis.map(([id, nome]) => `<label class="usu-ck"><input type="checkbox" data-usu-sis="${esc(id)}"> ${esc(nome)}</label>`).join('');
  return `<section class="bloco" id="bloco-usuarios">
    <style>
      .usu-ck { flex-direction: row; align-items: center; gap: 8px; font-weight: 500; }
      .usu-ck input { width: 20px; height: 20px; min-height: 0; padding: 0; margin: 0; accent-color: var(--accent); }
      .usu-sis { display: flex; flex-wrap: wrap; gap: 6px 16px; border: 0; padding: 0; margin: 0; min-width: 0; }
      .usu-sis legend { font-weight: 600; font-size: 0.92rem; padding: 0; margin-bottom: 6px; }
      .usu-item { border-top: 1px solid var(--line); padding-top: 12px; display: flex; flex-direction: column; gap: 8px; }
      .usu-item.usu-off { opacity: 0.75; }
      .usu-tag { font-size: 0.8rem; font-weight: 600; color: var(--muted); border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; white-space: nowrap; }
      .usu-tag.usu-tag-off { color: var(--bad); border-color: var(--bad); }
      .usu-acoes { display: flex; flex-wrap: wrap; gap: 8px; }
      .usu-lnk { font: 600 0.88rem var(--body); color: var(--accent); background: transparent; border: 1px solid var(--line); border-radius: 8px; padding: 6px 12px; min-height: 36px; cursor: pointer; }
      .usu-lnk:hover { border-color: var(--accent); }
      #f-usu { display: flex; flex-direction: column; gap: 12px; border-top: 1px solid var(--line); padding-top: 12px; }
      #f-usu h3 { margin: 0; font: 600 1.1rem var(--display); }
    </style>
    <h2>Usuários</h2>
    <p class="hint">Quem entra no painel e quais sistemas abre. A senha o painel gera e mostra uma vez só: anote e passe para a pessoa. Desligar ou gerar senha nova tira a pessoa do painel na hora.</p>
    <div id="usu-lista"><p class="hint">Carregando…</p></div>
    <p class="msg" id="usu-aviso" role="status"></p>
    <p class="msg ok" id="usu-senha" role="status" hidden></p>
    <form id="f-usu" novalidate>
      <h3>Novo usuário</h3>
      <div class="campos">
        <label>Nome <input id="usu-nome" autocomplete="off"></label>
        <label>Usuário <input id="usu-usuario" autocomplete="off" autocapitalize="none" placeholder="Ex.: maria.teste"></label>
      </div>
      <fieldset class="usu-sis"><legend>Sistemas que abre</legend>${cks}</fieldset>
      <label class="usu-ck"><input type="checkbox" id="usu-admin"> Admin: abre todos os sistemas e mexe nos usuários</label>
      <div><button class="btn" type="submit">Criar usuário</button></div>
      <p class="msg" id="usu-msg" role="status"></p>
    </form>
  </section>
  <script>
  (() => {
    const USU_SIS = ${JSON.stringify(escolhiveis).replace(/</g, '\\u003c')};
    const $ = id => document.getElementById(id);
    const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let lista = [];
    async function chamar(metodo, rota, corpo) {
      const r = await fetch(rota, { method: metodo, headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: corpo === undefined ? undefined : JSON.stringify(corpo) });
      if (r.status === 401) { location.href = '/entrar'; throw new Error('Entre de novo.'); }
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.erro || 'Não consegui. Tente de novo.');
      return d;
    }
    function item(x) {
      const nome = esc(x.nome || x.usuario);
      const sis = x.admin ? '<span class="hint">Admin abre todos os sistemas.</span>'
        : USU_SIS.map(s => '<label class="usu-ck"><input type="checkbox" data-usu-sis="' + esc(s[0]) + '"' + (!x.sistemas || x.sistemas.indexOf(s[0]) >= 0 ? ' checked' : '') + '> ' + esc(s[1]) + '</label>').join('');
      return '<div class="usu-item' + (x.ativo ? '' : ' usu-off') + '" data-usuario="' + esc(x.usuario) + '">'
        + '<div><strong>' + nome + '</strong> <span class="usu-tag">' + esc(x.usuario) + '</span>'
        + (x.admin ? ' <span class="usu-tag">Admin</span>' : '') + (x.ativo ? '' : ' <span class="usu-tag usu-tag-off">Desligado</span>') + '</div>'
        + '<div class="usu-sis" role="group" aria-label="Sistemas de ' + nome + '">' + sis + '</div>'
        + '<div class="usu-acoes"><button type="button" class="usu-lnk" data-usu-acao="senha">Gerar senha nova</button>'
        + '<button type="button" class="usu-lnk" data-usu-acao="ativo">' + (x.ativo ? 'Desligar' : 'Religar') + '</button>'
        + '<button type="button" class="usu-lnk" data-usu-acao="admin">' + (x.admin ? 'Tirar o admin' : 'Tornar admin') + '</button></div></div>';
    }
    const mostrar = () => { $('usu-lista').innerHTML = lista.map(item).join(''); };
    function aviso(t, erro) { $('usu-aviso').className = 'msg ' + (erro ? 'erro' : 'ok'); $('usu-aviso').textContent = t; }
    function senha(d) {
      $('usu-senha').innerHTML = 'Senha de <b>' + esc(d.usuario) + '</b>: <strong>' + esc(d.senha) + '</strong>. Anote e passe para a pessoa: ela não aparece de novo.';
      $('usu-senha').hidden = false;
    }
    chamar('GET', '/api/usuarios').then(l => { lista = l; mostrar(); }).catch(e => { $('usu-lista').innerHTML = ''; aviso(e.message, true); });
    $('f-usu').addEventListener('submit', async e => {
      e.preventDefault();
      $('usu-senha').hidden = true; aviso('');
      const sistemas = Array.from(document.querySelectorAll('#f-usu [data-usu-sis]:checked'), c => c.dataset.usuSis);
      try {
        const d = await chamar('POST', '/api/usuarios', { nome: $('usu-nome').value, usuario: $('usu-usuario').value, sistemas, admin: $('usu-admin').checked });
        lista = d.usuarios; mostrar(); senha(d);
        $('f-usu').reset(); $('usu-msg').textContent = '';
      } catch (er) { $('usu-msg').className = 'msg erro'; $('usu-msg').textContent = er.message; }
    });
    $('usu-lista').addEventListener('click', async e => {
      const b = e.target.closest('[data-usu-acao]');
      if (!b) return;
      const x = lista.find(y => y.usuario === b.closest('[data-usuario]').dataset.usuario), acao = b.dataset.usuAcao;
      if (!x) return;
      $('usu-senha').hidden = true; aviso('');
      try {
        const rota = '/api/usuarios/' + encodeURIComponent(x.usuario);
        const d = acao === 'senha' ? await chamar('POST', rota + '/senha', {}) : await chamar('POST', rota, acao === 'ativo' ? { ativo: !x.ativo } : { admin: !x.admin });
        lista = d.usuarios; mostrar();
        if (d.senha) senha(d);
        else aviso(x.nome + (acao === 'ativo' ? (x.ativo ? ' foi desligado e saiu do painel.' : ' foi religado.') : (x.admin ? ' deixou de ser admin.' : ' agora é admin.')));
      } catch (er) { aviso(er.message, true); }
    });
    $('usu-lista').addEventListener('change', async e => {
      const c = e.target.closest('[data-usu-sis]');
      if (!c) return;
      const caixa = c.closest('[data-usuario]'), x = lista.find(y => y.usuario === caixa.dataset.usuario);
      const sistemas = Array.from(caixa.querySelectorAll('[data-usu-sis]:checked'), k => k.dataset.usuSis)
        .concat((x.sistemas || []).filter(id => !USU_SIS.some(s => s[0] === id))); // sistema oculto: sem caixa, a permissão guardada fica
      $('usu-senha').hidden = true; aviso('');
      try {
        lista = (await chamar('POST', '/api/usuarios/' + encodeURIComponent(x.usuario), { sistemas })).usuarios;
        aviso('Sistemas de ' + x.nome + ' gravados.');
      } catch (er) { aviso(er.message, true); }
      mostrar();
    });
  })();
  </script>`;
}

/* A página do sistema (feita para o claude.ai, sem <head>) ganha o <head> com título, fontes
   e window.PAINEL, que liga o modo servidor dela. O título e as fontes só saem das linhas do
   começo, antes do primeiro <style> (ou <script>): o JavaScript da página também escreve
   <title> e <link> dentro de textos, e esses não podem ser mexidos.
   umSetor: quem só tem este setor não tem tela inicial para onde voltar (a "/" traria de volta para cá): a
   volta ao painel da barra (o único href="/" de cada página) dá lugar a "Minha senha". O id e o hidden do
   link ficam, porque a página mexe neles. */
const RESET = '*,*::before,*::after{box-sizing:border-box}body{margin:0}img{max-width:100%}[hidden]{display:none!important}';
function paginaSistema(htmlSistema, u, s, umSetor) {
  if (umSetor) htmlSistema = htmlSistema.replace(/<a href="\/"([^>]*)>[\s\S]*?<\/a>/, (m, resto) => `<a href="/senha"${resto.replace(/ title="[^"]*"/, '')}>Minha senha</a>`);
  const cab = [];
  const fim = htmlSistema.search(/<(?:style|script)[\s>]/i);
  const topo = fim < 0 ? htmlSistema : htmlSistema.slice(0, fim), resto = fim < 0 ? '' : htmlSistema.slice(fim);
  const corpo = topo.replace(/<title>[\s\S]*?<\/title>\n?|<meta name="claude:[^>]*>\n?|<link rel="(?:preconnect|stylesheet)"[^>]*>\n?/g, m => { if (!m.includes('claude:')) cab.push(m.trim()); return ''; }) + resto;
  const painel = JSON.stringify({ usuario: u.usuario, nome: u.nome, admin: !!u.admin, sistema: s.id, nomeSistema: s.nome }).replace(/</g, '\\u003c');
  return '<!doctype html>\n<html lang="pt-BR">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
    + ICONE + '\n' + cab.join('\n') + `\n<style>${RESET}</style>\n<script>window.PAINEL = ${painel};</script>\n</head>\n<body>\n` + corpo + '\n</body>\n</html>\n';
}

/* App do ponto (/ponto/, entra com CPF e senha). A foto é tirada ao vivo pela câmera da frente
   (sem galeria), em ~1024 px JPEG; o local, do GPS na hora. A hora que vale é a do servidor. */
const ESTILO_PONTO = `
.ponto-wrap { max-width: 480px; gap: 18px; }
.btn.sec { background: var(--surface); color: var(--ink); border: 1px solid var(--line); }
.btn.sec:hover { background: var(--sunk); }
.botoes { display: flex; flex-wrap: wrap; gap: 10px; }
.camera video { display: block; width: 100%; max-height: 55vh; object-fit: cover; border-radius: 12px; background: #000; transform: scaleX(-1); }
#tirar { flex: 1; min-height: 56px; font-size: 1.2rem; }
.relogio strong { display: block; font: 700 3.4rem/1 var(--display); font-variant-numeric: tabular-nums; }
.relogio span { color: var(--muted); }
.bater { width: 100%; min-height: 96px; font-size: 1.45rem; border-radius: 16px; }
.bater.entrada { background: var(--ok); }
.bater.saida { background: var(--accent); }
.comprovante { border-color: var(--ok); border-width: 2px; }
.comprovante strong { font: 700 1.5rem/1.2 var(--display); color: var(--ok); }
a.btn { display: inline-flex; align-items: center; text-decoration: none; }
/* checklist: OK / Não OK / Não se aplica como três botões grandes (rádios de verdade por baixo) */
.ponto-wrap select, .ponto-wrap textarea { font: inherit; color: var(--ink); background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 10px 12px; min-height: 44px; width: 100%; }
.ponto-wrap textarea { resize: vertical; }
.ck-mod { font: 700 1.35rem var(--display); margin-top: 6px; }
.ck-item { border: 1px solid var(--line); border-radius: 12px; padding: 8px 12px 12px; margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 10px; }
.ck-item legend { font-weight: 700; padding: 0 4px; }
.ck-item.falta { border: 2px solid var(--bad); }
.ck-resp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.ck-resp label { position: relative; flex-direction: row; align-items: center; justify-content: center; text-align: center; min-height: 48px; padding: 6px; border: 1px solid var(--line); border-radius: 9px; background: var(--bg); cursor: pointer; font-size: 0.95rem; }
.ck-resp input { position: absolute; opacity: 0; pointer-events: none; }
.ck-resp label:has(input:focus-visible) { outline: 3px solid var(--accent); outline-offset: 2px; }
.ck-resp .r-ok:has(input:checked) { background: var(--ok); border-color: var(--ok); color: var(--accent-ink); }
.ck-resp .r-nok:has(input:checked) { background: var(--bad); border-color: var(--bad); color: var(--accent-ink); }
.ck-resp .r-na:has(input:checked) { background: var(--sunk); border-color: var(--ink); }
.ck-nok { display: flex; flex-direction: column; gap: 8px; }
.ck-mini { width: 112px; height: 84px; object-fit: cover; border-radius: 8px; }
.camera.traseira video { transform: none; }
/* jornada do motorista: a situação de agora em destaque */
.situacoes { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
.situacoes .btn { min-height: 56px; padding: 8px; }
.situacoes .btn[aria-pressed="true"] { background: var(--accent); color: var(--accent-ink); border-color: var(--accent); }
#jor-agora { font-weight: 700; }
/* EPI para confirmar: cada entrega com o botão Recebi */
.epi-lista { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.epi-lista li { display: flex; align-items: center; gap: 10px; border-left: 4px solid var(--accent); padding-left: 10px; }
.epi-lista li > div { flex: 1; min-width: 0; display: flex; flex-direction: column; overflow-wrap: anywhere; }
`;
/* O que o ponto e o checklist usam igual: o local do GPS na hora, como liberar a câmera ou o local,
   e o quadro da câmera agora, com ~1024 px no lado maior. */
const JS_CAMERA = `function local() {
  return new Promise(function (ok, falha) {
    if (!navigator.geolocation) return falha({ code: 2 });
    navigator.geolocation.getCurrentPosition(ok, falha, { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 });
  });
}
// como liberar a câmera ou o local, no Android (Chrome ou o app instalado) e no iPhone
function comoLiberar(android, iphone) {
  return ' Para liberar: no Android, toque no cadeado ao lado do endereço (no app instalado: segure o ícone › Informações do app) › Permissões › ' + android + ' › Permitir. No iPhone: Ajustes › Safari › ' + iphone + ' › Permitir. Depois tente de novo.';
}
function quadro(v) {
  var k = Math.min(1, 1024 / Math.max(v.videoWidth, v.videoHeight)), c = document.createElement('canvas');
  c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k);
  c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
  return c;
}`;
/* App instalável (PWA): Android/Chrome oferece "Instalar app"; iPhone, "Adicionar à Tela de Início". */
const MANIFEST_PONTO = JSON.stringify({
  id: '/ponto/', name: 'Ponto Deconto', short_name: 'Ponto', lang: 'pt-BR', description: 'Ponto pelo celular da Deconto, com foto e local.',
  start_url: '/ponto/', scope: '/ponto/', display: 'standalone', orientation: 'portrait', background_color: '#EEF1F5', theme_color: '#171C24',
  icons: [192, 512].map(t => ({ src: `/ponto/icone-${t}.png`, sizes: `${t}x${t}`, type: 'image/png', purpose: 'any maskable' })),
});
// Service worker mínimo: não guarda nada (o ponto não registra sem internet); sem internet, a tela diz isso.
const SW_PONTO = `self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ponto Deconto</title><p style="font:18px/1.5 system-ui;padding:24px">Sem internet. O ponto só é registrado com internet: ligue os dados móveis ou o Wi-Fi e abra o app de novo.</p>', { headers: { 'Content-Type': 'text/html; charset=utf-8' } })));
});
`;
const PWA_PONTO = `<link rel="manifest" href="/ponto/manifest.webmanifest">
<link rel="apple-touch-icon" href="/ponto/icone-192.png">
<meta name="theme-color" content="#171C24">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="Ponto">
<script>if ('serviceWorker' in navigator) navigator.serviceWorker.register('/ponto/sw.js', { scope: '/ponto/' }).catch(function () {});</script>
`;
const cabecaPonto = titulo => cabeca(titulo).replace('</style>\n</head>', ESTILO_PONTO + '</style>\n' + PWA_PONTO + '</head>');
const BARRA_PONTO = `<header class="barra"><div class="barra-in"><div class="marca">${MARCA}<div><strong>Ponto Deconto</strong><span>Controle interno de ponto</span></div></div></div></header>`;
// o endereço /ponto/<token> da fase 1
function paginaPontoMudou() {
  return cabecaPonto('Ponto Deconto') + `<body>
${BARRA_PONTO}
<main class="wrap ponto-wrap"><section class="bloco">
  <h2>O ponto agora é pelo app</h2>
  <p>Este endereço do ponto não vale mais. Use o app do ponto e entre com o seu CPF e a senha que o RH passou.</p>
  <div><a class="btn" href="/ponto/">Abrir o app do ponto</a></div>
</section></main>
</body>
</html>
`;
}
function paginaPontoEntrar() {
  return cabecaPonto('Ponto Deconto · Entrar') + `<body>
${BARRA_PONTO}
<main class="wrap ponto-wrap">
  <form class="bloco" id="f" novalidate>
    <h2>Entrar</h2>
    <label>CPF <input id="cpf" inputmode="numeric" autocomplete="username" placeholder="000.000.000-00"></label>
    <label>Senha <input id="senha" type="password" autocomplete="current-password"></label>
    <button class="btn" id="ir" type="submit">Entrar</button>
    <p class="msg erro" id="msg" role="status"></p>
    <p class="hint">A senha inicial é o RH quem passa. No primeiro acesso, o app pede para trocar.</p>
  </form>
  <section class="bloco" id="instalar">
    <h2>Instale o app no celular</h2>
    <p><strong>Android (Chrome):</strong> toque nos três pontinhos ⋮ no canto de cima e em <strong>Instalar app</strong> (ou <strong>Adicionar à tela inicial</strong>).</p>
    <p><strong>iPhone (Safari):</strong> toque em Compartilhar (o quadrado com a seta para cima) e em <strong>Adicionar à Tela de Início</strong>.</p>
    <p class="hint">Depois, abra pelo ícone "Ponto" na tela do celular. O ponto só registra com internet.</p>
  </section>
</main>
<script>
// aberto pelo ícone (já instalado): não precisa ensinar a instalar
if (matchMedia('(display-mode: standalone)').matches || navigator.standalone) document.getElementById('instalar').hidden = true;
document.getElementById('f').addEventListener('submit', async function (e) {
  e.preventDefault();
  var msg = document.getElementById('msg'), ir = document.getElementById('ir');
  msg.textContent = ''; ir.disabled = true;
  try {
    var r = await fetch('/ponto/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ cpf: document.getElementById('cpf').value, senha: document.getElementById('senha').value }) });
    var d = await r.json().catch(function () { return {}; });
    if (r.ok) { location.replace('/ponto/'); return; }
    msg.textContent = d.erro || 'Não consegui entrar. Tente de novo.';
  } catch (er) { msg.textContent = 'O servidor não respondeu. Confira a internet.'; }
  ir.disabled = false;
});
</script>
</body>
</html>
`;
}
function paginaPonto(estado) {
  const dados = JSON.stringify(estado).replace(/</g, '\\u003c');
  return cabecaPonto('Ponto Deconto') + `<body>
${BARRA_PONTO}
<main class="wrap ponto-wrap">
  <div><p class="hint">Olá,</p><h1 class="h1" id="nome">${esc(estado.nome)}</h1></div>
  <form class="bloco" id="f-trocar" hidden novalidate>
    <h2>Troque a sua senha</h2>
    <p class="hint">É o seu primeiro acesso (ou o RH gerou uma senha nova). Escolha uma senha só sua, com pelo menos 6 letras ou números.</p>
    <label>Senha nova <input id="nova" type="password" autocomplete="new-password"></label>
    <label>Repita a senha nova <input id="nova2" type="password" autocomplete="new-password"></label>
    <div><button class="btn" type="submit">Trocar a senha</button></div>
    <p class="msg erro" id="msg-trocar" role="status"></p>
  </form>
  <div id="app" hidden style="display:contents">
    <div class="relogio" aria-live="off"><strong id="hora">--:--:--</strong><span id="dia"></span></div>
    <p class="hint" id="ultimo"></p>
    <section class="bloco" id="aviso" hidden>
      <h2>Aviso de privacidade</h2>
      <p>Ao registrar o ponto, este celular manda para o RH da Deconto uma foto sua e o local daquele momento. No checklist do caminhão, manda para o escritório (DECONTO) as fotos dos itens Não OK e o local daquele momento.${estado.controlaJornada ? ' Como você controla a jornada, cada toque na situação (Dirigindo, Espera e as outras) manda para o RH o local daquele momento, sem foto.' : ''} Na despesa de viagem, manda para o escritório (Financeiro) a foto do recibo e, se estiver liberado, o local daquele momento. Nada é enviado fora disso, e a Deconto usa só para conferir o ponto, o checklist e as despesas (LGPD).</p>
      <div><button class="btn" type="button" id="entendi">Entendi</button></div>
    </section>
    <button class="btn bater entrada" type="button" id="bater" hidden>Registrar entrada</button>
    <section class="bloco camera" id="camera" hidden aria-label="Câmera">
      <video id="video" autoplay playsinline muted></video>
      <div class="botoes"><button class="btn" type="button" id="tirar" disabled>Tirar foto</button><button class="btn sec" type="button" id="cancelar">Cancelar</button></div>
    </section>
    <p class="msg" id="msg" role="status" aria-live="polite"></p>
    <section class="bloco comprovante" id="comprovante" hidden aria-live="polite">
      <strong id="comp-tipo"></strong>
      <p id="comp-det"></p>
    </section>
    ${estado.controlaJornada ? `<section class="bloco" id="jornada" hidden aria-label="Jornada">
      <h2>Jornada</h2>
      <p id="jor-agora"></p>
      <div class="situacoes">${Object.entries(SITUACOES).map(([k, nome]) => `<button class="btn sec" type="button" data-situacao="${k}" aria-pressed="false">${esc(nome)}</button>`).join('')}</div>
      <p class="hint">Toque na situação sempre que ela mudar. Vai a hora do servidor e o local, sem foto.</p>
    </section>` : ''}
    <section class="bloco" id="epi" hidden aria-label="EPI para confirmar">
      <h2>EPI para confirmar</h2>
      <ul class="epi-lista" id="epi-lista"></ul>
      <p class="hint">Confira o que o RH entregou e toque em Recebi. Vale como a sua assinatura na ficha de EPI: vai a hora do servidor e o local deste celular, sem foto.</p>
    </section>
    <p class="hint">Ao tocar no botão, a câmera da frente abre para a foto e o celular pega o local na hora.</p>
    <div><a class="btn sec" href="/ponto/despesa" id="ir-despesa">Despesa de viagem</a></div>
  </div>
  <div><button class="btn sec" type="button" id="sair">Sair deste celular</button></div>
</main>
<script>
var P = ${dados};
var dif = P.agora - Date.now();
var $ = function (id) { return document.getElementById(id); };
var FUSO = 'America/Sao_Paulo';
var NOME_TIPO = { entrada: 'Entrada', saida: 'Saída' };
var dataBR = function (s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4); };
function tic() {
  var d = new Date(Date.now() + dif);
  $('hora').textContent = d.toLocaleTimeString('pt-BR', { timeZone: FUSO, hour: '2-digit', minute: '2-digit', second: '2-digit' });
  $('dia').textContent = d.toLocaleDateString('pt-BR', { timeZone: FUSO, weekday: 'long', day: '2-digit', month: 'long' });
  tempoJornada();
}
function mostrar() {
  $('bater').textContent = P.proximo === 'saida' ? 'Registrar saída' : 'Registrar entrada';
  $('bater').className = 'btn bater ' + P.proximo;
  $('ultimo').textContent = P.ultimo ? 'Último registro: ' + NOME_TIPO[P.ultimo.tipo] + ' em ' + dataBR(P.ultimo.data) + ' às ' + P.ultimo.hora + '.' : 'Nenhum registro ainda.';
  if (!P.controlaJornada) return;
  // os botões de situação: só depois da Entrada de hoje (e do aviso de privacidade)
  $('jornada').hidden = !aviso || P.proximo !== 'saida';
  document.querySelectorAll('[data-situacao]').forEach(function (b) { b.setAttribute('aria-pressed', String(!!P.jornada && b.dataset.situacao === P.jornada.situacao)); });
  tempoJornada();
}
var nomeSituacao = function (k) { var b = document.querySelector('[data-situacao="' + k + '"]'); return b ? b.textContent : k; };
function tempoJornada() {
  if (!P.controlaJornada) return;
  if (!P.jornada) { $('jor-agora').textContent = ''; return; }
  // shortcut: hora de Xanxerê fixa em -03:00 (sem horário de verão desde 2019); se voltar, mandar o "em" do servidor
  var m = Math.max(0, Math.floor((Date.now() + dif - Date.parse(P.jornada.data + 'T' + P.jornada.hora + ':00-03:00')) / 60000));
  $('jor-agora').textContent = 'Agora: ' + nomeSituacao(P.jornada.situacao) + ' desde ' + P.jornada.hora + ' (há ' + (m >= 60 ? Math.floor(m / 60) + ' h ' : '') + (m % 60) + ' min)';
}
function msg(t, erro) { $('msg').textContent = t; $('msg').className = 'msg' + (erro ? ' erro' : ''); }
${JS_CAMERA}
var fluxo = null; // a câmera aberta
function fecharCamera() {
  if (fluxo) fluxo.getTracks().forEach(function (t) { t.stop(); });
  fluxo = null;
  $('video').srcObject = null;
  $('camera').hidden = true;
  $('bater').hidden = false;
}
var aviso = false;
try { aviso = localStorage.getItem('ponto-aviso-lido') === '1'; } catch (e) { /* sem localStorage: mostra o aviso */ }
$('f-trocar').hidden = !P.trocar;
$('app').hidden = P.trocar;
$('aviso').hidden = aviso;
$('bater').hidden = !aviso;
$('entendi').addEventListener('click', function () {
  try { localStorage.setItem('ponto-aviso-lido', '1'); } catch (e) { /* mostra de novo na próxima vez */ }
  aviso = true;
  $('aviso').hidden = true; $('bater').hidden = false; mostrar(); $('bater').focus();
});
// a foto é sempre ao vivo, da câmera da frente: não há como escolher uma da galeria
$('bater').addEventListener('click', async function () {
  msg('');
  $('comprovante').hidden = true;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('Este navegador não abre a câmera, e sem a foto o ponto não é registrado. Use o Chrome (Android) ou o Safari (iPhone).', true); return; }
  $('bater').disabled = true;
  try {
    fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 } }, audio: false });
  } catch (e) {
    msg(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError')
      ? 'Sem a câmera o ponto não é registrado: a câmera não foi liberada para o app do ponto.' + comoLiberar('Câmera', 'Câmera')
      : 'Sem a câmera o ponto não é registrado, e não consegui abrir a câmera deste celular. Feche outros apps que usam a câmera e tente de novo.', true);
    return;
  } finally { $('bater').disabled = false; }
  $('tirar').disabled = true;
  $('video').srcObject = fluxo;
  $('bater').hidden = true;
  $('camera').hidden = false;
});
$('video').addEventListener('loadeddata', function () { $('tirar').disabled = false; });
$('cancelar').addEventListener('click', fecharCamera);
$('tirar').addEventListener('click', async function () {
  var c = quadro($('video')); // a foto, em JPEG logo abaixo
  fecharCamera();
  $('bater').disabled = true;
  try {
    var foto = await new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.8); });
    if (!foto || !foto.size) { msg('Não consegui tirar a foto. Tente de novo.', true); return; }
    msg('Pegando o local…');
    var pos;
    try { pos = await local(); } catch (e) {
      msg(e && e.code === 1 ? 'Sem a localização o ponto não é registrado: o local não foi liberado para o app do ponto.' + comoLiberar('Local', 'Localização') : 'Sem a localização o ponto não é registrado, e não consegui pegar o local. Ligue o GPS (Localização), vá para um lugar aberto e tente de novo.', true);
      return;
    }
    msg('Enviando…');
    var r, d;
    try {
      r = await fetch('/ponto/registrar', { method: 'POST', body: foto, credentials: 'same-origin',
        headers: { 'Content-Type': 'image/jpeg', 'X-Lat': String(pos.coords.latitude), 'X-Lon': String(pos.coords.longitude), 'X-Precisao': String(Math.round(pos.coords.accuracy || 0)) } });
      d = await r.json().catch(function () { return {}; });
    } catch (e) { msg('Não deu para confirmar se o ponto chegou (sem internet?). Abra o app de novo e confira o último registro antes de tentar outra vez.', true); return; }
    if (r.status === 401 || r.status === 403) { location.replace('/ponto/'); return; } // saiu deste celular ou tem de trocar a senha
    if (!r.ok) {
      if (d.proximo) { P.proximo = d.proximo; P.ultimo = d.ultimo || P.ultimo; mostrar(); }
      msg(d.erro || 'O ponto não foi registrado. Tente de novo.', true);
      return;
    }
    P.proximo = d.proximo;
    P.ultimo = { tipo: d.tipo, data: d.data, hora: d.hora };
    P.jornada = d.tipo === 'entrada' ? { situacao: 'parado', data: d.data, hora: d.hora } : null; // até o primeiro toque, trabalho parado
    mostrar();
    msg('');
    $('comp-tipo').textContent = NOME_TIPO[d.tipo] + ' registrada às ' + d.hora;
    $('comp-det').textContent = d.nome + ' · ' + dataBR(d.data) + ' · hora do servidor';
    $('comprovante').hidden = false;
  } finally { $('bater').disabled = false; }
});
// situação da jornada: o local do GPS na hora, sem foto; a hora que vale é a do servidor
if (P.controlaJornada) $('jornada').addEventListener('click', async function (e) {
  var b = e.target.closest('[data-situacao]'), botoes = document.querySelectorAll('[data-situacao]');
  if (!b) return;
  msg('');
  $('comprovante').hidden = true;
  botoes.forEach(function (x) { x.disabled = true; });
  try {
    msg('Pegando o local…');
    var pos;
    try { pos = await local(); } catch (er) {
      msg(er && er.code === 1 ? 'Sem a localização a situação não é marcada: o local não foi liberado para o app do ponto.' + comoLiberar('Local', 'Localização') : 'Sem a localização a situação não é marcada, e não consegui pegar o local. Ligue o GPS (Localização), vá para um lugar aberto e tente de novo.', true);
      return;
    }
    msg('Enviando…');
    var r, d;
    try {
      r = await fetch('/ponto/marcar', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ situacao: b.dataset.situacao, lat: pos.coords.latitude, lon: pos.coords.longitude, precisao: Math.round(pos.coords.accuracy || 0) }) });
      d = await r.json().catch(function () { return {}; });
    } catch (er) { msg('Não deu para confirmar se a marcação chegou (sem internet?). Abra o app de novo e confira a situação de agora antes de tentar outra vez.', true); return; }
    if (r.status === 401 || r.status === 403) { location.replace('/ponto/'); return; } // saiu deste celular, tem de trocar a senha ou o RH desligou a jornada
    if (!r.ok) { msg(d.erro || 'A situação não foi marcada. Tente de novo.', true); return; }
    P.jornada = { situacao: d.situacao, data: d.data, hora: d.hora };
    mostrar();
    msg(nomeSituacao(d.situacao) + ' marcado às ' + d.hora + ' (hora do servidor).');
  } finally { botoes.forEach(function (x) { x.disabled = false; }); }
});
// EPI: as entregas do RH ainda não confirmadas; Recebi manda o local na hora (a hora que vale é a do servidor)
var MOTIVO_EPI = { primeira: 'primeira entrega', troca: 'troca', perda: 'perda', dano: 'dano' };
function mostrarEpi() {
  var ul = $('epi-lista');
  ul.textContent = '';
  P.epis.forEach(function (e) {
    var li = document.createElement('li'), txt = document.createElement('div'), nome = document.createElement('strong'), det = document.createElement('span'), b = document.createElement('button');
    nome.textContent = e.epi;
    det.className = 'hint';
    det.textContent = [e.ca ? 'CA ' + e.ca : '', e.quantidade + (e.quantidade === 1 ? ' unidade' : ' unidades'), MOTIVO_EPI[e.motivo] || '', 'entregue em ' + dataBR(String(e.data))].filter(Boolean).join(' · ');
    txt.append(nome, det);
    b.type = 'button'; b.className = 'btn'; b.dataset.entrega = e.id; b.textContent = 'Recebi';
    li.append(txt, b);
    ul.append(li);
  });
  $('epi').hidden = !aviso || !P.epis.length; // depois do aviso de privacidade, como a jornada
}
$('entendi').addEventListener('click', mostrarEpi);
$('epi').addEventListener('click', async function (ev) {
  var b = ev.target.closest('[data-entrega]'), botoes = $('epi').querySelectorAll('button');
  if (!b) return;
  msg('');
  $('comprovante').hidden = true;
  botoes.forEach(function (x) { x.disabled = true; });
  try {
    msg('Pegando o local…');
    var pos;
    try { pos = await local(); } catch (er) {
      msg(er && er.code === 1 ? 'Sem a localização o recebimento não é confirmado: o local não foi liberado para o app do ponto.' + comoLiberar('Local', 'Localização') : 'Sem a localização o recebimento não é confirmado, e não consegui pegar o local. Ligue o GPS (Localização), vá para um lugar aberto e tente de novo.', true);
      return;
    }
    msg('Enviando…');
    var r, d;
    try {
      r = await fetch('/ponto/epi', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entregaId: b.dataset.entrega, lat: pos.coords.latitude, lon: pos.coords.longitude, precisao: Math.round(pos.coords.accuracy || 0) }) });
      d = await r.json().catch(function () { return {}; });
    } catch (er) { msg('Não deu para confirmar se chegou (sem internet?). Toque em Recebi de novo: não fica repetido.', true); return; }
    if (r.status === 401 || r.status === 403) { location.replace('/ponto/'); return; } // saiu deste celular ou tem de trocar a senha
    // 409: já confirmada (a resposta da primeira vez se perdeu); 404: o RH apagou a entrega. Nos dois, sai da lista.
    if (r.ok || r.status === 404 || r.status === 409) { P.epis = P.epis.filter(function (e) { return e.id !== b.dataset.entrega; }); mostrarEpi(); }
    msg(r.ok ? 'Recebimento confirmado às ' + d.hora + ' (hora do servidor).' : d.erro || 'O recebimento não foi confirmado. Tente de novo.', !r.ok);
  } finally { botoes.forEach(function (x) { x.disabled = false; }); }
});
mostrarEpi();
$('f-trocar').addEventListener('submit', async function (e) {
  e.preventDefault();
  var nova = $('nova').value, m = $('msg-trocar'), r, d;
  if (nova.length < 6) { m.textContent = 'A senha nova precisa ter pelo menos 6 letras ou números.'; return; }
  if (nova !== $('nova2').value) { m.textContent = 'As duas senhas não são iguais.'; return; }
  try {
    r = await fetch('/ponto/senha', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ nova: nova }) });
    d = await r.json().catch(function () { return {}; });
  } catch (er) { m.textContent = 'O servidor não respondeu. Confira a internet.'; return; }
  if (r.ok || r.status === 401) { location.replace('/ponto/'); return; }
  m.textContent = d.erro || 'Não consegui trocar a senha. Tente de novo.';
});
$('sair').addEventListener('click', async function () {
  if (!confirm('Sair deste celular? Para bater o ponto de novo, entre com o seu CPF e a senha.')) return;
  var r = await fetch('/ponto/sair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: '{}' }).catch(function () { return null; });
  // sem a resposta, o celular continua logado: avisa em vez de fingir que saiu
  if (!r || !r.ok) {
    var t = 'Não consegui sair deste celular (sem internet?). Tente de novo.';
    if (P.trocar) $('msg-trocar').textContent = t; else msg(t, true);
    return;
  }
  location.replace('/ponto/');
});
mostrar();
tic();
setInterval(tic, 1000);
</script>
</body>
</html>
`;
}

/* Checklist antes da operação (/ponto/checklist): o motorista escolhe o caminhão e responde cada item.
   O app do ponto não tem mais o botão (a aba Checklist saiu do DECONTO); a página e as rotas ficam.
   Não OK pede comentário e a foto da câmera de trás, ao vivo; o km (e o horímetro, se munck) e o local
   vão juntos. O id do envio é sorteado aqui: mandar de novo (resposta perdida) não repete o checklist. */
function paginaChecklist(estado) {
  const dados = JSON.stringify(estado).replace(/</g, '\\u003c');
  return cabecaPonto('Ponto Deconto · Checklist') + `<body>
${BARRA_PONTO}
<main class="wrap ponto-wrap">
  <div><p class="hint"><a href="/ponto/">← Voltar ao ponto</a></p><h1 class="h1">Checklist do caminhão</h1>
    <p class="hint">Antes de sair, confira cada item. Não OK precisa de foto e de comentário, e vai para a manutenção. Ao enviar, o celular manda também o local daquele momento.</p></div>
  <form class="bloco" id="f-ck" novalidate>
    <label>Caminhão <select id="ck-cam"><option value="">Escolha o caminhão</option></select></label>
    <div id="ck-itens" style="display:contents"></div>
    <div id="ck-resto" hidden style="display:contents">
      <label>Km atual do caminhão <input id="ck-km" inputmode="numeric" autocomplete="off"></label>
      <label id="ck-hor-box" hidden>Horímetro do munck <input id="ck-hor" inputmode="decimal" autocomplete="off"></label>
      <button class="btn" id="ck-enviar" type="submit">Enviar o checklist</button>
    </div>
    <p class="msg" id="msg" role="status" aria-live="polite"></p>
  </form>
  <section class="bloco camera traseira" id="camera" hidden aria-label="Câmera">
    <video id="video" autoplay playsinline muted></video>
    <div class="botoes"><button class="btn" type="button" id="tirar" disabled>Tirar foto</button><button class="btn sec" type="button" id="cancelar">Cancelar</button></div>
  </section>
  <section class="bloco comprovante" id="comprovante" hidden aria-live="polite">
    <strong id="comp-tipo"></strong>
    <p id="comp-det"></p>
    <div class="botoes"><a class="btn" href="/ponto/">Voltar ao ponto</a><a class="btn sec" href="/ponto/checklist">Outro checklist</a></div>
  </section>
</main>
<script>
var C = ${dados};
var $ = function (id) { return document.getElementById(id); };
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
var dataBR = function (s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4); };
var ID = ''; // um por caminhão escolhido: o envio de outro caminhão não cai no "já recebido" do primeiro
var novoID = function () { ID = 'ck-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return (b % 36).toString(36); }).join(''); };
var fotos = {}; // item → foto em base64
${JS_CAMERA}
function msg(t, erro) { $('msg').textContent = t; $('msg').className = 'msg' + (erro ? ' erro' : ''); }
var RESP = [['ok', 'OK'], ['nok', 'Não OK'], ['na', 'Não se aplica']];
function itemHTML(m, i) {
  var k = m.id + ':' + i.id;
  return '<fieldset class="ck-item" data-k="' + esc(k) + '"><legend>' + esc(i.texto) + '</legend><div class="ck-resp">'
    + RESP.map(function (r) { return '<label class="r-' + r[0] + '"><input type="radio" name="r-' + esc(k) + '" value="' + r[0] + '">' + r[1] + '</label>'; }).join('')
    + '</div><div class="ck-nok" hidden><label>O que está errado <textarea class="ck-com" rows="2" maxlength="500"></textarea></label>'
    + '<div class="botoes"><button class="btn sec ck-foto" type="button">Tirar foto</button><img class="ck-mini" alt="Foto do item" hidden></div><p class="msg erro ck-msg" role="status"></p></div></fieldset>';
}
function caminhao() { return C.caminhoes.find(function (c) { return c.id === $('ck-cam').value; }); }
function montar() {
  fecharCamera();
  fotos = {};
  novoID();
  msg('');
  var cam = caminhao(), mods = cam ? C.modelos.filter(function (m) { return cam.modelos.indexOf(m.id) >= 0; }) : [];
  $('ck-itens').innerHTML = cam && !mods.length ? '<p class="msg erro">Este caminhão está sem checklist. Fale com o escritório.</p>'
    : mods.map(function (m) { return '<h2 class="ck-mod">' + esc(m.nome) + '</h2>' + m.itens.map(function (i) { return itemHTML(m, i); }).join(''); }).join('');
  $('ck-resto').hidden = !mods.length;
  $('ck-hor-box').hidden = !mods.some(function (m) { return m.id === 'munck'; });
}
$('ck-cam').innerHTML += C.caminhoes.map(function (c) { return '<option value="' + esc(c.id) + '">' + esc(c.rotulo) + '</option>'; }).join('');
$('ck-cam').value = C.sugerido || '';
$('ck-cam').addEventListener('change', montar);
$('ck-itens').addEventListener('change', function (e) {
  var item = e.target.closest('.ck-item');
  if (!item || e.target.type !== 'radio') return;
  item.classList.remove('falta');
  item.querySelector('.ck-nok').hidden = e.target.value !== 'nok';
  if (e.target.value !== 'nok' && $('camera').closest('.ck-item') === item) fecharCamera();
});
// a foto do item: sempre ao vivo, da câmera de trás; não há como escolher uma da galeria
var fluxo = null, itemFoto = null;
function fecharCamera() {
  if (fluxo) fluxo.getTracks().forEach(function (t) { t.stop(); });
  fluxo = null;
  $('video').srcObject = null;
  $('camera').hidden = true;
  $('f-ck').after($('camera')); // fora dos itens: trocar de caminhão refaz os itens
}
$('ck-itens').addEventListener('click', async function (e) {
  var b = e.target.closest('.ck-foto');
  if (!b) return;
  var item = b.closest('.ck-item'), m = item.querySelector('.ck-msg');
  m.textContent = '';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { m.textContent = 'Este navegador não abre a câmera. Use o Chrome (Android) ou o Safari (iPhone).'; return; }
  fecharCamera();
  b.disabled = true;
  try { fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }); }
  catch (er) {
    m.textContent = er && (er.name === 'NotAllowedError' || er.name === 'SecurityError')
      ? 'Sem a câmera não dá para tirar a foto do item: a câmera não foi liberada para o app do ponto.' + comoLiberar('Câmera', 'Câmera')
      : 'Não consegui abrir a câmera deste celular. Feche outros apps que usam a câmera e tente de novo.';
    return;
  } finally { b.disabled = false; }
  itemFoto = item;
  $('tirar').disabled = true;
  item.querySelector('.ck-nok').appendChild($('camera'));
  $('video').srcObject = fluxo;
  $('camera').hidden = false;
  $('camera').scrollIntoView({ block: 'center' });
});
$('video').addEventListener('loadeddata', function () { $('tirar').disabled = false; });
$('cancelar').addEventListener('click', fecharCamera);
$('tirar').addEventListener('click', function () {
  var url = quadro($('video')).toDataURL('image/jpeg', 0.8), item = itemFoto;
  fecharCamera();
  if (!item || url.length < 30) return;
  fotos[item.dataset.k] = url.split(',')[1];
  var img = item.querySelector('.ck-mini');
  img.src = url; img.hidden = false;
  item.querySelector('.ck-foto').textContent = 'Tirar outra foto';
  item.classList.remove('falta');
});
$('f-ck').addEventListener('submit', async function (e) {
  e.preventDefault();
  var cam = caminhao(), itens = [], falta = null;
  if (!cam) { msg('Escolha o caminhão.', true); return; }
  document.querySelectorAll('.ck-item').forEach(function (el) {
    var r = el.querySelector('input:checked'), k = el.dataset.k, p = k.indexOf(':'), nome = el.querySelector('legend').textContent;
    var x = { modelo: k.slice(0, p), id: k.slice(p + 1), resp: r ? r.value : '' };
    if (x.resp === 'nok') { x.comentario = el.querySelector('.ck-com').value.trim(); x.foto = fotos[k]; }
    var erro = !r ? 'Falta responder "' + nome + '".' : x.resp === 'nok' && !x.comentario ? '"' + nome + '" está Não OK: escreva o que está errado.' : x.resp === 'nok' && !x.foto ? '"' + nome + '" está Não OK: tire a foto.' : '';
    if (erro && !falta) falta = [el, erro];
    itens.push(x);
  });
  if (falta) { falta[0].classList.add('falta'); falta[0].scrollIntoView({ block: 'center' }); msg(falta[1], true); return; }
  var km = $('ck-km').value.replace(/\\D/g, ''), hor = $('ck-hor').value.trim().replace(',', '.');
  if (!km) { msg('Escreva o km atual do caminhão.', true); $('ck-km').focus(); return; }
  if (!$('ck-hor-box').hidden && !hor) { msg('Escreva o horímetro do munck.', true); $('ck-hor').focus(); return; }
  $('ck-enviar').disabled = true;
  var r, d;
  try {
    msg('Pegando o local…');
    var pos;
    try { pos = await local(); } catch (er) {
      msg(er && er.code === 1 ? 'Sem a localização o checklist não é enviado: o local não foi liberado para o app do ponto.' + comoLiberar('Local', 'Localização') : 'Sem a localização o checklist não é enviado, e não consegui pegar o local. Ligue o GPS (Localização), vá para um lugar aberto e tente de novo.', true);
      return;
    }
    msg('Enviando…');
    try {
      r = await fetch('/ponto/checklist', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ID, caminhaoId: cam.id, km: Number(km), horimetro: $('ck-hor-box').hidden ? undefined : hor, lat: pos.coords.latitude, lon: pos.coords.longitude, precisao: Math.round(pos.coords.accuracy || 0), itens: itens }) });
      d = await r.json().catch(function () { return {}; });
    } catch (er) { msg('Não deu para confirmar se o checklist chegou (sem internet?). Toque em Enviar de novo: ele não fica repetido.', true); return; }
  } finally { $('ck-enviar').disabled = false; }
  if (r.status === 401 || r.status === 403) { location.replace('/ponto/'); return; } // saiu deste celular ou tem de trocar a senha
  if (!r.ok) { msg(d.erro || 'O checklist não foi enviado. Tente de novo.', true); return; }
  $('f-ck').hidden = true;
  $('comp-tipo').textContent = 'Checklist enviado';
  $('comp-det').textContent = d.placa + ' · ' + dataBR(d.data) + ' às ' + d.hora + ' · ' + (d.pendencias ? (d.pendencias === 1 ? '1 item Não OK foi para a manutenção.' : d.pendencias + ' itens Não OK foram para a manutenção.') : 'tudo certo.');
  $('comprovante').hidden = false;
  window.scrollTo(0, 0);
});
montar();
</script>
</body>
</html>
`;
}

/* Portal do cliente (/cliente/): entra com o usuário e a senha que a Deconto passou e vê os próximos
   serviços e as operações dele. A página é sempre a mesma; os dados vêm de /cliente/dados, que o
   servidor já filtra (portal.js). Sem sessão, mostra o formulário de entrar. */
const ESTILO_CLIENTE = `
.cli-wrap .bloco { max-width: none; }
.tabela-box { overflow-x: auto; }
.cli-wrap table { border-collapse: collapse; width: 100%; font-size: 0.95rem; }
.cli-wrap th, .cli-wrap td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); white-space: nowrap; }
.cli-wrap th { font-size: 0.8rem; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
.cli-wrap .n { text-align: right; font-variant-numeric: tabular-nums; }
.cli-wrap .pago { color: var(--ok); font-weight: 700; }
.cli-wrap .vencida { color: var(--bad); font-weight: 700; }
.cli-wrap .lnk { font: 600 0.92rem var(--body); background: none; border: 0; color: var(--accent); cursor: pointer; padding: 8px 4px; min-height: 40px; text-decoration: underline; }
.cli-wrap .btn.sec { background: var(--surface); color: var(--ink); border: 1px solid var(--line); }
.cli-wrap .bol-f { display: flex; flex-direction: column; gap: 12px; }
.bol-quadro { display: block; width: 100%; max-width: 600px; height: auto; background: #FFFFFF; border: 1px dashed var(--muted); border-radius: 10px; touch-action: none; }
`;
function paginaCliente() {
  return cabeca('Portal do cliente · Deconto').replace('</style>', ESTILO_CLIENTE + '</style>') + `<body>
<header class="barra"><div class="barra-in"><div class="marca">${MARCA}<div><strong>Deconto</strong><span>Portal do cliente</span></div></div>
  <div class="quem" id="quem" hidden><span id="cli-nome"></span><button type="button" id="sair">Sair</button></div></div></header>
<main class="wrap cli-wrap">
  <form class="bloco" id="f" novalidate hidden style="max-width:420px">
    <h2>Entrar</h2>
    <label>Usuário <input id="usuario" autocomplete="username" autocapitalize="none"></label>
    <label>Senha <input id="senha" type="password" autocomplete="current-password"></label>
    <button class="btn" id="ir" type="submit">Entrar</button>
    <p class="msg erro" id="msg" role="status"></p>
    <p class="hint">O usuário e a senha são passados pela Deconto.</p>
  </form>
  <div id="app" hidden style="display:contents">
    <div><h1 class="h1" id="titulo"></h1><p class="hint">Os serviços marcados e as operações feitas para você. Alguma dúvida sobre um valor: fale com a Deconto.</p></div>
    <section class="bloco"><h2>Próximos serviços</h2><div class="tabela-box"><table id="t-agenda"></table></div></section>
    <section class="bloco"><h2>Operações</h2><div class="tabela-box"><table id="t-op"></table></div></section>
    <section class="bloco"><h2>Boletins de medição</h2><p class="hint">O boletim que a Deconto enviou você confere e assina aqui.</p><div class="tabela-box"><table id="t-bol"></table></div></section>
    <section class="bloco" id="bol-ver" hidden>
      <h2 id="bol-titulo"></h2>
      <p class="hint" id="bol-periodo"></p>
      <div class="tabela-box"><table id="t-bol-linhas"></table></div>
      <p id="bol-situacao"></p>
      <form class="bol-f" id="f-bol" novalidate hidden>
        <p class="hint">Conferiu? Assine no quadro com o dedo (ou o mouse) e escreva o seu nome.</p>
        <canvas class="bol-quadro" id="bol-quadro" width="600" height="200" aria-label="Quadro da assinatura"></canvas>
        <div><button class="btn sec" type="button" id="bol-limpar">Limpar o quadro</button></div>
        <label>Seu nome <input id="bol-nome" autocomplete="name"></label>
        <button class="btn" id="bol-assinar" type="submit">Assinar o boletim</button>
      </form>
      <p class="msg erro" id="bol-msg" role="status"></p>
    </section>
  </div>
  <p class="msg erro" id="msg-geral" role="status"></p>
</main>
<script>
var $ = function (id) { return document.getElementById(id); };
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function dataBR(s) { return s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : ''; }
var REAL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }), NUM = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
function rota(x) { return [x.destinoA, x.destinoB].filter(Boolean).join(' → '); }
function tabela(id, cab, linhas, vazio) {
  $(id).innerHTML = linhas.length
    ? '<thead><tr>' + cab.map(function (c) { return '<th scope="col"' + (c[1] ? ' class="n"' : '') + '>' + c[0] + '</th>'; }).join('') + '</tr></thead><tbody>' + linhas.join('') + '</tbody>'
    : '<tbody><tr><td>' + vazio + '</td></tr></tbody>';
}
function td(v, n) { return '<td' + (n ? ' class="n"' : '') + '>' + v + '</td>'; }
function situacao(o, hoje) {
  if (o.situacao === 'pago') return '<span class="pago">Pago' + (o.recebidoEm ? ' em ' + dataBR(o.recebidoEm) : '') + '</span>';
  if (o.situacao !== 'aberto') return '';
  return o.vencimento < hoje ? '<span class="vencida">A pagar · venceu em ' + dataBR(o.vencimento) + '</span>' : 'A pagar · vence em ' + dataBR(o.vencimento);
}
function entrar() { $('app').hidden = true; $('quem').hidden = true; $('f').hidden = false; $('usuario').focus(); }
function mostrar(d) {
  $('f').hidden = true; $('app').hidden = false; $('quem').hidden = false;
  $('cli-nome').textContent = d.cliente; $('titulo').textContent = d.cliente;
  tabela('t-agenda', [['Data'], ['Hora'], ['Caminhão'], ['De onde para onde'], ['Serviço'], ['Situação']], d.agenda.map(function (a) {
    return '<tr>' + td(esc(dataBR(a.data) + (a.dataFim ? ' a ' + dataBR(a.dataFim) : ''))) + td(esc(a.hora)) + td(esc(a.placa)) + td(esc(rota(a))) + td(esc(a.servico)) + td(a.situacao === 'confirmado' ? 'Confirmado' : 'Agendado') + '</tr>';
  }), 'Nenhum serviço marcado.');
  tabela('t-op', [['Data'], ['Caminhão'], ['De onde para onde'], ['Horas', 1], ['Km', 1], ['Valor', 1], ['Situação']], d.operacoes.map(function (o) {
    return '<tr>' + td(esc(dataBR(o.data))) + td(esc(o.placa)) + td(esc(rota(o))) + td(o.horas ? NUM.format(o.horas) : '', 1) + td(o.km ? NUM.format(o.km) : '', 1) + td(o.valor != null ? REAL.format(o.valor) : '', 1) + td(situacao(o, d.hoje)) + '</tr>';
  }), 'Nenhuma operação ainda.');
  bolMostrar(d);
}
async function carregar() {
  $('msg-geral').textContent = '';
  try {
    var r = await fetch('/cliente/dados', { credentials: 'same-origin' });
    if (r.status === 401) return entrar();
    if (!r.ok) throw new Error();
    mostrar(await r.json());
  } catch (e) { $('msg-geral').textContent = 'O servidor não respondeu. Confira a internet e abra de novo.'; }
}
$('f').addEventListener('submit', async function (e) {
  e.preventDefault();
  var msg = $('msg'), ir = $('ir');
  msg.textContent = ''; ir.disabled = true;
  try {
    var r = await fetch('/cliente/entrar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ usuario: $('usuario').value, senha: $('senha').value }) });
    var d = await r.json().catch(function () { return {}; });
    if (r.ok) { $('senha').value = ''; await carregar(); }
    else msg.textContent = d.erro || 'Não consegui entrar. Tente de novo.';
  } catch (er) { msg.textContent = 'O servidor não respondeu. Confira a internet.'; }
  ir.disabled = false;
});
$('sair').addEventListener('click', async function () {
  try { await fetch('/cliente/sair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' }); } catch (e) { /* sai assim mesmo */ }
  $('t-agenda').innerHTML = ''; $('t-op').innerHTML = '';
  $('t-bol').innerHTML = ''; bolLista = []; bolVer('');
  entrar();
});
/* Boletins de medição: o enviado o cliente confere e assina aqui (desenho no quadro e o nome); o servidor confere de quem é */
var bolLista = [], bolAberto = '', bolFeito = false;
function bolNum(n, f) { return n == null ? '—' : f(n); }
function bolQuando(em) { var d = new Date(em), p = function (n) { return String(n).padStart(2, '0'); }; return isNaN(d) ? '' : p(d.getDate()) + '/' + p(d.getMonth() + 1) + '/' + d.getFullYear() + ' às ' + p(d.getHours()) + ':' + p(d.getMinutes()); }
function bolMostrar(d) {
  bolLista = d.boletins || [];
  tabela('t-bol', [['Número'], ['Período'], ['Total', 1], ['Situação'], ['']], bolLista.map(function (b) {
    return '<tr>' + td(esc(b.numero)) + td(esc(dataBR(b.de) + ' a ' + dataBR(b.ate))) + td(esc(REAL.format(b.total || 0)), 1)
      + td(b.situacao === 'assinado' ? '<span class="pago">Assinado</span>' : 'Para assinar')
      + td('<button class="lnk" type="button" data-bol="' + esc(b.id) + '">' + (b.situacao === 'enviado' ? 'Conferir e assinar' : 'Ver') + '</button>') + '</tr>';
  }), 'Nenhum boletim de medição.');
  bolVer(bolAberto);
}
function bolVer(id) {
  var b = bolLista.filter(function (x) { return x.id === id; })[0], h = function (x) { return NUM.format(x) + ' h'; };
  if (!b) id = '';
  if (id !== bolAberto) { bolLimpar(); $('bol-nome').value = ''; $('bol-msg').textContent = ''; }
  bolAberto = id;
  $('bol-ver').hidden = !b;
  if (!b) return;
  $('bol-titulo').textContent = 'Boletim ' + b.numero;
  $('bol-periodo').textContent = 'De ' + dataBR(b.de) + ' a ' + dataBR(b.ate) + ' · total ' + REAL.format(b.total || 0);
  tabela('t-bol-linhas', [['Data'], ['Caminhão'], ['De onde para onde'], ['Horímetro inicial', 1], ['Horímetro final', 1], ['Horas', 1], ['Horas cobradas', 1], ['Km', 1], ['Deslocamento', 1], ['Valor', 1]], b.linhas.map(function (l) {
    return '<tr>' + td(esc(dataBR(l.data))) + td(esc(l.placa)) + td(esc(rota(l))) + td(esc(bolNum(l.horimetroInicial, NUM.format)), 1) + td(esc(bolNum(l.horimetroFinal, NUM.format)), 1)
      + td(esc(bolNum(l.horas, h)), 1) + td(esc(bolNum(l.horasCobradas, h)), 1) + td(esc(bolNum(l.km, NUM.format)), 1) + td(esc(bolNum(l.deslocamento, REAL.format)), 1) + td(esc(bolNum(l.valor, REAL.format)), 1) + '</tr>';
  }).concat(['<tr><th scope="row" colspan="9">Total</th>' + td(esc(REAL.format(b.total || 0)), 1) + '</tr>']), '');
  $('bol-situacao').textContent = b.assinatura ? 'Assinado por ' + b.assinatura.nome + ' em ' + bolQuando(b.assinatura.em) + (b.assinatura.origem === 'portal' ? ', aqui no portal.' : ', na Deconto.') : 'Esperando a sua assinatura.';
  $('f-bol').hidden = b.situacao !== 'enviado';
}
function bolLimpar() { var cv = $('bol-quadro'); cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); bolFeito = false; }
(function () {
  var cv = $('bol-quadro'), ctx = cv.getContext('2d'), ult = null;
  function ponto(e) { var r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; }
  function traco(a, b) { ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#000000'; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke(); }
  cv.addEventListener('pointerdown', function (e) { e.preventDefault(); cv.setPointerCapture(e.pointerId); ult = ponto(e); traco(ult, ult); bolFeito = true; });
  cv.addEventListener('pointermove', function (e) { if (!ult) return; var p = ponto(e); traco(ult, p); ult = p; });
  cv.addEventListener('pointerup', function () { ult = null; });
  cv.addEventListener('pointercancel', function () { ult = null; });
})();
$('bol-limpar').addEventListener('click', bolLimpar);
$('t-bol').addEventListener('click', function (e) {
  var b = e.target.closest('[data-bol]');
  if (b) { bolVer(b.dataset.bol); $('bol-ver').scrollIntoView({ block: 'start' }); }
});
$('f-bol').addEventListener('submit', async function (e) {
  e.preventDefault();
  var msg = $('bol-msg'), ir = $('bol-assinar'), nome = $('bol-nome').value.trim();
  msg.className = 'msg erro'; msg.textContent = '';
  if (!bolFeito) { msg.textContent = 'Faça a assinatura no quadro.'; return; }
  if (!nome) { msg.textContent = 'Escreva o seu nome.'; $('bol-nome').focus(); return; }
  var imagem = $('bol-quadro').toDataURL('image/png');
  if (imagem.length > 200 * 1024) { msg.textContent = 'A assinatura ficou grande demais. Limpe o quadro e assine de novo.'; return; }
  ir.disabled = true;
  try {
    var r = await fetch('/cliente/boletins/' + encodeURIComponent(bolAberto) + '/assinar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
      body: JSON.stringify({ nome: nome, imagem: imagem }) });
    var d = await r.json().catch(function () { return {}; });
    if (r.status === 401) entrar();
    else if (!r.ok) msg.textContent = d.erro || 'Não consegui assinar. Tente de novo.';
    else { await carregar(); msg.className = 'msg ok'; msg.textContent = 'Boletim assinado. Obrigado!'; }
  } catch (er) { msg.textContent = 'O servidor não respondeu. Confira a internet e tente de novo.'; }
  ir.disabled = false;
});
carregar();
</script>
</body>
</html>
`;
}

/* Despesa de viagem (/ponto/despesa): tipo, valor, a foto do recibo (câmera de trás, ao vivo, como no checklist)
   e a observação. O local vai se estiver liberado; sem ele a despesa vai do mesmo jeito. O id do envio é
   sorteado aqui: mandar de novo (resposta perdida) não repete a despesa. */
function paginaDespesa(estado) {
  const dados = JSON.stringify(estado).replace(/</g, '\\u003c');
  return cabecaPonto('Ponto Deconto · Despesa') + `<body>
${BARRA_PONTO}
<main class="wrap ponto-wrap">
  <div><p class="hint"><a href="/ponto/">← Voltar ao ponto</a></p><h1 class="h1">Despesa de viagem</h1>
    <p class="hint">Pedágio, refeição, borracharia, hospedagem: mande o valor com a foto do recibo, e o escritório confere para o reembolso. Ao enviar, o celular manda também o local daquele momento, se estiver liberado.</p></div>
  <form class="bloco" id="f-dp" novalidate>
    <label>Tipo <select id="dp-tipo"><option value="">Escolha o tipo</option></select></label>
    <label>Valor (R$) <input id="dp-valor" inputmode="decimal" autocomplete="off" placeholder="Ex.: 12,50"></label>
    <div class="botoes"><button class="btn sec" type="button" id="dp-foto">Tirar foto do recibo</button><img class="ck-mini" id="dp-mini" alt="Foto do recibo" hidden></div>
    <label>Observação <textarea id="dp-obs" rows="2" maxlength="500" placeholder="Ex.: praça do pedágio, nome do restaurante"></textarea></label>
    <button class="btn" id="dp-enviar" type="submit">Enviar a despesa</button>
    <p class="msg" id="msg" role="status" aria-live="polite"></p>
  </form>
  <section class="bloco camera traseira" id="camera" hidden aria-label="Câmera">
    <video id="video" autoplay playsinline muted></video>
    <div class="botoes"><button class="btn" type="button" id="tirar" disabled>Tirar foto</button><button class="btn sec" type="button" id="cancelar">Cancelar</button></div>
  </section>
  <section class="bloco comprovante" id="comprovante" hidden aria-live="polite">
    <strong id="comp-tipo"></strong>
    <p id="comp-det"></p>
    <div class="botoes"><a class="btn" href="/ponto/">Voltar ao ponto</a><a class="btn sec" href="/ponto/despesa">Outra despesa</a></div>
  </section>
</main>
<script>
var D = ${dados};
var $ = function (id) { return document.getElementById(id); };
var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
var dataBR = function (s) { return s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4); };
var ID = 'dp-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), function (b) { return (b % 36).toString(36); }).join('');
var foto = ''; // a foto do recibo em base64
${JS_CAMERA}
function msg(t, erro) { $('msg').textContent = t; $('msg').className = 'msg' + (erro ? ' erro' : ''); }
// "12,50", "1.234,56" ou "12.5"
function lerValor(t) {
  var s = String(t).trim().replace(/\\s|R\\$/g, '');
  if (s.indexOf(',') >= 0) s = s.replace(/\\./g, '').replace(',', '.');
  else if (/^\\d{1,3}(\\.\\d{3})+$/.test(s)) s = s.replace(/\\./g, '');
  var n = Number(s);
  return s && isFinite(n) ? n : NaN;
}
$('dp-tipo').innerHTML += Object.keys(D.tipos).map(function (k) { return '<option value="' + esc(k) + '">' + esc(D.tipos[k]) + '</option>'; }).join('');
// a foto: sempre ao vivo, da câmera de trás; não há como escolher uma da galeria
var fluxo = null;
function fecharCamera() {
  if (fluxo) fluxo.getTracks().forEach(function (t) { t.stop(); });
  fluxo = null;
  $('video').srcObject = null;
  $('camera').hidden = true;
}
$('dp-foto').addEventListener('click', async function () {
  msg('');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { msg('Este navegador não abre a câmera. Use o Chrome (Android) ou o Safari (iPhone).', true); return; }
  fecharCamera();
  $('dp-foto').disabled = true;
  try { fluxo = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment', width: { ideal: 1280 } }, audio: false }); }
  catch (er) {
    msg(er && (er.name === 'NotAllowedError' || er.name === 'SecurityError')
      ? 'Sem a câmera não dá para tirar a foto do recibo: a câmera não foi liberada para o app do ponto.' + comoLiberar('Câmera', 'Câmera')
      : 'Não consegui abrir a câmera deste celular. Feche outros apps que usam a câmera e tente de novo.', true);
    return;
  } finally { $('dp-foto').disabled = false; }
  $('tirar').disabled = true;
  $('video').srcObject = fluxo;
  $('camera').hidden = false;
  $('camera').scrollIntoView({ block: 'center' });
});
$('video').addEventListener('loadeddata', function () { $('tirar').disabled = false; });
$('cancelar').addEventListener('click', fecharCamera);
$('tirar').addEventListener('click', function () {
  var url = quadro($('video')).toDataURL('image/jpeg', 0.8);
  fecharCamera();
  if (url.length < 30) return;
  foto = url.split(',')[1];
  $('dp-mini').src = url; $('dp-mini').hidden = false;
  $('dp-foto').textContent = 'Tirar outra foto';
});
$('f-dp').addEventListener('submit', async function (e) {
  e.preventDefault();
  var tipo = $('dp-tipo').value, valor = lerValor($('dp-valor').value), obs = $('dp-obs').value.trim();
  if (!tipo) { msg('Escolha o tipo da despesa.', true); $('dp-tipo').focus(); return; }
  if (!(valor > 0)) { msg('Escreva o valor (ex.: 12,50).', true); $('dp-valor').focus(); return; }
  if (!foto) { msg('Tire a foto do recibo.', true); $('dp-foto').focus(); return; }
  if (tipo === 'outro' && !obs) { msg('No tipo "Outro", escreva na observação o que foi a despesa.', true); $('dp-obs').focus(); return; }
  $('dp-enviar').disabled = true;
  var r, d;
  try {
    msg('Pegando o local…');
    var pos = null;
    try { pos = await local(); } catch (er) { pos = null; } // sem o local a despesa vai do mesmo jeito
    msg('Enviando…');
    try {
      r = await fetch('/ponto/despesa', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: ID, tipo: tipo, valor: valor, foto: foto, obs: obs, lat: pos ? pos.coords.latitude : null, lon: pos ? pos.coords.longitude : null, precisao: pos ? Math.round(pos.coords.accuracy || 0) : null }) });
      d = await r.json().catch(function () { return {}; });
    } catch (er) { msg('Não deu para confirmar se a despesa chegou (sem internet?). Toque em Enviar de novo: ela não fica repetida.', true); return; }
  } finally { $('dp-enviar').disabled = false; }
  if (r.status === 401 || r.status === 403) { location.replace('/ponto/'); return; } // saiu deste celular ou tem de trocar a senha
  if (!r.ok) { msg(d.erro || 'A despesa não foi enviada. Tente de novo.', true); return; }
  $('f-dp').hidden = true;
  $('comp-tipo').textContent = 'Despesa enviada';
  $('comp-det').textContent = (D.tipos[d.tipo] || d.tipo) + ' · ' + d.valor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) + ' · ' + dataBR(d.data) + ' às ' + d.hora + ' · o escritório vai conferir.';
  $('comprovante').hidden = false;
  window.scrollTo(0, 0);
});
</script>
</body>
</html>
`;
}

module.exports = { paginaEntrar, paginaInicial, paginaSenha, paginaSistema, paginaPonto, paginaPontoEntrar, paginaPontoMudou, paginaChecklist, paginaDespesa, MANIFEST_PONTO, SW_PONTO, paginaCliente };
