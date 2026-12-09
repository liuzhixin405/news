# 寰球快讯部署手册

> 最后更新：2026-12-09  
> 适用仓库：`https://github.com/liuzhixin405/news`  
> 本文只记录部署方式，不放 token、密码等敏感信息。

## 1. 部署拓扑

| 部分 | 平台 | 名称 / 地址 | 源码 |
|---|---|---|---|
| 前端 | Cloudflare Pages | 项目 `test`，自定义域名 `https://eiza.net`，预览域名 `https://test-8v2.pages.dev` | `frontend/index.html` |
| 后端 | Cloudflare Workers | Worker 服务 `news`，地址 `https://news.liuxing77dt.workers.dev` | `worker.js` + `wrangler.toml` |

补充说明：

- 前端是一个单文件页面，CSS、JS 全部内联在 `frontend/index.html` 中。
- 前端里的 `API_BASE` 写死为 `https://news.liuxing77dt.workers.dev`，见 `frontend/index.html` 顶部。
- **`wrangler.toml` 的 `name` 必须是 `news`**。如果写成别的名字，`wrangler deploy` 会部署到另一个 Worker，eiza.net 不会更新。历史上曾写成 `news-hub-api`，现已修正。
- 前端 Pages 项目和 Worker 是两个独立部署，只改其中一个时不需要动另一个。

## 2. 前端部署（eiza.net）

### 2.1 本地修改和预览

```bash
cd G:/github/news
python -m http.server 8765 --directory frontend
```

浏览器打开：

```text
http://127.0.0.1:8765/index.html
```

页面会直接请求线上 Worker；本地只影响 HTML/CSS/JS，不会影响线上 eiza.net。

### 2.2 控制台上传（推荐）

1. 打开 Cloudflare Dashboard → **Workers & Pages**。
2. 进入 Pages 项目 **`test`**。
3. 点 **管理部署** 或 **创建新部署**。
4. 把 `G:\github\news\frontend` 文件夹拖进上传区域。
5. 确认资产列表根目录显示的是 `index.html`，不是 `frontend/index.html`。
6. 部署到 **Production**。
7. 打开 `https://eiza.net`，按 `Ctrl+F5` 强制刷新。

> 如果上传后资产路径变成 `/frontend/index.html`，说明把外层文件夹也传进去了。重新部署时进入 `frontend` 文件夹，只拖 `index.html` 本身。

### 2.3 命令行部署

```bash
cd G:/github/news
npx wrangler login
npx wrangler pages deploy frontend --project-name=test
```

`wrangler login` 会打开浏览器授权；授权后第二条命令会把 `frontend` 目录内容作为站点根目录上传。

### 2.4 前端验证

```bash
curl -s https://eiza.net | head -n 5
```

浏览器打开 `https://eiza.net`，手机模式检查：

- 实时热榜应在主内容前面，不再被无图新闻埋在最底部。
- 无图条目应是紧凑文字卡，不显示占位图。
- 有图条目应正常显示图片；加载失败时不应出现破图。

## 3. 后端部署（Worker `news`）

### 3.1 本地修改和预览

```bash
cd G:/github/news
npm install
npm run dev
```

默认本地地址一般是 `http://127.0.0.1:8787`，以终端输出为准。

### 3.2 部署

```bash
cd G:/github/news
npx wrangler login
npm run deploy
```

`npm run deploy` 会使用 `wrangler.toml` 里的 `name = "news"`，部署到线上 Worker `news`。

如果控制台已经把这个 Worker 连接了 GitHub 自动部署，则 `git push` 到 `master` 后也可能自动发布；以 Cloudflare 的部署记录为准。无论哪种方式，部署后都要确认 Worker 名称仍是 `news`。

### 3.3 后端验证

```bash
curl -s https://news.liuxing77dt.workers.dev/api/health
curl -s https://news.liuxing77dt.workers.dev/api/categories
curl -s "https://news.liuxing77dt.workers.dev/api/news?cat=dev&limit=1"
```

检查点：

- `/api/health` 返回 `{"ok":true,...}`。
- 新闻条目有 `layout` 字段：`image` 或 `text`。
- 无图条目不应返回空 `img` 字段。
- 条目应带 `publishedAt`；`hot` 是排序后的 `0-100` 分。

## 4. 发布顺序

- **只改后端**：部署 Worker → 刷新 eiza.net（通常不需要重新部署前端）。
- **只改前端**：只上传 `frontend/index.html`。
- **前后端都改**：先部署 Worker，再部署 Pages，避免前端调用到旧接口。
- **改完代码**：先在本地验证，再 `git add`、`git commit`、`git push`。

## 5. 常见问题

### 5.1 部署后 eiza.net 没变化

1. `Ctrl+F5` 强制刷新，或用无痕窗口。
2. 确认 Pages 部署的是 **Production**，不是 Preview。
3. 确认资产列表根目录是 `index.html`。
4. 确认上传的是最新文件，文件大小约 33 KB。

### 5.2 Worker 返回 404 或 `error code: 1042`

通常是 Worker 名称或地址错了。线上正确地址：

```text
https://news.liuxing77dt.workers.dev
```

`news-hub-api.liuxing77dt.workers.dev` 不是当前线上服务，会返回 404。部署前检查 `wrangler.toml`：

```toml
name = "news"
```

### 5.3 Cloudflare 控制台打不开 / 一直加载

控制台需要登录，可能还会有人机验证。Cove 的受控浏览器无法接管已经登录的 Edge 会话；遇到这种情况需要手动在浏览器完成登录，或改用 `npx wrangler login`。

### 5.4 热榜在手机端又跑到底部了

检查 `frontend/index.html` 里的手机端媒体查询是否还在：

```css
@media(max-width:860px){
  .layout .aside{order:-1}
  ...
}
```

以及 `nCard()` 是否仍对 `it.layout === "text"` 使用 `.text-card` 紧凑卡。

## 6. `news-hub` 目录是否还有用

`G:\github\news-hub` 是早期的一套 Node/Express 后端方案，不是当前线上部署：

- 不是 git 仓库，没有版本历史。
- 目录里只有 `backend/server.js`、`backend/package.json`、`README.md`、`rsshub-docker-compose.yml`。
- README 里提到的 `frontend/index.html` 实际不存在。
- 当前 eiza.net 的前端调用的是 `https://news.liuxing77dt.workers.dev`，不是 `news-hub`。
- 当前仓库 `G:\github\news` 的 `worker.js` 已经覆盖了它的主要功能（分类、RSS/热榜聚合、缓存、正文提取）。

结论：**`news-hub` 对当前 eiza.net 没有作用，可以作为旧方案清理或归档。**

清理前建议确认两件事：

1. 是否还有旧的 Confluence 页面指向 `news-hub` 的 Node 后端；如果有，先迁移或保留。
2. 如果以后想自托管 RSSHub，先把 `rsshub-docker-compose.yml` 复制到 `G:\github\news\deploy\` 再删除，因为当前 Worker 仍然使用 `RSSHUB_BASE`，这个 compose 文件本身还有参考价值。

## 7. 相关文件

- 前端：`frontend/index.html`
- 后端：`worker.js`
- Worker 配置：`wrangler.toml`
- 本手册：`.local/DEPLOY.md`
