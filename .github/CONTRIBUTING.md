# Come contribuire a PicSpeak

*English summary: PicSpeak is a free AAC tool for children, built with plain HTML, CSS and JavaScript, with no
server and no build step. Open pull requests against the `sviluppo` branch, never `main`. Read the rules below
before you start: they protect children's data and keep the tool working offline on every device.*

Grazie per voler migliorare PicSpeak. È uno strumento di Comunicazione Aumentativa Alternativa usato da bambini con
disabilità e dalle loro famiglie: un errore può togliere a un bambino il suo modo di comunicare, o esporre i suoi dati.
Per questo ci sono alcune regole fisse. Leggile prima di scrivere codice.

## 1. Da dove partire
- Il ramo di lavoro è **`sviluppo`**. Il ramo `main` è il sito pubblicato: non si modifica mai direttamente.
- Fai un fork, crea il tuo ramo partendo da `sviluppo` (`git checkout -b mia-funzione origin/sviluppo`) e apri la
  pull request **verso `sviluppo`**.
- Per una funzione nuova o una modifica visibile, apri prima una *issue* e descrivi l'idea: chi la usa (bambino o
  adulto) e perché. Così si decide insieme prima che tu scriva il codice. Per correzioni di errori o di testi non serve.
- Per provare il tool basta un piccolo server locale nella cartella (per esempio `python3 -m http.server`) e
  `http://localhost:8000`. Non c'è niente da installare né da compilare.

## 2. Regole che non si cambiano
**Struttura**
- Solo HTML, CSS e JavaScript puro. Niente framework, librerie, `npm`, moduli da compilare o passaggi di build.
- Niente server, niente account, niente statistiche: i dati restano sul dispositivo.
- Deve funzionare su Safari (iPad, iPhone, Mac), Chrome, Firefox ed Edge. Se usi una funzione recente del browser,
  prevedi un'alternativa per Safari.
- Deve funzionare senza internet: ogni file nuovo che serve al tool va nell'elenco `APP_FILES` di `sw.js`, e se cambi
  un file di quell'elenco va aumentato `CACHE_VERSION` nello stesso file.

**Uso**
- La parte del bambino non deve contenere niente che modifichi i dati, né testo superfluo.
- Le modifiche si fanno solo nella modalità adulto, protetta.
- Pulsanti e tessere toccabili grandi almeno 64 px, buon contrasto, nessuna animazione invasiva.
- Ogni testo nuovo dell'interfaccia esiste in italiano e in inglese (`js/i18n.js`).

**Dati**
- Una nuova impostazione salvata va classificata come «del profilo» o «del dispositivo».
- Il formato del file di backup ha un numero di versione. Se lo cambi, il tool deve continuare ad aprire i backup dei
  formati precedenti (migrazione), e la modifica va discussa prima in una issue.
- Nessuna operazione deve cancellare o sovrascrivere dati senza conferma o senza una copia.

**Guida d'uso**
- Ogni funzione nuova o modifica visibile va descritta in `guida.html` (immagini in `guida/`) nella stessa pull request.
  La guida è per genitori, insegnanti e terapisti: solo istruzioni d'uso, mai nomi di file o di codice.
- Le immagini della guida si fanno solo con dati di prova, mai con foto o nomi di bambini veri.

**Licenze e nomi**
- Il codice è sotto licenza GNU AGPL-3.0: contribuendo accetti che il tuo codice sia distribuito con la stessa licenza.
- Ogni simbolo salvato conserva la sua fonte e la sua licenza. La pagina Crediti deve restare raggiungibile senza PIN.
  I pittogrammi ARASAAC sono CC BY-NC-SA 4.0: niente usi commerciali.
- «PECS» è un marchio registrato: non usarlo in nomi di funzioni, pulsanti, pagine o testi del tool.
- La versione mostrata agli utenti (`APP_VERSION` in `js/version.js`) la decide chi gestisce il progetto: non cambiarla.

## 3. Sicurezza e privacy
Le regole complete sono in [SECURITY.md](SECURITY.md). In breve:
- testi e dati nella pagina solo con `textContent` o `createElement`, mai `innerHTML` con dati variabili;
- niente `eval`, `new Function`, gestori `on…` scritti in stringa, link `javascript:`;
- non allargare la Content-Security-Policy di `index.html` e `guida.html` senza spiegarlo nella pull request;
- nessun dato del bambino verso l'esterno, nessun dato personale negli indirizzi;
- nessuna chiave, token o password nel repository.

## 4. Prima di aprire la pull request
1. Prova il tool almeno in un browser su computer e in uno su tablet o telefono (anche con gli strumenti per
   sviluppatori del browser), in modalità bambino e adulto.
   **Prima di tutto la voce**: PicSpeak serve a parlare. Su un telefono o tablet vero ascolta la parola di una
   tessera, la frase con l'altoparlante e «▶ Prova la voce» nelle impostazioni. Se una delle tre resta muta, la pull
   request non si può unire.
2. Nella descrizione della pull request scrivi cosa cambia, chi la usa (bambino o adulto), come provarla e su quali
   dispositivi e browser l'hai provata.
3. Messaggi dei commit in italiano, nella forma `tipo: descrizione` (`feat`, `fix`, `docs`, `refactor`, `style`).
4. Commenti nel codice in italiano, nomi di variabili e funzioni in inglese.

Chi gestisce il progetto esegue poi i test automatici e la revisione di sicurezza prima di unire la pull request a
`sviluppo`. Le modifiche arrivano sul sito pubblico solo con il passaggio successivo da `sviluppo` a `main`.

## 5. Versioni parallele (fork)
Puoi creare la tua versione di PicSpeak: la licenza AGPL-3.0 lo permette, a patto che il codice resti libero con la
stessa licenza, anche se la offri come sito. Usa un nome diverso da «PicSpeak», mantieni la pagina Crediti con le
licenze dei simboli e il rispetto delle regole sulla privacy dei bambini.
