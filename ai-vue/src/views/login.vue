<template>
    <div class="auth-card" @keyup.enter="submitForm(ruleFormRef)">
        <div class="title">
            <div class="back-home" @click="goHome">
                <el-icon><Back /></el-icon>
                <span>返回首页</span>
            </div>
            <div class="title-text">
                <h2>欢迎回来</h2>
                <p>登录后继续您的心理健康之旅</p>
            </div>
        </div>
        <div class="form-container">
            <el-form
                ref="ruleFormRef"
                :model="formData"
                :rules="rules"
                label-position="top"
                @submit.prevent
            >
                <el-form-item label="用户名或邮箱" prop="username">
                    <el-input
                        v-model="formData.username"
                        size="large"
                        placeholder="请输入用户名或邮箱"
                        :prefix-icon="User"
                        clearable
                    />
                </el-form-item>
                <el-form-item label="密码" prop="password">
                    <el-input
                        v-model="formData.password"
                        size="large"
                        placeholder="请输入密码"
                        type="password"
                        show-password
                        :prefix-icon="Lock"
                    />
                </el-form-item>
                <el-form-item>
                    <div class="form-options">
                        <el-checkbox v-model="rememberMe">记住我</el-checkbox>
                        <el-link :underline="false" class="forgot-link" @click="openForgotDialog">忘记密码？</el-link>
                    </div>
                </el-form-item>
                <el-button
                    class="submit-btn"
                    size="large"
                    type="primary"
                    :loading="loading"
                    @click="submitForm(ruleFormRef)"
                >
                    登录
                </el-button>
            </el-form>
            <div class="footer">
                <p>还没有账户？<router-link to="/auth/register">去注册</router-link></p>
            </div>
        </div>

        <!-- 找回密码弹窗 -->
        <el-dialog v-model="forgotVisible" title="找回密码" width="440px" :close-on-click-modal="false" align-center>
            <template v-if="forgotStep === 1">
                <p class="forgot-tip">请输入您的用户名或邮箱，我们将显示您的密保问题</p>
                <el-input v-model="forgotForm.username" size="large" placeholder="用户名或邮箱" :prefix-icon="User" clearable @keyup.enter="loadSecurityQuestion" />
                <div class="forgot-actions">
                    <el-button size="large" class="forgot-btn" :loading="forgotLoading" @click="loadSecurityQuestion">下一步</el-button>
                </div>
            </template>
            <template v-else>
                <div class="question-box">
                    <div class="question-label">密保问题</div>
                    <div class="question-text">{{ forgotForm.securityQuestion }}</div>
                </div>
                <el-input v-model="forgotForm.securityAnswer" size="large" placeholder="请输入密保答案" clearable class="answer-input" />
                <el-input v-model="forgotForm.newPassword" size="large" type="password" show-password placeholder="新密码（至少8位）" :prefix-icon="Lock" class="answer-input" />
                <el-input v-model="forgotForm.confirmPassword" size="large" type="password" show-password placeholder="确认新密码" :prefix-icon="Lock" class="answer-input" />
                <div class="forgot-actions">
                    <el-button size="large" @click="forgotStep = 1">上一步</el-button>
                    <el-button size="large" class="forgot-btn" :loading="forgotLoading" @click="submitResetPassword">重置密码</el-button>
                </div>
            </template>
        </el-dialog>
    </div>
</template>

<script setup>
import { ref, reactive, onMounted } from 'vue'
import { login } from '@/api/admin'
import { getSecurityQuestion, resetPassword } from '@/api/frontend'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { User, Lock, Back } from '@element-plus/icons-vue'

const ruleFormRef = ref()
const router = useRouter()
const loading = ref(false)
const rememberMe = ref(false)

/* ---------- 找回密码 ---------- */
const forgotVisible = ref(false)
const forgotStep = ref(1)
const forgotLoading = ref(false)
const forgotForm = reactive({
    username: '',
    securityQuestion: '',
    securityAnswer: '',
    newPassword: '',
    confirmPassword: ''
})

const openForgotDialog = () => {
    forgotStep.value = 1
    forgotForm.securityQuestion = ''
    forgotForm.securityAnswer = ''
    forgotForm.newPassword = ''
    forgotForm.confirmPassword = ''
    forgotVisible.value = true
}

const loadSecurityQuestion = async () => {
    if (!forgotForm.username.trim()) {
        ElMessage.warning('请输入用户名或邮箱')
        return
    }
    forgotLoading.value = true
    try {
        const data = await getSecurityQuestion(forgotForm.username.trim())
        forgotForm.username = data.username
        forgotForm.securityQuestion = data.securityQuestion
        forgotStep.value = 2
    } catch (error) {
        // 错误已由拦截器提示
    } finally {
        forgotLoading.value = false
    }
}

