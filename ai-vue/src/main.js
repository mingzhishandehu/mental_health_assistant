import { createApp } from 'vue'
import './styles/design-tokens.scss'
import './style.css'
import App from './App.vue'
import 'element-plus/theme-chalk/dark/css-vars.css'
// 函数式 API（ElMessage / ElMessageBox）与 v-loading 指令由 JS 手动调用，
// unplugin 按需解析只覆盖模板组件，这里需显式引入其样式，否则弹窗不可见
import 'element-plus/es/components/message/style/index'
import 'element-plus/es/components/message-box/style/index'
import 'element-plus/es/components/loading/style/index'
import router from './router'
import { createPinia } from 'pinia'
import { applyThemeToDom, THEME_STORAGE_KEY } from './stores/theme'

// 挂载前应用持久化主题，避免主题闪烁
applyThemeToDom(localStorage.getItem(THEME_STORAGE_KEY) || 'day')

const app = createApp(App)

const pinia = createPinia()

app.use(router).use(pinia).mount('#app')

