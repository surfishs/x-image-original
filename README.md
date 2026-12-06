# X/Twitter 图片保存为 PNG

在 X（Twitter）上右键推文图片，直接保存 **CDN 上的真正原图**（`name=orig`，实测可达 4096px 级），需要时再在本地无损转成 PNG。

适用页面：`https://x.com/*`、`https://twitter.com/*`（桌面浏览器 + 用户脚本管理器）。

## 功能

- **右键即用**：在推文图片上右键，弹出轻量菜单，不打断 X 的正常浏览。
- **保存真原图**：只把 CDN 的 `name` 参数换成 `orig`，直接保存服务端返回的原始字节，不在浏览器里重编码，不损失画质。
- **可选无损 PNG**：需要 PNG 时对原图做本地无损转换（不缩放、不重采样），不改变像素。
- **复制原图直链**：把 `name=orig` 的地址复制到剪贴板，方便交给下载器或浏览器。
- **多档兜底**：`orig` 不可用时依次退到 `4096x4096`、`large`、页面原地址，取到最高可用档。
- **显示将要下载的大小**：菜单里先给出页面预览尺寸，随后补上原图的文件大小（如「原图 691 KB」）；只发 HEAD 请求，不预下载图片。
- **文件名带真实分辨率**：保存为 `<图片ID>_<宽>x<高>.<扩展名>`，一眼能看出拿到的到底是不是原图。
- **不抢占原生操作**：按住 `Shift` 再右键，恢复浏览器自带菜单（图片另存为、新标签页打开等）。

## 安装

### 1. 安装用户脚本管理器

