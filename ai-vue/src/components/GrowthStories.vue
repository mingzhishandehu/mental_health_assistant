<template>
    <section class="growth-stories-section">
        <div class="section-header">
            <span class="section-eyebrow">成长故事</span>
            <h2 class="section-title">他们的故事，也许也是你的故事</h2>
            <p class="section-desc">每一位走出困境的同学，都曾和你一样迷茫。他们做到了，你也可以。</p>
        </div>

        <div class="carousel-wrapper">
            <div class="carousel-viewport" ref="viewportRef">
                <div class="carousel-track" :style="{ transform: `translateX(-${currentOffset}px)` }">
                    <div
                        v-for="(story, index) in displayList"
                        :key="index"
                        class="story-card"
                        @mouseenter="onCardEnter(index)"
                        @mouseleave="onCardLeave"
                    >
                        <div class="card-image-wrapper">
                            <img :src="story.image" :alt="story.name" class="card-image" loading="lazy" />

                            <!-- 默认状态：名字 + 一句话独白 -->
                            <div v-if="activeIndex !== index % stories.length" class="card-info">
                                <div class="card-name">{{ story.name }}</div>
                                <p class="card-quote">{{ story.quote }}</p>
                            </div>

                            <!-- hover 状态：完整传记 -->
                            <div v-else class="card-detail">
                                <div class="card-detail-scroll">
                                    <p class="card-detail-tag">{{ story.tag }}</p>
                                    <div class="card-detail-name">{{ story.name }}</div>
                                    <p class="card-detail-text">{{ story.fullStory }}</p>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </section>
</template>

<script setup>
import { ref, computed, onMounted, onBeforeUnmount } from 'vue'

