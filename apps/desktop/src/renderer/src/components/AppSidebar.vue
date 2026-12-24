<!--
SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
SPDX-License-Identifier: GPL-3.0-only
-->

<script setup lang="ts">
import {
  BarChart3Icon,
  CircleCheckBigIcon,
  DatabaseBackupIcon,
  FileCodeIcon,
  FileInputIcon,
  FileMinusIcon,
  FilePenLineIcon,
  FileStackIcon,
  FileTextIcon,
  BriefcaseIcon,
  ScrollTextIcon,
  HashIcon,
  type LucideIcon,
  PackageIcon,
  ReceiptIcon,
  SettingsIcon,
  ShoppingBagIcon,
  Building2Icon,
  UsersIcon,
} from '@lucide/vue'
import AppLogo from './AppLogo.vue'

interface NavItem {
  to: string
  label: string
  icon: LucideIcon
}
interface NavGroup {
  label?: string
  items: NavItem[]
}

// Struttura della barra laterale (SPECS §25), con "Cose da fare" come pagina iniziale.
const groups: NavGroup[] = [
  {
    items: [
      { to: '/', label: 'Cose da fare', icon: CircleCheckBigIcon },
      { to: '/statistiche', label: 'Statistiche', icon: BarChart3Icon },
    ],
  },
  {
    label: 'Documenti',
    items: [
      { to: '/documenti/fatture', label: 'Fatture', icon: FileTextIcon },
      { to: '/documenti/note-di-credito', label: 'Note di credito', icon: FileMinusIcon },
      { to: '/documenti/preventivi', label: 'Preventivi', icon: FilePenLineIcon },
      { to: '/documenti/pro-forma', label: 'Pro forma', icon: FileStackIcon },
      { to: '/documenti/acquisti', label: 'Acquisti', icon: ShoppingBagIcon },
      { to: '/documenti/autofatture', label: 'Autofatture', icon: ReceiptIcon },
    ],
  },
  {
    label: 'Archivio',
    items: [
      { to: '/anagrafiche', label: 'Clienti e fornitori', icon: UsersIcon },
      { to: '/prodotti', label: 'Prodotti/Servizi', icon: PackageIcon },
      { to: '/documenti/importa', label: 'Importa fatture', icon: FileInputIcon },
      { to: '/anteprima-xml', label: 'Anteprima XML', icon: FileCodeIcon },
      { to: '/commercialista', label: 'Per il commercialista', icon: BriefcaseIcon },
    ],
  },
  {
    label: 'Impostazioni',
    items: [
      { to: '/azienda', label: 'Dati azienda', icon: Building2Icon },
      { to: '/impostazioni/numerazione', label: 'Numerazione', icon: HashIcon },
      { to: '/impostazioni/backup', label: 'Backup', icon: DatabaseBackupIcon },
      { to: '/impostazioni/sistema', label: 'Sistema', icon: SettingsIcon },
      { to: '/impostazioni/registro', label: 'Registro attività', icon: ScrollTextIcon },
    ],
  },
]
</script>

<template>
  <nav
    aria-label="Navigazione principale"
    class="flex w-56 shrink-0 flex-col gap-4 overflow-y-auto border-r bg-sidebar px-3 py-4 text-sidebar-foreground"
  >
    <div class="flex items-center gap-2 px-2 pb-1 font-semibold text-primary">
      <AppLogo class="size-6" />
      <span class="text-[15px] tracking-[-0.018em]"
        ><span class="text-foreground">Fatture</span> in Casa</span
      >
    </div>
    <div v-for="(group, gi) in groups" :key="gi" class="flex flex-col gap-0.5">
      <h2 v-if="group.label" class="px-2 pb-1 text-xs font-medium text-muted-foreground">
        {{ group.label }}
      </h2>
      <RouterLink
        v-for="item in group.items"
        :key="item.to"
        :to="item.to"
        class="nav-link flex h-8 items-center gap-2.5 rounded-md px-2 font-medium transition-colors hover:bg-black/[0.04]"
        exact-active-class="is-active"
      >
        <component :is="item.icon" class="size-4 text-muted-foreground" aria-hidden="true" />
        {{ item.label }}
      </RouterLink>
    </div>
  </nav>
</template>

<style scoped>
.nav-link.is-active {
  background: var(--sidebar-accent);
  color: var(--sidebar-accent-foreground);
  box-shadow:
    0 1px 2px oklch(0.2 0.02 270 / 0.08),
    0 0 0 1px oklch(0.2 0.02 270 / 0.05);
}
.nav-link.is-active svg {
  color: currentColor;
}
</style>
