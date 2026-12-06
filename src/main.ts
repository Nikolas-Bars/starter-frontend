import './assets/main.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'

import App from './App.vue'
import { i18n } from './i18n'
import { installAppJournal } from './journal/lifecycle'
import router from './router'

// Журнал — первым: в него попадут и ошибки при запуске
installAppJournal()

const app = createApp(App)

app.use(createPinia())
app.use(router)
app.use(i18n)

app.mount('#app')
