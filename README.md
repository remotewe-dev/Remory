# LexiFlow（语流记词）

一款手机与电脑浏览器通用（支持 PWA 安装与离线背词）的科学英语学习应用：基于 **FSRS-5 现代记忆遗忘曲线**自动规划每日新词与复习，背完当天单词后通过 **AI 语境工坊**生成趣味短文挖空、双语精读语法拆解、语法专项微测与造句私教批改，形成「输入 → 主动回忆 → 语境产出」的完整高留存闭环。

## 核心亮点

- **FSRS-5 自适应遗忘曲线**：为每个单词独立计算难度（D）、记忆稳定度（S）与回忆概率（R），支持设置「每日新词数」「每日复习上限」与「今日只复习不学新词」轻松模式，并跨词书共享记忆进度。
- **双模式背词 + 自动播放磨耳朵**：
  - **科学分级回忆**：先回忆再翻卡，点「忘记/模糊」的词会在本轮稍后自动触发当场强化微测（选义 / 听音拼写）。
  - **极简速刷模式**：Anki 式高速翻卡（支持空格翻面、`1-4` 评分、`R` 重听）。
  - **自动播放磨耳朵**：免手轮播「英文朗读 → 停顿回忆 → 中文释义 → 例句」，支持防息屏（Wake Lock）、倍速与睡前定时关闭。
- **AI 语境工坊（防枯燥三段式巩固）**：
  - 智能按每 10 词分组（优先薄弱词）+ **6 种题材盲盒**（悬疑/科幻/职场/科技/幽默/电影独白）。
  - **情景短文挖空 & 双语精读**：支持点选词库或手打拼写，提交后解锁双语对照、整篇逐句连读高亮与逐句语法透视。
  - **语法专项微测**：针对当天单词考查词性变形、固定搭配、时态语态与近义词辨析，答错自动加权进薄弱词本。
  - **造句 / 中译英 + AI 私教批改**：自动挑出薄弱词练习主动输出，输出分数、纠错明细与 Native 地道升级表达。
  - **内置完整 Demo 模式**：尚未配置 API Key 时即可零配置体验全部语境工坊交互。
- **内置 5 套精选词库 + 自定义扩展**：
  - 内置 `日常高频核心词 (Oxford 3000)`、`CET-4`、`CET-6`、`IELTS`、`TOEFL` 精选实词包（含音标、双语例句、高频搭配与词根助记）。
  - 支持 `.csv` / `.txt` / `.json` 导入自定义词单（可选 AI 一键补全释义例句）以及 **AI 主题词单生成器**。
  - 运行 `npm run fetch-wordbooks` 可在联网环境下自动拉取并合并数千词规模的开源全量词库。
- **无状态防跨域 AI 代理 & 隐私安全**：
  - 内置 DeepSeek、通义千问、Google Gemini、硅基流动、OpenRouter、OpenAI 一键预设与自定义接口支持。
  - 配齐本地 Vite 开发中间件、Vercel (`api/ai-proxy.ts`) 与 Cloudflare Pages (`functions/api/ai-proxy.ts`) 无状态代理，彻底解决浏览器 CORS 跨域，不落库任何用户 Key，并强制校验 SSRF 安全规则。
  - 本地 IndexedDB 存储 + JSON 一键备份导出/导入（自动剔除 API Key）+ `.ics` 每日日历提醒导出。

---

## 本地运行与测试

> 需要 Node.js `>= 18.18`（推荐 Node 20 / 22 LTS）。

```bash
# 1. 安装依赖
npm install

# 2. 启动本地开发（自带 /api/ai-proxy 防跨域代理）
npm run dev

# 3. 运行核心算法与工具单元测试
npm run test

# 4. 构建生产包
npm run build

# （可选）拉取合并全量开源四六级/托福大词库
npm run fetch-wordbooks
```

---

## 零成本部署到 Vercel 或 Cloudflare Pages

即使当前电脑不方便本地安装 Node，只需将本目录推送到你的 GitHub 仓库即可免费上线（手机和电脑随时浏览器访问，且支持「添加到主屏幕」作为 App 使用）：

### 方式 A：Vercel（推荐，一键自动识别）
1. 登录 [Vercel](https://vercel.com/) → `Add New Project` → 导入你的 GitHub 仓库。
2. Framework Preset 自动识别为 **Vite**，构建命令 `npm run build`，输出目录 `dist`。
3. 点击 **Deploy**，`api/ai-proxy.ts` 会自动作为无状态防跨域接口生效。

### 方式 B：Cloudflare Pages
1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) → `Workers & Pages` → `Create` → 连接 GitHub 仓库。
2. Build command 填 `npm run build`，Build output directory 填 `dist`。
3. 点击部署，`functions/api/ai-proxy.ts` 会自动作为 Pages Function 生效。
