# Field Notes · 野外笔记

一个极简的笔记网页应用，同时带一个 VLESS over WebSocket 隧道端点，部署在
[Synteq Apps](https://synteq.com/apps) 免费档上（应用名 `field-notes`，落点 Dallas）。

## 功能

- `GET /`：笔记页面（中文界面，笔记保存在浏览器 localStorage）。
- `GET /health`：返回 `{"ok":true}`，供 Synteq 健康检查使用。
- `WebSocket <WS_PATH>`（默认 `/vless`）：VLESS 协议隧道，仅支持 TCP，
  握手校验 UUID，通过后把流量转发到目标地址并双向中继。

## 本地运行

```bash
npm install
UUID=<你的 UUID> PORT=3000 node server.js
# 再开一个终端测试隧道（需要能访问 example.com）：
UUID=<同一个 UUID> npm test
```

## 部署到 Synteq Apps

1. 在 Synteq 控制台新建应用，名字填 `field-notes`，落点选 Dallas TX。
2. 来源选 Connect GitHub，选本仓库 `happyfeilv/field-notes`（每次推送自动部署）。
   Synteq 从 GitHub 仓库构建：有 Dockerfile 时优先用 Dockerfile，否则自动检测语言。
3. **必须在应用的环境变量里设置 `UUID`**（一个随机 UUID，例如
   `node -e "console.log(require('crypto').randomUUID())"` 生成），
   再部署/重启。`UUID` 是隧道唯一的凭证，**绝不能写进代码、绝不能提交到仓库**。
   可选环境变量：`WS_PATH`（默认 `/vless`）。`PORT` 由 Synteq 自动注入，
   程序监听 `0.0.0.0:$PORT`，不要自己固定端口。
4. 健康检查：路径填 `/health`（或 `/`），应用启动后须在 60 秒内通过，
   否则实例会被认为不健康。

## 安全提醒

- 仓库里没有任何密钥；`.env` 已被 `.gitignore` 排除，永远不要提交。
- 生产用的 UUID 要和本地测试用的分开，泄露后立即在 Synteq 里换一个新的并重启应用。
- 免费档规格：0.25 vCPU / 512MB 内存 / 每月 250GB 流量，不要超用。
