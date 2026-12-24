# <img src="brand/icona-app.svg" width="44" height="44" align="top" alt=""> Fatture in Casa

Fatturazione elettronica gratuita e cloud-less per liberi professionisti, sanitari e piccole imprese.
È un software Open Source per macOS, Windows e Linux che si installa sul tuo computer e tiene lì le tue 
fatture, invece che sul server di qualcun altro, ma con la possibilità di creare backup su disco o cloud.

## Perché in locale e non in cloud

Quasi tutti i programmi di fatturazione elettronica oggi sono servizi in cloud: apri un sito, accedi e le tue
fatture stanno sui server del fornitore. È comodo, ma ha un costo che non si vede subito. Fatture in Casa fa la
scelta opposta.

**I dati restano tuoi.** In un servizio in cloud l'archivio delle fatture, l'elenco dei clienti e, per i
sanitari, i dati dei pazienti stanno su computer che non controlli. Qui stanno sul tuo, in un archivio cifrato:
nessuno li legge, li analizza o li trattiene. Se il fornitore di un servizio in cloud chiude, cambia condizioni o
ti sospende l'account, rischi di non poter più aprire le tue fatture. Un programma installato continua ad
aprirle.

**Nessun canone per inviare le fatture.** Molti servizi in cloud si pagano a mese o ad anno, e spesso il prezzo
cresce con il numero di fatture o con le funzioni. Fatture in Casa invia le fatture al Sistema di Interscambio
(SdI) dalla tua PEC, oppure ti prepara il file da caricare sul portale dell'Agenzia delle Entrate. Tutto gratuito,
non c'è un intermediario in mezzo da pagare a ogni invio.

**Funziona anche offline, senza internet.** Scrivi fatture, consulti l'archivio, guardi chi deve ancora pagare e prepari
i dati per il commercialista anche in treno o con la connessione che non va. La rete serve solo per gli invii
(SdI, Sistema Tessera Sanitaria, email), per i pagamenti con SumUp e per le ricerche facoltative, come il controllo
di una partita IVA.

**Veloce e sempre uguale.** Niente pagine che caricano, niente sessioni scadute a metà fattura, niente
interfaccia che cambia da un giorno all'altro perché il fornitore ha deciso un aggiornamento.

**Il rovescio della medaglia, e come lo risolviamo.** Con un servizio in cloud del backup si occupa qualcun
altro. Con un programma in locale, se il computer si rompe, servono le copie. Per questo Fatture in Casa fa da
solo un **backup cifrato ogni giorno** nella cartella che scegli: un disco esterno o anche una cartella
sincronizzata nel cloud, perché il file è cifrato e chi lo vede non può leggerlo. Per cambiare computer c'è un
archivio unico, protetto da una password, che porta tutto sul computer nuovo.

## Cosa fa

- **Fatture elettroniche corrette al primo invio.** Fatture, parcelle e note di credito in formato FatturaPA,
  controllate prima dell'emissione con lo stesso schema usato dallo SdI. Se qualcosa non va, l'app spiega in
  italiano semplice cosa correggere, prima che arrivi uno scarto. Avvisa anche quando manca la marca da bollo.
- **Preventivi e pro forma.** Li invii per email e li trasformi in fattura senza riscrivere i dati.
- **Invio e ricezione con lo SdI.** Dalla tua PEC, con gli esiti letti in automatico, o a mano dal portale
  Fatture e Corrispettivi. Ogni fattura mostra sempre dove si trova: bozza, emessa, inviata, consegnata,
  scartata, incassata. Le fatture alla Pubblica Amministrazione vanno firmate digitalmente e caricate sul portale.
- **Fatture dei fornitori.** Arrivano dalla PEC, oppure le importi da file XML, p7m o zip, anche scaricati dal
  cassetto fiscale.
- **Passaggio da un altro programma.** Importi le fatture già emesse, da file o da intere cartelle.
- **Cose da fare.** All'apertura vedi fatture scartate, da inviare o scadute, autofatture da emettere e nuovi arrivi.
- **Solo quello che ti serve.** Al primo avvio scegli il tipo di attività (professionista, sanitario o impresa) e
  il regime. L'app mostra cassa previdenziale e ritenuta d'acconto, Sistema Tessera Sanitaria, acquisti esteri e
  autofatture solo a chi li usa. Nel regime forfettario nasconde IVA e ritenuta dove non si applicano.
