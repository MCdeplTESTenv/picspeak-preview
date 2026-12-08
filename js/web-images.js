/*
 * Immagini libere da internet: Openverse e Wikimedia Commons (spente all'inizio, le attiva l'adulto).
 * Questo file NON si carica all'avvio: lo richiama js/symbols.js solo la prima volta che l'adulto preme «Cerca»
 * con una di queste fonti attiva e la ricerca online consentita.
 *
 * Sicurezza e privacy:
 *  - verso i due servizi va solo la parola cercata (niente cookie, niente referrer, nessun dato del profilo);
 *  - gli indirizzi delle immagini non si prendono dalla risposta: si ricostruiscono dall'id (Openverse) o si
 *    accettano solo se sono su upload.wikimedia.org (Commons), come previsto dalla CSP;
 *  - si scaricano solo miniature bitmap; js/symbols.js controlla la firma del file (PNG, JPEG o WebP), le
 *    dimensioni dichiarate e la ridisegna (al massimo 512 px): si salva solo la bitmap ridisegnata, mai il file originale;
 *  - Openverse ha il filtro dei contenuti per adulti (mature=false); Commons non ne ha uno, quindi su entrambe
 *    si scartano anche i risultati con parole sensibili in titolo, descrizione, etichette o categorie, e non si
 *    cerca proprio se la parola cercata è una di queste. È una protezione in più, non una garanzia: l'adulto
 *    guarda sempre l'immagine prima di sceglierla.
 */
