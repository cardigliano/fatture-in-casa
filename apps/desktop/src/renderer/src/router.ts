// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { useCompany } from '@/composables/useCompany'
import { EDITABLE_KINDS, KINDS } from '@fic/shared'
import { createRouter, createWebHashHistory } from 'vue-router'
import CoseDaFare from './pages/CoseDaFare.vue'

// Documenti che si creano con il modulo: vendite, acquisti registrati a mano, autofatture.
const DOC_SLUGS = EDITABLE_KINDS.map((k) => KINDS[k].slug).join('|')
// Elenco e dettaglio: gli stessi tipi (acquisti e autofatture compresi).
const LIST_SLUGS = DOC_SLUGS

declare module 'vue-router' {
  interface RouteMeta {
    title?: string
    /** Pagina a schermo intero, senza barra laterale (procedura di primo avvio). */
    bare?: boolean
  }
}

// Percorsi in italiano come nella spec (SPECS §25).
export const router = createRouter({
  history: createWebHashHistory(),
  routes: [
    { path: '/', component: CoseDaFare, meta: { title: 'Cose da fare' } },
    {
      path: '/benvenuto',
      component: () => import('./pages/Benvenuto.vue'),
      meta: { title: 'Benvenuto', bare: true },
    },
    { path: '/azienda', component: () => import('./pages/DatiAzienda.vue'), meta: { title: 'Dati azienda' } },
    {
      path: '/anagrafiche',
      component: () => import('./pages/Anagrafiche.vue'),
      meta: { title: 'Clienti e fornitori' },
    },
    {
      path: '/anagrafiche/nuova',
      component: () => import('./pages/Anagrafica.vue'),
      meta: { title: 'Nuova anagrafica' },
    },
    {
      path: '/anagrafiche/:id(\\d+)',
      component: () => import('./pages/Anagrafica.vue'),
      meta: { title: 'Anagrafica' },
    },
    {
      path: '/prodotti',
      component: () => import('./pages/Prodotti.vue'),
      meta: { title: 'Prodotti/Servizi' },
    },
    {
      path: '/prodotti/nuovo',
      component: () => import('./pages/Prodotto.vue'),
      meta: { title: 'Nuovo prodotto o servizio' },
    },
    {
      path: '/prodotti/:id(\\d+)',
      component: () => import('./pages/Prodotto.vue'),
      meta: { title: 'Prodotto o servizio' },
    },
    {
      path: '/statistiche',
      component: () => import('./pages/Statistiche.vue'),
      meta: { title: 'Statistiche' },
    },
    {
      path: `/documenti/:kind(${LIST_SLUGS})`,
      component: () => import('./pages/Documenti.vue'),
      meta: { title: 'Documenti' },
    },
    {
      path: `/documenti/:kind(${DOC_SLUGS})/nuovo`,
      component: () => import('./pages/DocumentoForm.vue'),
      meta: { title: 'Nuovo documento' },
    },
    {
      path: `/documenti/:kind(${LIST_SLUGS})/:id(\\d+)`,
      component: () => import('./pages/Documento.vue'),
      meta: { title: 'Documento' },
    },
    {
      path: `/documenti/:kind(${DOC_SLUGS})/:id(\\d+)/modifica`,
      component: () => import('./pages/DocumentoForm.vue'),
      meta: { title: 'Modifica bozza' },
    },
    {
      path: '/documenti/importa',
      component: () => import('./pages/ImportaFatture.vue'),
      meta: { title: 'Importa fatture' },
    },
    {
      path: '/anagrafiche/importa',
      component: () => import('./pages/ImportaAnagrafiche.vue'),
      meta: { title: 'Importa anagrafiche' },
    },
    {
      path: '/anteprima-xml',
      component: () => import('./pages/AnteprimaXml.vue'),
      meta: { title: 'Anteprima XML' },
    },
    {
      path: '/impostazioni/numerazione',
      component: () => import('./pages/Numerazione.vue'),
      meta: { title: 'Numerazione' },
    },
    {
      path: '/impostazioni/backup',
      component: () => import('./pages/Backup.vue'),
      meta: { title: 'Backup' },
    },
    {
      path: '/impostazioni/registro',
      component: () => import('./pages/Registro.vue'),
      meta: { title: 'Registro attività' },
    },
    {
      path: '/commercialista',
      component: () => import('./pages/Commercialista.vue'),
      meta: { title: 'Per il commercialista' },
    },
    {
      path: '/impostazioni/sistema',
      component: () => import('./pages/Sistema.vue'),
      meta: { title: 'Sistema' },
    },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})

// Senza dati azienda si parte dalla procedura di primo avvio.
router.beforeEach(async (to) => {
  const company = await useCompany().ensure()
  if (!company && to.path !== '/benvenuto') return '/benvenuto'
  if (company && to.path === '/benvenuto') return '/'
  return true
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} · Fatture in Casa` : 'Fatture in Casa'
})
