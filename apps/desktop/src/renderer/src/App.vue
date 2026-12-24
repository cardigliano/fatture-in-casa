<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import { Toaster } from '@/components/ui/sonner'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useOpenBackup } from '@/composables/useOpenBackup'
import { useRoute, useRouter } from 'vue-router'
import 'vue-sonner/style.css'
import AppSidebar from './components/AppSidebar.vue'
import AppTopbar from './components/AppTopbar.vue'

const route = useRoute()
const router = useRouter()

// Doppio clic su un file .ficbackup: si va al ripristino (la guardia porta al primo avvio se serve).
const { requested } = useOpenBackup()
window.fic.onOpenBackup((path) => {
  requested.value = path
  if (route.path !== '/impostazioni/backup' && route.path !== '/benvenuto')
    void router.push('/impostazioni/backup')
})
</script>

<template>
  <TooltipProvider :delay-duration="400">
    <!-- relative: gli elementi nascosti con position absolute (sr-only, input dei file) restano dentro l'area che
         scorre; senza, si posizionano rispetto alla pagina e la allungano, e la finestra intera scorre nel vuoto. -->
    <main v-if="route.meta.bare" class="relative h-full overflow-y-auto">
      <RouterView />
    </main>
    <div v-else class="flex h-full">
      <AppSidebar />
      <div class="flex min-w-0 flex-1 flex-col">
        <AppTopbar />
        <main class="relative min-h-0 flex-1 overflow-y-auto">
          <RouterView :key="route.path" />
        </main>
      </div>
    </div>
    <!-- In basso al centro, sopra la barra di salvataggio dei moduli: non copre mai "Salva". -->
    <Toaster position="bottom-center" :offset="76" rich-colors />
  </TooltipProvider>
</template>
