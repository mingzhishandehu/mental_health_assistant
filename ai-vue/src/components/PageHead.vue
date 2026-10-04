<template>
    <div class="page-head">
        <div class="page-head-left">
            <p class="page-title">{{ props.title }}</p>
            <p v-if="props.subtitle" class="page-subtitle">{{ props.subtitle }}</p>
        </div>
        <div class="action-btn">
            <slot name="buttons"></slot>
        </div>
    </div>
</template>
<script setup>
const props = defineProps({
    title: {
        type: String,
        default: '页面标题'
    },
    subtitle: {
        type: String,
        default: ''
    }
})
</script>
<style lang="scss" scoped>
.page-head {
    margin-bottom: var(--space-6);
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: var(--space-4);
    padding-bottom: var(--space-4);
    border-bottom: 1px solid var(--color-border-light);

    .page-head-left {
        display: flex;
        flex-direction: column;
        gap: var(--space-1);
    }

    .page-title {
        font-size: var(--text-3xl);
        font-weight: var(--font-weight-semibold);
        color: var(--color-text-primary);
        line-height: 1.3;
        margin: 0;
    }

    .page-subtitle {
        font-size: var(--text-sm);
        color: var(--color-text-muted);
        line-height: 1.5;
        margin: 0;
    }

    .action-btn {
        flex-shrink: 0;
        display: flex;
        align-items: center;
        gap: var(--space-3);
    }
}
</style>
