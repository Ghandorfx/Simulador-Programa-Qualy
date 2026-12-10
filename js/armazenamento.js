/* Armazenamento local no navegador (IndexedDB, com localStorage como alternativa) */
(function (global) {
  'use strict';
  const NOME = 'simulador-qualy', LOJA = 'dados';
  let dbp = null;

  function abrir() {
    if (dbp) return dbp;
    dbp = new Promise((ok, falha) => {
      try {
        const req = indexedDB.open(NOME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(LOJA);
        req.onsuccess = () => ok(req.result);
        req.onerror = () => falha(req.error);
      } catch (e) { falha(e); }
    });
    return dbp;
  }

  async function ler(chave) {
    try {
      const db = await abrir();
      return await new Promise((ok, falha) => {
        const r = db.transaction(LOJA, 'readonly').objectStore(LOJA).get(chave);
        r.onsuccess = () => ok(r.result === undefined ? null : r.result);
        r.onerror = () => falha(r.error);
      });
    } catch (e) {
      try { const v = localStorage.getItem(NOME + ':' + chave); return v ? JSON.parse(v) : null; } catch (_) { return null; }
    }
  }

  async function gravar(chave, valor) {
    try {
      const db = await abrir();
      await new Promise((ok, falha) => {
        const t = db.transaction(LOJA, 'readwrite');
        if (valor === null) t.objectStore(LOJA).delete(chave); else t.objectStore(LOJA).put(valor, chave);
        t.oncomplete = () => ok();
        t.onerror = () => falha(t.error);
      });
    } catch (e) {
      if (valor === null) localStorage.removeItem(NOME + ':' + chave);
      else localStorage.setItem(NOME + ':' + chave, JSON.stringify(valor));
    }
  }

  global.Armazenamento = { ler, gravar };
})(window);
