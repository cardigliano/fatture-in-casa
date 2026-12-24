<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
/**
 * Avvertenze d'uso, al primo avvio (Benvenuto) e in Sistema › Licenza: cosa fa l'app e cosa resta a carico di
 * chi la usa. Riassumono le condizioni d'uso, che restano il testo di riferimento.
 */
const NOTICES = [
  'Fatture in Casa ti aiuta a preparare, inviare e archiviare i documenti, ma non sostituisce il commercialista: per i dubbi fiscali chiedi a lui.',
  'Controlla ogni documento prima di emetterlo o inviarlo: dati del cliente, importi, aliquote IVA, codici e totali. I documenti li emetti tu e ne sei responsabile.',
  'Un invio allo SdI è riuscito solo quando arriva la ricevuta di consegna o di mancata consegna: controllala nel documento. Lo stesso vale per il Sistema TS.',
  "Fai i backup e conservali lontano da questo computer. La conservazione a norma delle fatture per 10 anni è a tuo carico: l'app non la fa.",
  "L'app è gratuita e distribuita senza alcuna garanzia, nei limiti consentiti dalla legge, secondo la licenza GNU GPL versione 3.",
]
</script>

<template>
  <ul class="flex list-disc flex-col gap-1.5 pl-5 text-[13px]">
    <li v-for="notice in NOTICES" :key="notice">{{ notice }}</li>
  </ul>
</template>
