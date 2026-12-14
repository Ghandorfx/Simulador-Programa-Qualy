# Gerencial Multiplataforma

Gerencial da carteira de representantes (produção, retenção, atividade e tendência) com o simulador do Programa Qualy: classificação semestral e anual, simulação de metas por categoria, regularidade, viagem de congraçamento e veículo personalizado.

## Como usar

1. Abra o site e vá em **Importar dados**.
2. **Base completa:** envie a planilha do simulador (`.xlsm`/`.xlsx`, aba **Tabela Resumo**) ou o **modelo de importação** (disponível para download na mesma tela). Confira a pré-visualização, escolha se substitui ou atualiza a base e confirme.
3. **Atualização diária:** envie juntos os extratos de **Produção** e **Retenção** do BI (mês atual). O site soma a produção do mês (coluna REAL, pelo mês da data de pagamento) e calcula a retenção de cada comissionado (crédito das cotas que não pesam ÷ crédito total), atualiza o mês em andamento, inclui comissionados novos e mostra o que mudou desde a última importação.
4. No **Painel**, use a busca e os filtros (GN, bandeira, canal, classificação, movimento) e clique em um comissionado para abrir a ficha completa.
5. Em **Regras**, ajuste faixas e parâmetros do programa quando houver mudança no regulamento.

## Demandas

A página `demandas.html` controla as demandas do dia a dia por parceiro. Digite o nome do parceiro, escolha na lista, escreva a demanda e aperte Enter. Os parceiros vêm da base importada no Gerencial. Cada demanda pode ser finalizada com um clique, editada (prazo, prioridade, observação) e exportada para Excel.

## Onde os dados ficam

A base importada fica salva **no navegador** de quem usa o site (IndexedDB). Nada é enviado para servidor. Para levar a base para outro computador, use **Exportar cópia (.json)** e depois **Restaurar cópia** no outro navegador.

## Publicação

Site estático (HTML, CSS e JavaScript), sem etapa de build. Pode ser publicado no Netlify, na Vercel ou no GitHub Pages apontando para a raiz da pasta. Também funciona abrindo o `index.html` direto no navegador.

## Estrutura

```
index.html            páginas e layout
css/style.css         base visual
css/telas.css         estilos das telas
js/motor.js           regras e cálculos do programa
js/importador.js      leitura das planilhas
js/armazenamento.js   persistência no navegador
js/app.js             interface
demandas.html         controle de demandas
css/demandas.css      estilos das demandas
js/demandas.js        lógica das demandas
```

## Regras implementadas

- Classificação pela menor categoria entre Produção Qualy média e retenção média (ciclos jan–jun e jul–dez, e anual).
- Top Team exige conversão de cobertura prestamista mínima (padrão 60%); abaixo disso, fica Platinum.
- Simulação da retenção e da produção bruta mensal necessárias para cada categoria nos meses restantes.
- Regularidade: meses com Produção Qualy acima de 50% da meta da categoria vigente.
- Viagem: soma dos pontos dos dois ciclos (nacional a partir de 6, internacional a partir de 7), com ao menos 1 venda por semestre ou vendas em 4 meses do ano.
- Veículo: Diamante nos dois ciclos com R$ 13,2 milhões no ano, ou Platinum seguido de Diamante; Platinum nos dois ciclos, ou Diamante seguido de Platinum sendo Platinum no ano; Top Team nos dois ciclos com conversão mínima (exclusividade verificada à parte).
