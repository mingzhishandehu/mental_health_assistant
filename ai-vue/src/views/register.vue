<template>
    <div class="auth-card">
        <div class="title">
            <div class="title-text">
                <h2>创建账户</h2>
                <p>开启您的心理健康陪伴之旅</p>
            </div>
        </div>
        <div class="form-container">
            <el-form label-position="top" :model="formData" :rules="rules" ref="submitFormRef" @submit.prevent>
                <el-form-item label="用户名" prop="username">
                    <el-input v-model="formData.username" placeholder="请输入用户名" size="large" :prefix-icon="User" clearable />
                </el-form-item>
                <el-form-item label="邮箱" prop="email">
                    <el-input v-model="formData.email" placeholder="请输入邮箱" size="large" :prefix-icon="Message" clearable />
                </el-form-item>
                <el-row :gutter="16">
                    <el-col :span="12">
                        <el-form-item label="昵称" prop="nickname">
                            <el-input v-model="formData.nickname" placeholder="请输入昵称(可选)" size="large" :prefix-icon="UserFilled" clearable />
                        </el-form-item>
                    </el-col>
                    <el-col :span="12">
                        <el-form-item label="手机号" prop="phone">
                            <el-input v-model="formData.phone" placeholder="请输入手机号(可选)" size="large" :prefix-icon="Iphone" clearable />
                        </el-form-item>
                    </el-col>
                </el-row>
                <el-form-item label="密码" prop="password">
                    <el-input v-model="formData.password" placeholder="请输入密码" size="large" type="password" show-password :prefix-icon="Lock" />
                </el-form-item>
                <el-form-item label="确认密码" prop="confirmPassword">
                    <el-input v-model="formData.confirmPassword" placeholder="请再次输入密码" size="large" type="password" show-password :prefix-icon="Lock" />
                </el-form-item>
                <el-divider content-position="left" class="section-divider">找回密码设置（必填）</el-divider>
                <el-form-item label="密保问题" prop="questionChoice">
                    <el-select v-model="formData.questionChoice" placeholder="请选择密保问题" size="large" style="width: 100%">
                        <el-option v-for="q in questionOptions" :key="q" :label="q" :value="q" />
                    </el-select>
                </el-form-item>
                <el-form-item v-if="formData.questionChoice === '自定义问题'" label="自定义问题内容" prop="customQuestion">
                    <el-input v-model="formData.customQuestion" placeholder="请输入您自己的密保问题" size="large" :prefix-icon="QuestionFilled" clearable />
                </el-form-item>
                <el-form-item label="密保答案" prop="securityAnswer">
                    <el-input v-model="formData.securityAnswer" placeholder="请输入密保答案（找回密码时需回答）" size="large" :prefix-icon="Key" clearable />
                </el-form-item>
                <el-form-item>
                    <el-button class="submit-btn" type="primary" size="large" :loading="loading" @click="submitForm(submitFormRef)">
                        立即注册
                    </el-button>
                </el-form-item>
            </el-form>
            <div class="footer">
                <p>已有账户？<router-link to="/auth/login">去登录</router-link></p>
                <p class="home-link"><router-link to="/">返回首页</router-link></p>
            </div>
        </div>
    </div>
</template>

<script setup>
import { ref, reactive } from 'vue'
import { register } from '@/api/frontend'
import { ElMessage } from 'element-plus'
import { useRouter } from 'vue-router'
import { User, Message, UserFilled, Iphone, Lock, QuestionFilled, Key } from '@element-plus/icons-vue'

const router = useRouter()
const submitFormRef = ref(null)
const loading = ref(false)

// 密保问题选项（最后一项为自定义）
const questionOptions = [
    '您小学班主任的姓名是？',
    '您母亲的姓名是？',
    '您出生的城市是？',
    '您最喜欢的一本书是？',
    '自定义问题',
]

const formData = reactive({
    username: '',
    email: '',
    nickname: '',
    phone: '',
    password: '',
    confirmPassword: '',
    gender: 0,
    questionChoice: '',
    customQuestion: '',
    securityAnswer: ''
})

