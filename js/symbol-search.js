/*
 * Finestra "Cerca simbolo" (aperta dalla modifica tessera, solo con le impostazioni sbloccate).
 * Mostra subito i simboli sul dispositivo e nei pacchetti scaricati, poi quelli di ARASAAC se
 * l'interruttore "Ricerca online" lo consente. Se si apre con la parola già scritta nella tessera,
 * quel tocco vale come «Cerca» e si va subito anche online (Attiva: sì; Solo Wi-Fi: sì sul Wi-Fi, altrimenti
 * chiede conferma dove il browser non sa il tipo di rete; Disattivata: mai).
 * Sicurezza: testi solo con textContent; le miniature online arrivano solo da static.arasaac.org e, se l'adulto
 * le ha attivate, da Twemoji (cdn.jsdelivr.net), Openverse (api.openverse.org) e Wikimedia Commons
 * (upload.wikimedia.org), come previsto dalla CSP. Le immagini da internet mostrano l'autore sotto la miniatura.
 */
(function () {
  'use strict';

  const { i18n, symbols, network } = window.PicSpeak;
  const t = i18n.t;

  const GROUP_ORDER = ['device', 'arasaac', 'mulberry', 'openmoji', 'twemoji', 'openverse', 'wikimedia'];
  const DEBOUNCE_MS = 600;
  const MAX_WEB_PAGES = 10; // come in js/web-images.js

  const dialog = document.createElement('dialog');
  dialog.className = 'pin-dialog search-dialog';
  document.body.append(dialog);

  // Conferma "usa internet" data in questa sessione (solo per "Solo Wi-Fi" dove il tipo di rete è ignoto)
  let askConsent = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function groupTitle(id) {
    if (id === 'device') return t('searchGroupDevice');
    return symbols.SOURCE_INFO[id].name;
  }

  function groupLicense(id) {
    if (id === 'device') return t('searchGroupDeviceHelp');
    if (symbols.WEB_IDS.includes(id)) return t('searchGroupWebHelp');
    return symbols.SOURCE_INFO[id].license;
  }

  // Stato della rete per la ricerca: 'allowed' | 'ask' | 'off' | 'offline' | 'wifi'
  function networkState() {
    if (!navigator.onLine) return 'offline';
    if (network.onlineSearchMode() === 'off') return 'off';
    const status = network.onlineSearchStatus();
    if (status === 'blocked') return 'wifi';
    if (status === 'ask' && !askConsent) return 'ask';
    return 'allowed';
  }

  function open(initialTerm) {
    return new Promise((resolve) => {
      let seq = 0;
      let timer = null;
      let finished = false;

      const finish = (value) => {
        if (finished) return;
        finished = true;
        clearTimeout(timer);
        seq += 1;
        if (dialog.open) dialog.close();
        dialog.replaceChildren();
        resolve(value);
      };

      const form = el('form', 'dialog-form search-form');
      form.noValidate = true;
      form.setAttribute('role', 'search');
      const head = el('div', 'search-head');
      head.append(el('h2', null, t('searchTitle')));

      const bar = el('div', 'search-bar');
      const input = el('input', 'search-input');
      input.type = 'search';
      input.value = initialTerm || '';
      input.maxLength = 40;
      input.autocomplete = 'off';
      input.enterKeyHint = 'search';
      input.placeholder = t('searchPlaceholder');
      input.setAttribute('aria-label', t('searchPlaceholder'));
      const go = el('button', 'dlg-btn dlg-btn-primary search-go', t('searchGo'));
      go.type = 'submit';
      bar.append(input, go);
      head.append(bar);

      const notice = el('div', 'search-notice');
      notice.hidden = true;
      const results = el('div', 'search-results');
      results.setAttribute('aria-live', 'polite');
      const pickError = el('p', 'dialog-error search-error');
      pickError.setAttribute('role', 'alert');

      const actions = el('div', 'dialog-actions search-actions');
      const cancel = el('button', 'dlg-btn', t('cancel'));
      cancel.type = 'button';
      cancel.addEventListener('click', () => finish(null));
      actions.append(cancel);

      form.append(head, notice, results, pickError, actions);

      // Avviso sullo stato della rete (con eventuale pulsante di conferma)
      function renderNotice(state) {
        notice.replaceChildren();
        notice.hidden = state === 'allowed';
        if (state === 'allowed') return;
        notice.append(el('p', null, t(`searchNet_${state}`)));
        if (state === 'ask') {
          const allow = el('button', 'dlg-btn search-allow', t('searchAllowOnline'));
          allow.type = 'button';
          allow.addEventListener('click', () => { askConsent = true; runSearch(true); });
          notice.append(allow);
        }
      }

      async function pick(result, tile) {
        pickError.textContent = '';
        tile.classList.add('is-busy');
        tile.disabled = true;
        try {
          const acquired = await symbols.acquire(result);
          finish({ ...acquired, label: result.label, wordType: result.wordType || null });
        } catch (error) {
          tile.classList.remove('is-busy');
          tile.disabled = false;
          pickError.textContent = t('searchPickError');
        }
      }

      // explicit = ricerca chiesta con «Cerca» (o aprendo la finestra con la parola già scritta nella tessera, che
      // vale come «Cerca»): solo allora la parola va su internet. Mentre si scrive si cerca solo sul dispositivo
      // (protegge le parole a metà)
      // Pagine delle immagini da internet: la pagina 1 arriva con la ricerca, le altre solo con «Successive ›».
      // Le pagine già viste restano qui finché la finestra è aperta, per tornare indietro senza riscaricarle.
      // Una nuova ricerca riparte dalla pagina 1.
      let last = { groups: {}, term: '', explicit: false };
      let paging = { page: 1, pages: new Map(), busy: false, token: 0 };

      function renderGroups(groups, term, explicit) {
        last = { groups, term, explicit };
        draw();
      }

      // Gruppi della pagina mostrata: quelli della ricerca, con le immagini da internet della pagina scelta
      function shownGroups() {
        if (paging.page === 1) return last.groups;
        return { ...last.groups, ...(paging.pages.get(paging.page) || {}) };
      }

      function webIdsIn(groups) {
        return symbols.WEB_IDS.filter((id) => groups[id]);
      }

      async function goToPage(page) {
        if (paging.busy || page < 1 || page === paging.page) return;
        const cached = paging.pages.get(page);
        // Una pagina in cui un servizio non aveva risposto non si conserva: tornandoci si riprova
        const failed = cached && Object.values(cached).some((group) => group.state === 'error');
        if (page === 1 || (cached && !failed)) {
          paging.page = page;
          draw();
          scrollToWeb();
          return;
        }
        // Pagina nuova: va su internet, quindi si ricontrollano «Ricerca online» e «Solo Wi-Fi» (la rete può essere
        // cambiata a finestra aperta); se ora non si può, resta la pagina attuale e compare l'avviso
        const state = networkState();
        if (state !== 'allowed') { renderNotice(state); return; }
        // Pagina nuova: si chiede solo alle fonti che hanno ancora immagini (le altre dicono che sono finite)
        // Si guarda la pagina prima di quella chiesta (non quella mostrata: tornando su una pagina da riprovare
        // potrebbero essere diverse)
        const before = page === 2 ? last.groups : { ...last.groups, ...(paging.pages.get(page - 1) || {}) };
        const ids = webIdsIn(before);
        const token = ++paging.token;
        const loading = {};
        ids.forEach((id) => {
          loading[id] = before[id].hasMore ? { state: 'loading', items: [] } : { state: 'ended', items: [], hasMore: false };
        });
        paging.busy = true;
        paging.pages.set(page, loading);
        paging.page = page;
        draw();
        scrollToWeb();
        const deviceIds = new Set(((last.groups.device || {}).items || []).map((r) => r.imageId));
        const next = { ...loading };
        await Promise.all(ids.filter((id) => loading[id].state === 'loading').map(async (id) => {
          const found = await symbols.searchWebPage(id, last.groups[id], page);
          next[id] = { ...found, items: found.items.filter((r) => !deviceIds.has(r.imageId)) };
          // Pagina senza immagini adatte (tutte scartate dai filtri) o fonte finita: lo si dice, il gruppo non sparisce
          if (found.state === 'done' && !next[id].items.length) next[id].state = found.hasMore ? 'filtered' : 'ended';
        }));
        if (token !== paging.token) return; // nel frattempo è partita una nuova ricerca
        paging.busy = false;
        paging.pages.set(page, next);
        draw();
        scrollToWeb();
      }

      // Riporta la vista all'inizio delle immagini da internet (altrimenti si resta in fondo, davanti ai pulsanti)
      function scrollToWeb() {
        const first = results.querySelector('.search-group-web');
        if (!first) return;
        results.scrollTop += first.getBoundingClientRect().top - results.getBoundingClientRect().top;
      }

      // Pulsanti delle pagine, sotto l'ultima fonte da internet: si disattivano e non si nascondono mai
      function renderPager(groups) {
        if (!last.explicit) return null;
        const ids = webIdsIn(groups);
        if (!ids.length) return null;
        const loading = ids.some((id) => groups[id].state === 'loading');
        if (paging.page === 1 && loading) return null;
        const error = ids.some((id) => groups[id].state === 'error');
        const hasMore = paging.page < MAX_WEB_PAGES && ids.some((id) => groups[id].hasMore);
        const pager = el('nav', 'search-pager');
        pager.setAttribute('aria-label', t('searchPagerLabel'));
        const prev = el('button', 'dlg-btn search-pager-btn', t('searchPagePrev'));
        prev.type = 'button';
        prev.disabled = paging.busy || paging.page === 1;
        prev.addEventListener('click', () => goToPage(paging.page - 1));
        const label = el('span', 'search-pager-page', t('searchPageN').replace('{n}', () => String(paging.page)));
        label.setAttribute('aria-live', 'polite');
        const next = el('button', 'dlg-btn search-pager-btn', t('searchPageNext'));
        next.type = 'button';
        next.disabled = paging.busy || !hasMore;
        next.addEventListener('click', () => goToPage(paging.page + 1));
        pager.append(prev, label, next);
        const box = el('div', 'search-pager-box');
        box.append(pager);
        // Fine chiara: non ci sono altre pagine (se un servizio non ha risposto lo dice già il suo gruppo)
        if (!paging.busy && !hasMore && !error) box.append(el('p', 'search-pager-end', t('searchWebNoMore')));
        else if (paging.page === 1 && hasMore) box.append(el('p', 'search-pager-end', t('searchWebFirstPage')));
        return box;
      }

      function draw() {
        let groups = shownGroups();
        const { term, explicit } = last;
        results.replaceChildren();
        if (!explicit && networkState() === 'allowed') {
          onlineOn.forEach((id) => { if (!groups[id]) groups = { ...groups, [id]: { state: 'idle', items: [] } }; });
        }
        let total = 0;
        let loading = false;
        GROUP_ORDER.forEach((id) => {
          const group = groups[id];
          if (!group) return;
          if (group.state === 'loading' || group.state === 'idle') loading = true;
          if (!group.items.length && !['loading', 'error', 'idle', 'ended', 'filtered'].includes(group.state)) return;
          const section = el('section', symbols.WEB_IDS.includes(id) ? 'search-group search-group-web' : 'search-group');
          const title = el('h3', 'search-group-title');
          title.append(el('span', 'search-group-name', groupTitle(id)), el('span', 'search-group-license', groupLicense(id)));
          section.append(title);
          if (group.state === 'idle') {
            section.append(el('p', 'search-status', t('searchPressToGoOnline')));
          } else if (group.state === 'loading') {
            section.append(el('p', 'search-status', t('searchLoading')));
          } else if (group.state === 'error') {
            // Ogni fonte dice il proprio nome: non sempre è ARASAAC a non rispondere
            section.append(el('p', 'search-status', id === 'arasaac' ? t('searchOnlineError')
              : t('searchSourceError').replace('{name}', () => groupTitle(id))));
          } else if (group.state === 'ended' || group.state === 'filtered') {
            section.append(el('p', 'search-status', t(group.state === 'ended' ? 'searchWebEndedSource' : 'searchWebPageEmpty')));
          } else {
            const grid = el('div', 'search-grid');
            group.items.forEach((result) => {
              total += 1;
              const tile = el('button', 'search-tile');
              tile.type = 'button';
              tile.setAttribute('aria-label', `${result.label} – ${groupTitle(result.source === 'device' ? 'device' : result.source)}`);
              const frame = el('span', 'search-tile-image');
              if (result.thumb) {
                const img = el('img');
                img.src = result.thumb;
                img.alt = '';
                img.loading = 'lazy';
                img.decoding = 'async';
                img.addEventListener('error', () => { frame.classList.add('is-missing'); img.remove(); }, { once: true });
                frame.append(img);
              }
              tile.append(frame, el('span', 'search-tile-label', result.label));
              // Immagini da internet: l'autore sotto la miniatura, per sapere subito da dove arriva
              if (symbols.WEB_IDS.includes(result.source)) {
                tile.append(el('span', 'search-tile-credit', result.author || t('searchUnknownAuthor')));
              }
              tile.addEventListener('click', () => pick(result, tile));
              grid.append(tile);
            });
            section.append(grid);
          }
          results.append(section);
        });
        const pager = renderPager(groups);
        if (pager) {
          const web = results.querySelectorAll('.search-group-web');
          if (web.length) web[web.length - 1].after(pager);
        }
        if (!total && !loading && term) {
          const empty = el('div', 'search-empty');
          empty.append(el('p', 'search-empty-title', t('searchNothing')), el('p', null, t('searchNothingHelp')));
          results.append(empty);
        }
      }

      async function runSearch(explicit) {
        clearTimeout(timer);
        const term = input.value.trim();
        const mySeq = ++seq;
        paging = { page: 1, pages: new Map(), busy: false, token: paging.token + 1 };
        pickError.textContent = '';
        const state = networkState();
        renderNotice(state);
        if (!term) {
          results.replaceChildren(el('p', 'search-hint', t('searchHint')));
          return;
        }
        await symbols.search(term, {
          online: explicit === true && state === 'allowed',
          onUpdate: (groups) => { if (mySeq === seq) renderGroups(groups, term, explicit === true); },
        });
      }

      input.addEventListener('input', () => {
        clearTimeout(timer);
        timer = setTimeout(() => runSearch(false), DEBOUNCE_MS);
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        input.blur(); // chiude la tastiera sul telefono per mostrare i risultati
        runSearch(true);
      });
      dialog.oncancel = (event) => { event.preventDefault(); finish(null); };

      // Fonti attive che cercano su internet (mostrano «premi Cerca» finché non si conferma la parola)
      let onlineOn = [];
      dialog.replaceChildren(form);
      dialog.showModal();
      symbols.activeSources().then((sources) => {
        onlineOn = ['arasaac', ...symbols.ONLINE_IDS, ...symbols.WEB_IDS].filter((id) => sources[id]);
        // Aperta da «Cerca simbolo» con la parola già scritta: quel tocco vale come «Cerca»,
        // quindi si cerca subito anche su internet (se le impostazioni lo consentono)
        runSearch(Boolean(input.value.trim()));
      });
      if (!input.value) input.focus();
    });
  }

  // Usate anche dalla finestra «Più tessere insieme»
  window.PicSpeak.symbolSearch = {
    open,
    networkState,
    allowOnlineOnce() { askConsent = true; },
    groupTitle,
    groupLicense,
    GROUP_ORDER,
  };
})();
