# 黑与白本机连接

当前预览在 [Lexi 本机连接候选](https://hybgzs-local-preview.ai-vocab-tool.pages.dev/)。本机进程须和浏览器在同一台电脑上。使用 Node.js 24.5 或更新版本。

从 Lexi 项目目录运行下列命令，然后在 PowerShell 的隐藏提示里粘贴黑与白 Claude Lite 分组令牌。运行期间保留窗口。

```powershell
.\scripts\start-hybgzs-local-relay.ps1 -PreviewOrigin https://hybgzs-local-preview.ai-vocab-tool.pages.dev -ChatboxWeb
```

| 字段 | Lexi 预览 | Chatbox 网页 |
| --- | --- | --- |
| URL 或 API 主机 | `http://127.0.0.1:17654/v1/chat/completions` | `http://127.0.0.1:17654/v1` |
| API 路径 | 已包含在 URL 里 | `/chat/completions` |
| API Key | 本机窗口显示的临时连接码 | 同一个临时连接码 |
| 模型 ID | `claude-sonnet-5-5` | `claude-sonnet-5-5` |

首次连接时，如 Edge 提示是否允许访问本机地址，可在确认页面域名后为该站点授权。重启进程会生成新连接码。有需要时，在 Lexi 的场景 AI 设置中选用这组配置，再运行内置图片能力验证。

本机进程只监听 `127.0.0.1`，只访问黑与白官方的模型列表和 Chat Completions 接口。关闭窗口后，临时连接码失效。用于直接连接官方 API 的令牌在启动提示里输入。网页允许来源以启动命令为准，公网 Lexi 正式页面须先发布支持本机连接的版本。
