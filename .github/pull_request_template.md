<!-- Questa pull request deve andare verso il ramo `sviluppo`, non verso `main`. -->

## Cosa cambia
<!-- In poche righe: cosa fa, chi la usa (bambino o adulto) e perché. Collega la issue se c'è. -->

## Come provarla
<!-- I passaggi per vederla funzionare, e su quali dispositivi e browser l'hai provata. -->

## Lista di controllo
- [ ] La pull request va verso `sviluppo`.
- [ ] Solo HTML, CSS e JavaScript puro: nessuna libreria, nessun passaggio di build.
- [ ] **Voce provata a orecchio su un telefono o tablet vero**: parola della tessera, frase con l'altoparlante e «▶ Prova la voce» nelle impostazioni.
- [ ] Provata su computer e su tablet o telefono, in modalità bambino e adulto (indica sopra i browser).
- [ ] Nessun `innerHTML` con dati variabili, nessun `eval`, Content-Security-Policy non allargata.
- [ ] Nessun dato del bambino verso l'esterno; nessuna chiave o token nei file.
- [ ] File nuovi del tool aggiunti in `APP_FILES` di `sw.js`, e `CACHE_VERSION` aumentata se i file offline sono cambiati.
- [ ] Nuove impostazioni classificate come «del profilo» o «del dispositivo».
- [ ] Formato del backup non cambiato, oppure cambiato con la migrazione dai formati precedenti.
- [ ] `guida.html` aggiornata per le modifiche visibili (solo istruzioni d'uso, immagini con dati di prova).
- [ ] Testi nuovi in italiano e in inglese.
- [ ] Tessere e pulsanti toccabili di almeno 64 px.
- [ ] Simboli nuovi con fonte e licenza; Crediti aggiornati se serve; niente «PECS».
- [ ] `APP_VERSION` non cambiata.