const validateConfirmPassword = (rule, value, callback) => {
    if (value === '') {
        callback(new Error('请再次输入密码'))
    } else if (value !== formData.password) {
        callback(new Error('两次输入的密码不一致'))
    } else {
        callback()
    }
}

const validateEmail = (rule, value, callback) => {
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!value) {
        callback(new Error('请输入邮箱'))
    } else if (!emailRegex.test(value)) {
        callback(new Error('请输入正确的邮箱格式'))
    } else {
        callback()
    }
}

const validateUsername = (rule, value, callback) => {
    if (/@\w+\.\w+/.test(value)) {
        callback(new Error('用户名不能使用邮箱格式，邮箱请填在下方邮箱栏'))
    } else {
        callback()
    }
}

const rules = reactive({
    username: [
        { required: true, message: '请输入用户名', trigger: 'blur' },
        { min: 3, max: 50, message: '用户名长度为3-50位', trigger: 'blur' },
        { validator: validateUsername, trigger: 'blur' }
    ],
    email: [
        { required: true, validator: validateEmail, trigger: 'blur' }
    ],
    password: [
        { required: true, message: '请输入密码', trigger: 'blur' },
        { min: 8, max: 64, message: '密码长度为8-64位', trigger: 'blur' }
    ],
    confirmPassword: [
        { required: true, validator: validateConfirmPassword, trigger: 'blur' }
    ],
    questionChoice: [
        { required: true, message: '请选择密保问题', trigger: 'change' }
    ],
    customQuestion: [
        {
            validator: (rule, value, callback) => {
                if (formData.questionChoice === '自定义问题' && !value?.trim()) {
                    callback(new Error('请输入自定义密保问题'))
                } else {
                    callback()
                }
            },
            trigger: 'blur'
        }
    ],
    securityAnswer: [
        { required: true, message: '请输入密保答案', trigger: 'blur' },
        { min: 2, max: 100, message: '答案长度为2-100位', trigger: 'blur' }
    ]
})

const submitForm = async (formEl) => {
    if (!formEl) return
    await formEl.validate(async (valid) => {
        if (!valid) return
        loading.value = true
        try {
            // 用户角色由服务端决定，客户端不传 userType，防止自助注册成管理员
            const { confirmPassword, questionChoice, customQuestion, ...payload } = formData
            payload.securityQuestion = questionChoice === '自定义问题'
                ? customQuestion.trim()
                : questionChoice
            payload.securityAnswer = payload.securityAnswer.trim()
            await register(payload)
            ElMessage.success('注册成功，请登录')
            router.push('/auth/login')
        } catch (error) {
            // 错误已由拦截器提示
        } finally {
            loading.value = false
        }
    })
}
</script>

<style scoped lang="scss">
.auth-card {
    width: 100%;
    max-width: 520px;
    margin: var(--space-8) 0;
    padding: var(--space-10) var(--space-10);
    background: var(--color-surface);
    border-radius: var(--radius-xl);
    box-shadow: var(--shadow-card);
    border: 1px solid var(--color-border-light);
    font-family: var(--font-family);
    color: var(--color-text-primary);

    .title {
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
        margin-top: var(--space-7);

        :deep(.el-form-item__label) {
            font-weight: var(--font-weight-medium);
            color: var(--color-text-secondary);
            padding-bottom: var(--space-2);
        }

        :deep(.el-form-item) {
            margin-bottom: var(--space-4);
        }

        .section-divider {
            margin: var(--space-6) 0 var(--space-4);

            :deep(.el-divider__text) {
                font-size: var(--text-sm);
                font-weight: var(--font-weight-semibold);
                color: var(--color-primary-deep);
            }
        }

        .submit-btn {
            margin-top: var(--space-2);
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

            .home-link {
                margin-top: var(--space-3);

                a {
                    color: var(--color-text-muted);
                    font-weight: var(--font-weight-medium);

                    &:hover {
                        color: var(--color-primary-deep);
                        text-decoration: none;
                    }
                }
            }
        }
    }
}
</style>
