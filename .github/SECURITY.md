# Sicurezza di PicSpeak

*English summary: please report security problems privately, using GitHub's "Report a vulnerability" button in the
Security tab, not in a public issue.*

PicSpeak è usato da bambini. Proteggere i loro dati e il loro modo di comunicare viene prima di tutto.

## Come segnalare un problema
Non aprire una issue pubblica. Usa il pulsante **«Report a vulnerability»** nella scheda **Security** di questo
repository: la segnalazione resta riservata finché il problema non è corretto. Descrivi cosa succede, come
ripeterlo e su quale dispositivo e browser. Non inviare mai dati veri di un bambino.

## Cosa vogliamo impedire
- che il bambino, o un adulto non autorizzato, modifichi o cancelli i dati;
- che un sito esterno esegua codice dentro PicSpeak o lo inganni (per esempio mettendolo in una cornice);
- che un file importato (backup, modello, immagine) esegua codice o rovini i dati;
- che i dati del bambino escano dal dispositivo senza che l'adulto lo abbia scelto.

Fuori portata: chi ha in mano il dispositivo sbloccato e competenze tecniche può leggere o cancellare i dati del
browser. Il PIN protegge dagli accessi casuali, non da un attacco informatico mirato.

## Regole per chi scrive codice
1. Testo e dati nella pagina solo con `textContent`/`createElement`; `innerHTML` solo con testo costante del codice.
2. Niente `eval`, `new Function`, stringhe in `setTimeout`, gestori `on…` in stringa, link `javascript:`.
3. La Content-Security-Policy non si allarga senza motivarlo; mai `unsafe-inline`, `unsafe-eval` o `*`.
4. PIN e codici di recupero mai in chiaro, mai nella console, mai nel backup.
5. Dati del bambino: verso l'esterno vanno solo le parole cercate (e solo se la ricerca online è accesa) e le copie
   che l'adulto sceglie di mandare al proprio servizio di backup; mai dati personali negli indirizzi.
6. File importati: dimensione massima, controllo del tipo reale del file, niente SVG salvati così come sono, formato e
   versione controllati prima di salvare, nessun campo usato come HTML.
7. Rete: solo HTTPS, solo i siti già ammessi, sempre rispettando l'interruttore «Ricerca online».
8. Service worker: salva solo file dello stesso sito.
9. Link esterni con `rel="noopener noreferrer"`.
10. Nessuna libreria esterna senza discuterla prima; se ammessa, versione fissa e controllo di integrità.
11. Nessuna cancellazione o sovrascrittura di dati senza conferma o copia; ripristini e aggiornamenti del formato
    non devono lasciare l'archivio a metà.
12. La modalità bambino non modifica dati e non si esce senza la protezione scelta dall'adulto.
13. Nessuna chiave, token o password nel repository.
