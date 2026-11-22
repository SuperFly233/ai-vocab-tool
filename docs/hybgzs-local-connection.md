# 黑与白本机连接

本机连接已在 [Lexi 正式站](https://ai-vocab-tool.pages.dev/settings) 随 0.48.0 发布。运行本机进程的电脑须和浏览器所在的电脑相同。使用 Node.js 24.5 或更新版本。

从 Lexi 项目目录运行下列命令，然后在 PowerShell 的隐藏提示里粘贴黑与白 Claude Lite 分组令牌。运行期间保留窗口。

```powershell
.\scripts\start-hybgzs-local-relay.ps1 -ChatboxWeb
```

| 字段 | Lexi 正式站 | Chatbox 网页 |
| --- | --- | --- |
| URL 或 API 主机 | `http://127.0.0.1:17654/v1/chat/completions` | `http://127.0.0.1:17654/v1` |
| API 路径 | 已包含在 URL 里 | `/chat/completions` |
| API Key | 本机窗口显示的临时连接码 | 同一个临时连接码 |
| 模型 ID | `claude-sonnet-5-5` | `claude-sonnet-5-5` |

首次连接时，如 Edge 提示是否允许访问本机地址，可在确认页面域名后为该站点授权。重启进程会生成新连接码。有需要时，在 Lexi 的场景 AI 设置中选用这组配置，再运行内置图片能力验证。

本机进程只监听 `127.0.0.1`，只访问黑与白官方的模型列表和 Chat Completions 接口。关闭窗口后，临时连接码失效。用于直接连接官方 API 的令牌在启动提示里输入。保存前先测试连接，通过后选用这组配置。查词的生成阶段会显示「本机连接」。

## 其他设备

在支持 OpenAI 兼容 API 的原生客户端，可以用官方 Base URL `https://ai.hybgzs.com/v1`、Claude Lite 分组令牌和模型 `claude-sonnet-5-5`。如果客户端分别要求主机和路径，请检查它预览出的完整生成地址是 `https://ai.hybgzs.com/v1/chat/completions`。

手机网页访问 `127.0.0.1` 时只会访问手机自身。当前版本的本机连接只适合运行助手的电脑。通过 Lexi 设置同步而出现在手机上的本机配置暂不可选用。
