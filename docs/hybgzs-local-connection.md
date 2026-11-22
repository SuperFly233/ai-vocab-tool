# 黑与白本机连接

## 手机和电脑访问同一个 Lexi 网站

多端连接使用黑与白 Claude Lite 额度。Windows 助手经 Lexi 正式域名主动连接 Cloudflare，Windows 再请求黑与白。手机和电脑浏览器打开同一个 Lexi 网站即可。Windows 必须保持开机、联网且不休眠；用户登录 Windows 后，任务计划程序启动助手。

在 Lexi 新增一个模型配置，名称可填「黑与白 · 多端 Sonnet 5.5」。

| 字段 | 多端配置 |
| --- | --- |
| API URL | `https://ai-vocab-tool.pages.dev/api/hybgzs-connection/v1/chat/completions` |
| API Key | Worker 专用连接码，见下面的复制方法 |
| Model | `claude-sonnet-5-5` |

专用连接码保存在当前 Windows 用户的加密配置。需要手动配置时，把它复制到剪贴板：

```powershell
$pairing = Import-Clixml (Join-Path $env:LOCALAPPDATA 'LexiModelConnection/cloud-pairing.xml')
$pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($pairing.ApiToken)
try { Set-Clipboard ([Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer) }
```

在页面点「测试连接」后保存，手机用同一 Lexi 账号同步这组配置。截图分析在场景 AI 设置中选择同一个配置，再点图片能力验证。使用 Chatbox 网页时，API 主机填 `https://ai-vocab-tool.pages.dev/api/hybgzs-connection/v1`，API 路径填 `/chat/completions`，填写同一连接码和模型 ID。

当前电脑的 Windows 任务名为 `Lexi Black and White Cloud Connection`。密码由 Windows 用户加密，后台任务用工作区 `tmp/hybgzs-runtime` 下的加密副本。自动任务在登录时启动；电脑休眠或脱网时网页会提示助手离线。真实黑与白令牌仅交给运行助手的设备，配置里的 Worker 连接码只授权这条转发线路。

部署验证于 2026-11-22 完成。正式站同域入口随 Pages 部署 `99232e33` 上线，拒绝无连接码和未许可网页来源。关闭交互调试进程后，Windows 任务独立将正式站 `smartphone` 请求交给黑与白，流式词条完整返回。已登录的 Lexi 页面已选用「黑与白 · 多端 Sonnet 5.5」，并显示云端同步完成。尚未使用实体 iPhone 验收。

## 单台电脑直接连接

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

手机网页访问 `127.0.0.1` 时只会访问手机自身。手机请使用上面的多端 HTTPS 配置。