- **Sanitari.** Fatture sanitarie e invio delle spese al Sistema Tessera Sanitaria.
- **Acquisti dall'estero.** Autofatture e integrazioni per il reverse charge (da TD16 a TD19), fatture in valuta
  con il cambio della Banca d'Italia.
- **Meno dati da scrivere.** Ragione sociale e indirizzo dalla partita IVA (VIES), comuni con provincia e CAP,
  uffici della Pubblica Amministrazione con il codice univoco dall'Indice PA. Anagrafiche importabili da Excel o
  CSV. Prodotti e servizi salvati con descrizione e prezzo, da scegliere nelle righe della fattura.
- **Incassi e andamento.** Chi deve ancora pagare, scadenze, statistiche dell'anno.
- **Pagamenti con il POS.** Mandi l'importo al POS dalla fattura e l'incasso si registra da solo. Con SumUp Solo o
  con i POS bancari Nexi, Axerve e Banca Sella sulla rete locale.
- **PDF ed email.** PDF con il tuo logo, inviati ai clienti dal tuo indirizzo email.
- **Per il commercialista.** Un pacchetto con un clic: XML inviati e ricevuti, ricevute SdI, PDF e riepiloghi
  apribili con Excel.
- **Conservazione a norma.** I passi per aderire al servizio gratuito dell'Agenzia delle Entrate, che conserva le
  fatture elettroniche per dieci anni.
- **Registro attività.** L'elenco delle operazioni svolte nell'app.

Tutto è in italiano, con date e importi nel formato italiano.

## Installazione

Fatture in Casa è in sviluppo e i pacchetti di installazione non sono ancora pubblicati. Sono previsti:

- **macOS**, per Apple Silicon e Intel, come file `.dmg`;
- **Windows**, come programma di installazione;
- **Linux**, come pacchetti deb e rpm per x64 e arm64, con gli aggiornamenti dai repository APT e DNF.

## Cosa serve per usarla

- Per inviare allo SdI dall'app: una **casella PEC** (o, in alternativa, l'accesso al portale Fatture e
  Corrispettivi con SPID, CIE o CNS).
- Per le email ai clienti: i dati del tuo account di posta (Gmail, Outlook, Aruba o altro).
- Per i sanitari: le credenziali del Sistema Tessera Sanitaria.
- Per incassare con il POS (facoltativo): un account SumUp con lettore Solo, o un POS bancario compatibile.
- Su Linux, se il computer non ha un portachiavi (GNOME Keyring o KWallet), l'app chiede una password all'avvio
  per proteggere l'archivio.

## I tuoi dati

L'archivio è un database cifrato nella cartella dati del tuo utente, insieme ai file originali delle fatture
ricevute. La chiave è custodita dal portachiavi del sistema (Portachiavi di macOS, Windows, Secret Service su
Linux).

Se altri usano il tuo computer, puoi bloccare l'app con una password, chiesta all'avvio e dopo un periodo di
inattività. Sui Mac con il sensore puoi usare anche Touch ID. Se dimentichi la password, i dati si recuperano
solo da un backup con la chiave di recupero.

In Impostazioni › Backup scegli dove salvare le copie giornaliere e annoti la **chiave di recupero**: serve per
riaprire un backup su un altro computer, conservala in un posto sicuro. Da lì puoi anche ripristinare un backup
o preparare l'archivio per un nuovo computer.

## Contribuire

Servono Node 22 o successivo e pnpm (senza pnpm installato, anteponi `corepack` ai comandi):

```sh
pnpm install   # installa le dipendenze
pnpm dev       # avvia l'app in sviluppo

# prima di una pull request
pnpm lint && pnpm typecheck && pnpm test
```

Per contribuire occorre accettare l'[Accordo di licenza per i contributori](CLA.md): il modulo della pull request
chiede di spuntare la dichiarazione. L'accordo permette al progetto di distribuire i contributi anche con
licenze diverse dalla GPL-3.0.

## Licenza

Fatture in Casa è software libero, distribuito con licenza [GNU General Public License v3.0](LICENSE)
(GPL-3.0-only). Puoi usarlo, studiarlo, modificarlo e ridistribuirlo alle condizioni della licenza. Il programma
è fornito senza alcuna garanzia: vedi gli articoli 15 e 16 della licenza.