(function () {
  'use strict';

  const OPENVERSE_API = 'https://api.openverse.org/v1/images/';
  const COMMONS_API = 'https://commons.wikimedia.org/w/api.php';
  const COMMONS_UPLOAD = 'https://upload.wikimedia.org/wikipedia/commons/';
  const MAX_RESULTS = 20;
  // Pagine di risultati: si scarica la successiva solo quando l'adulto la chiede, al massimo 10 (200 immagini per fonte)
  const MAX_PAGES = 10;
  const MAX_JSON_BYTES = 1024 * 1024;
  const TIMEOUT_MS = 10000;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  const LICENSE_HOSTS = /^((www\.)?creativecommons\.org|([a-z0-9-]+\.)*wikimedia\.org|([a-z0-9-]+\.)*wikipedia\.org|(www\.)?gnu\.org)$/;
  const SAFE_URL = /^https:\/\/[A-Za-z0-9.-]+\/[\w\-./#?=&%~]*$/;

  // Licenze accettate da Openverse (niente «non opere derivate»: l'immagine viene ridimensionata)
  const OPENVERSE_LICENSES = {
    by: 'CC BY', 'by-sa': 'CC BY-SA', 'by-nc': 'CC BY-NC', 'by-nc-sa': 'CC BY-NC-SA', cc0: 'CC0', pdm: 'Public Domain Mark',
  };
  const OPENVERSE_FILETYPES = ['jpg', 'jpeg', 'png', 'webp'];
  // Commons: solo file con miniatura bitmap da 640 px, poi ridotta a 512 (gli SVG arrivano come PNG già disegnato dal server di Wikimedia)
  const COMMONS_MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/svg+xml'];
  const COMMONS_LICENSE = /^(cc0|cc[- ]by(-sa)?([- ]\d(\.\d)?)?|public domain|pd\b)/i;

  /*
   * Parole sensibili (italiano e inglese, inizio di parola, senza accenti). Elenco volutamente largo:
   * qualche immagine innocua in meno è meglio di un'immagine non adatta a un bambino.
   */
  const SENSITIVE = new RegExp(`\\b(${[
    'nud', 'naked', 'topless', 'sex', 'sess[uo]', 'porn', 'erot', 'genital', 'penis', 'pene\\b', 'vagin', 'vulva',
    'breast', 'nipple', 'capezzol', 'lingerie', 'underwear', 'intimo\\b', 'bdsm', 'fetish', 'feticis', 'bondage',
    'masturb', 'orgasm', 'intercourse', 'coit', 'prostitu', 'strip', 'playboy', 'hentai', 'xxx', 'nsfw',
    'gore', 'corpse', 'cadaver', 'dead bod', 'autops', 'execution', 'esecuzion', 'tortur', 'suicid', 'behead',
    'decapit', 'massacr', 'genocid', 'lynch', 'linciagg', 'blood', 'sangu', 'mutilat', 'wound', 'ferit',
    'nazi', 'swastika', 'svastic', 'drugs?\\b', 'drog(a|he)\\b', 'cocain', 'heroin', 'marijuan', 'cannabis',
    'weapon', 'gun\\b', 'guns\\b', 'rifle', 'fucil', 'pistol', 'arma\\b', 'armi\\b',
  ].join('|')})`, 'i');

  function plain(text) {
    return String(text || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
  }

  function isSensitive(...texts) {
    return texts.some((text) => SENSITIVE.test(plain(text)));
  }

  // Testo pulito per i crediti: niente caratteri di controllo né di direzione, lunghezza massima
  function cleanText(value, max = 160) {
    if (typeof value !== 'string') return '';
    return value.replace(/[\p{Cc}\p{Cf}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  // Commons manda autore e descrizione in HTML: se ne tiene solo il testo (DOMParser non esegue nulla)
  function htmlToText(html, max) {
    if (typeof html !== 'string' || !html) return '';
    const doc = new DOMParser().parseFromString(html.slice(0, 20000), 'text/html');
    return cleanText(doc.body ? doc.body.textContent : '', max);
  }

  function safeLicenseUrl(url) {
    if (typeof url !== 'string') return '';
    const https = url.replace(/^(https?:)?\/\//, 'https://');
    if (https.length > 200 || !SAFE_URL.test(https)) return '';
    // Il link finisce nei Crediti, aperti anche senza PIN: solo i siti delle licenze, mai un sito qualsiasi
    const host = https.slice(8).split('/')[0].toLowerCase();
    return LICENSE_HOSTS.test(host) ? https : '';
  }

  // Legge la risposta a blocchi e si ferma appena supera il limite: una risposta enorme non riempie la memoria
  async function readLimited(response) {
    const declared = Number(response.headers.get('content-length'));
    if (declared > MAX_JSON_BYTES) throw new Error('too-big');
    // Ripiego per i browser senza lettura a blocchi: qui il limite conta i caratteri, non i byte (quasi uguale)
    if (!response.body || typeof response.body.getReader !== 'function' || typeof TextDecoder !== 'function') {
      const text = await response.text();
      if (text.length > MAX_JSON_BYTES) throw new Error('too-big');
      return text;
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let size = 0;
    let text = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_JSON_BYTES) {
        reader.cancel().catch(() => {});
        throw new Error('too-big');
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  }

  async function fetchJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const response = await fetch(url, {
        signal: controller.signal, credentials: 'omit', referrerPolicy: 'no-referrer', mode: 'cors',
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return JSON.parse(await readLimited(response));
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- Openverse ----------

  function openverseUrl(query, page = 1) {
    const params = new URLSearchParams({
      q: query, page_size: String(MAX_RESULTS), page: String(page), mature: 'false',
      license: Object.keys(OPENVERSE_LICENSES).join(','),
    });
    return `${OPENVERSE_API}?${params}`;
  }

  function parseOpenverse(json, label, lang) {
    const list = json && Array.isArray(json.results) ? json.results : [];
    const out = [];
    list.slice(0, MAX_RESULTS * 2).forEach((item) => {
      if (!item || typeof item.id !== 'string' || !UUID.test(item.id) || item.mature === true) return;
      const licenseName = Object.prototype.hasOwnProperty.call(OPENVERSE_LICENSES, item.license)
        ? OPENVERSE_LICENSES[item.license] : null;
      if (!licenseName) return;
      const filetype = typeof item.filetype === 'string' ? item.filetype.toLowerCase() : '';
      if (filetype && !OPENVERSE_FILETYPES.includes(filetype)) return;
      const tags = Array.isArray(item.tags) ? item.tags.map((tag) => (tag && typeof tag.name === 'string' ? tag.name : '')) : [];
      if (isSensitive(item.title, ...tags)) return;
      const version = typeof item.license_version === 'string' && /^\d(\.\d)?$/.test(item.license_version)
        ? ` ${item.license_version}` : '';
      // Indirizzo della miniatura ricostruito dall'id: mai un indirizzo preso dalla risposta
      const thumb = `${OPENVERSE_API}${item.id}/thumb/`;
      out.push({
        key: `openverse:${item.id}`, source: 'openverse', sourceId: item.id, imageId: `img_ov_${item.id}`,
        thumb, file: thumb, label,
        author: cleanText(item.creator), license: licenseName + version, licenseUrl: safeLicenseUrl(item.license_url),
        keywords: { [lang]: [label] },
      });
    });
    return out.slice(0, MAX_RESULTS);
  }

  // Ci sono altre pagine? Openverse dice quante sono in tutto (page_count)
  function openverseHasMore(json, page) {
    const count = json && Number.isInteger(json.page_count) ? json.page_count : 0;
    return page < Math.min(count, MAX_PAGES);
  }

  // ---------- Wikimedia Commons ----------

  // Pagine di 20 file: la pagina N parte dal file (N-1)×20 della ricerca
  function commonsUrl(query, page = 1) {
    const params = new URLSearchParams({
      action: 'query', format: 'json', formatversion: '2', origin: '*',
      generator: 'search', gsrsearch: query, gsrnamespace: '6', gsrlimit: String(MAX_RESULTS),
      gsroffset: String((page - 1) * MAX_RESULTS),
      prop: 'imageinfo', iiprop: 'url|mime|extmetadata', iiurlwidth: '640',
      iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Artist|Categories|ObjectName|ImageDescription|NonFree',
    });
    return `${COMMONS_API}?${params}`;
  }

  function parseCommons(json, label, lang) {
    const pages = json && json.query && Array.isArray(json.query.pages) ? json.query.pages : [];
    const meta = (info, key) => {
      const field = info.extmetadata && info.extmetadata[key];
      return field && typeof field.value === 'string' ? field.value : '';
    };
    return pages
      .filter((page) => page && Number.isInteger(page.pageid) && page.pageid > 0)
      .sort((a, b) => (a.index || 0) - (b.index || 0))
      .map((page) => {
        const info = Array.isArray(page.imageinfo) ? page.imageinfo[0] : null;
        if (!info || !COMMONS_MIMES.includes(info.mime)) return null;
        const thumb = typeof info.thumburl === 'string' ? info.thumburl : '';
        if (!thumb.startsWith(COMMONS_UPLOAD) || !SAFE_URL.test(thumb) || /\.gif$|\.tiff?$/i.test(thumb)) return null;
        if (meta(info, 'NonFree')) return null;
        const licenseName = htmlToText(meta(info, 'LicenseShortName'), 60);
        if (!COMMONS_LICENSE.test(licenseName)) return null;
        if (isSensitive(page.title, meta(info, 'Categories'), htmlToText(meta(info, 'ObjectName'), 300),
          htmlToText(meta(info, 'ImageDescription'), 1000))) return null;
        const id = String(page.pageid);
        return {
          key: `wikimedia:${id}`, source: 'wikimedia', sourceId: id, imageId: `img_wm_${id}`,
          thumb, file: thumb, label,
          author: htmlToText(meta(info, 'Artist')), license: licenseName, licenseUrl: safeLicenseUrl(meta(info, 'LicenseUrl')),
          keywords: { [lang]: [label] },
        };
      })
      .filter(Boolean)
      .slice(0, MAX_RESULTS);
  }

  // Ci sono altre pagine? Commons lo dice con «continue» (da dove ripartire)
  function commonsHasMore(json, page) {
    const next = json && json.continue && json.continue.gsroffset;
    return page < MAX_PAGES && Number.isInteger(next) && next >= page * MAX_RESULTS;
  }

  /*
   * Cerca su una delle due fonti. query = parola da mandare (in inglese se il dizionario la conosce),
   * label = parola scritta dall'adulto, usata come nome della tessera, page = pagina da 1 a 10.
   * Restituisce { items, hasMore }: hasMore dice se esiste una pagina successiva.
   */
  async function search(id, query, label, lang, page = 1) {
    const none = { items: [], hasMore: false };
    if (!Number.isInteger(page) || page < 1 || page > MAX_PAGES) return none;
    if (isSensitive(query, label)) return none;
    if (id === 'openverse') {
      const json = await fetchJson(openverseUrl(query, page));
      return { items: parseOpenverse(json, label, lang), hasMore: openverseHasMore(json, page) };
    }
    if (id === 'wikimedia') {
      const json = await fetchJson(commonsUrl(query, page));
      return { items: parseCommons(json, label, lang), hasMore: commonsHasMore(json, page) };
    }
    return none;
  }

  window.PicSpeak.webImages = { search, isSensitive, parseOpenverse, parseCommons, MAX_PAGES };
})();