const stories = [
    {
        name: '小眠',
        image: '/stories/女1.png',
        tag: '失眠',
        quote: '睡不着，也不用惩罚自己。夜晚不是敌人，它像一个很慢的房间。',
        fullStory: '我失眠的时候，最怕听见冰箱嗡嗡响。越安静，脑子越吵：今天那句话是不是说错了，明天会不会又搞砸，为什么别人都睡得着，只有我不行。后来我在Mincho里存了一个海边沉浸场景。浪声一遍遍推上来，又退回去，我就跟着它呼吸。冥想引导里有句话我记得很清楚：睡不着，也不用惩罚自己。以前我会因为失眠更恨自己，现在我会把灯调暗，做一条情绪记录，写"我今天其实很紧绷"，或者"我只是需要慢一点"。有些夜晚我还是两三点才睡，但感觉不一样了。我不再把夜晚当成敌人。它像一个很慢的房间，让我听见白天被我跳过的声音。'
    },
    {
        name: '晓雯',
        image: '/stories/女2.png',
        tag: '学业焦虑',
        quote: '焦虑让我选择性看不见自己的进步，但尽力了就够了，剩下的交给时间。',
        fullStory: '考研那段日子，我每天学到凌晨两点，但越学越觉得自己什么都不会。看到朋友圈别人晒进度，心里就像被针扎。明明已经很累了，合上书又会突然坐起来，再翻两页才安心。体重掉了十斤，大把大把掉头发，但停不下来。转折是我妈有一天打电话来，没问成绩，就说了一句："你最近是不是很不开心？"我突然在电话这头哭了很久。后来我开始用AI助手帮我做每日学习复盘，不是看"今天学了多少"，而是记录"今天有什么进步，哪怕很小的"。我发现我其实一直在前进，只是焦虑让我选择性看不见。考研上岸了。但真正让我成长的不是结果，是我学会了在高压里偶尔对自己说一句：你今天已经尽力了，剩下的交给时间。'
    },
    {
        name: '林溪',
        image: '/stories/女3.png',
        tag: '失恋重建',
        quote: '感谢那个在深夜里一笔一笔写日记的自己，让我重新认识了"我是谁"。',
        fullStory: '分手那天我删了他所有联系方式，然后在被子里躺了三天。觉得整个世界都塌了。明明是我提的分手，可每天醒来第一个念头还是想打给他。吃饭没味道，上课听不进去，走到哪里都觉得有他的影子。最难受的是，他好像很轻松就放下了。我开始写情绪日记，一开始全是骂自己的话：你为什么要分手，你是不是做错了，你会不会后悔。写着写着，有一天我突然写了一句"其实我不是舍不得他，是舍不得那个被他喜欢过的自己"。那句话像一把钥匙，打开了一个我一直关着的房间。我开始重新想一个问题：除了恋爱，我到底是谁？我捡起了以前放下的画画，开始跑步，逼自己去认识新的人。不是为了忘掉他，是为了重新认识自己。现在回头看那段日子，不感谢他，感谢那个在深夜里一笔一笔写日记的自己。'
    },
    {
        name: '芷若',
        image: '/stories/女4.jpeg',
        tag: '完美主义',
        quote: '"好"和"完美"之间有巨大的空间，那个空间就是我喘气的地方。',
        fullStory: '交作业之前我会修改十几遍，打印出来发现还有个对不齐的间距，又重新打印。PPT的字号差了零点五我都不舒服，别人说我"做得挺好的"，我会说"还不够好"。我以为这是追求卓越，直到有一次因为反复修改错过了截止时间，老师给了我零分。那一刻我才意识到，完美主义不是高标准，是一种恐惧——怕被人挑出毛病，怕自己不够好。我开始刻意练习"足够好"原则。作业改三遍就交，允许自己有不完美的段落。一开始非常难受，像浑身长刺。但慢慢地我发现，别人并不会因为我一个小失误就觉得我差劲，真正在意那些细节的，只有我自己。现在我还是会把事情做好，但我知道"好"和"完美"之间有巨大的空间。那个空间，就是我喘气的地方。'
    },
    {
        name: '阿诚',
        image: '/stories/男1.png',
        tag: '社交恐惧',
        quote: '安静是一种节奏，慢热也是一种温度。找到自己的方式，比变外向重要一万倍。',
        fullStory: '大一大二的时候，我几乎不参加任何集体活动。不是不想去，是推开门那一刻，心里有个声音说"你不属于这里"。别人聊天笑成一团，我站在旁边，手脚不知道往哪放。最怕被问到"你怎么不说话"，那就更说不出来了。后来心理咨询师让我试一个方法：给自己设定"最小参与目标"。比如今天只跟一个人打招呼，只说一句"早"。不用幽默，不用合群，完成就够了。我用了大概两个月，从一句"早"开始，到能在小组讨论里说两三句。声音还是会抖，但我不再觉得丢人了。现在我还是那个不太爱说话的人，但我不再觉得自己有问题。安静是一种节奏，慢热也是一种温度。我找到了适合自己的社交方式，这件事比变外向重要一万倍。'
    },
    {
        name: '小北',
        image: '/stories/男2.png',
        tag: '拖延症',
        quote: '我不是差劲，只是一个害怕做不好的普通人。而普通人，是可以慢慢来的。',
        fullStory: 'deadline前一晚是我效率最高的时候，也是我最恨自己的时候。每次都发誓"下次一定提前开始"，然后刷手机刷到深夜，第二天又重复。我觉得自己就是没有自控力，就是比别人差。这种自责比拖延本身还折磨人。后来我去了解了一下拖延的本质，才发现它不是懒，是对失败的恐惧——"如果我开始做但做得不好怎么办？"所以干脆不开始，这样至少可以说"我只是没认真"。了解到这一点以后，我换了一个策略：每天只要求自己坐下来做五分钟。五分钟后想停就停。但大部分时候，一旦开始了，就自然能做下去。这个方法看起来简单，但对我来说是脱胎换骨。我现在终于明白了，我从来都不是一个差劲的人，只是一个害怕做不好的普通人。而普通人，是可以慢慢来的。'
    }
]

const displayList = computed(() => [...stories, ...stories])

const viewportRef = ref(null)
const currentOffset = ref(0)
const activeIndex = ref(-1)
const CARD_WIDTH = 320
const GAP = 24
const STEP = CARD_WIDTH + GAP
let timer = null
const isPaused = ref(false)

const onCardEnter = (index) => {
    isPaused.value = true
    activeIndex.value = index % stories.length
}

const onCardLeave = () => {
    isPaused.value = false
    activeIndex.value = -1
}

const startCarousel = () => {
    if (timer) return
    timer = setInterval(() => {
        if (isPaused.value) return
        currentOffset.value += STEP
        if (currentOffset.value >= stories.length * STEP) {
            setTimeout(() => {
                currentOffset.value = 0
            }, 50)
        }
    }, 2500)
}

const stopCarousel = () => {
    if (timer) {
        clearInterval(timer)
        timer = null
    }
}

onMounted(() => {
    startCarousel()
})

onBeforeUnmount(() => {
    stopCarousel()
})
</script>

<style scoped lang="scss">
.growth-stories-section {
    padding: var(--space-16) 0 120px;
    background:
        radial-gradient(ellipse at 10% 90%, var(--tint-primary) 0%, transparent 45%),
        radial-gradient(ellipse at 90% 10%, var(--tint-sand) 0%, transparent 40%),
        var(--color-bg);
    font-family: var(--font-family);
    overflow: hidden;
}

