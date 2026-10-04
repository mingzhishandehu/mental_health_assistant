<template>
  <el-config-provider :locale="zhCn">
    <router-view></router-view>
  </el-config-provider>
</template>

<script setup>
// Element Plus 组件默认英文，全局注入中文语言包（日期选择器、分页等）
import zhCn from 'element-plus/es/locale/lang/zh-cn'
</script>
