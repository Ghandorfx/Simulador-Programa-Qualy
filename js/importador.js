/* Leitura de planilhas de origem (Tabela Resumo do simulador ou modelo de importação) */
(function (global) {
  'use strict';

  const CAMPOS_CADASTRO = [
    ['id', 'CD_Comissionado'], ['nome', 'Nome_Comissionado'], ['pvCod', 'CD_Ponto_Venda'], ['pvNome', 'Nome_Ponto_Venda'],
    ['bandeira', 'Bandeira'], ['gn', 'Gerente_de_Negocios'], ['rc', 'Regional_Comercial'], ['area', 'Area_Regional'],
    ['canal', 'Canal'], ['vigente', 'Classificacao_Vigente']
  ];
  const pad = n => String(n).padStart(2, '0');
  const COLUNAS_MODELO = [
    ...CAMPOS_CADASTRO.map(c => c[1]),
    ...Array.from({ length: 12 }, (_, i) => 'Producao_' + pad(i + 1)),
    ...Array.from({ length: 12 }, (_, i) => 'Retencao_' + pad(i + 1)),
    'Conversao_Prestamista_1Sem', 'Conversao_Prestamista_2Sem', 'Conversao_Prestamista_Anual'
  ];

  const norm = s => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]/gi, '').toLowerCase();
  const txt = v => (v === null || v === undefined) ? '' : String(v).trim();

  function numero(v) {
    if (v === null || v === undefined || v === '') return null;
    if (typeof v === 'number') return isFinite(v) ? v : null;
    let s = String(v).trim().replace(/R\$|\s/g, '');
    const pct = s.endsWith('%');
    s = s.replace('%', '');
    if (/^-?[\d.]+,\d+$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
    else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    const n = parseFloat(s);
    if (!isFinite(n)) return null;
    return pct ? n / 100 : n;
  }
  // Retenção e conversão podem vir como 0,79 ou 79
  const fracao = v => { const n = numero(v); return n === null ? null : (n > 1.5 ? n / 100 : n); };

  const CLASSES = ['Qualifying', 'Bronze', 'Prata', 'Ouro', 'Diamante', 'Platinum', 'Top Team'];
  function classe(v) {
    const k = norm(v);
    if (!k) return '';
    return CLASSES.find(c => norm(c) === k) || txt(v);
  }

  function acharLinha(aoa, rotulo, limite) {
    const k = norm(rotulo);
    for (let i = 0; i < Math.min(aoa.length, limite || 40); i++) {
      const row = aoa[i] || [];
      for (let j = 0; j < row.length; j++) if (norm(row[j]) === k) return { linha: i, coluna: j };
    }
    return null;
  }

  // Layout do simulador original: aba "Tabela Resumo", cabeçalho na linha com CD_Comissionado
  function lerTabelaResumo(aoa) {
    const h = acharLinha(aoa, 'CD_Comissionado');
    if (!h) return null;
    const cab = aoa[h.linha].map(norm);
    const c0 = h.coluna;
    const col = nome => { const i = cab.indexOf(norm(nome)); return i >= 0 ? i : null; };
    // Blocos de meses: primeira e segunda ocorrência de "Janeiro"
    const jan = []; cab.forEach((v, i) => { if (v === 'janeiro') jan.push(i); });
    if (jan.length < 2) return null;
    const iProd = jan[0], iRet = jan[1];
    // Conversão prestamista: colunas cujo título (linhas acima) contém "Conversão Prestamista"
    const conv = [];
    for (let i = 0; i <= h.linha; i++) (aoa[i] || []).forEach((v, j) => { if (norm(v).startsWith('conversaoprestamista')) conv.push({ j, t: norm(v) }); });
    const pega = re => { const c = conv.find(x => re.test(x.t)); return c ? c.j : null; };
    const iC1 = pega(/1(o|º)?sem/), iC2 = pega(/2(o|º)?sem/), iCA = pega(/anual/);
    const mapa = {
      id: c0, nome: col('Nome_Comissionado'), pvCod: col('CD_Ponto_Venda'), pvNome: col('Nome_Ponto_Venda'), bandeira: col('Bandeira'),
      gn: col('Gerente_de_Negocios'), rc: col('Regional_Comercial'), area: col('Area_Regional'), canal: col('Canal'), vigente: col('Vigente')
    };
    const regs = [];
    for (let i = h.linha + 1; i < aoa.length; i++) {
      const row = aoa[i] || [];
      if (txt(row[c0]) === '') continue;
      const r = {};
      for (const k in mapa) r[k] = mapa[k] === null ? '' : txt(row[mapa[k]]);
      r.vigente = classe(r.vigente);
      r.prod = Array.from({ length: 12 }, (_, m) => numero(row[iProd + m]));
      r.ret = Array.from({ length: 12 }, (_, m) => fracao(row[iRet + m]));
      r.conv1 = iC1 === null ? null : fracao(row[iC1]);
      r.conv2 = iC2 === null ? null : fracao(row[iC2]);
      r.convA = iCA === null ? null : fracao(row[iCA]);
      regs.push(r);
    }
    return { formato: 'Simulador (Tabela Resumo)', registros: regs };
  }

  // Layout do modelo de importação (uma linha de cabeçalho com nomes fixos)
  function lerModelo(aoa) {
    const h = acharLinha(aoa, 'CD_Comissionado', 10);
    if (!h) return null;
    const cab = aoa[h.linha].map(norm);
    if (cab.indexOf(norm('Producao_01')) < 0) return null;
    const col = n => { const i = cab.indexOf(norm(n)); return i >= 0 ? i : null; };
    const regs = [];
    for (let i = h.linha + 1; i < aoa.length; i++) {
      const row = aoa[i] || [];
      if (txt(row[h.coluna]) === '') continue;
      const r = {};
      for (const [k, n] of CAMPOS_CADASTRO) { const c = col(n); r[k] = c === null ? '' : txt(row[c]); }
      r.vigente = classe(r.vigente);
      r.prod = Array.from({ length: 12 }, (_, m) => { const c = col('Producao_' + pad(m + 1)); return c === null ? null : numero(row[c]); });
      r.ret = Array.from({ length: 12 }, (_, m) => { const c = col('Retencao_' + pad(m + 1)); return c === null ? null : fracao(row[c]); });
      const cv = n => { const c = col(n); return c === null ? null : fracao(row[c]); };
      r.conv1 = cv('Conversao_Prestamista_1Sem'); r.conv2 = cv('Conversao_Prestamista_2Sem'); r.convA = cv('Conversao_Prestamista_Anual');
      regs.push(r);
    }
    return { formato: 'Modelo de importação', registros: regs };
  }

  // Lê o "Último mês apurado" da aba Regras, se existir
  function lerUltimoMes(aoaRegras) {
    if (!aoaRegras) return null;
    for (const row of aoaRegras) {
      if (!row) continue;
      for (let j = 0; j < row.length; j++) {
        if (norm(row[j]).startsWith('ultimomesapurado')) {
          const v = numero(row[j + 1]);
          if (v >= 1 && v <= 12) return Math.round(v);
        }
      }
    }
    return null;
  }

  function validar(registros) {
    const avisos = [];
    const vistos = new Map();
    registros.forEach((r, i) => {
      if (vistos.has(r.id)) avisos.push(`Código ${r.id} aparece mais de uma vez (a última linha prevalece).`);
      vistos.set(r.id, i);
      if (!r.nome) avisos.push(`Código ${r.id} está sem nome.`);
      if (r.vigente && !CLASSES.includes(r.vigente)) avisos.push(`Código ${r.id}: classificação vigente "${r.vigente}" não reconhecida.`);
      r.ret.forEach((t, m) => { if (t !== null && (t < 0 || t > 1)) avisos.push(`Código ${r.id}: retenção fora de 0–100% no mês ${m + 1}.`); });
    });
    const unicos = Array.from(vistos.values()).map(i => registros[i]);
    return { registros: unicos, avisos };
  }

  // Entrada: { nomeDaAba: aoa }
  function interpretar(abas) {
    const nomes = Object.keys(abas);
    const ordem = nomes.slice().sort((a, b) => (norm(b) === 'tabelaresumo') - (norm(a) === 'tabelaresumo'));
    for (const n of ordem) {
      const res = lerModelo(abas[n]) || lerTabelaResumo(abas[n]);
      if (res && res.registros.length) {
        const regrasAba = nomes.find(x => norm(x) === 'regras');
        const v = validar(res.registros);
        return { formato: res.formato, aba: n, registros: v.registros, avisos: v.avisos, ultimoMes: lerUltimoMes(regrasAba ? abas[regrasAba] : null) };
      }
    }
    return { erro: 'Não encontrei uma tabela com a coluna "CD_Comissionado". Use a planilha do simulador (aba Tabela Resumo) ou o modelo de importação.' };
  }

  /* ---------- Extratos do BI (produção e retenção do mês atual) ---------- */

  // Converte data do Excel (número serial), texto ou Date em { ano, mes }
  function anoMes(v) {
    if (v === null || v === undefined || v === '') return null;
    if (v instanceof Date && !isNaN(v)) return { ano: v.getFullYear(), mes: v.getMonth() + 1 };
    if (typeof v === 'number' && isFinite(v)) {
      const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000);
      return { ano: d.getUTCFullYear(), mes: d.getUTCMonth() + 1 };
    }
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (m) return { ano: +m[1], mes: +m[2] };
    m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return { ano: +m[3], mes: +m[2] };
    return null;
  }

  function cabecalhoBI(aoa) {
    for (let i = 0; i < Math.min(aoa.length, 30); i++) {
      const cab = (aoa[i] || []).map(norm);
      if (cab.includes('codcomissionado') && cab.includes('gerentedenegocios')) return { linha: i, cab };
    }
    return null;
  }

  function lerCadastroBI(row, col) {
    const g = n => { const c = col(n); return c === null ? '' : txt(row[c]); };
    return {
      id: g('CÓD COMISSIONADO'), nome: g('COMISSIONADO'), pvCod: g('CÓD PONTO DE VENDA') || g('COD PONTO DE VENDA'), pvNome: g('PONTO DE VENDA'),
      bandeira: g('UNIDADE DE NEGÓCIO'), gn: g('GERENTE DE NEGÓCIOS'), rc: g('REGIONAL COMERCIAL'), area: g('ESTRUTURA RC'), canal: g('CANAL')
    };
  }

  // Produção: soma da coluna REAL por comissionado e mês de contabilização
  function lerProducaoBI(aoa) {
    const h = cabecalhoBI(aoa);
    if (!h || !h.cab.includes('real') || !(h.cab.includes('datapagamento') || h.cab.includes('datacontabilizacao'))) return null;
    const col = n => { const i = h.cab.indexOf(norm(n)); return i >= 0 ? i : null; };
    // O mês da produção é o da DATA PAGAMENTO (1ª parcela paga), critério oficial do programa
    const cReal = col('REAL'), cData = col('DATA PAGAMENTO') ?? col('DATA CONTABILIZAÇÃO'), cId = col('CÓD COMISSIONADO');
    const cPag = col('DATA PAGAMENTO'), cAloc = col('DATA ALOCAÇÃO');
    const ultimaVenda = new Map();
    const soma = new Map(), qtd = new Map(), cadastro = new Map(), meses = new Set(), anos = new Set();
    const cQtd = col('QTDE');
    let linhas = 0, semData = 0;
    for (let i = h.linha + 1; i < aoa.length; i++) {
      const row = aoa[i] || [];
      const id = txt(row[cId]);
      if (!id) continue;
      const am = anoMes(row[cData]);
      if (!am) { semData++; continue; }
      void cAloc;
      linhas++;
      meses.add(am.mes); anos.add(am.ano);
      if (!cadastro.has(id)) cadastro.set(id, lerCadastroBI(row, col));
      const k = id + '|' + am.ano + '|' + am.mes;
      soma.set(k, (soma.get(k) || 0) + (numero(row[cReal]) || 0));
      qtd.set(k, (qtd.get(k) || 0) + (cQtd === null ? 1 : (numero(row[cQtd]) || 1)));
      // Data da última venda (pagamento) por comissionado, para o gerencial
      const dv = row[cPag !== null ? cPag : cData];
      const iso = typeof dv === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.round(dv) * 86400000).toISOString().slice(0, 10) : (String(dv).match(/^\d{4}-\d{2}-\d{2}/) || [''])[0] || (() => { const b = String(dv).match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return b ? `${b[3]}-${b[2].padStart(2, '0')}-${b[1].padStart(2, '0')}` : ''; })();
      const ehEstorno = cQtd !== null && (numero(row[cQtd]) || 0) < 0;
      if (iso && !ehEstorno && (!ultimaVenda.has(id) || iso > ultimaVenda.get(id))) ultimaVenda.set(id, iso);
    }
    return { tipo: 'producao', linhas, semData, soma, qtd, ultimaVenda, criterio: cPag !== null ? 'pagamento' : 'contabilização', cadastro, meses: Array.from(meses).sort((a, b) => a - b), anos: Array.from(anos) };
  }

  // Retenção: crédito das cotas que não pesam ÷ crédito total da janela, por comissionado
  function lerRetencaoBI(aoa) {
    const h = cabecalhoBI(aoa);
    if (!h || !h.cab.includes('retencao') || !h.cab.includes('creditoatualr')) return null;
    const col = n => { const i = h.cab.indexOf(norm(n)); return i >= 0 ? i : null; };
    const cCred = col('CRÉDITO ATUAL (R$)'), cRet = col('RETENÇÃO'), cId = col('CÓD COMISSIONADO');
    const acum = new Map(), cadastro = new Map(), cotas = new Map();
    const g = (row, n) => { const c = col(n); return c === null ? null : row[c]; };
    const dataTxt = v => { const am = anoMes(v); if (!am) return ''; if (typeof v === 'number') { const d = new Date(Date.UTC(1899, 11, 30) + Math.round(v) * 86400000); return d.toISOString().slice(0, 10); } const s = String(v); const m = s.match(/^(\d{4}-\d{2}-\d{2})/); if (m) return m[1]; const b = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); return b ? `${b[3]}-${b[2].padStart(2, '0')}-${b[1].padStart(2, '0')}` : ''; };
    let linhas = 0;
    for (let i = h.linha + 1; i < aoa.length; i++) {
      const row = aoa[i] || [];
      const id = txt(row[cId]);
      if (!id) continue;
      linhas++;
      if (!cadastro.has(id)) cadastro.set(id, lerCadastroBI(row, col));
      const cred = numero(row[cCred]) || 0, ret = numero(row[cRet]) || 0;
      const a = acum.get(id) || { credito: 0, retido: 0, cotas: 0 };
      a.credito += cred; a.retido += cred * (ret > 0 ? 1 : 0); a.cotas++;
      acum.set(id, a);
      // Guarda as cotas que pesam ou que têm parcela em atraso (oportunidades de recuperação)
      const atraso = numero(g(row, 'PARCELAS EM ATRASO')) || 0;
      if (!(ret > 0) || atraso > 0) {
        if (!cotas.has(id)) cotas.set(id, []);
        cotas.get(id).push({
          idCota: txt(g(row, 'ID COTA')), grupo: txt(g(row, 'GRUPO')), cota: txt(g(row, 'COTA')), versao: txt(g(row, 'SUB')),
          consorciado: txt(g(row, 'CONSORCIADO')), produto: txt(g(row, 'PRODUTO')), situacao: txt(g(row, 'SITUAÇÃO')),
          pesa: !(ret > 0), credito: cred, parcelasPagas: numero(g(row, 'PARCELAS PAGAS')), parcelasAtraso: atraso,
          diasAtraso: numero(g(row, 'DIAS ATRASO')) || 0, assembleia: dataTxt(g(row, 'DATA ASSEMBLÉIA')), cancelamento: dataTxt(g(row, 'DATA DO CANCELAMENTO'))
        });
      }
    }
    const indice = new Map();
    for (const [id, a] of acum) indice.set(id, a.credito > 0 ? a.retido / a.credito : 1);
    return { tipo: 'retencao', linhas, indice, acum, cadastro, cotas };
  }

  function interpretarBI(abas) {
    for (const n of Object.keys(abas)) {
      const p = lerProducaoBI(abas[n]); if (p) return p;
      const r = lerRetencaoBI(abas[n]); if (r) return r;
    }
    return null;
  }

  global.Importador = { interpretar, interpretarBI, anoMes, COLUNAS_MODELO, numero };
  if (typeof module !== 'undefined') module.exports = global.Importador;
})(typeof window !== 'undefined' ? window : globalThis);