| 浏览器 | 推荐 |
| --- | --- |
| Chrome / Edge | [Tampermonkey](https://www.tampermonkey.net/) |
| Firefox | [Tampermonkey](https://addons.mozilla.org/firefox/addon/tampermonkey/) |
| Chromium 系 | [Violentmonkey](https://violentmonkey.github.io/) 亦可 |

### 2. 一键安装

装好管理器后打开下面链接，Tampermonkey 会弹出安装页，点「安装」：

**https://raw.githubusercontent.com/surfishs/x-image-original/main/x-image-original.user.js**

安装页应显示：

- 名称：`X/Twitter 图片保存为 PNG`
- 版本：`2.1`
- 匹配站点：`https://x.com/*`、`https://twitter.com/*`
- 权限：`GM_xmlhttpRequest`，仅可连接 `pbs.twimg.com`

### 3. 手动安装（离线，或一键链接打不开时）

1. 打开脚本管理器，选择「添加新脚本」；
2. 清空编辑器里的模板内容；
3. 把 `x-image-original.user.js` 的完整源码粘贴进去；
4. `Ctrl + S` 保存。

### 4. 确认生效

安装后**刷新 x.com**，在任意推文图片上右键，能弹出带「下载原图（推荐）」的菜单即为成功。

## 使用

右键推文图片，选择：

| 菜单项 | 作用 |
| --- | --- |
| 下载原图（推荐） | 保存 CDN 返回的原始字节，例如 `GK8a..._4096x2559.jpg` |
| 下载原图并转 PNG | 取同一张原图，在本地无损编码为 PNG，体积通常明显变大 |
| 复制原图直链 | 把 `name=orig` 的原图地址写入剪贴板 |

说明：

- 菜单顶部先显示当前图片的预览尺寸，随后补上将要下载的原图文件大小（HEAD 探测，不预下载图片）；取不到大小时保持「保存原图」。
- 扩展名按服务端返回的 MIME 决定：`jpg` / `png` / `webp` / `gif` / `avif`。
- 只处理 `pbs.twimg.com` 上的作品图；`/emoji/`、`/hashflags/`、`/sprite/` 等路径以及宽度小于 64px 的图片会被忽略。
- 头像与卡片图（`/profile_images/`、`/card_img/`）不支持 `name=orig`（实测会 404），此时直接保存页面上的图片地址。
- 下载与转换过程都有底部提示，失败会说明原因。

## 为什么「原图」不是 1200 宽

X 的 CDN 由 `name` 参数决定返回哪一档，`format` 只影响格式。早期版本强行加 `format=png` 并删掉 `name`，结果 CDN 先把图缩到 1200 再转 PNG，文件名写着 4096、实际只有 1200。v2.0 已修正，实测数据如下（同一条推文图片）：

| 请求 | 实际返回 |
| --- | --- |
| `?format=png` | 1200×750 |
| `?format=png&name=orig` | 404（X 不支持 PNG + orig） |
| `?name=orig`，但路径无 `.jpg` 且无 `format` | 404 |
| `?format=jpg&name=orig` | 4096×2559（真正原图） |
| `?name=large` | 2048×1280 |

因此正确的做法是：只替换 `name`、保留 `format` 等其余参数，直接保存 CDN 返回的字节；需要 PNG 时再在本地对原图做无损转换。

## 常见问题

**右键没有出现菜单？**
确认脚本已启用、当前页面是 x.com 或 twitter.com，并在安装后刷新过一次；宽度小于 64px 的图、emoji 等不会被接管。

**下载的图仍然偏小？**
部分推文的图片被平台限制了最高档，脚本会取 `orig` / `4096` / `large` 中可用的最高一档。若文件名里的分辨率明显偏小，通常是平台限制。

**PNG 比 JPG 还大？**
正常。PNG 是无损格式，转换只换封装、不增像素；想保留最小体积请用「下载原图」。

**和别的右键菜单类扩展冲突？**
按住 `Shift` 再右键可跳过本脚本，使用浏览器原生菜单。

**支持视频或 GIF 吗？**
不支持。脚本只处理静态图片；X 上的 GIF 实际以 mp4 播放，同理不在范围内。

## 可调参数

脚本顶部的 `CFG` 对象可按需修改（改完需重新保存脚本）：

| 参数 | 默认值 | 说明 |
| --- | --- | --- |
| `SIZE_CANDIDATES` | `['orig','4096x4096','large']` | 尺寸尝试顺序 |
| `NATIVE_MENU_ON_SHIFT` | `true` | Shift + 右键保留原生菜单 |
| `MIN_WIDTH` | `64` | 小于该宽度（px）的图不接管 |
| `SKIP_PATHS` | emoji / hashflags / sprite | 这些路径直接跳过 |
| `NO_ORIG_PATHS` | profile_images / card_img | 不支持 `orig` 的路径 |
| `DEBUG` | `false` | 设为 `true` 后控制台打印 `[XDL] ...` 调试日志 |

## 隐私

脚本只通过 `GM_xmlhttpRequest` 请求 `pbs.twimg.com`（`@connect` 已把可连接域限定为该域名），不向其它域名发送数据，不收集、不上传任何信息。打开菜单时会向该域名发送 HEAD 请求以读取文件大小，不下载图片内容。

## 版本记录

- **v2.1** — 菜单顶部提示去掉 `name=orig` 等实现细节，改为「预览 宽×高 · 保存原图」，并在后台用 HEAD 探测、补显原图文件大小（如「原图 691 KB」），不预下载图片；头像、卡片图等不走 `orig` 的图片也不会再看到失实提示。
- **v2.0** — 修正原图获取逻辑（只改 `name`、保留 `format`）；PNG 改为对原图本地无损转换；新增「复制原图直链」、Shift 保留原生菜单、多档尺寸兜底与操作提示。
- **v1.0** — 初版。强制 `format=png` 并删除 `name`，导致 CDN 先缩到 1200 再转 PNG，拿不到原图。

## 许可

本项目基于 [MIT 许可证](LICENSE) 发布，Copyright (c) 2026 Surfish。

可以自由使用、修改、分发甚至商用，但需保留版权声明与许可声明；软件按「原样」提供，作者不承担任何担保责任。
