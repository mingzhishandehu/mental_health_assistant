<template>
    <div class="table-search">
        <el-form ref="ruleFormRef" :model="formData" class="search-form">
            <el-row :gutter="24">
                <template v-for="item in formItemAttrs" :key="item.prop">
                    <el-col v-bind="item.col">
                        <el-form-item :label="item.label" :prop="item.prop">
                            <!-- 静态标签写法：unplugin 按需引入无法解析运行时字符串组件，
                                 动态 :is="'elSelect'" 会让 el-option 失去 select 上下文而报错 -->
                            <el-input
                                v-if="item.comp === 'input'"
                                v-model="formData[item.prop]"
                                :placeholder="item.placeholder"
                                class="search-input"
                            />
                            <el-select
                                v-else-if="item.comp === 'select'"
                                v-model="formData[item.prop]"
                                :placeholder="item.placeholder"
                                class="search-input"
                            >
                                <el-option label="全部" value="" />
                                <el-option
                                    v-for="opt in item.options"
                                    :key="opt.value"
                                    :label="opt.label"
                                    :value="opt.value"/>
                            </el-select>
                        </el-form-item>
                    </el-col>
                </template>
            </el-row>
            <el-row class="action-row">
                <button class="btn btn-primary" @click.prevent="handleSearch">查询</button>
                <button class="btn btn-ghost" @click.prevent="handleReset(ruleFormRef)">重置</button>
            </el-row>
        </el-form>
    </div>
</template>
<script setup>
import { ref, reactive, computed } from 'vue'

const props = defineProps({
    formItem: {
        type: Array,
        default: () => []
    }
})
const emit = defineEmits(['search'])

const formItemAttrs = computed(() => {
    const { formItem } = props
    formItem.forEach(item => {
        item.col = { xs: 24, sm: 12, md: 8, lg: 6, xl: 6 }
    })
    return formItem
})

// 表单数据
const ruleFormRef = ref()
const formData = reactive({})

const handleSearch = () => {
    emit('search', formData)
}
const handleReset = (formEl) => {
    // 先重置表单，然后在触发查询
    if (!formEl)  return
    formEl.resetFields()
    emit('search', formData)
}
</script>

<style lang="scss" scoped>
.table-search {
    padding: var(--space-5);
    background: var(--color-surface);
    border-radius: var(--radius-lg);
    border: 1px solid var(--color-border-light);
    box-shadow: var(--shadow-soft);
    margin-bottom: var(--space-6);

    .search-form {
        :deep(.el-form-item__label) {
            color: var(--color-text-secondary);
            font-weight: var(--font-weight-medium);
            padding-bottom: var(--space-2);
        }
    }

    .action-row {
        margin-top: var(--space-2);
        display: flex;
        gap: var(--space-3);
    }
}
</style>
