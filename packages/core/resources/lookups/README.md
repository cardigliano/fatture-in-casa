# Dati pubblici inclusi nell'app

Copia iniziale per le ricerche (SPECS §6), scaricata il 2026-12-24 con `node scripts/download-lookups.mjs`.
L'app la aggiorna da sola: IndicePA ogni giorno, ISTAT ogni mese.

| File | Fonte | Licenza |
|---|---|---|
| `istat.csv.gz` | ISTAT, [Elenco dei comuni italiani](https://www.istat.it/classificazione/codici-dei-comuni-delle-province-e-delle-regioni/) | CC BY 4.0 |
| `pa-entities.csv.gz` | AgID, [IndicePA – Enti](https://indicepa.gov.it/ipa-dati/dataset/enti) | CC BY 4.0 |
| `pa-offices.csv.gz` | AgID, [IndicePA – Unità organizzative che ricevono fatture elettroniche](https://indicepa.gov.it/ipa-dati/dataset/unita-organizzative-che-ricevono-fatture-elettroniche) | CC BY 4.0 |

Modifiche: tenute solo le colonne usate dall'app (codici, denominazioni, indirizzi, CAP, PEC, date di avvio della
fatturazione); tolti fra l'altro i nomi dei responsabili. Testo in UTF-8, compresso con gzip.
