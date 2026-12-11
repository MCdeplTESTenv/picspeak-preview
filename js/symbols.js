/*
 * Fonti dei simboli (Tappa 3): provider intercambiabili, tutti senza chiavi né account.
 *  - "device": simboli già salvati sul dispositivo (IndexedDB, archivio images) e set incluso;
 *  - "arasaac": ricerca online con l'API pubblica di ARASAAC (CC BY-NC-SA 4.0);
 *  - "mulberry", "openmoji": pacchetti pubblicati sul nostro sito, scaricati una sola volta
 *    nella Cache Storage ("picspeak-pack-<id>") solo se l'adulto li attiva; poi funzionano offline.
 *  - "twemoji": fonte online leggera. Dal nostro sito arriva solo un piccolo indice delle parole
 *    (symbols/sources/<id>.json, circa 8 KB compresso), salvato nella stessa Cache Storage solo se la fonte è
 *    attiva; le immagini si scaricano dalla CDN della fonte una alla volta, solo quella scelta, e poi restano
 *    salvate sul dispositivo come gli altri simboli. Verso la CDN (jsDelivr) vanno solo i codici delle emoji
 *    mostrate: non la parola, ma ne rivelano il significato, quindi solo con «Cerca» e la ricerca online consentita.
 *  - "openverse" e "wikimedia" (Wikimedia Commons), spente all'inizio: immagini con licenza
 *    libera cercate su internet. Il codice sta in js/web-images.js e si carica solo alla prima ricerca che le usa;
 *    ogni immagine ha il suo autore e la sua licenza, salvati nel record e mostrati nei Crediti.
 * Traduzione italiano → inglese (per i pacchetti con parole inglesi), in quest'ordine:
 *   dizionario locale (symbols/it-en.json) → ponte ARASAAC (stesso pittogramma in inglese) → MyMemory.
 * Rete: solo HTTPS verso i domini ammessi dalla CSP; verso l'esterno va solo la parola cercata.
 * Ogni simbolo scelto viene ridotto a 256 px su canvas e salvato con fonte, autore e licenza.
 */
