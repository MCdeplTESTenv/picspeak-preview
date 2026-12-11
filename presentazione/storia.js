/*
 * PicSpeak – sezione animata della pagina di presentazione.
 * Mentre si scorre, la tabella resta ferma e la frase si compone un passo alla volta.
 * Senza questo file, senza IntersectionObserver o con «riduci movimento» resta la frase già composta.
 */
(function () {
  'use strict';
  var story = document.querySelector('.story');
  if (!story || !('IntersectionObserver' in window)) return;
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

  var mock = story.querySelector('.mock');
  var steps = story.querySelectorAll('.step');
  var current = 0;

  // Mostra lo stato del passo n: parole già entrate nella frase, tessera o altoparlante appena toccati
  function show(n) {
    if (n === current) return;
    current = n;
    mock.setAttribute('data-step', String(n));
    var i, el, list = mock.querySelectorAll('[data-from]');
    for (i = 0; i < list.length; i++) {
      el = list[i];
      el.classList.toggle('shown', n >= Number(el.getAttribute('data-from')));
    }
    list = mock.querySelectorAll('[data-at]');
    for (i = 0; i < list.length; i++) {
      el = list[i];
      el.classList.toggle('pressed', n === Number(el.getAttribute('data-at')));
    }
    for (i = 0; i < steps.length; i++) {
      steps[i].classList.toggle('active', Number(steps[i].getAttribute('data-step')) === n);
    }
  }

  story.classList.add('live');
  show(1);

  // Un passo diventa attivo quando il suo testo attraversa una linea poco sotto la metà dello schermo
  var observer = new IntersectionObserver(function (entries) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].isIntersecting) show(Number(entries[i].target.getAttribute('data-step')));
    }
  }, { rootMargin: '-60% 0px -35% 0px' });
  for (var i = 0; i < steps.length; i++) observer.observe(steps[i]);
})();
