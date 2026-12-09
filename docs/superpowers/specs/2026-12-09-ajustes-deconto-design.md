# Ajustes do DECONTO e do RH — design curto (2026-12-09)

**Pedido do dono** (lista "Plano de antes da sua última mensagem"):
- Abastecimento: valor por litro depois de Litros.
- Carregar as planilhas (abastecimentos .csv e manutenções .xlsx) no painel.
- Tirar as abas Preventiva, Checklist e Oficina do DECONTO.
- Levar a aba Multas do DECONTO para o RH.
- Pneus: opção de só montagem ou só conserto.

Construir e publicar sem pedir OK a cada passo. Um agente por mudança; a carga das planilhas é feita
direto no servidor (os dados são pessoais: nunca entram no repositório). As decisões abaixo são minhas.

## Regras comuns
- Valem as "Regras comuns" de `2026-11-30-mercado-lote-2-design.md` e as lições dos lotes 3 e 4:
  prefixo em nome novo; teste acha a aba pelo `data-aba`; nada de porta que o Chrome recusa; teste
  não fixa a lista de sistemas nem de abas.
- **Tirar uma aba não apaga dado.** A coleção continua em `sistemas.js`, no backup e no servidor;
  só a tela (aba, seção, avisos dela, botões que levam a ela) sai. As suítes que testavam a aba
  saem ou mudam junto.

## 1. Abastecimento: valor por litro (prefixo `abl`)
- No formulário Abastecer (`sistema-carlise/frota.html`), logo depois de **Litros**, o campo
  **Valor por litro (R$)**. Depois vem **Valor (R$)**, o total.
- Preencher litros e valor por litro calcula o total (a pessoa pode trocar). Preencher o total com
  litros calcula o valor por litro. O registro guarda os dois (`valor` como hoje e `precoLitro`).
- No posto do tanque da empresa (Estoque), o valor por litro vem do preço médio como hoje.

## 2. Tirar a aba Preventiva (prefixo `prev`)
- Sai a aba e a seção Preventiva e os avisos de preventiva no Painel do DECONTO.
- Ficam no lugar certo o que hoje mora na aba e não é preventiva: vencimentos de pessoas, consumo
  e as Configurações. Mova para a aba Frota (ou para onde já existe um lugar igual), sem perder nada.
- Os campos "Próxima (km)" e "Próxima (data)" da Manutenção saem da tela (os registros antigos
  continuam guardados).

## 3. Levar a aba Multas para o RH (prefixo `mul`)
- A aba **Multas** sai do DECONTO e entra no RH (`rh/rh.html`), com tudo o que tem hoje: campos,
  motorista sugerido, prazo de indicação, pontos por motorista e o limite, avisos, filtros, Excel,
  arquivo (PDF/foto, agora nos arquivos do RH).
- A coleção passa a ser `multas` do RH (`sistemas.js`: sai do frota, entra no rh). No servidor de
  hoje não há multa gravada, então não há o que migrar; mesmo assim, se houver `frota.multas`, o
  RH mostra e o servidor conta (não perder dado).
- Ajuste quem lê multas: Financeiro (`financeiro.js`, conta a pagar), Painel do dono (`dono.js`),
  Nota do motorista (`relatorios.html`), avisos.
- O RH lê do DECONTO o que precisa para o motorista sugerido e a lista de veículos, como os outros
  sistemas leem (e funciona sem acesso ao DECONTO, só sem a sugestão).

## 4. Tirar a aba Checklist (prefixo `ckx`)
- Sai a aba Checklist do DECONTO e o botão de checklist do app do ponto (ninguém veria o que fosse
  mandado). As rotas do servidor e os dados ficam.

## 5. Tirar a aba Oficina (prefixo `ofx`)
- Sai a aba Oficina (ordem de serviço) do DECONTO, os avisos dela e o cartão "OS abertas" do Painel
  do dono. A Manutenção continua como antes.

## 6. Pneus: só montagem ou só conserto (prefixo `pnx`)
- No pneu, dois serviços avulsos para lançar sem mais nada:
  - **Só montagem**: o pneu foi montado (veículo, posição, km), com o **custo da montagem**;
  - **Só conserto**: conserto/remendo, sem mudar de lugar: data, **custo**, borracharia e
    observação.
- Os dois custos entram no custo por km do pneu e aparecem no histórico.
