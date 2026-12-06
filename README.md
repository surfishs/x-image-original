# X/Twitter 图片保存为 PNG

一个用于 X（Twitter）的 Tampermonkey 用户脚本：在推文图片上右键，直接保存 **CDN 上的真正原图**（`name=orig`，实测可达 4096px 级），需要时再在本地无损转成 PNG。

> 本仓库是该脚本的备份，只存放脚本本身，未改动任何代码行。

```
x-image-original.user.js   # 脚本本体（v2.0）
README.md                  # 本文件
```

## 安装

### 1. 先装用户脚本管理器

| 浏览器 | 推荐 |
| --- | --- |
| Chrome / Edge | [Tampermonkey](https://www.tampermonkey.net/) |
| Firefox | [Tampermonkey](https://addons.mozilla.org/firefox/addon/tampermonkey/) |
| Chromium 系 | [Violentmonkey](https://violentmonkey.github.io/) 亦可 |

### 2. 一键安装脚本

装好管理器后打开下面这个链接，Tampermonkey 会弹出安装页，点「安装」即可：

**https://raw.githubusercontent.com/surfishs/x-image-original/main/x-image-original.user.js**

安装页应显示：

- 名称：`X/Twitter 图片保存为 PNG`
- 版本：`2.0`
- 匹配站点：`https://x.com/*`、`https://twitter.com/*`
- 权限：`GM_xmlhttpRequest`，仅可连接 `pbs.twimg.com`

### 3. 手动安装（离线，或 raw 链接打不开时）

1. 打开脚本管理器 →「添加新脚本」
2. 清空模板内容，把本仓库 `x-image-original.user.js` 的全部内容粘贴进去
3. `Ctrl + S` 保存

### 4. 验证是否生效

刷新 x.com（安装后必须刷新一次），在推文图片上 **右键**，出现带「下载原图（推荐）」的自定义菜单即为生效。

## 使用

右键推文图片，选择：

| 菜单项 | 作用 |
| --- | --- |
| 下载原图（推荐） | 保存 CDN 返回的原始字节，文件名 `<图片ID>_<宽>x<高>.<扩展名>`，例如 `GK8a..._4096x2559.jpg` |
| 下载原图并转 PNG | 取同一张原图，在本地 canvas 无损编码为 PNG（不缩放、不重采样），体积通常明显变大 |
| 复制原图直链 | 把 `name=orig` 的原图地址复制到剪贴板，可粘到下载器或浏览器地址栏 |

细节：

- **按住 Shift 再右键** = 保留浏览器原生菜单（「图片另存为」「在新标签页打开」等）。
- 扩展名按服务端返回的 MIME 自动决定：`jpg` / `png` / `webp` / `gif` / `avif`。
- 只接管 `pbs.twimg.com` 上的作品图；`/emoji/`、`/hashflags/`、`/sprite/` 路径以及宽度小于 64px 的图不处理。
- 头像和卡片图（`/profile_images/`、`/card_img/`）不支持 `name=orig`（实测 404），会直接保存页面上的原地址。

## 为什么「原图」不是 1200 宽

X 的 CDN 由 `name` 参数决定返回哪一档，`format` 只影响格式。v1.0 的两个操作把图弄小了，v2.0 已修正。以下是脚本头部注释记录的实测数据（同一条推文图片）：

| 请求 | 实际返回 |
| --- | --- |
| `?format=png` | 1200×750（v1.0 拿到的，文件名却写着 4096） |
| `?format=png&name=orig` | 404（X 不支持 PNG + orig） |
| `?name=orig`，但路径无 `.jpg` 且无 `format` | 404 |
| `?format=jpg&name=orig` | 4096×2559（真正原图） |
| `?name=large` | 2048×1280 |

所以 v2.0 只把 `name` 换成 `orig`、保留其余参数，直接保存 CDN 返回的字节，不在浏览器里重编码；要 PNG 时才在本地对「原图字节」做无损转换。尺寸兜底顺序为 `orig` → `4096x4096` → `large` → 页面原地址，前一个失败自动退到下一个。

## 已知限制

- 仅支持图片，**不支持视频与 GIF**（X 上的 GIF 实际是 mp4）。
- 依赖右键菜单，触屏设备不适用。
- 部分推文的图片被平台限制了最高档；脚本会尽量取 `orig` / `4096` / `large` 中可用的最高一档，若宽度仍明显偏小，属平台限制而非脚本问题。
- 转 PNG 只是无损封装，不会凭空增加像素；想保留最小体积请用「下载原图」。

## 可调参数

脚本顶部 `CFG` 对象（改完需重新粘贴/重装脚本）：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `SIZE_CANDIDATES` | `['orig','4096x4096','large']` | 尺寸尝试顺序 |
| `NATIVE_MENU_ON_SHIFT` | `true` | Shift + 右键保留原生菜单 |
| `MIN_WIDTH` | `64` | 小于该宽度（px）的图不接管 |
| `SKIP_PATHS` | emoji / hashflags / sprite | 这些路径直接跳过 |
| `NO_ORIG_PATHS` | profile_images / card_img | 不支持 `orig` 的路径 |
| `DEBUG` | `false` | 设为 `true` 后控制台打印 `[XDL] ...` 调试日志 |

## 隐私

脚本只通过 `GM_xmlhttpRequest` 请求 `pbs.twimg.com`（脚本头部的 `@connect` 已把可连接域限定为该域名），不向其它域名发送数据，不收集、不上传任何信息。

## 版本记录

- **v2.0** — 修正原图获取逻辑（只改 `name`、保留 `format`）；PNG 改为对原图本地无损转换；新增「复制原图直链」、Shift 保留原生菜单、尺寸多档兜底、操作 toast 提示。
- **v1.0** — 初版。强制 `format=png` 并删除 `name`，导致 CDN 先把图缩到 1200 再转 PNG，实际拿不到原图。

## 许可

本项目基于 [MIT 许可证](LICENSE) 发布，Copyright (c) 2026 Surfish。

即：可以自由使用、修改、分发甚至商用，但需保留版权声明与许可声明，且作者不承担任何担保责任。