(function () {
  'use strict';

  const { storage, data, i18n } = window.PicSpeak;

  const IMAGE_SIZE = 256;
  // Foto e immagini da internet: più grandi dei pittogrammi, perché una foto rimpicciolita sembra sfocata sulle tessere
  // dei tablet e dei telefoni con schermo ad alta densità (08/12/2026, scelta dello Sviluppatore: circa 35-50 KB l'una)
  const PHOTO_SIZE = 512;
  const PHOTO_SOURCES = ['photo', 'other', 'openverse', 'wikimedia'];
  const sizeFor = (source) => (PHOTO_SOURCES.includes(source) ? PHOTO_SIZE : IMAGE_SIZE);
  const MAX_DOWNLOAD_BYTES = 3 * 1024 * 1024; // un pittogramma non supera mai qualche centinaio di KB
  const MAX_TERM = 40;
  const ARASAAC_API = 'https://api.arasaac.org/api/pictograms';
  const ARASAAC_STATIC = 'https://static.arasaac.org/pictograms';
  const MYMEMORY_API = 'https://api.mymemory.translated.net/get';
  const PACK_CACHE_PREFIX = 'picspeak-anteprima-pack-';
  const PACK_IDS = ['mulberry', 'openmoji'];
  const ONLINE_IDS = ['twemoji'];
  // Immagini libere da internet (codice caricato solo quando serve: js/web-images.js)
  const WEB_IDS = ['openverse', 'wikimedia'];
  // Versioni fissate: le immagini non cambiano sotto i piedi se la fonte pubblica novità
  const TWEMOJI_BASE = 'https://cdn.jsdelivr.net/gh/jdecked/twemoji@17.0.3/assets';
  const MAX_SVG_BYTES = 256 * 1024; // un'emoji Twemoji pesa pochi KB
  const MAX_INDEX_BYTES = 512 * 1024; // l'indice Twemoji pesa circa 36 KB
  const SVG_TIMEOUT_MS = 10000;

  // Licenze e attribuzioni di ogni fonte (usate per i record e per la pagina Crediti)
  const SOURCE_INFO = {
    arasaac: {
      name: 'ARASAAC', author: 'Sergio Palao', owner: 'Gobierno de Aragón',
      license: 'CC BY-NC-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-nc-sa/4.0/', url: 'https://arasaac.org',
    },
    mulberry: {
      name: 'Mulberry', author: 'Steve Lee', owner: '',
      license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', url: 'https://mulberrysymbols.org',
    },
    openmoji: {
      name: 'OpenMoji', author: 'OpenMoji (HfG Schwäbisch Gmünd)', owner: '',
      license: 'CC BY-SA 4.0', licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/', url: 'https://openmoji.org',
    },
    twemoji: {
      name: 'Twemoji', author: 'Twitter, Inc. e collaboratori (jdecked/twemoji)', owner: '',
      license: 'CC BY 4.0', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', url: 'https://github.com/jdecked/twemoji',
    },
    // Autore e licenza cambiano da immagine a immagine: si salvano nel record di ognuna
    openverse: { name: 'Openverse', url: 'https://openverse.org' },
    wikimedia: { name: 'Wikimedia Commons', url: 'https://commons.wikimedia.org' },
  };
  const ID_PREFIX = {
    arasaac: 'img_ar_', mulberry: 'img_mb_', openmoji: 'img_om_', twemoji: 'img_tw_', openverse: 'img_ov_', wikimedia: 'img_wm_',
  };

  // ---------- Utilità ----------

  function normalize(text) {
    return String(text || '').toLowerCase().normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, MAX_TERM);
  }

  // Varianti semplici singolare/plurale italiane (mela/mele, gatto/gatti, cane/cani)
  function italianVariants(term) {
    const out = new Set([term]);
    const stem = term.slice(0, -1);
    const last = term.slice(-1);
    if (term.length > 3) {
      if (last === 'i') ['o', 'e', 'a'].forEach((v) => out.add(stem + v));
      if (last === 'e') ['a', 'i'].forEach((v) => out.add(stem + v));
      if (last === 'o' || last === 'a') { out.add(`${stem}i`); out.add(`${stem}e`); }
    }
    return [...out];
  }

  async function fetchJson(url, timeoutMs = 8000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors',
      });
      if (response.status === 404) return null; // ARASAAC: nessun risultato
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  // Scarica un'immagine controllando tipo e dimensione, poi la ridisegna a 256 px
  // (toglie metadati e qualsiasi contenuto attivo: si salva solo una bitmap PNG/WebP)
  async function downloadImage(url, maxSize = IMAGE_SIZE) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const declared = Number(response.headers.get('content-length') || 0);
      if (declared > MAX_DOWNLOAD_BYTES) throw new Error('too-big');
      const blob = await response.blob();
      await checkImage(blob);
      return resizeToBlob(blob, maxSize);
    } finally {
      clearTimeout(timer);
    }
  }

  // Controllo della firma reale del file (non del tipo dichiarato): solo PNG, JPEG o WebP
  const MAX_SIDE = 8192; // lato massimo dichiarato di un'immagine
  const MAX_PIXELS = 24 * 1024 * 1024; // circa 24 Mpx (le foto dei telefoni stanno sotto)

  async function checkImage(blob) {
    if (!blob || blob.size > MAX_DOWNLOAD_BYTES) throw new Error('too-big');
    const b = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    const jpeg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    const webp = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46
      && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
    if (!png && !jpeg && !webp) throw new Error('bad-type');
    // Misura dichiarata nell'intestazione, letta prima di decodificare: un file piccolo può dichiarare
    // dimensioni enormi e bloccare il dispositivo durante la decodifica
    const size = await headerSize(blob, png ? 'png' : jpeg ? 'jpeg' : 'webp');
    if (!size || size.width < 1 || size.height < 1 || size.width > MAX_SIDE || size.height > MAX_SIDE
      || size.width * size.height > MAX_PIXELS) {
      throw new Error('too-big');
    }
  }

  // Larghezza e altezza dall'intestazione di PNG, JPEG o WebP (null se non si trovano)
  async function headerSize(blob, type) {
    const b = new Uint8Array(await blob.slice(0, 65536).arrayBuffer());
    const u16be = (i) => (b[i] << 8) | b[i + 1];
    const u16le = (i) => b[i] | (b[i + 1] << 8);
    const u24le = (i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
    const u32be = (i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
    if (type === 'png') {
      // Il primo blocco deve essere IHDR
      if (b.length < 24 || String.fromCharCode(b[12], b[13], b[14], b[15]) !== 'IHDR') return null;
      return { width: u32be(16), height: u32be(20) };
    }
    if (type === 'webp') {
      if (b.length < 30) return null;
      const chunk = String.fromCharCode(b[12], b[13], b[14], b[15]);
      if (chunk === 'VP8X') return { width: u24le(24) + 1, height: u24le(27) + 1 };
      if (chunk === 'VP8L') {
        const bits = (b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24)) >>> 0;
        return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
      }
      if (chunk === 'VP8 ') return { width: u16le(26) & 0x3fff, height: u16le(28) & 0x3fff };
      return null;
    }
    // JPEG: si scorrono i segmenti fino al primo SOF (inizio dell'immagine)
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker === 0xff) { i += 1; continue; }
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
      const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
      if (isSof) return { width: u16be(i + 7), height: u16be(i + 5) };
      i += 2 + u16be(i + 2);
    }
    return null;
  }

  async function resizeToBlob(blob, maxSize = IMAGE_SIZE) {
    const bitmap = await createImageBitmap(blob);
    const scale = Math.min(1, maxSize / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (bitmap.close) bitmap.close();
    const toBlob = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    // WebP dove il browser lo sa scrivere (più leggero), altrimenti PNG (mantiene la trasparenza)
    let out = await toBlob('image/webp', 0.88);
    if (!out || out.type !== 'image/webp') out = await toBlob('image/png');
    return out;
  }

  // ---------- Fonti attive ----------

  const SOURCE_DEFAULTS = {
    arasaac: true, mulberry: false, openmoji: false, twemoji: false, openverse: false, wikimedia: false, photo: true, camera: true,
  };
  // openverse/wikimedia (aggiunte l'08/12/2026): spente finché l'adulto non le attiva
  // camera: pulsante «Scatta una foto» nella modifica della tessera (aggiunto il 26/11/2026: chi non l'aveva
  // salvato lo trova attivo, come prima, quando la fotocamera si apriva solo dal pulsante delle immagini)

  async function activeSources() {
    const saved = (await storage.get('symbolSources')) || {};
    const out = {};
    // Solo sì/no: un valore diverso (per esempio da un file) vale come la scelta iniziale
    Object.keys(SOURCE_DEFAULTS).forEach((id) => { out[id] = typeof saved[id] === 'boolean' ? saved[id] : SOURCE_DEFAULTS[id]; });
    return out;
  }

  // ---------- Dizionario it → en (offline) ----------

  let dictionaryPromise = null;
  function dictionary() {
    if (!dictionaryPromise) {
      dictionaryPromise = fetch('symbols/it-en.json')
        .then((r) => (r.ok ? r.json() : {}))
        .catch(() => ({}));
    }
    return dictionaryPromise;
  }

  async function translateLocal(term) {
    const dict = await dictionary();
    const out = [];
    italianVariants(term).forEach((variant) => {
      const list = Object.prototype.hasOwnProperty.call(dict, variant) ? dict[variant] : null;
      if (Array.isArray(list)) list.forEach((en) => { if (!out.includes(en.toLowerCase())) out.push(en.toLowerCase()); });
    });
    return out;
  }

  // ---------- Pacchetti (Mulberry, OpenMoji) ----------

  const packIndexes = new Map(); // id → indice in memoria
  const packUrl = (id, file) => `symbols/packs/${id}/${file}`;

  async function packStatus() {
    return (await storage.get('symbolPacks')) || {};
  }

  async function loadPackIndex(id) {
    if (packIndexes.has(id)) return packIndexes.get(id);
    if (!('caches' in window)) return null;
    const cache = await caches.open(PACK_CACHE_PREFIX + id);
    const response = await cache.match(packUrl(id, 'index.json'));
    if (!response) return null;
    const index = validPackIndex(await response.json(), id);
    if (!index) return null;
    packIndexes.set(id, index);
    return index;
  }

  // Indice di un pacchetto: formato atteso, nomi di file sicuri, parole chiave corte
  const SAFE_FILE = /^[A-Za-z0-9_-]{1,80}\.webp$/;
  function validPackIndex(index, id) {
    if (!index || index.format !== 'picspeak-pack' || index.id !== id || !Array.isArray(index.items)) return null;
    const words = (list) => (Array.isArray(list) ? list.map(normalize).filter(Boolean).slice(0, 8) : []);
    index.items = index.items
      .filter((item) => item && SAFE_FILE.test(item.f) && /^[A-Za-z0-9_,-]{1,80}$/.test(String(item.id)))
      .map((item) => ({ f: item.f, id: String(item.id), it: words(item.it), en: words(item.en) }));
    return index;
  }

  // Scarica tutto il pacchetto una sola volta (6 file alla volta), con avanzamento
  async function downloadPack(id, onProgress) {
    if (!PACK_IDS.includes(id)) throw new Error('unknown-pack');
    if (!('caches' in window)) throw new Error('no-cache');
    const indexResponse = await fetch(packUrl(id, 'index.json'), { cache: 'no-cache' });
    if (!indexResponse.ok) throw new Error(`HTTP ${indexResponse.status}`);
    const index = validPackIndex(await indexResponse.clone().json(), id);
    if (!index) throw new Error('bad-pack');
    const cache = await caches.open(PACK_CACHE_PREFIX + id);
    const files = index.items.map((item) => item.f);
    let done = 0;
    let next = 0;
    async function worker() {
      while (next < files.length) {
        const file = files[next];
        next += 1;
        const url = packUrl(id, file);
        // eslint-disable-next-line no-await-in-loop
        if (!(await cache.match(url))) {
          // eslint-disable-next-line no-await-in-loop
          const response = await fetch(url);
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          // eslint-disable-next-line no-await-in-loop
          await cache.put(url, response);
        }
        done += 1;
        if (onProgress) onProgress(done, files.length);
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker));
    // L'indice si salva per ultimo: se manca, il pacchetto non è completo
    await cache.put(packUrl(id, 'index.json'), indexResponse);
    packIndexes.set(id, index);
    const status = await packStatus();
    status[id] = { version: index.version, count: index.items.length, bytes: index.bytes, at: new Date().toISOString() };
    await storage.set('symbolPacks', status);
    return status[id];
  }

  // Toglie dal dispositivo tutti i pacchetti e gli indici scaricati (per «Cancella tutto»)
  async function clearDownloads() {
    PACK_IDS.forEach((id) => packIndexes.delete(id));
    ONLINE_IDS.forEach((id) => sourceIndexes.delete(id));
    if (!('caches' in window)) return;
    await Promise.all([...PACK_IDS, ...ONLINE_IDS].map((id) => caches.delete(PACK_CACHE_PREFIX + id)));
  }

  async function removePack(id) {
    packIndexes.delete(id);
    if ('caches' in window) await caches.delete(PACK_CACHE_PREFIX + id);
    const status = await packStatus();
    delete status[id];
    await storage.set('symbolPacks', status);
  }

  // ---------- Fonti online leggere (Twemoji) ----------

  const sourceIndexes = new Map(); // id → indice in memoria
  const sourceIndexUrl = (id) => `symbols/sources/${id}.json`;

  // Indice di una fonte online: formato atteso, id sicuri, parole chiave corte
  const TWEMOJI_CODE = /^[0-9a-f]{2,6}(-[0-9a-f]{2,6}){0,9}$/;
  function validSourceIndex(index, id) {
    if (!index || index.format !== 'picspeak-source' || index.id !== id || !Array.isArray(index.items)) return null;
    const words = (list) => (Array.isArray(list) ? list.map(normalize).filter(Boolean).slice(0, 8) : []);
    const items = [];
    index.items.slice(0, 5000).forEach((item) => {
      if (!item || typeof item.id !== 'string') return;
      if (id === 'twemoji' && TWEMOJI_CODE.test(item.id)) {
        items.push({ id: item.id, key: item.id, it: words(item.it), en: words(item.en) });
      }
    });
    return { id, items };
  }

  // Indice salvato (anche offline); se manca e "allowDownload", lo scarica dal nostro sito e lo salva
  async function loadSourceIndex(id, allowDownload) {
    if (!ONLINE_IDS.includes(id)) return null;
    if (sourceIndexes.has(id)) return sourceIndexes.get(id);
    const url = sourceIndexUrl(id);
    const cache = 'caches' in window ? await caches.open(PACK_CACHE_PREFIX + id) : null;
    const cached = cache ? await cache.match(url) : null;
    if (cached) {
      const index = validSourceIndex(await cached.json().catch(() => null), id);
      if (index) {
        sourceIndexes.set(id, index);
        return index;
      }
      await cache.delete(url); // copia rovinata: si riscarica
    }
    if (!allowDownload) return null;
    const fresh = await fetch(url, { cache: 'no-cache' });
    if (!fresh.ok) throw new Error(`HTTP ${fresh.status}`);
    const blob = await fresh.blob();
    if (blob.size > MAX_INDEX_BYTES) throw new Error('too-big');
    const index = validSourceIndex(JSON.parse(await blob.text()), id);
    if (!index) throw new Error('bad-index');
    // Se nel frattempo l'adulto ha spento la fonte non si salva nulla
    if (!(await activeSources())[id]) return null;
    if (cache) await cache.put(url, new Response(blob, { headers: { 'Content-Type': 'application/json' } }));
    sourceIndexes.set(id, index);
    return index;
  }

  // Spegnendo la fonte si toglie l'indice (i simboli già usati restano nelle tessere)
  async function removeSource(id) {
    if (!ONLINE_IDS.includes(id)) return;
    sourceIndexes.delete(id);
    if ('caches' in window) await caches.delete(PACK_CACHE_PREFIX + id);
  }

  function onlineResult(id, item, label, lang) {
    const base = {
      key: `${id}:${item.key}`, source: id, sourceId: item.key, imageId: ID_PREFIX[id] + item.key,
      label, keywords: { it: item.it, en: item.en, ...(lang === 'es' ? { es: [label] } : {}) },
    };
    // Miniatura leggera (PNG 72 px); per il simbolo salvato si usa il disegno vettoriale, ridisegnato a 256 px
    return { ...base, thumb: `${TWEMOJI_BASE}/72x72/${item.id}.png`, file: `${TWEMOJI_BASE}/svg/${item.id}.svg` };
  }

  async function searchOnlineSource(id, terms, enTerms) {
    const index = await loadSourceIndex(id, true);
    if (!index) return [];
    const lang = i18n.language;
    const exact = [];
    const partial = [];
    index.items.forEach((item) => {
      const own = lang === 'en' ? item.en : (item[lang] || []);
      const hit = own.some((k) => terms.includes(k)) || item.en.some((k) => enTerms.includes(k));
      const near = !hit && (matches(own, terms) || matches(item.en, enTerms));
      if (!hit && !near) return;
      // Etichetta: la parola cercata se il simbolo la contiene, altrimenti la prima parola del simbolo
      const label = own.find((k) => terms.includes(k)) || (item.en.some((k) => enTerms.includes(k)) ? terms[0] : '')
        || own[0] || item.en[0] || '';
      (hit ? exact : partial).push(onlineResult(id, item, label, lang));
    });
    return exact.concat(partial).slice(0, 30);
  }

  /*
   * SVG di una fonte fidata (Twemoji) → bitmap: il testo viene controllato (niente script, riferimenti esterni,
   * entità o foreignObject), caricato come <img> da un URL blob (il browser non esegue nulla) e ridisegnato
   * a 256 px con un piccolo margine, come gli altri simboli. L'SVG non viene mai salvato.
   */
  async function downloadSvgAsImage(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let text;
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      if (Number(response.headers.get('content-length') || 0) > MAX_SVG_BYTES) throw new Error('too-big');
      const blob = await response.blob();
      if (blob.size > MAX_SVG_BYTES) throw new Error('too-big');
      text = await blob.text();
    } finally {
      clearTimeout(timer);
    }
    text = text.trim();
    if (!/^<svg[\s>]/i.test(text) || /<script|<foreignobject|<style|@import|<!|<\?|<image|<use|\son[a-z]+\s*=|(?:xlink:)?href\s*=|url\(\s*['"]?(?!#)/i.test(text)) {
      throw new Error('bad-type');
    }
    // Misura esplicita: senza larghezza e altezza alcuni browser (Firefox) non disegnano l'SVG sul canvas
    const root = text.slice(0, text.indexOf('>') + 1);
    const sized = /\s(width|height)\s*=/i.test(root) ? text
      : text.replace(/^<svg\b/i, `<svg width="${IMAGE_SIZE}" height="${IMAGE_SIZE}"`);
    const objectUrl = URL.createObjectURL(new Blob([sized], { type: 'image/svg+xml' }));
    try {
      const img = await new Promise((resolve, reject) => {
        const image = new Image();
        const stop = setTimeout(() => { image.onload = null; image.onerror = null; reject(new Error('svg-timeout')); }, SVG_TIMEOUT_MS);
        image.onload = () => { clearTimeout(stop); resolve(image); };
        image.onerror = () => { clearTimeout(stop); reject(new Error('svg')); };
        image.src = objectUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = IMAGE_SIZE;
      canvas.height = IMAGE_SIZE;
      const margin = Math.round(IMAGE_SIZE * 0.06); // le emoji arrivano fino al bordo: un po' d'aria come gli altri simboli
      canvas.getContext('2d').drawImage(img, margin, margin, IMAGE_SIZE - 2 * margin, IMAGE_SIZE - 2 * margin);
      const toBlob = (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality));
      let out = await toBlob('image/webp', 0.88);
      if (!out || out.type !== 'image/webp') out = await toBlob('image/png');
      if (!out) throw new Error('svg');
      return out;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // ---------- Immagini libere da internet (Openverse, Wikimedia Commons) ----------

  // Carica js/web-images.js una sola volta, alla prima ricerca che lo usa (nessun peso all'avvio)
  let webModulePromise = null;
  function webModule() {
    if (window.PicSpeak.webImages) return Promise.resolve(window.PicSpeak.webImages);
    if (!webModulePromise) {
      webModulePromise = new Promise((resolve, reject) => {
        const script = document.createElement('script');
        script.src = 'js/web-images.js';
        script.onload = () => (window.PicSpeak.webImages ? resolve(window.PicSpeak.webImages) : reject(new Error('web-module')));
        script.onerror = () => { webModulePromise = null; script.remove(); reject(new Error('web-module')); };
        document.head.append(script);
      });
    }
    return webModulePromise;
  }

  // Pagina dell'immagine originale (per i crediti), ricostruita dall'id salvato
  function webPageUrl(source, sourceId) {
    const id = String(sourceId || '');
    if (source === 'openverse' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
      return `https://openverse.org/image/${id}`;
    }
    if (source === 'wikimedia' && /^\d{1,12}$/.test(id)) return `https://commons.wikimedia.org/?curid=${id}`;
    return '';
  }

  // ---------- Ricerca ----------

  function matches(keywords, terms) {
    return keywords.some((k) => terms.some((term) => k === term || k.startsWith(`${term} `)));
  }

  // Simboli già sul dispositivo (set incluso, ARASAAC salvati, pacchetti già usati, foto)
  function searchDevice(terms, enTerms) {
    const results = [];
    // Solo le immagini di questo profilo: le foto personali degli altri profili non compaiono
    data.searchableImages().forEach((image) => {
      const kw = image.keywords || {};
      const it = (kw.it || []).map(normalize);
      const en = (kw.en || []).map(normalize);
      const own = (kw[i18n.language] || []).map(normalize);
      if (matches(own, terms) || matches(it, terms) || matches(en, enTerms)) {
        results.push({
          key: image.id, source: 'device', origin: image.source, imageId: image.id,
          thumb: data.imageUrl(image.id), label: (kw[i18n.language] || kw.it || kw.en || [''])[0],
        });
      }
    });
    return results;
  }

  async function searchPack(id, terms, enTerms) {
    const index = await loadPackIndex(id);
    if (!index) return [];
    const lang = i18n.language;
    const exact = [];
    const partial = [];
    index.items.forEach((item) => {
      const own = lang === 'en' ? item.en : (item[lang] || []);
      const hit = own.some((k) => terms.includes(k)) || item.en.some((k) => enTerms.includes(k));
      const near = !hit && (matches(own, terms) || matches(item.en, enTerms));
      if (!hit && !near) return;
      // In spagnolo i pacchetti hanno solo parole inglesi: l'etichetta è la parola cercata
      const label = own[0] || (lang === 'es' ? terms[0] : item.en[0]) || '';
      const result = {
        key: `${id}:${item.id}`, source: id, sourceId: item.id, imageId: ID_PREFIX[id] + item.id,
        thumb: packUrl(id, item.f), file: packUrl(id, item.f),
        label, keywords: { it: item.it, en: item.en, ...(lang === 'es' ? { es: [label] } : {}) },
      };
      (hit ? exact : partial).push(result);
    });
    return exact.concat(partial).slice(0, 30);
  }

  async function searchArasaac(term, lang) {
    const list = await fetchJson(`${ARASAAC_API}/${lang}/search/${encodeURIComponent(term)}`);
    if (!Array.isArray(list)) return [];
    return list.slice(0, 30).map((item) => {
      const id = Number(item._id);
      if (!Number.isInteger(id) || id <= 0) return null;
      const words = (item.keywords || []).map((k) => normalize(k && k.keyword)).filter(Boolean);
      // Tipo di parola indicato da ARASAAC (1 nome proprio, 2 nome, 3 verbo, 4 descrizione, 5 sociale)
      const arasaacType = item.keywords && item.keywords[0] && item.keywords[0].type;
      const wordType = { 1: 'pronoun', 2: 'noun', 3: 'verb', 4: 'adjective', 5: 'social' }[arasaacType] || null;
      return {
        wordType,
        key: `arasaac:${id}`, source: 'arasaac', sourceId: String(id), imageId: ID_PREFIX.arasaac + id,
        thumb: `${ARASAAC_STATIC}/${id}/${id}_300.png`, file: `${ARASAAC_STATIC}/${id}/${id}_300.png`,
        label: words[0] || term, keywords: { [lang]: words.slice(0, 5) },
      };
    }).filter(Boolean);
  }

  // Ponte ARASAAC: lo stesso pittogramma ha anche le parole chiave inglesi
  async function arasaacEnglish(id) {
    const item = await fetchJson(`${ARASAAC_API}/en/${encodeURIComponent(id)}`);
    if (!item || !Array.isArray(item.keywords)) return [];
    return item.keywords.map((k) => normalize(k.keyword)).filter(Boolean).slice(0, 3);
  }

  async function myMemory(term, lang) {
    const json = await fetchJson(`${MYMEMORY_API}?q=${encodeURIComponent(term)}&langpair=${lang === 'es' ? 'es' : 'it'}|en`);
    const text = json && json.responseData && normalize(json.responseData.translatedText);
    return text && text !== term && text.length <= MAX_TERM ? [text] : [];
  }

  /*
   * Ricerca completa. "online" dice se si può usare internet (interruttore già controllato dall'interfaccia).
   * onUpdate(groups) viene chiamata più volte: prima i risultati sul dispositivo, poi quelli online.
   * groups = { device, arasaac, mulberry, openmoji, twemoji, openverse, wikimedia } con { state, items };
   * web = false: senza le immagini da internet (per «Più tessere insieme», che sceglie da sola la prima immagine).
   * stati: 'loading' | 'done' | 'error'.
   */
  async function search(rawTerm, { online, onUpdate, web = true }) {
    const term = normalize(rawTerm);
    const groups = {};
    const emit = () => onUpdate({ ...groups });
    if (!term) return groups;
    const sources = await activeSources();
    const lang = i18n.language;
    const terms = lang === 'it' ? italianVariants(term) : [term];
    // Parole inglesi per pacchetti e fonti online: dal dizionario locale (italiano), cercate dopo (spagnolo)
    let enTerms = lang === 'en' ? [term] : (lang === 'it' ? await translateLocal(term) : []);

    // 1. Sul dispositivo e nei pacchetti scaricati: immediato, anche offline
    const device = searchDevice(terms, enTerms);
    groups.device = { state: 'done', items: device };
    const packs = PACK_IDS.filter((id) => sources[id]);
    await Promise.all(packs.map(async (id) => {
      groups[id] = { state: 'done', items: await searchPack(id, terms, enTerms) };
    }));
    emit();

    // Fonti online leggere: le immagini arrivano da internet, quindi si cercano solo quando si può andare online
    const onlineSources = online ? ONLINE_IDS.filter((id) => sources[id]) : [];
    const searchOnlineSources = () => Promise.all(onlineSources.map(async (id) => {
      try {
        groups[id] = { state: 'done', items: await searchOnlineSource(id, terms, enTerms) };
      } catch (error) {
        groups[id] = { state: 'error', items: [] };
      }
    }));
    // Pacchetti e fonti online che cercano con le parole inglesi
    const englishUsers = packs.length + onlineSources.length;
    const refreshEnglish = async () => {
      await Promise.all(packs.map(async (id) => { groups[id] = { state: 'done', items: await searchPack(id, terms, enTerms) }; }));
      await searchOnlineSources();
      emit();
    };
    if (onlineSources.length) {
      onlineSources.forEach((id) => { groups[id] = { state: 'loading', items: [] }; });
      emit();
      await searchOnlineSources();
      emit();
    }

    // Immagini libere da internet: in parallelo alle altre ricerche online, in inglese se il dizionario conosce
    // la parola (le descrizioni sono quasi tutte in inglese), altrimenti con la parola scritta
    const webIds = online && web ? WEB_IDS.filter((id) => sources[id]) : [];
    let webDone = null;
    if (webIds.length) {
      const query = lang !== 'en' && enTerms.length ? enTerms[0] : term;
      webIds.forEach((id) => { groups[id] = { state: 'loading', items: [] }; });
      emit();
      webDone = Promise.all(webIds.map(async (id) => {
        try {
          const found = await (await webModule()).search(id, query, term, lang, 1);
          const items = found.items.filter((r) => !device.some((d) => d.imageId === r.imageId));
          // query e label servono per chiedere le pagine successive (searchWebPage) senza ritradurre la parola
          groups[id] = { state: 'done', items, hasMore: found.hasMore, page: 1, query, label: term };
        } catch (error) {
          groups[id] = { state: 'error', items: [] };
        }
        emit();
      }));
    }

    if (!online || !sources.arasaac) {
      if (online && lang !== 'en' && !enTerms.length && englishUsers) {
        // ARASAAC spento: la traduzione online serve solo ai pacchetti e alle altre fonti
        enTerms = await myMemory(term, lang).catch(() => []);
        if (enTerms.length) await refreshEnglish();
      }
      if (webDone) await webDone;
      return groups;
    }

    // 2. ARASAAC online
    groups.arasaac = { state: 'loading', items: [] };
    emit();
    try {
      const deviceIds = new Set(device.map((r) => r.imageId));
      const items = (await searchArasaac(term, lang)).filter((r) => !deviceIds.has(r.imageId));
      groups.arasaac = { state: 'done', items };
      emit();
      // 3. Traduzione per i pacchetti se il dizionario non la conosceva: ponte ARASAAC, poi MyMemory
      if (lang !== 'en' && !enTerms.length && englishUsers) {
        if (items.length) enTerms = await arasaacEnglish(items[0].sourceId).catch(() => []);
        if (!enTerms.length) enTerms = await myMemory(term, lang).catch(() => []);
        if (enTerms.length) await refreshEnglish();
      }
    } catch (error) {
      groups.arasaac = { state: 'error', items: [] };
      emit();
    }
    if (webDone) await webDone;
    return groups;
  }

  /*
   * Pagina successiva (o precedente non ancora vista) delle immagini da internet, solo quando l'adulto la chiede.
   * group = gruppo della pagina 1 restituito da search (contiene query e label); page da 2 a 10.
   * Restituisce { state, items, hasMore, page }: mai un errore, ma state 'error' se il servizio non risponde.
   */
  async function searchWebPage(id, group, page) {
    if (!WEB_IDS.includes(id) || !group || typeof group.query !== 'string') return { state: 'error', items: [], hasMore: false, page };
    try {
      const found = await (await webModule()).search(id, group.query, group.label, i18n.language, page);
      return { state: 'done', items: found.items, hasMore: found.hasMore, page };
    } catch (error) {
      return { state: 'error', items: [], hasMore: false, page };
    }
  }

  /*
   * Prepara il simbolo scelto: se è già sul dispositivo restituisce il suo id,
   * altrimenti lo scarica una volta, lo riduce e prepara il record con fonte e licenza.
   */
  async function acquire(result) {
    if (result.source === 'device' || data.image(result.imageId)) {
      return { imageId: result.imageId, record: null, previewBlob: null };
    }
    const info = SOURCE_INFO[result.source];
    if (!info) throw new Error('unknown-source');
    let blob;
    // Immagini da internet: solo la miniatura, controllata e ridisegnata a 512 px come le foto
    if (result.source === 'arasaac' || WEB_IDS.includes(result.source)) {
      blob = await downloadImage(result.file, sizeFor(result.source));
    } else if (result.source === 'twemoji') {
      blob = await downloadSvgAsImage(result.file);
    } else {
      // Pacchetto: già nella Cache Storage (o dal sito, se il service worker non c'è)
      const cache = await caches.open(PACK_CACHE_PREFIX + result.source);
      const response = (await cache.match(result.file)) || (await fetch(result.file));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const raw = await response.blob();
      await checkImage(raw);
      blob = await resizeToBlob(raw);
    }
    const record = {
      id: result.imageId,
      source: result.source,
      sourceId: result.sourceId,
      author: WEB_IDS.includes(result.source) ? (result.author || '') : info.author,
      owner: info.owner || '',
      license: WEB_IDS.includes(result.source) ? result.license : info.license,
      licenseUrl: WEB_IDS.includes(result.source) ? (result.licenseUrl || '') : info.licenseUrl,
      mime: blob.type,
      blob,
      keywords: result.keywords || {},
    };
    return { imageId: record.id, record, previewBlob: blob };
  }

  window.PicSpeak.symbols = {
    SOURCE_INFO,
    PACK_IDS,
    ONLINE_IDS,
    WEB_IDS,
    webPageUrl,
    activeSources,
    loadSourceIndex,
    removeSource,
    clearDownloads,
    search,
    searchWebPage,
    acquire,
    packStatus,
    downloadPack,
    removePack,
    resizeToBlob,
    sizeFor,
    PHOTO_SIZE,
    checkImage,
    headerSize,
    downloadImage,
  };
})();
