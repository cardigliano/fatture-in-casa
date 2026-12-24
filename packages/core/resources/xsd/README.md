# Schemi XSD FatturaPA

| File | Origine | Modifiche |
|---|---|---|
| `Schema_VFPR12_v1.2.4.xsd` | <https://www.fatturapa.gov.it/export/documenti/fatturapa/v1.5/Schema_VFPR12_v1.2.4.xsd> (specifiche 1.5, valide dall'11/01/2027), scaricato il 24/12/2026 | `schemaLocation` dell'import xmldsig puntato al file locale; fine riga LF |
| `xmldsig-core-schema.xsd` | <https://www.w3.org/TR/2002/REC-xmldsig-core-20020212/xmldsig-core-schema.xsd> | Tolta la dichiarazione `DOCTYPE` (rimanda a una DTD remota e non serve alla validazione) |

La versione 1.2.4 differisce dalla 1.2.3 (in vigore fino al 10/01/2027) solo per il regime fiscale `RF21`, che
lo schema 1.2.4 accetta in più, e per le descrizioni. Lo stesso file vale per FPR12 e FPA12. Il core blocca `RF21`
sui documenti datati prima dell'11/01/2027: con lo schema 1.2.3 lo SdI li scarterebbe.

La validazione gira offline (libxml2 in WebAssembly): nessun accesso di rete, nessuna entità esterna.
