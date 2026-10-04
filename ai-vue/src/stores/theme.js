import { defineStore } from 'pinia'
import { ref } from 'vue'

export const THEME_STORAGE_KEY = 'app-theme'

export const THEMES = [
    { value: 'day', label: '日间', icon: 'Sunny' },
    { value: 'night', label: '夜间', icon: 'Moon' },
    { value: 'starry', label: '星空', icon: 'Star' },
    { value: 'forest', label: '森林', icon: 'Cherry' }
]

/** 将主题写入 <html>：data-theme 控制自定义配色，dark 类启用 Element Plus 暗色变量 */
export function applyThemeToDom(theme) {
    const el = document.documentElement
    el.dataset.theme = theme
    el.classList.toggle('dark', theme === 'night' || theme === 'starry')
}

export const useThemeStore = defineStore('theme', () => {
    const theme = ref(localStorage.getItem(THEME_STORAGE_KEY) || 'day')

    const setTheme = (value) => {
        theme.value = value
        localStorage.setItem(THEME_STORAGE_KEY, value)
        applyThemeToDom(value)
    }

    return { theme, setTheme }
})
