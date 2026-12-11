/*
 * Modello dei dati di PicSpeak (vedi docs/FORMATO-DATI.md).
 * Carica il profilo attivo con le sue schede e immagini; al primo avvio crea il profilo
 * predefinito "bambino" a partire dalle schede di prova (sample-data.js).
 * Tutto resta sul dispositivo (IndexedDB tramite storage.js).
 */
(function () {
  'use strict';

  const { storage, sampleData, i18n } = window.PicSpeak;

  const DEFAULT_COLS = 4;
  const MAX_FIXED_ROWS = 12; // righe fisse scelte dall'adulto (le tessere in più allungano comunque la griglia)
  // Tipi di parola (chiave di Fitzgerald modificata): ognuno ha il suo colore automatico.
  // 'question' (domande) e 'connector' (parole di collegamento: e, con, di…) aggiunti il 17/11/2026.
  const WORD_TYPES = ['pronoun', 'verb', 'noun', 'adjective', 'social', 'negation', 'question', 'connector'];

  const model = {
    profile: null,
    pages: new Map(),
    images: new Map(),
  };
  const objectUrls = new Map(); // id immagine → URL temporaneo del blob

  // Identificativo casuale, stabile per tutta la vita dell'elemento
  function newId(prefix) {
    const bytes = crypto.getRandomValues(new Uint8Array(8));
    return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
  }

  function now() {
    return new Date().toISOString();
  }

  // ---------- Primo avvio: profilo predefinito dalle schede di prova ----------

  function arasaacImage(id, label) {
    return {
      id: `img_ar_${id}`,
      source: 'arasaac',
      sourceId: String(id),
      author: 'Sergio Palao',
      owner: 'Gobierno de Aragón',
      license: 'CC BY-NC-SA 4.0',
      licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
      mime: 'image/png',
      path: `symbols/arasaac/${id}.png`, // immagine inclusa nel tool (nessun blob da salvare)
      keywords: { it: [label.it], en: [label.en], es: [label.es || label.en] },
      addedAt: now(),
    };
  }

  // Crea un profilo con le schede di prova (prima apertura o «Aggiungi un profilo»), senza renderlo attivo
  async function seedDefaultProfile(profileId, name = '') {
    const lang = i18n.language;
    const images = new Map();
    const pageIds = {};
    Object.keys(sampleData.pages).forEach((key) => { pageIds[key] = newId('pg'); });

    const pages = Object.entries(sampleData.pages).map(([key, page]) => {
      // Una parola vuota in questa lingua vuol dire che la tessera qui non c'è («non» in spagnolo è come «no»)
      const present = page.cells.filter((symbolKey) => {
        const item = sampleData.symbols[symbolKey] || sampleData.folders[symbolKey];
        return item.label[lang] !== '';
      });
      const cells = present.map((symbolKey, index) => {
        const item = sampleData.symbols[symbolKey] || sampleData.folders[symbolKey];
        let imageId = null;
        if (item.arasaac) {
          const image = arasaacImage(item.arasaac, item.label);
          images.set(image.id, image);
          imageId = image.id;
        }
        const isFolder = item.type === 'folder';
        return {
          id: newId('c'),
          row: Math.floor(index / DEFAULT_COLS),
          col: index % DEFAULT_COLS,
          kind: isFolder ? 'folder' : 'symbol',
          label: item.label[lang] ?? item.label.it,
          speak: null,
          imageId,
          wordType: isFolder ? null : item.type,
          color: null,
          targetPageId: isFolder ? pageIds[item.target] : null,
          hidden: false,
          locked: false,
          audioId: null,
        };
      });
      return {
        id: pageIds[key],
        profileId,
        title: page.title[lang] ?? page.title.it,
        grid: { rows: Math.ceil(cells.length / DEFAULT_COLS), cols: DEFAULT_COLS },
        contextIds: [],
        cells,
        updatedAt: now(),
      };
    });

    const profile = {
      id: profileId,
      name,
      kind: 'child',
      language: lang,
      homePageId: pageIds[sampleData.homePage],
      activeContextIds: [],
      createdAt: now(),
      updatedAt: now(),
    };

    await storage.putRecords('images', [...images.values()]);
    await storage.putRecords('pages', pages);
    await storage.putRecord('profiles', profile);
    return profile;
  }

  // ---------- Caricamento ----------

  async function load() {
    // Si carica solo il profilo in uso; alla prima apertura si crea con l'id già preparato dall'archivio
    // Timbro dell'archivio prima di leggere (vedi storage.markLoaded)
    const startStamp = await storage.currentStamp();
    const profileId = await storage.activeProfileId();
    let profile = await storage.getRecord('profiles', profileId);
    if (!profile) profile = await seedDefaultProfile(profileId);
    const [pages, images] = await Promise.all([
      storage.getAllRecords('pages'),
      storage.getAllRecords('images'),
    ]);
    model.profile = profile;
    model.pages = new Map(pages.filter((p) => p.profileId === profileId).map((p) => [p.id, p]));
    model.images = new Map(images.map((img) => [img.id, img]));
    // Schede lette davvero dall'archivio: se poi si guasta, le modifiche in attesa si potranno salvare al ritorno
    await storage.markLoaded(startStamp);
    return model;
  }

  // ---------- Lettura ----------

  function page(id) {
    return model.pages.get(id) || null;
  }

  // Celle in ordine di lettura (riga, poi colonna)
  function orderedCells(pageRecord, { includeHidden = false } = {}) {
    return [...pageRecord.cells]
      .filter((cell) => includeHidden || !cell.hidden)
      .sort((a, b) => (a.row - b.row) || (a.col - b.col));
  }

  function findCell(cellId) {
    for (const p of model.pages.values()) {
      const cell = p.cells.find((c) => c.id === cellId);
      if (cell) return { page: p, cell };
    }
    return null;
  }

  // URL da usare in <img>: file incluso nel tool oppure blob salvato sul dispositivo
  function imageUrl(imageId) {
    if (!imageId) return null;
    const image = model.images.get(imageId);
    if (!image) return null;
    if (image.path) return image.path;
    if (image.blob) {
      if (!objectUrls.has(imageId)) objectUrls.set(imageId, URL.createObjectURL(image.blob));
      return objectUrls.get(imageId);
    }
    return null;
  }

  // ---------- Modifica ----------

  async function savePage(pageRecord) {
    pageRecord.updatedAt = now();
    model.pages.set(pageRecord.id, pageRecord);
    await storage.putRecord('pages', pageRecord);
  }

  // Griglia fissa: ogni tessera resta nella sua riga e colonna su ogni schermo (memoria motoria)
  function isFixed(pageRecord) {
    return Boolean(pageRecord && pageRecord.grid && pageRecord.grid.fixed === true);
  }

  // Griglia con anche le righe fisse (grid.fixedRows = numero di righe scelto dall'adulto): le caselle vuote
  // restano dove sono (spazi voluti dall'adulto). grid.rows sono le righe vere, di più se le tessere non entrano.
  function hasFixedRows(pageRecord) {
    const rows = pageRecord && pageRecord.grid && pageRecord.grid.fixedRows;
    return isFixed(pageRecord) && Number.isInteger(rows) && rows > 0 && rows <= MAX_FIXED_ROWS;
  }

  function slotKey(cell) {
    return `${cell.row}:${cell.col}`;
  }

  // Prima casella libera (in ordine di lettura) di una griglia fissa
  function firstFreeSlot(pageRecord) {
    const cols = pageRecord.grid.cols || DEFAULT_COLS;
    const used = new Set(pageRecord.cells.map(slotKey));
    for (let index = 0; ; index += 1) {
      const row = Math.floor(index / cols);
      const col = index % cols;
      if (!used.has(`${row}:${col}`)) return { row, col };
    }
  }

  /*
   * Griglia con righe fisse senza caselle libere: non si aggiungono né si portano dentro altre tessere (la griglia
   * non cresce). Vale anche per una pagina con più tessere della griglia scelta (vedi overflowPages).
   */
  function isFull(pageRecord) {
    if (!hasFixedRows(pageRecord)) return false;
    return firstFreeSlot(pageRecord).row >= pageRecord.grid.fixedRows;
  }

  // Righe minime per tenere tutte le tessere di una pagina con un certo numero di colonne
  function minRowsFor(pageRecord, cols) {
    return Math.max(1, Math.ceil(pageRecord.cells.length / Math.max(1, cols || DEFAULT_COLS)));
  }

  // Righe della griglia: quelle occupate; con le righe fisse almeno quelle scelte dall'adulto
  function updateRows(pageRecord) {
    const maxRow = pageRecord.cells.reduce((max, c) => Math.max(max, c.row), -1);
    const chosen = hasFixedRows(pageRecord) ? pageRecord.grid.fixedRows : 1;
    pageRecord.grid.rows = Math.max(chosen, maxRow + 1);
  }

  /*
   * Assegna le posizioni seguendo un ordine di celle: le tessere bloccate restano dove sono,
   * le altre occupano, nell'ordine dato, le caselle libere in ordine di lettura.
   */
  function placeInOrder(pageRecord, ordered) {
    const cols = pageRecord.grid.cols || DEFAULT_COLS;
    const locked = new Set(ordered.filter((c) => c.locked).map(slotKey));
    let index = 0;
    ordered.filter((c) => !c.locked).forEach((cell) => {
      while (locked.has(`${Math.floor(index / cols)}:${index % cols}`)) index += 1;
      cell.row = Math.floor(index / cols);
      cell.col = index % cols;
      index += 1;
    });
    updateRows(pageRecord);
  }

  // Ricompatta le posizioni in ordine di lettura (dopo spostamenti o cancellazioni); le bloccate restano ferme
  function renumber(pageRecord) {
    placeInOrder(pageRecord, [...pageRecord.cells].sort((a, b) => (a.row - b.row) || (a.col - b.col)));
  }

  /*
   * Nuove posizioni dopo lo spostamento di una tessera nella casella (row, col), senza salvarle:
   * Map id → { row, col } per tutte le celle. Regole (uguali per l'anteprima durante il trascinamento e per
   * il salvataggio):
   * - le tessere bloccate non si muovono mai, e su di loro non si lascia nulla (null);
   * - griglia con righe fisse e casella vuota: la tessera va lì, la sua casella resta vuota;
   * - altrimenti la tessera prende il posto di quella nella casella e le tessere tra le due posizioni scalano
   *   di un posto verso la casella lasciata libera, usando solo le caselle già occupate da tessere non bloccate
   *   (le bloccate e gli spazi vuoti restano dove sono).
   */
  function planMove(pageRecord, cellId, row, col) {
    const moving = pageRecord.cells.find((c) => c.id === cellId);
    if (!moving || moving.locked) return null;
    const cols = pageRecord.grid.cols || DEFAULT_COLS;
    const at = pageRecord.cells.find((c) => c.row === row && c.col === col);
    if (at && at.locked) return null;
    const plan = new Map(pageRecord.cells.map((c) => [c.id, { row: c.row, col: c.col }]));
    if (!at && hasFixedRows(pageRecord)) {
      plan.set(cellId, { row, col });
      return plan;
    }
    const index = (r, c) => r * cols + c;
    const free = pageRecord.cells.filter((c) => !c.locked).sort((a, b) => index(a.row, a.col) - index(b.row, b.col));
    const slots = free.map((c) => ({ row: c.row, col: c.col }));
    const order = free.filter((c) => c !== moving);
    // Posto nell'elenco: quello della tessera nella casella, oppure dopo le tessere che la precedono
    const target = index(row, col);
    const insertAt = at ? free.indexOf(at) : order.filter((c) => index(c.row, c.col) < target).length;
    order.splice(insertAt, 0, moving);
    order.forEach((c, i) => plan.set(c.id, slots[i]));
    return plan;
  }

  /*
   * Spazio vuoto bloccato: una cella «empty» bloccata nella casella. Il bambino vede solo un buco, nessun
   * trascinamento la occupa. Senza casella (row null) va dove andrebbe la tessera «+». Vale anche con la
   * disposizione automatica: lì il salto segue l'ordine di lettura e cade dove lo porta lo schermo.
   * on = false la toglie: griglia fissa, la casella torna libera; automatica, le tessere dopo si avvicinano,
   * tranne con keepGap (il posto serve subito per una tessera, vedi «Aggiungi una tessera qui»).
   */
  async function setEmptySlot(pageId, row, col, on, { keepGap = false } = {}) {
    const p = page(pageId);
    if (!p) return false;
    const at = row === null ? null : p.cells.find((c) => c.row === row && c.col === col);
    if (on) {
      if (at) return false;
      const place = row === null ? {} : { row, col };
      await addCell(pageId, { ...place, kind: 'empty', label: '', wordType: null, locked: true });
      return true;
    }
    if (!at || at.kind !== 'empty') return false;
    p.cells = p.cells.filter((c) => c !== at);
    if (isFixed(p) || keepGap) updateRows(p);
    else renumber(p);
    await savePage(p);
    return true;
  }

  async function moveToSlot(pageId, cellId, row, col) {
    const p = page(pageId);
    const plan = p && planMove(p, cellId, row, col);
    if (!plan) return false;
    p.cells.forEach((c) => Object.assign(c, plan.get(c.id)));
    updateRows(p);
    await savePage(p);
    return true;
  }

  async function updateCell(pageId, cellId, changes) {
    const p = page(pageId);
    const cell = p && p.cells.find((c) => c.id === cellId);
    if (!cell) return null;
    Object.assign(cell, changes);
    await savePage(p);
    return cell;
  }

  async function addCell(pageId, fields) {
    const p = page(pageId);
    if (!p) return null;
    const cols = p.grid.cols || DEFAULT_COLS;
    const index = p.cells.length;
    // Griglia fissa: la nuova tessera va nella casella chiesta (se libera) oppure nella prima casella libera,
    // senza spostare le altre
    const { row: wantRow, col: wantCol, ...rest } = fields || {};
    // Disposizione automatica: una casella chiesta e libera è il posto lasciato da uno spazio vuoto appena tolto
    // («Aggiungi una tessera qui»): la tessera prende quel posto nell'ordine di lettura
    const wanted = Number.isInteger(wantRow) && Number.isInteger(wantCol) && wantRow >= 0
      && (!isFixed(p) || wantRow < Math.max(p.grid.rows || 1, MAX_FIXED_ROWS)) && wantCol >= 0 && wantCol < cols
      && !p.cells.some((c) => c.row === wantRow && c.col === wantCol);
    let slot = isFixed(p) ? firstFreeSlot(p) : { row: Math.floor(index / cols), col: index % cols };
    if (wanted) slot = { row: wantRow, col: wantCol };
    const cell = {
      id: newId('c'),
      row: slot.row,
      col: slot.col,
      kind: 'symbol',
      label: '',
      speak: null,
      imageId: null,
      wordType: 'noun',
      color: null,
      targetPageId: null,
      hidden: false,
      locked: false,
      audioId: null,
      ...rest,
    };
    p.cells.push(cell);
    if (isFixed(p)) updateRows(p);
    else renumber(p);
    await savePage(p);
    return cell;
  }

  async function addFolder(pageId, title, place) {
    const folderPage = {
      id: newId('pg'),
      profileId: model.profile.id,
      title,
      grid: { rows: 1, cols: DEFAULT_COLS },
      contextIds: [],
      cells: [],
      updatedAt: now(),
    };
    await savePage(folderPage);
    // La cartella nuova segue la griglia generale
    const general = await gridDefault();
    if (general.fixed) await setPageLayout(folderPage.id, general);
    const cell = await addCell(pageId, {
      kind: 'folder', label: title, wordType: null, targetPageId: folderPage.id, ...(place || {}),
    });
    return { cell, page: folderPage };
  }

  /*
   * Schede che sparirebbero insieme a una cartella: quelle dentro la cartella (anche più in fondo) che non si
   * raggiungono più dalla Home per un'altra strada. Una scheda raggiungibile anche da un'altra cartella resta.
   */
  function pagesRemovedWith(pageId, cellId) {
    const p = page(pageId);
    const cell = p && p.cells.find((c) => c.id === cellId);
    if (!cell || cell.kind !== 'folder' || !cell.targetPageId || !page(cell.targetPageId)) return new Set();
    const home = model.profile && model.profile.homePageId;
    if (!home || !page(home)) return new Set(); // senza Home non si sa cosa resta raggiungibile: non si tocca nulla
    const inside = pagesUnder(cell.targetPageId);
    // Schede raggiungibili dalla Home senza passare da questa cartella
    const kept = new Set();
    const queue = [home];
    while (queue.length) {
      const id = queue.shift();
      const current = page(id);
      if (!current || kept.has(id)) continue;
      kept.add(id);
      current.cells.forEach((c) => {
        if (c.kind === 'folder' && c.targetPageId && !(id === pageId && c.id === cellId)) queue.push(c.targetPageId);
      });
    }
    if (!kept.has(pageId)) return new Set(); // scheda di partenza fuori dalla Home: non si tocca nulla
    return new Set([...inside].filter((id) => !kept.has(id)));
  }

  // Cosa si cancella con una cartella: tessere e sottocartelle delle schede che spariscono con lei
  // (shared: true se qualche scheda interna resta perché raggiungibile da un'altra cartella)
  function folderContents(pageId, cellId) {
    const result = { tiles: 0, folders: 0, shared: false };
    const removed = pagesRemovedWith(pageId, cellId);
    const p = page(pageId);
    const cell = p && p.cells.find((c) => c.id === cellId);
    // Qualche scheda dentro la cartella si apre anche da un'altra cartella: quella resta
    if (cell && cell.kind === 'folder' && page(cell.targetPageId)) {
      result.shared = pagesUnder(cell.targetPageId).size > removed.size;
    }
    removed.forEach((id) => {
      page(id).cells.forEach((c) => {
        if (c.kind === 'folder') result.folders += 1;
        else if (c.kind !== 'empty') result.tiles += 1;
      });
    });
    return result;
  }

  // Cancella una tessera; per una cartella si cancellano anche le schede che contiene (vedi pagesRemovedWith)
  async function deleteCell(pageId, cellId) {
    const p = page(pageId);
    if (!p) return;
    const removedPages = pagesRemovedWith(pageId, cellId);
    p.cells = p.cells.filter((c) => c.id !== cellId);
    // Griglia fissa: la casella resta vuota, le altre tessere non si spostano
    if (isFixed(p)) updateRows(p);
    else renumber(p);
    await savePage(p);
    removedPages.forEach((id) => model.pages.delete(id));
    await Promise.all([...removedPages].map((id) => storage.deleteRecord('pages', id)));
  }

  // Sposta una cella di una posizione (in ordine di lettura): -1 prima, +1 dopo
  async function moveCell(pageId, cellId, delta) {
    const p = page(pageId);
    if (!p) return;
    const ordered = [...p.cells].sort((a, b) => (a.row - b.row) || (a.col - b.col));
    const index = ordered.findIndex((c) => c.id === cellId);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= ordered.length) return;
    // Le tessere bloccate non si scambiano: restano nella loro casella
    if (ordered[index].locked || ordered[target].locked) return;
    // Scambio delle caselle: vale sia per la griglia automatica sia per quella fissa
    const a = ordered[index];
    const b = ordered[target];
    [a.row, a.col, b.row, b.col] = [b.row, b.col, a.row, a.col];
    await savePage(p);
  }

  // Nuovo ordine completo delle celle (dal trascinamento con la disposizione automatica): le tessere non bloccate
  // prendono, nell'ordine dato, le caselle che occupavano le tessere non bloccate. Le bloccate e gli spazi vuoti
  // restano dove sono. Eventuali celle non presenti nell'elenco restano in fondo, nel loro ordine.
  async function reorderCells(pageId, cellIds) {
    const p = page(pageId);
    if (!p || !Array.isArray(cellIds)) return;
    const byId = new Map(p.cells.filter((c) => !c.locked).map((c) => [c.id, c]));
    const slots = [...byId.values()].sort((a, b) => (a.row - b.row) || (a.col - b.col)).map((c) => ({ row: c.row, col: c.col }));
    const ordered = [];
    cellIds.forEach((id) => {
      const cell = byId.get(id);
      if (cell) { ordered.push(cell); byId.delete(id); }
    });
    const rest = [...byId.values()].sort((a, b) => (a.row - b.row) || (a.col - b.col));
    [...ordered, ...rest].forEach((cell, i) => Object.assign(cell, slots[i]));
    updateRows(p);
    await savePage(p);
  }

  // ---------- Cartelle: gerarchia e spostamento tra schede ----------

  // Schede raggiungibili da una scheda attraverso le sue cartelle (compresa la scheda stessa)
  function pagesUnder(pageId) {
    const seen = new Set();
    const queue = [pageId];
    while (queue.length) {
      const id = queue.shift();
      const p = page(id);
      if (!p || seen.has(id)) continue;
      seen.add(id);
      p.cells.forEach((c) => { if (c.kind === 'folder' && c.targetPageId) queue.push(c.targetPageId); });
    }
    return seen;
  }

  // Percorso più breve dalla Home a una scheda, attraverso le cartelle: [Home, …, scheda]
  // (null se la scheda non è raggiungibile dalla Home)
  function pathTo(pageId) {
    const home = model.profile && model.profile.homePageId;
    if (!home || !page(pageId)) return null;
    const previous = new Map([[home, null]]);
    const queue = [home];
    while (queue.length) {
      const id = queue.shift();
      if (id === pageId) break;
      const p = page(id);
      if (!p) continue;
      p.cells.forEach((c) => {
        if (c.kind === 'folder' && c.targetPageId && page(c.targetPageId) && !previous.has(c.targetPageId)) {
          previous.set(c.targetPageId, id);
          queue.push(c.targetPageId);
        }
      });
    }
    if (!previous.has(pageId)) return null;
    const path = [];
    for (let id = pageId; id; id = previous.get(id)) path.unshift(id);
    return path;
  }

  /*
   * Albero delle schede a partire dalla Home, per scegliere dove spostare una tessera:
   * [{ pageId, title, depth }] in ordine di lettura; ogni scheda compare una sola volta.
   */
  function pageTree() {
    const home = model.profile && model.profile.homePageId;
    const result = [];
    const seen = new Set();
    const visit = (pageId, title, depth) => {
      const p = page(pageId);
      if (!p || seen.has(pageId)) return;
      seen.add(pageId);
      result.push({ pageId, title, depth });
      orderedCells(p, { includeHidden: true }).forEach((c) => {
        if (c.kind === 'folder' && c.targetPageId) visit(c.targetPageId, c.label || (page(c.targetPageId) || {}).title || '', depth + 1);
      });
    };
    if (home) visit(home, '', 0);
    return result;
  }

  // Si può spostare la tessera in quella scheda? Una cartella non può finire dentro sé stessa
  function canMoveCellTo(fromPageId, cellId, toPageId) {
    const from = page(fromPageId);
    const cell = from && from.cells.find((c) => c.id === cellId);
    if (!cell || !page(toPageId) || toPageId === fromPageId) return false;
    if (cell.kind === 'folder' && cell.targetPageId && pagesUnder(cell.targetPageId).has(toPageId)) return false;
    // Griglia piena (righe fisse): non entra nulla
    if (isFull(page(toPageId))) return false;
    return true;
  }

  // Sposta una tessera (o una cartella con tutto il suo contenuto) in un'altra scheda, in fondo
  async function moveCellToPage(fromPageId, cellId, toPageId) {
    if (!canMoveCellTo(fromPageId, cellId, toPageId)) return false;
    const from = page(fromPageId);
    const to = page(toPageId);
    const cell = from.cells.find((c) => c.id === cellId);
    from.cells = from.cells.filter((c) => c.id !== cellId);
    if (isFixed(from)) updateRows(from);
    else renumber(from);
    // Nella nuova scheda va nella prima casella libera (griglia fissa) o in fondo; la posizione non è più bloccata
    const cols = to.grid.cols || DEFAULT_COLS;
    const slot = isFixed(to) ? firstFreeSlot(to) : { row: Math.floor(to.cells.length / cols), col: to.cells.length % cols };
    Object.assign(cell, { row: slot.row, col: slot.col, locked: false });
    to.cells.push(cell);
    if (isFixed(to)) updateRows(to);
    else renumber(to);
    await savePage(from);
    await savePage(to);
    return true;
  }

  // ---------- Disposizione delle pagine ----------

  const MAX_COLS = 12;
  const MAX_ROWS = MAX_FIXED_ROWS;
  const GRID_KEY = 'gridDefault'; // griglia generale del profilo (storage, scelta del profilo)

  // Disposizione di una pagina in forma confrontabile: { fixed, cols, rows } (rows 0 = righe libere)
  function layoutOf(pageRecord) {
    if (!isFixed(pageRecord)) return { fixed: false, cols: 0, rows: 0 };
    return { fixed: true, cols: pageRecord.grid.cols || DEFAULT_COLS, rows: hasFixedRows(pageRecord) ? pageRecord.grid.fixedRows : 0 };
  }

  // Disposizione valida da un valore qualsiasi (anche da un backup): null se non è una disposizione
  function cleanLayout(value) {
    if (!value || typeof value !== 'object') return null;
    if (value.fixed !== true) return { fixed: false, cols: 0, rows: 0 };
    const int = (v, max) => (Number.isInteger(v) ? Math.min(max, Math.max(0, v)) : 0);
    return { fixed: true, cols: int(value.cols, MAX_COLS) || DEFAULT_COLS, rows: int(value.rows, MAX_ROWS) };
  }

  function sameLayout(a, b) {
    return a.fixed === b.fixed && a.cols === b.cols && a.rows === b.rows;
  }

  /*
   * Disposizione della pagina: automatica (si adatta allo schermo) o fissa con un numero di colonne e, se scelto,
   * anche di righe (rows > 0: griglia fissa completa, con spazi vuoti possibili).
   */
  async function setPageLayout(pageId, { fixed, cols, rows = 0 }) {
    const p = page(pageId);
    if (!p) return;
    const ordered = [...p.cells].sort((a, b) => (a.row - b.row) || (a.col - b.col));
    const newCols = Math.min(MAX_COLS, Math.max(1, Math.round(cols || p.grid.cols || DEFAULT_COLS)));
    const newRows = fixed ? Math.min(MAX_ROWS, Math.max(0, Math.round(rows || 0))) : 0;
    const changedCols = newCols !== p.grid.cols;
    p.grid = { ...p.grid, cols: newCols, fixed: Boolean(fixed) };
    if (newRows) {
      p.grid.fixedRows = newRows;
      p.grid.rows = newRows;
      // Righe fisse: ogni tessera resta nella sua casella se è ancora dentro la griglia;
      // le altre (anche se bloccate, che si sbloccano) vanno nelle prime caselle libere
      const outside = ordered.filter((c) => c.col >= newCols || c.row >= newRows);
      p.cells = p.cells.filter((c) => !outside.includes(c));
      outside.forEach((c) => {
        Object.assign(c, firstFreeSlot(p), { locked: false });
        p.cells.push(c);
      });
      updateRows(p);
    } else {
      delete p.grid.fixedRows;
      // Cambiando il numero di colonne le tessere si ridispongono in ordine di lettura
      // (le bloccate restano nella loro casella se ancora dentro la griglia)
      if (changedCols) {
        ordered.forEach((c) => { if (c.locked && c.col >= newCols) c.locked = false; });
        placeInOrder(p, ordered);
      } else {
        updateRows(p);
      }
    }
    await savePage(p);
  }

  /*
   * Griglia generale del profilo: vale per le pagine che non ne hanno una propria («personalizzata»).
   * Una pagina è personalizzata quando la sua disposizione è diversa da quella generale: non serve altro dato.
   * Se l'adulto non l'ha mai scelta, vale la disposizione della Home.
   */
  async function gridDefault() {
    const saved = cleanLayout(await storage.get(GRID_KEY));
    if (saved) return saved;
    const home = page(model.profile && model.profile.homePageId);
    return home ? layoutOf(home) : { fixed: false, cols: 0, rows: 0 };
  }

  // Pagine del profilo con una disposizione diversa da quella generale
  async function customLayoutPages() {
    const general = await gridDefault();
    return [...model.pages.values()].filter((p) => !sameLayout(layoutOf(p), general));
  }

  // Nuova griglia generale: si applica alle pagine che seguivano quella di prima. Restituisce quante pagine cambiano.
  async function setGridDefault(value) {
    const next = cleanLayout(value);
    if (!next) return 0;
    const before = await gridDefault();
    await storage.set(GRID_KEY, next);
    let changed = 0;
    for (const p of model.pages.values()) {
      const current = layoutOf(p);
      if (!sameLayout(current, before) || sameLayout(current, next)) continue;
      await setPageLayout(p.id, next); // eslint-disable-line no-await-in-loop
      changed += 1;
    }
    return changed;
  }

  // Pagine con righe fisse e più tessere di quante ne entrano: tengono tutte le tessere in righe in più
  function overflowPages() {
    return [...model.pages.values()].filter((p) => hasFixedRows(p) && p.grid.rows > p.grid.fixedRows);
  }

  // La pagina torna a seguire la griglia generale
  async function useGridDefault(pageId) {
    await setPageLayout(pageId, await gridDefault());
  }

  // ---------- Nome delle cartelle letto all'apertura ----------

  // Cartelle del profilo in uso: quante sono e quante si aprono senza leggere il nome («silent»)
  function folderSpeechSummary() {
    let folders = 0;
    let silent = 0;
    model.pages.forEach((p) => p.cells.forEach((cell) => {
      if (cell.kind !== 'folder') return;
      folders += 1;
      if (cell.silent === true) silent += 1;
    }));
    return { folders, silent };
  }

  // Stessa scelta per tutte le cartelle del profilo (sostituisce quella fatta cartella per cartella).
  // Si salvano solo le schede che cambiano; restituisce quante cartelle sono cambiate.
  async function setAllFoldersSilent(silent) {
    let changed = 0;
    for (const p of model.pages.values()) {
      let touched = false;
      p.cells.forEach((cell) => {
        if (cell.kind !== 'folder' || (cell.silent === true) === silent) return;
        if (silent) cell.silent = true;
        else delete cell.silent;
        touched = true;
        changed += 1;
      });
      if (touched) await savePage(p);
    }
    return changed;
  }

  // ---------- Schede intere (schede pronte, modelli, ripristino) ----------

  function profilePages() {
    return [...model.pages.values()];
  }

  // Copia di sicurezza delle schede attuali, prima di sostituirle con un modello
  async function snapshotPages() {
    const snapshot = {
      savedAt: now(),
      homePageId: model.profile.homePageId,
      pages: JSON.parse(JSON.stringify(profilePages())),
    };
    await storage.set(`previousPages:${model.profile.id}`, snapshot);
    return snapshot;
  }

  async function previousPages() {
    if (!model.profile) return null;
    const snapshot = await storage.get(`previousPages:${model.profile.id}`);
    return snapshot && Array.isArray(snapshot.pages) ? snapshot : null;
  }

  // Sostituisce tutte le schede del profilo (la copia di sicurezza va fatta prima)
  async function replacePages(pages, homePageId) {
    const oldIds = [...model.pages.keys()];
    await Promise.all(oldIds.map((id) => storage.deleteRecord('pages', id)));
    model.pages = new Map();
    pages.forEach((p) => { p.profileId = model.profile.id; p.updatedAt = now(); model.pages.set(p.id, p); });
    await storage.putRecords('pages', pages);
    model.profile.homePageId = homePageId;
    model.profile.updatedAt = now();
    await storage.putRecord('profiles', model.profile);
  }

  async function restorePreviousPages() {
    const snapshot = await previousPages();
    if (!snapshot) return false;
    const current = await snapshotPages();
    await replacePages(snapshot.pages, snapshot.homePageId);
    // La copia ora contiene le schede appena tolte: si può tornare indietro di nuovo
    await storage.set(`previousPages:${model.profile.id}`, current);
    return true;
  }

  // Aggiunge schede nuove al profilo (es. un modello aggiunto come cartella)
  async function addPages(pages) {
    pages.forEach((p) => { p.profileId = model.profile.id; p.updatedAt = now(); model.pages.set(p.id, p); });
    await storage.putRecords('pages', pages);
  }

  // Immagine nuova (foto o immagine da un file): appartiene al profilo in uso, gli altri profili non la vedono
  // nella ricerca (le immagini restano comunque in comune per le schede che le usano, per esempio dopo «Duplica»)
  async function addImage(fields) {
    const image = { id: newId('img'), addedAt: now(), profileId: model.profile ? model.profile.id : undefined, ...fields };
    model.images.set(image.id, image);
    await storage.putRecord('images', image);
    return image;
  }

  /*
   * Immagini che il profilo in uso può trovare con la ricerca «sul dispositivo». Le foto e le immagini personali
   * (fonte «photo» o «other») si vedono solo nel profilo che le ha aggiunte o se le usano le sue schede: per
   * privacy un profilo non vede le foto di un altro. Simboli delle raccolte (ARASAAC, pacchetti…) per tutti.
   */
  function searchableImages() {
    const own = model.profile ? model.profile.id : null;
    const used = new Set();
    model.pages.forEach((p) => (Array.isArray(p.cells) ? p.cells : []).forEach((c) => { if (c && c.imageId) used.add(c.imageId); }));
    return [...model.images.values()].filter((image) => {
      if (image.source !== 'photo' && image.source !== 'other') return true;
      return (image.profileId && image.profileId === own) || used.has(image.id);
    });
  }

  // Salva un'immagine con id stabile (es. img_ar_2462): se esiste già sul dispositivo la riusa
  async function saveImage(record) {
    if (model.images.has(record.id)) return model.images.get(record.id);
    const image = { addedAt: now(), ...record };
    model.images.set(image.id, image);
    await storage.putRecord('images', image);
    return image;
  }

  window.PicSpeak.data = {
    WORD_TYPES,
    DEFAULT_COLS,
    MAX_FIXED_ROWS,
    newId,
    load,
    isFixed,
    get profile() { return model.profile; },
    get homePageId() { return model.profile ? model.profile.homePageId : null; },
    page,
    orderedCells,
    findCell,
    imageUrl,
    image: (id) => model.images.get(id) || null,
    updateCell,
    addCell,
    addFolder,
    deleteCell,
    folderContents,
    moveCell,
    reorderCells,
    planMove,
    moveToSlot,
    setEmptySlot,
    isFull,
    minRowsFor,
    overflowPages,
    hasFixedRows,
    layoutOf,
    cleanLayout,
    sameLayout,
    setPageLayout,
    gridDefault,
    setGridDefault,
    customLayoutPages,
    useGridDefault,
    pagesUnder,
    pathTo,
    pageTree,
    canMoveCellTo,
    moveCellToPage,
    profilePages,
    folderSpeechSummary,
    setAllFoldersSilent,
    seedDefaultProfile,
    snapshotPages,
    previousPages,
    replacePages,
    restorePreviousPages,
    addPages,
    addImage,
    saveImage,
    allImages: () => [...model.images.values()],
    searchableImages,
  };
})();
