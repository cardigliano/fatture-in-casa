# File per i test dell'import (SPECS §15)

Generati il 24/12/2026 da `../xml/ordinaria-b2b.xml` (cedente Studio Esempio srl, P.IVA 01234567897; cessionario
Rossi Impianti srl, P.IVA 09876543217), tutti inventati.

- `fattura.xml`: copia della fattura 7/2026; `seconda.xml`: numero 8/2026 del 12/03; `lotto.xml`: due corpi (7 e
  9/2026); `non-valida.xml`: CAP di tre cifre; `dollari.xml`: Divisa USD; `totale-in-valuta.xml`: righe in euro e
  solo il totale in dollari (variante ammessa dall'Agenzia).
- `fattura-der.xml.p7m`, `fattura-ber.xml.p7m` (BER a lunghezza indefinita, contenuto a pezzi),
  `fattura-base64.xml.p7m`: `openssl cms -sign -nodetach -binary [-stream] -outform DER` con un certificato di
  prova autofirmato; la firma non viene verificata.
- `archivio.zip`: una cartella, `seconda.xml`, il p7m BER, file di sistema macOS e un `.txt` da ignorare.
