# File per i test dell'import delle anagrafiche (SPECS §16)

Tutti i dati sono inventati (codici fiscali e partite IVA con la cifra di controllo giusta).

- `excel-italiano.csv`: come lo salva Excel in italiano (Windows-1252, ";", a capo CRLF): zeri iniziali persi,
  "Roma (RM)", provincia per esteso, prefisso "DE" nella partita IVA, codice convenzionale, due email in una cella,
  un privato con nome e cognome in una colonna, una partita IVA sbagliata, un doppione, un nome troppo lungo.
- `virgole-utf8.csv`: UTF-8 con BOM, separatore ",", virgolette con virgole e ";" dentro.
- `excel.xlsx`: costruito a mano con la struttura che scrive Excel (stringhe condivise, testo formattato, cella
  inline, numeri senza zeri iniziali e in notazione scientifica, riga vuota, secondo foglio da ignorare).
- `vecchio.xls`: solo l'intestazione di un file .xls, per il messaggio d'errore.

Da provare anche a mano, prima del rilascio, con esportazioni vere di Excel, LibreOffice e di altri gestionali.
