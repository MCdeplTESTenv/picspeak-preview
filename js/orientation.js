/*
 * Verso della tabella (Impostazioni › Aspetto › Striscia frase e percorso): «Sempre verticale» o «Sempre orizzontale»
 * tengono ferma la schermata di comunicazione anche se il dispositivo gira. Le impostazioni e la modalità adulto
 * girano sempre normalmente.
 *  - Dove il browser lo permette (telefoni Android, con l'app installata o a schermo intero) si blocca la rotazione.
 *  - Altrimenti (iPhone, iPad, tablet Android recenti) il dispositivo gira e PicSpeak ruota il proprio contenuto
 *    di un quarto di giro nel senso opposto (attributo data-orient-fix su <html>, vedi css/style.css).
 * Con «Automatico» (valore predefinito) non si fa nulla: tutto resta come prima.
 * La scelta si salva con l'aspetto del profilo (data-orientation su <html>, impostato da adult.js).
 */
(function () {
  'use strict';

  const root = document.documentElement;
  const orientationApi = window.screen && window.screen.orientation;
  let locked = null; // verso bloccato con il blocco vero ('portrait' o 'landscape'), null se nessuno
  // Angolo del dispositivo l'ultima volta che era già nel verso scelto: serve a capire da che parte è stato girato
  let refAngle = null;

  // Solo i dispositivi che girano davvero (telefoni e tablet): su un computer non si ruota mai nulla
  function rotatingDevice() {
    return typeof window.orientation === 'number'
      || Boolean(window.matchMedia && window.matchMedia('(pointer: coarse)').matches && orientationApi);
  }

  // Angolo del dispositivo (0, 90, 180, 270) rispetto alla sua posizione naturale
  function deviceAngle() {
    const raw = typeof window.orientation === 'number' ? window.orientation
      : (orientationApi && typeof orientationApi.angle === 'number' ? orientationApi.angle : 0);
    return ((raw % 360) + 360) % 360;
  }

  // Verso dello schermo intero (non della finestra, che su iPad può essere divisa con un'altra app)
  function isPortrait() {
    if (orientationApi && typeof orientationApi.type === 'string') return orientationApi.type.indexOf('portrait') === 0;
    // Vecchi iPhone e iPad: lo schermo è verticale nella posizione naturale
    if (typeof window.orientation === 'number') return deviceAngle() % 180 === 0;
    return window.innerHeight >= window.innerWidth;
  }

  // Scelta in vigore adesso: solo in comunicazione (non in modalità adulto né con le impostazioni aperte)
  function wanted() {
    const value = root.dataset.orientation;
    if (value !== 'portrait' && value !== 'landscape') return null;
    if (document.body.classList.contains('mode-adult') || document.body.classList.contains('settings-open')) return null;
    return value;
  }

  // Blocco vero della rotazione: il browser può rifiutarlo (iPhone, iPad, tablet, pagina non a schermo intero)
  function lock(value) {
    if (locked === value || !orientationApi || typeof orientationApi.lock !== 'function') return;
    try {
      locked = value;
      const result = orientationApi.lock(value);
      // Rifiutato: si riprova al prossimo controllo (per esempio quando la pagina va a schermo intero)
      if (result && typeof result.catch === 'function') result.catch(() => { if (locked === value) locked = null; });
    } catch (error) {
      locked = null;
    }
  }

  function unlock() {
    if (!locked) return;
    locked = null;
    try { orientationApi.unlock(); } catch (error) { /* niente da sbloccare */ }
  }

  function update() {
    const value = wanted();
    let fix = '';
    if (value) {
      lock(value);
      if (rotatingDevice()) {
        const angle = deviceAngle();
        if ((value === 'portrait') === isPortrait()) {
          refAngle = angle;
        } else {
          // Girato di un quarto di giro in senso antiorario (90) → il contenuto gira in senso antiorario e viceversa.
          // Se l'app è stata aperta già girata non si sa da dove si è partiti: si sceglie un verso.
          const from = refAngle === null ? (angle % 180 === 0 ? 90 : 0) : refAngle;
          fix = (angle - from + 360) % 360 === 270 ? 'cw' : 'ccw';
        }
      }
    } else {
      unlock();
    }
    if ((root.dataset.orientFix || '') === fix) return;
    if (fix) root.dataset.orientFix = fix;
    else delete root.dataset.orientFix;
    const app = window.PicSpeak && window.PicSpeak.app;
    if (app && typeof app.layoutGrid === 'function') app.layoutGrid();
  }

  // Si ricontrolla quando il dispositivo gira, quando si entra o si esce dalle impostazioni e quando cambia la scelta
  let pending = 0;
  function schedule() {
    if (pending) return;
    pending = window.requestAnimationFrame(() => { pending = 0; update(); });
  }
  window.addEventListener('resize', schedule);
  window.addEventListener('orientationchange', schedule);
  if (orientationApi && typeof orientationApi.addEventListener === 'function') {
    orientationApi.addEventListener('change', schedule);
  }
  document.addEventListener('fullscreenchange', schedule);
  if (window.MutationObserver) {
    new MutationObserver(schedule).observe(root, { attributes: true, attributeFilter: ['data-orientation'] });
    new MutationObserver(schedule).observe(document.body, { attributes: true, attributeFilter: ['class'] });
  }
  schedule();

  // Un gesto del dito sullo schermo (es. «spingi via» sulla frase) va letto nel verso della tabella
  function toBoard(dx, dy) {
    if (root.dataset.orientFix === 'cw') return { dx: dy, dy: -dx };
    if (root.dataset.orientFix === 'ccw') return { dx: -dy, dy: dx };
    return { dx, dy };
  }

  window.PicSpeak = window.PicSpeak || {};
  window.PicSpeak.orientation = { update, toBoard };
})();
