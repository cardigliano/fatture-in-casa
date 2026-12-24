// SPDX-FileCopyrightText: 2026 Alfredo Cardigliano
// SPDX-License-Identifier: GPL-3.0-only

import { createApp } from 'vue'
import App from './App.vue'
import { router } from './router'
import './assets/main.css'

createApp(App).use(router).mount('#app')