.section-header {
    text-align: center;
    margin-bottom: var(--space-12);
    padding: 0 var(--space-5);

    .section-eyebrow {
        display: inline-block;
        padding: var(--space-2) var(--space-4);
        margin-bottom: var(--space-4);
        font-size: var(--text-xs);
        font-weight: var(--font-weight-semibold);
        letter-spacing: 2px;
        color: var(--color-primary-deep);
        background: var(--tint-primary);
        border: 1px solid var(--tint-primary-strong);
        border-radius: var(--radius-xs);
    }

    .section-title {
        font-size: var(--text-3xl);
        font-weight: var(--font-weight-semibold);
        color: var(--color-text-primary);
        margin-bottom: var(--space-4);
    }

    .section-desc {
        font-size: 15px;
        color: var(--color-text-muted);
        line-height: 1.8;
        max-width: 520px;
        margin: 0 auto;
    }
}

.carousel-wrapper {
    position: relative;

    .carousel-viewport {
        overflow: hidden;
        width: 100%;
    }

    .carousel-track {
        display: flex;
        gap: var(--space-6);
        padding: 0 var(--space-6);
        transition: transform 0.8s cubic-bezier(0.4, 0, 0.2, 1);
        will-change: transform;
    }

    .story-card {
        flex: 0 0 320px;
        border-radius: var(--radius-lg);
        overflow: hidden;
        transition: transform var(--duration-base) var(--ease-out);
        box-shadow: var(--shadow-card);

        &:hover {
            transform: translateY(-2px);
        }

        .card-image-wrapper {
            position: relative;
            width: 100%;
            height: 520px;
            overflow: hidden;

            .card-image {
                width: 100%;
                height: 100%;
                object-fit: cover;
                display: block;
                transition: transform var(--duration-slow) var(--ease-out);
            }

            &:hover .card-image {
                transform: scale(1.04);
            }

            // 默认：名字 + 独白（底部实色半透明条保证可读性）
            .card-info {
                position: absolute;
                bottom: 0;
                left: 0;
                right: 0;
                padding: var(--space-7) var(--space-5);
                background: var(--media-scrim);
                color: var(--color-on-media);

                .card-name {
                    font-size: var(--text-2xl);
                    font-weight: var(--font-weight-semibold);
                    letter-spacing: 3px;
                    margin-bottom: 10px;
                }

                .card-quote {
                    font-size: var(--text-sm);
                    line-height: 1.85;
                    color: var(--color-on-media-soft);
                    margin: 0;
                    display: -webkit-box;
                    -webkit-line-clamp: 2;
                    -webkit-box-orient: vertical;
                    overflow: hidden;
                }
            }

            // hover：完整传记
            .card-detail {
                position: absolute;
                inset: 0;
                z-index: 2;

                .card-detail-scroll {
                    height: 100%;
                    max-height: 100%;
                    overflow-y: auto;
                    box-sizing: border-box;
                    padding: var(--space-7) var(--space-6) var(--space-6);
                    background: var(--media-scrim-strong);
                    scrollbar-width: thin;
                    scrollbar-color: var(--color-on-media-soft) transparent;

                    &::-webkit-scrollbar {
                        width: 6px;
                    }
                    &::-webkit-scrollbar-track {
                        background: transparent;
                    }
                    &::-webkit-scrollbar-thumb {
                        background: var(--color-on-media-soft);
                        border-radius: 3px;
                    }
                    &::-webkit-scrollbar-thumb:hover {
                        background: var(--color-on-media);
                    }

                    .card-detail-tag {
                        display: inline-block;
                        padding: var(--space-1) var(--space-4);
                        font-size: var(--text-xs);
                        font-weight: var(--font-weight-semibold);
                        letter-spacing: 1.5px;
                        color: var(--color-sand);
                        background: var(--tint-sand);
                        border: 1px solid var(--color-sand);
                        border-radius: var(--radius-xs);
                        margin-bottom: var(--space-3);
                    }

                    .card-detail-name {
                        font-size: var(--text-xl);
                        font-weight: var(--font-weight-semibold);
                        color: var(--color-on-media);
                        letter-spacing: 2px;
                        margin-bottom: var(--space-4);
                    }

                    .card-detail-text {
                        font-size: var(--text-sm);
                        line-height: 2;
                        color: var(--color-on-media-soft);
                        margin: 0;
                        text-indent: 2em;
                    }
                }
            }
        }
    }
}

@media (max-width: 768px) {
    .growth-stories-section {
        padding: var(--space-16) 0 var(--space-16);

        .section-header {
            margin-bottom: var(--space-10);
        }
    }

    .carousel-wrapper .story-card {
        flex: 0 0 280px;

        .card-image-wrapper {
            height: 440px;
        }
    }
}

@media (max-width: 480px) {
    .carousel-wrapper .story-card {
        flex: 0 0 260px;

        .card-image-wrapper {
            height: 400px;
        }
    }
}
</style>
