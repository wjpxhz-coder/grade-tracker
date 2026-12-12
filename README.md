# 我们的成绩手账

一个只供两个人使用的私密成绩成长手账。前端部署在 GitHub Pages，登录、数据和私有试卷图片由 Supabase 托管。

## 功能

- **成绩趋势与策略罗盘**：总成绩与语文、数学、英语、生物、化学、物理趋势；分数/得分率与年级排名双图联动；共同目标虚线（`markLine`）与大考倒计时条；学科提分 ROI 四象限。
- **双人同频与暖心陪伴**：非内卷双人同频进步曲线与六科互补雷达/黄金结对卡片；试卷鼓励印章与短纸条；心得 1 级回复与字段级修改对比；顶栏双人空间动态抽屉。
- **AI 智能助力与订正台**：拍卷即建档（`scan-exam-scores`）、微信/教务文本一键拆科；支持缩放/旋转/多图切换的试卷对照订正台、逐条勾选「已攻克」并引用入心得；跨考试错题基因图谱与考前 5 分钟避坑清单；AI 阶段成长来信（`generate-growth-letter`）。
- **胶片回放与纪念输出**：动态成长回放剧场（支持成员切换与节点记忆条）、纯前端 2× 高清 PNG 成长纪念长图导出与 A4 打印回顾卡。
- **真·离线手账与双向灾备**：IndexedDB 本地只读快照（退出登录自动擦除），断网也能浏览历史轨迹与心得；分页防截断 Schema v2 全量 ZIP 导出、ZIP/JSON 校验恢复向导、CSV 模板生成与历史成绩批量导入。
- **隐私、安全与配置**：双人共有编辑与乐观锁冲突提示、共享/私密可见性隔离、30 天回收站（支持立即彻底删除）、头像与空间默认配置（默认参考人数与六科满分）、已登录自助修改口令、PWA 安装与浅/深色 Warm Ink Editorial 主题。

公开注册与多租户扩展不在当前版本中。

## 技术架构

- React、TypeScript、Vite 和 HashRouter
- Supabase Auth、PostgreSQL（RLS）、Private Storage 和 Cron
- GitHub Actions 构建并发布到 GitHub Pages

浏览器中只有 Supabase URL 和 publishable key；访问控制由数据库和 Storage 的 RLS 执行。`service_role`/secret key 只允许管理员在本机初始化或维护账号时使用。

## 本地运行

需要 Node.js 22.12+ LTS（或兼容的更新 LTS）和 npm。连接托管 Supabase 项目时不需要 Docker。

```powershell
npm ci
Copy-Item .env.example .env.local
```

编辑 `.env.local`，至少填写：

```dotenv
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_REPLACE_ME
VITE_TURNSTILE_SITE_KEY=0x4AAAAAA_REPLACE_ME
VITE_BASE_PATH=/
```

然后运行：

```powershell
npm run dev
```

提交前的本地检查与线上工作流一致：

```powershell
npm run typecheck
npm run test
npm run build
```

## 首次部署

1. 按 [部署指南](docs/deployment.md) 创建托管 Supabase 项目、应用迁移并初始化两个固定账号。
2. 在 GitHub 仓库中配置三个公开变量：`VITE_SUPABASE_URL`、`VITE_SUPABASE_PUBLISHABLE_KEY` 和 `VITE_TURNSTILE_SITE_KEY`（Cloudflare Turnstile Site Key），并在 Supabase Auth 服务端开启 Turnstile CAPTCHA 保护（配置配套 Secret Key）。
3. 将 GitHub Pages 的发布源设为 **GitHub Actions**，推送 `main` 分支。
4. 按 [运维指南](docs/operations.md) 验证权限、定时清理和首次导出。

工作流会在 PR 阶段运行 `ci.yml`（类型检查、单元测试与构建核查），并在 `main` 更新后由 `deploy.yml` 自动将静态产物发布到 GitHub Pages（线上绑定自定义域名 `https://chengji.kdns.fr/`，工作流固定 `VITE_BASE_PATH=/`）；任一步失败都不会替换现有站点。

## 安全约束

- 不要提交 `.env.local`、真实口令、成绩、图片或任何 Supabase 管理密钥。
- 不要给 `SUPABASE_SERVICE_ROLE_KEY` 添加 `VITE_` 前缀；所有 `VITE_` 变量都会进入浏览器构建产物。
- 不要把试卷图片放进 GitHub 仓库；应用只将优化后的图片写入私有 Storage bucket。
- 关闭 Supabase 的公开注册。即使误建了第三个 Auth 用户，没有共享空间成员资格也必须被 RLS 拒绝。
- 正式数据库的结构变更只通过 `supabase/migrations` 提交和部署，避免远端结构与迁移历史漂移。

## 文档

- [GitHub 部署与 PR 规范](deploy.md)
- [部署与双账号初始化](docs/deployment.md)
- [安全、备份、清理和密码重置](docs/operations.md)
- [Supabase 迁移与 Edge Functions](supabase/README.md)