const submitResetPassword = async () => {
    if (!forgotForm.securityAnswer.trim()) {
        ElMessage.warning('请输入密保答案')
        return
    }
    if (!forgotForm.newPassword || forgotForm.newPassword.length < 8) {
        ElMessage.warning('新密码长度不能少于8位')
        return
    }
    if (forgotForm.newPassword !== forgotForm.confirmPassword) {
        ElMessage.warning('两次输入的新密码不一致')
        return
    }
    forgotLoading.value = true
    try {
        await resetPassword({
            username: forgotForm.username,
            securityAnswer: forgotForm.securityAnswer.trim(),
            newPassword: forgotForm.newPassword,
            confirmPassword: forgotForm.confirmPassword
        })
        ElMessage.success('密码重置成功，请使用新密码登录')
        forgotVisible.value = false
        formData.password = ''
    } catch (error) {
        // 错误已由拦截器提示
    } finally {
        forgotLoading.value = false
    }
}

const formData = reactive({
    username: '',
    password: ''
})

const rules = reactive({
    username: [
        { required: true, message: '请输入用户名或邮箱', trigger: 'blur' }
    ],
    password: [
        { required: true, message: '请输入密码', trigger: 'blur' },
        { min: 8, message: '密码长度不能少于8位', trigger: 'blur' }
    ]
})

const goHome = () => {
    router.push('/')
}

const submitForm = async (formEl) => {
    if (!formEl) return
    await formEl.validate(async (valid) => {
        if (!valid) return
        loading.value = true
        try {
            const data = await login(formData)
            if (!data?.token) {
                ElMessage.error('登录失败，请检查账号信息')
                return
            }
            localStorage.setItem('token', data.token)
            localStorage.setItem('userInfo', JSON.stringify(data.userInfo))
            if (rememberMe.value) {
                localStorage.setItem('rememberedUsername', formData.username)
            } else {
                localStorage.removeItem('rememberedUsername')
            }
            ElMessage.success('登录成功')
            if (data.userInfo.userType === 2) {
                router.push('/back/dashboard')
            } else {
                router.push('/')
            }
        } catch (error) {
            // 错误已由拦截器提示
        } finally {
            loading.value = false
        }
    })
}

onMounted(() => {
    const savedUsername = localStorage.getItem('rememberedUsername')
    if (savedUsername) {
        formData.username = savedUsername
        rememberMe.value = true
    }
})
</script>

<style scoped lang="scss">
.auth-card {
    width: 100%;
    max-width: 440px;
    padding: var(--space-10) var(--space-10);
    background: var(--color-surface);
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-card);
    border: 1px solid var(--color-border-light);
    font-family: var(--font-family);
    color: var(--color-text-primary);

    .title {
        .back-home {
            display: inline-flex;
            align-items: center;
            gap: var(--space-2);
            margin-bottom: var(--space-8);
            font-size: var(--text-sm);
            color: var(--color-text-muted);
            cursor: pointer;
            transition: color var(--duration-base) var(--ease-out);

            &:hover {
                color: var(--color-primary-deep);
            }
        }

        .title-text {
            text-align: center;

            h2 {
                font-size: var(--text-3xl);
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
                margin-bottom: var(--space-2);
            }

            p {
                font-size: var(--text-md);
                color: var(--color-text-muted);
            }
        }
    }

    .form-container {
        margin-top: var(--space-8);

        :deep(.el-form-item__label) {
            font-weight: var(--font-weight-medium);
            color: var(--color-text-secondary);
            padding-bottom: var(--space-2);
        }

        .form-options {
            width: 100%;
            display: flex;
            justify-content: space-between;
            align-items: center;

            :deep(.el-checkbox__label) {
                color: var(--color-text-muted);
                font-size: var(--text-sm);
            }

            .forgot-link {
                font-size: var(--text-sm);
                color: var(--color-text-muted);

                &:hover {
                    color: var(--color-primary-deep);
                }
            }
        }

        .forgot-tip {
            font-size: var(--text-sm);
            color: var(--color-text-muted);
            margin-bottom: var(--space-4);
        }

        .question-box {
            background: var(--tint-primary);
            border: 1px solid var(--tint-primary-strong);
            border-radius: var(--radius-md);
            padding: var(--space-4) var(--space-4);
            margin-bottom: var(--space-2);

            .question-label {
                font-size: var(--text-xs);
                color: var(--color-text-muted);
                margin-bottom: var(--space-2);
            }

            .question-text {
                font-size: 15px;
                font-weight: var(--font-weight-semibold);
                color: var(--color-text-primary);
            }
        }

        .answer-input {
            margin-top: var(--space-4);
        }

        .forgot-actions {
            display: flex;
            justify-content: flex-end;
            gap: 10px;
            margin-top: var(--space-5);
        }

        .submit-btn {
            margin-top: 10px;
            width: 100%;
            height: 50px;
            font-size: var(--text-lg);
        }

        .footer {
            padding: var(--space-6) 0 0;
            text-align: center;
            font-size: var(--text-sm);
            color: var(--color-text-muted);

            a {
                color: var(--color-primary-deep);
                font-weight: var(--font-weight-semibold);

                &:hover {
                    text-decoration: underline;
                }
            }
        }
    }
}
</style>
