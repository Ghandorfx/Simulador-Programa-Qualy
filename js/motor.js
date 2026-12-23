/* Motor de cálculo do Programa Qualy */
(function (global) {
  'use strict';

  const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
  const MESES_CURTOS = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];

  const REGRAS_PADRAO = {
    ano: 2026,
    ultimoMes: null, // null = detectar pelo último mês com produção na base
    categorias: [
      { nome: 'Qualifying', producao: 0, retencao: 0, pontos: 0 },
      { nome: 'Bronze', producao: 75000, retencao: 0.70, pontos: 1 },
      { nome: 'Prata', producao: 175000, retencao: 0.72, pontos: 2 },
      { nome: 'Ouro', producao: 500000, retencao: 0.74, pontos: 3 },
      { nome: 'Diamante', producao: 1000000, retencao: 0.76, pontos: 4 },
      { nome: 'Platinum', producao: 2040000, retencao: 0.80, pontos: 5 },
      { nome: 'Top Team', producao: 3500000, retencao: 0.82, pontos: 5 }
    ],
    conversaoMinimaTopTeam: 0.60,
    viagemNacional: 6,
    viagemInternacional: 7,
    carroDiamanteProducaoAnual: 13200000,
    regularidadePercentualMeta: 0.50,
    textoCampanhas: 'E temos duas campanhas até 29/12 que ajudam muito nessa conversa com os clientes:\n\nAtrasadas (Natal de Oportunidades): o cliente paga só a parcela do mês e o atraso é diluído no prazo restante do plano. Vale para clientes não contemplados.\nCanceladas (Natal que Reconecta): reativação para cotas a partir de R$ 100 mil de crédito. Canceladas até outubro pagam só 50% da parcela, e o atraso também é diluído nas próximas parcelas.\nNão valem para Pontual, Pra Já e Simplificar. O ideal é fechar o acordo pelo menos 2 dias antes do vencimento da parcela.',
    reativacaoCreditoMinimo: 100000,
    fatorRegularidade: [0, 0, 0.2, 0.4, 0.6, 0.8, 1] // índice = meses com produção mínima
  };

  const num = v => (typeof v === 'number' && isFinite(v)) ? v : null;

  function rank(valor, limites) {
    if (valor === null || valor === undefined || !isFinite(valor)) return 0;
    let r = 0;
    for (let i = 0; i < limites.length; i++) if (valor >= limites[i] - 1e-9) r = i; // tolerância de arredondamento binário
    return r;
  }

  function idxCategoria(regras, nome) {
    if (!nome) return -1;
    const alvo = String(nome).trim().toLowerCase();
    return regras.categorias.findIndex(c => c.nome.toLowerCase() === alvo);
  }

  function ultimoMesBase(registros) {
    let ult = 0;
    for (const r of registros) {
      for (let m = 0; m < 12; m++) if (num(r.prod[m]) !== null || num(r.ret[m]) !== null) ult = Math.max(ult, m + 1);
    }
    return ult || 1;
  }

  function qualyMes(r, m) {
    const p = num(r.prod[m]), t = num(r.ret[m]);
    if (p === null) return null;
    return p * (t === null ? 0 : t);
  }

  // Médias de um período, apenas meses já apurados (até "ultimo")
  function periodo(r, inicio, fim, ultimo) {
    const ate = Math.min(fim, ultimo);
    let somaQ = 0, nQ = 0, somaRet = 0, nRet = 0, mesesComVenda = 0;
    for (let m = inicio; m <= ate; m++) {
      const q = qualyMes(r, m - 1);
      if (q !== null) { somaQ += q; nQ++; }
      const t = num(r.ret[m - 1]);
      if (t !== null) { somaRet += t; nRet++; }
      if ((num(r.prod[m - 1]) || 0) > 0) mesesComVenda++;
    }
    return {
      inicio, fim, apurados: Math.max(0, ate - inicio + 1),
      restantes: Math.max(0, fim - Math.max(ultimo, inicio - 1)),
      somaQualy: somaQ, mediaQualy: nQ ? somaQ / nQ : null,
      somaRetencao: somaRet, mediaRetencao: nRet ? somaRet / nRet : null,
      mesesComVenda
    };
  }

  function classificar(per, regras, conversao) {
    const lp = regras.categorias.map(c => c.producao);
    const lr = regras.categorias.map(c => c.retencao);
    if (per.mediaQualy === null && per.mediaRetencao === null) return Object.assign(per, { rankProducao: 0, rankRetencao: 0, indice: 0, classe: regras.categorias[0].nome, travaTopTeam: false });
    const rp = rank(per.mediaQualy, lp), rr = rank(per.mediaRetencao, lr);
    let i = Math.min(rp, rr), trava = false;
    const iTT = regras.categorias.length - 1;
    if (i === iTT && (num(conversao) === null || conversao < regras.conversaoMinimaTopTeam)) { i = iTT - 1; trava = true; }
    return Object.assign(per, { rankProducao: rp, rankRetencao: rr, indice: i, classe: regras.categorias[i].nome, travaTopTeam: trava });
  }

  function simular(r, regras, ultimo, escopo, alvoNome) {
    const iAlvo = idxCategoria(regras, alvoNome);
    if (iAlvo < 0) return null;
    const cat = regras.categorias[iAlvo];
    const ciclo = ultimo <= 6 ? 1 : 2;
    const [ini, fim] = escopo === 'anual' ? [1, 12] : (ciclo === 1 ? [1, 6] : [7, 12]);
    const per = periodo(r, ini, fim, ultimo);
    const n = fim - ini + 1, rem = fim - ultimo;
    const base = { alvo: cat.nome, escopo, restantes: Math.max(0, rem), encerrado: rem <= 0 };
    if (rem <= 0) return base;
    const atualRet = per.mediaRetencao || 0;
    let retNec = (n * cat.retencao - per.somaRetencao) / rem;
    if (retNec > 1) return Object.assign(base, { inalcancavel: true, retencaoNecessaria: retNec });
    if (retNec < atualRet) retNec = atualRet;
    let prodNec = 0;
    if (retNec > 0) prodNec = Math.ceil(Math.max(0, (n * cat.producao - per.somaQualy) / rem / retNec));
    const qualyNec = Math.max(0, (n * cat.producao - per.somaQualy) / rem);
    return Object.assign(base, { inalcancavel: false, retencaoNecessaria: retNec, producaoBrutaNecessaria: prodNec, qualyMensalNecessaria: qualyNec, jaAtingida: prodNec === 0 });
  }

  // Preenche os meses restantes do ciclo atual com produção e retenção informadas e recalcula tudo no fechamento
  function projetar(r, regras, ultimo, prodMes, retMes) {
    const fim = ultimo <= 6 ? 6 : 12;
    const sim = { ...r, prod: r.prod.slice(), ret: r.ret.slice() };
    for (let m = ultimo + 1; m <= fim; m++) { sim.prod[m - 1] = prodMes; sim.ret[m - 1] = retMes; }
    return calcular(sim, regras, fim);
  }

  // Retenção mínima no(s) mês(es) restante(s) para a média de um período chegar a um alvo (sem piso)
  function retencaoMinima(r, ultimo, escopo, alvoRet) {
    const ciclo = ultimo <= 6 ? 1 : 2;
    const [ini, fim] = escopo === 'anual' ? [1, 12] : (ciclo === 1 ? [1, 6] : [7, 12]);
    const rem = fim - ultimo;
    if (rem <= 0) return null;
    const per = periodo(r, ini, fim, ultimo);
    return ((fim - ini + 1) * alvoRet - per.somaRetencao) / rem;
  }

  function calcular(r, regras, ultimo) {
    const cats = regras.categorias;
    const cicloAtual = ultimo <= 6 ? 1 : 2;
    const c1 = classificar(periodo(r, 1, 6, ultimo), regras, r.conv1);
    const c2 = cicloAtual === 2 ? classificar(periodo(r, 7, 12, ultimo), regras, r.conv2) : null;
    const anual = classificar(periodo(r, 1, 12, ultimo), regras, r.convA);
    const iVig = idxCategoria(regras, r.vigente);

    // Classificação do 1º ciclo usada nos benefícios: a vigente importada (quando no 2º ciclo)
    const i1 = cicloAtual === 2 && iVig >= 0 ? iVig : c1.indice;
    const atual = cicloAtual === 2 ? c2 : c1;

    // Regularidade: meses do ciclo atual com Produção Qualy >= % da meta da classificação vigente
    let regularidade = null;
    const metaVig = iVig > 0 ? cats[iVig].producao * regras.regularidadePercentualMeta : null;
    if (metaVig) {
      const [ini, fim] = cicloAtual === 1 ? [1, 6] : [7, 12];
      let ok = 0; const meses = [];
      for (let m = ini; m <= fim; m++) {
        const apurado = m <= ultimo, q = apurado ? qualyMes(r, m - 1) : null;
        const atingiu = apurado && q !== null && q >= metaVig;
        if (atingiu) ok++;
        meses.push({ mes: m, apurado, qualy: q, atingiu });
      }
      const rest = Math.max(0, fim - ultimo);
      const fr = regras.fatorRegularidade;
      regularidade = { meta: metaVig, meses, atingidos: ok, restantes: rest, fator: fr[Math.min(ok, 6)], fatorMaximo: fr[Math.min(ok + rest, 6)] };
    }

    // Viagem: soma dos pontos dos dois ciclos
    const p1 = cats[i1].pontos;
    const p2 = c2 ? cats[c2.indice].pontos : null;
    let viagem = { pontos1: p1, classe1: cats[i1].nome, pontos2: p2, classe2: c2 ? c2.classe : null };
    if (c2) {
      const total = p1 + p2;
      const destino = total >= regras.viagemInternacional ? 'Internacional' : total >= regras.viagemNacional ? 'Nacional' : 'Sem viagem';
      const minCat = alvo => { const i = cats.findIndex(c => p1 + c.pontos >= alvo); return i >= 0 ? cats[i].nome : null; };
      const venda1 = periodo(r, 1, 6, ultimo).mesesComVenda > 0, venda2 = c2.mesesComVenda > 0;
      const mesesVendaAno = periodo(r, 1, 12, ultimo).mesesComVenda;
      viagem = Object.assign(viagem, { total, destino, paraNacional: minCat(regras.viagemNacional), paraInternacional: minCat(regras.viagemInternacional), vendaNosDoisSemestres: venda1 && venda2, mesesVendaAno, criterioVenda: (venda1 && venda2) || mesesVendaAno >= 4, diaExtra: cats[i1].nome === 'Top Team' && c2.classe === 'Top Team' });
    }

    // Veículo personalizado
    let carro = null;
    if (c2) {
      const n1 = cats[i1].nome, n2 = c2.classe;
      const somaAnual = periodo(r, 1, 12, ultimo).somaQualy;
      const conv = num(r.convA);
      const iD = idxCategoria(regras, 'Diamante'), iP = idxCategoria(regras, 'Platinum'), iT = idxCategoria(regras, 'Top Team');
      const a = i1, b = c2.indice, an = idxCategoria(regras, anual.classe);
      // Categoria exigida é mínima: fechar acima dela também vale
      const tt = a >= iT && b >= iT && conv !== null && conv >= regras.conversaoMinimaTopTeam;
      // 8.2 b: Platinum (ou acima) nos dois ciclos, ou Diamante no 1º + Platinum no 2º sendo Platinum no ano
      const pl = (a >= iP && b >= iP) || (a === iD && b >= iP && an >= iP);
      // 8.2 c: Platinum (ou acima) no 1º + Diamante no 2º, ou Diamante (ou acima) nos dois ciclos com a produção Qualy anual mínima
      const desceuPD = a >= iP && b === iD;
      const di = (a >= iD && b >= iD && somaAnual >= regras.carroDiamanteProducaoAnual) || desceuPD;
      carro = {
        elegivel: tt ? 'Top Team' : pl ? 'Platinum' : di ? 'Diamante' : null,
        diamante: { ok: di, ciclos: n1 === 'Diamante' && n2 === 'Diamante', platinumDiamante: desceuPD, somaAnual, minimo: regras.carroDiamanteProducaoAnual },
        platinum: { ok: pl },
        topTeam: { ok: tt, conversao: conv }
      };
    }

    return { ultimo, cicloAtual, c1, c2, anual, atual, indiceVigente: iVig, indiceCiclo1: i1, regularidade, viagem, carro };
  }

  global.Motor = { MESES, MESES_CURTOS, REGRAS_PADRAO, calcular, simular, projetar, retencaoMinima, ultimoMesBase, idxCategoria, qualyMes };
  if (typeof module !== 'undefined') module.exports = global.Motor;
})(typeof window !== 'undefined' ? window : globalThis);
