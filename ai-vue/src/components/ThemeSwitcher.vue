<template>
    <el-dropdown trigger="click" @command="handleCommand">
        <button class="theme-trigger" :title="`当前主题：${current.label}`">
            <el-icon class="theme-icon"><component :is="currentIcon" /></el-icon>
            <span class="theme-label">{{ current.label }}</span>
        </button>
        <template #dropdown>
            <el-dropdown-menu>
                <el-dropdown-item v-for="t in THEMES" :key="t.value" :command="t.value"
                    :class="{ 'is-active': t.value === themeStore.theme }">
                    <el-icon class="option-icon"><component :is="themeIcon(t.value)" /></el-icon>{{ t.label }}
                </el-dropdown-item>
            </el-dropdown-menu>
        </template>
    </el-dropdown>
</template>

<script setup>
import { computed } from 'vue'
import { THEMES, useThemeStore } from '@/stores/theme'
import { Sunny, Moon, Star, Cherry } from '@element-plus/icons-vue'

/* 主题 → Element Plus 线性图标（替代 emoji 图标） */
const THEME_ICONS = {
    day: Sunny,
    night: Moon,
    starry: Star,
    forest: Cherry
}

const themeStore = useThemeStore()

const themeIcon = (value) => THEME_ICONS[value] || Sunny
const current = computed(() => THEMES.find(t => t.value === themeStore.theme) || THEMES[0])
const currentIcon = computed(() => themeIcon(current.value.value))

const handleCommand = (value) => {
    themeStore.setTheme(value)
}
</script>

<style scoped lang="scss">
.theme-trigger {
    display: inline-flex;
    align-items: center;
    gap: var(--space-2);
    padding: var(--space-2) var(--space-4);
    border-radius: var(--radius-md);
    border: 1px solid var(--color-border);
    background: var(--color-surface-alt);
    color: var(--color-text-secondary);
    font-family: inherit;
    font-size: var(--text-sm);
    line-height: 1;
    cursor: pointer;
    transition: color var(--duration-fast) var(--ease-out),
                border-color var(--duration-fast) var(--ease-out);

    &:hover {
        border-color: var(--tint-primary-strong);
        color: var(--color-primary-deep);
    }

    .theme-icon {
        font-size: 15px;
    }
}

.option-icon {
    margin-right: var(--space-1);
}
</style>
