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

Chatbox 提供「导入提供方配置」时，可粘贴下列 JSON，再在设置里填 Lexi 专用连接码。[Chatbox 导入格式](https://github.com/chatboxai/chatbox-docs/blob/main/guides/providers/import-config.md) · [Chatbox 路径处理](https://github.com/chatboxai/chatbox/blob/main/src/shared/utils/llm_utils.ts)

```json
{
  "isCustom": true,
  "id": "custom-provider-lexi-hybgzs",
  "name": "黑与白 · Lexi 多端连接",
  "type": "openai",
  "iconUrl": "https://ai-vocab-tool.pages.dev/favicon.svg",
  "urls": { "website": "https://ai-vocab-tool.pages.dev" },
  "settings": {
    "apiHost": "https://ai-vocab-tool.pages.dev/api/hybgzs-connection/v1",
    "apiPath": "/chat/completions",
    "models": [
      { "modelId": "claude-sonnet-5-5", "type": "chat", "capabilities": ["vision"] }
    ]
  }
}
```

当前电脑的 Windows 任务名为 `Lexi Black and White Cloud Connection`。密码由 Windows 用户加密，后台任务用工作区 `tmp/hybgzs-runtime` 下的加密副本。自动任务在登录时启动；电脑休眠或脱网时网页会提示助手离线。真实黑与白令牌仅交给运行助手的设备，配置里的 Worker 连接码只授权这条转发线路。

Windows 任务通过 `scripts/run-hidden.vbs` 启动助手，无需保留终端窗口。2026-11-23 已停止旧的连接进程，确认静默任务重连后，正式站模型列表仍能返回 `claude-sonnet-5-5`。任务没有运行时间上限；进程以失败退出时，每隔一分钟重启，最多三次。普通网络断开由助手自行重连。若网页提示助手离线，在任务计划程序检查上述任务的状态和 `tmp/hybgzs-runtime/startup.log`。

2026-11-25 连线复发排查：使用同一个令牌和 `/v1/models`，Node 使用 Windows 用户配置中的代理时返回 `403` HTML（Ray `a600110c6d63f702-NRT`），仅将 `ai.hybgzs.com` 放入该进程的 `NO_PROXY` 后返回 `200` JSON。启动脚本现在保留既有例外并追加这个精确主机名，Windows 系统代理设置未改。重启静默任务后，正式站模型列表与流式生成均返回 `200`，生成请求编号 `20261125184704197319961tBIsz5w1`。

连接助手收到上游拦截页时，会标明请求已经抵达电脑助手，再由模型服务拒绝访问。上游提供格式有效的请求编号或 Cloudflare Ray ID 时，错误会附带该编号。拒绝页 HTML、内嵌数据和令牌不会显示在提示中。

2026-11-23 使用 Chatbox 网页来源 `https://web.chatboxai.app` 检查跨域许可。黑与白与 Lexi 入口均返回 `204`，黑与白只给 `https://ai.hybgzs.com` 放行，Lexi 入口给 Chatbox 来源放行。经 Lexi 入口和直连黑与白分别请求 `claude-sonnet-5-5`，均返回 `200`，响应体的 `model` 均为 `claude-sonnet-5-thinking`。黑与白直连请求编号为 `202611231712148429527455eEVQrYK`，实际模型版本有待黑与白确认。

[黑与白 11 月 6 日事故通报](https://linux.do/t/topic/3133739) 证实站方在 11 月初轮换密钥并引入防护，旧令牌会收到 `401`，新防护也曾导致 `401` 偏多。通报未记载浏览器跨域策略的变更时间；11 月 23 日的预检只证实实测时的跨域限制。

按 Chatbox 网页的来源和流式格式实测正式入口，收到 `200`、`OK`、`finish_reason: stop` 和 `[DONE]`。黑与白直连流式请求也返回 `200` 和 `OK`，有正文的事件没有 `model` 字段，请求编号 `202611232038212300996472xVIA3Qq`。转发器在补齐结束事件时会沿用请求中的模型名，这个名称不能验证上游实际版本。Chatbox 网页界面内的生成仍待验收。

正式站场景识图接口兼容性测试向同一入口发送一张只含随机六位数字的合成 PNG。请求填 `claude-sonnet-5-5`，返回 `200` 并读对六位数字，响应模型名为 `claude-sonnet-5-thinking`，请求编号 `20261123203951748628814Dy3VT369`。这次测试验证图片传输和基础识别，实际素材处理和保存流程仍待验收。

手机同步修复先发布到 [独立预览 f6ac77ee](https://f6ac77ee.ai-vocab-tool.pages.dev)，线上 201 个文件的 SHA-256 与构建包一致。随后发布到[正式站 0.48.1](https://ai-vocab-tool.pages.dev)，部署 `be0cad27`。正式首页加载 0.48.1，脚本哈希与构建包一致，未登录的同步请求返回 `401`，黑与白入口仍能返回模型列表。实体 iPhone 的历史及模型配置仍待验收。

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
