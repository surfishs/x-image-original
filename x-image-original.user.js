// ==UserScript==
// @name         X/Twitter 图片保存为 PNG
// @namespace    https://tampermonkey.net/
// @version      2.1
// @description  右键下载 X/Twitter 图片的真正原图：自动取 name=orig 保持原始格式与最大分辨率，可选本地无损转 PNG
// @match        https://twitter.com/*
// @match        https://x.com/*
// @grant        GM_xmlhttpRequest
// @connect      pbs.twimg.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

/*
 * 修复说明（v1.0 -> v2.0）
 * ------------------------------------------------------------------
 * v1.0 的两个致命操作：
 *   parsed.searchParams.set('format', 'png');   // 强制 CDN 转 PNG
 *   parsed.searchParams.delete('name');         // 删掉尺寸参数 <-- 主因
 *
 * 因为删掉了 name，CDN 回落到默认档（1200 宽）；再叠加 format=png，
 * 等于「先把原图缩到 1200，再转成 PNG」。canvas 一重编码，体积更大但
 * 像素一点没多 —— 这就是文件名写着 4096、实际只有 1200x750 的原因。
 *
 * 实测 pbs.twimg.com 的行为（GZnjwDfbIAAXC1Q 为例）：
 *   ?format=png                  -> 1200x750    （默认档，脚本原来拿到的）
 *   ?format=png&name=orig        -> 404         （X 不支持 PNG + orig）
 *   ?name=orig        （无后缀）  -> 404         （路径必须有 .jpg 或带 format）
 *   ?format=jpg&name=orig        -> 4096x2559   （真正的原图）
 *   ?name=orig        （.jpg ）   -> 4096x2559   （同上，字节完全一致）
 *   ?name=large                  -> 2048x1280
 *
 * 正确姿势：只把 name 换成 orig，保留 format 与其余参数，直接保存 CDN
 * 返回的原始字节，不要在浏览器里 canvas 重编码（重编码只会变大/掉质量）。
 * 想要 PNG 就在本地对「原图字节」做无损转换，而不是让 CDN 先缩再转。
 * ------------------------------------------------------------------
 */

(function () {
    'use strict';

    // ============ 配置 ============
    const CFG = {
        // 尺寸候选，按优先级从大到小。orig 是真原图，后面是兜底
        SIZE_CANDIDATES: ['orig', '4096x4096', 'large'],
        // 右键时按住 Shift 保留浏览器原生菜单
        NATIVE_MENU_ON_SHIFT: true,
        // 小于这个宽度的图（头像缩略、emoji 等）不接管
        MIN_WIDTH: 64,
        // 这些路径不是作品图，跳过
        SKIP_PATHS: ['/emoji/', '/hashflags/', '/sprite/'],
        // 头像/卡片图不支持 name=orig（实测 404），直接用原 src
        NO_ORIG_PATHS: ['/profile_images/', '/card_img/'],
        DEBUG: false
    };

    const log = (...a) => CFG.DEBUG && console.log('[XDL]', ...a);

    // ============ 样式 ============
    const CSS = `
    #xdl-menu {
        position: fixed; z-index: 2147483647; display: none;
        min-width: 218px; padding: 6px;
        background: #16181c; color: #e7e9ea;
        border: 1px solid #2f3336; border-radius: 12px;
        box-shadow: 0 8px 28px rgba(0,0,0,.55);
        font: 14px/1.4 -apple-system, "Segoe UI", "Microsoft YaHei", sans-serif;
        user-select: none;
    }
    #xdl-menu .xdl-item {
        padding: 9px 12px; border-radius: 8px; cursor: pointer;
        display: flex; align-items: center; gap: 9px; white-space: nowrap;
    }
    #xdl-menu .xdl-item:hover { background: #1d9bf0; color: #fff; }
    #xdl-menu .xdl-item .xdl-ico { width: 18px; text-align: center; opacity: .85; }
    #xdl-menu .xdl-sep { height: 1px; margin: 5px 8px; background: #2f3336; }
    #xdl-menu .xdl-info {
        padding: 6px 12px 4px; font-size: 11.5px; color: #71767b;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    #xdl-toast {
        position: fixed; left: 50%; bottom: 40px; transform: translateX(-50%);
        z-index: 2147483647; padding: 10px 18px; border-radius: 999px;
        background: rgba(0,0,0,.9); color: #fff; font: 13px/1.4 "Microsoft YaHei", sans-serif;
        box-shadow: 0 4px 18px rgba(0,0,0,.4); pointer-events: none;
        opacity: 0; transition: opacity .18s ease;
    }
    #xdl-toast.xdl-show { opacity: 1; }
    `;

    const styleEl = document.createElement('style');
    styleEl.textContent = CSS;
    document.head.appendChild(styleEl);

    // ============ DOM ============
    const menu = document.createElement('div');
    menu.id = 'xdl-menu';
    menu.innerHTML = `
        <div class="xdl-info" id="xdl-info">原图</div>
        <div class="xdl-item" data-act="orig">
            <span class="xdl-ico">⬇</span><span>下载原图（推荐）</span>
        </div>
        <div class="xdl-item" data-act="png">
            <span class="xdl-ico">⬇</span><span>下载原图并转 PNG</span>
        </div>
        <div class="xdl-sep"></div>
        <div class="xdl-item" data-act="copy">
            <span class="xdl-ico">🔗</span><span>复制原图直链</span>
        </div>
    `;
    document.body.appendChild(menu);

    const infoEl = menu.querySelector('#xdl-info');

    const toast = document.createElement('div');
    toast.id = 'xdl-toast';
    document.body.appendChild(toast);

    let toastTimer = null;
    function showToast(msg, ms = 2600) {
        toast.textContent = msg;
        toast.classList.add('xdl-show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => toast.classList.remove('xdl-show'), ms);
    }

    let currentImg = null;

    // ============ 识别图片 ============
    function getMediaImg(target) {
        if (!(target instanceof Element)) return null;
        const img = target.closest('img');
        if (!img) return null;

        const src = img.currentSrc || img.src || '';
        if (!src.includes('pbs.twimg.com')) return null;
        if (src.startsWith('blob:') || src.startsWith('data:')) return null;
        if (CFG.SKIP_PATHS.some(p => src.includes(p))) return null;
        if (img.naturalWidth && img.naturalWidth < CFG.MIN_WIDTH) return null;

        return img;
    }

    /**
     * 构造候选直链。
     * 关键：只把 name 换成 orig，不要动 format。
     *  - format=png 是错的：X 会把图缩到 1200 再转 PNG（v1.0 的元凶）
     *  - 删掉 format 也不安全：路径里没有 .jpg 后缀时，?name=orig 会 404
     *  - format 参数本身反映的是服务端存储的格式，保留它才对
     */
    function buildCandidates(src) {
        // 头像/卡片图这类路径改 name 只会 404，直接用原地址
        if (CFG.NO_ORIG_PATHS.some(p => src.includes(p))) return [src];

        const out = [];
        for (const size of CFG.SIZE_CANDIDATES) {
            try {
                const u = new URL(src);
                u.searchParams.set('name', size); // 只改这一个参数

                // 兜底：路径无扩展名且无 format 时，X 需要 format 才能定位文件
                const hasExt = /\.[a-z0-9]{2,5}$/i.test(u.pathname);
                if (!hasExt && !u.searchParams.has('format')) {
                    u.searchParams.set('format', 'jpg');
                }
                out.push(u.toString());
            } catch (e) { /* ignore */ }
        }
        // 兜底：原样
        out.push(src);
        return [...new Set(out)];
    }

    // ============ 网络 ============
    function gmGet(url) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                responseType: 'blob',
                timeout: 90000,
                onload: r => {
                    if (r.status >= 200 && r.status < 300 && r.response) resolve(r.response);
                    else reject(new Error(`HTTP ${r.status}`));
                },
                onerror: () => reject(new Error('network error')),
                ontimeout: () => reject(new Error('timeout'))
            });
        });
    }

    // 只取响应头的字节数，不下载图片本身
    const sizeCache = new Map();
    function headSize(url) {
        if (sizeCache.has(url)) return Promise.resolve(sizeCache.get(url));
        return new Promise((resolve) => {
            GM_xmlhttpRequest({
                method: 'HEAD',
                url,
                timeout: 6000,
                onload: r => {
                    const m = /content-length:\s*(\d+)/i.exec(r.responseHeaders || '');
                    const n = m ? parseInt(m[1], 10) : 0;
                    if (r.status >= 200 && r.status < 300 && n > 0) {
                        sizeCache.set(url, n);
                        resolve(n);
                    } else resolve(0);
                },
                onerror: () => resolve(0),
                ontimeout: () => resolve(0)
            });
        });
    }

    /** 按候选顺序探测，返回第一个可用档的字节数 */
    async function probeBestSize(src) {
        for (const url of buildCandidates(src)) {
            const n = await headSize(url);
            if (n > 0) return n;
        }
        return 0;
    }

    /** 依次尝试候选，返回第一个有效的图片 Blob 和它的尺寸 */
    async function fetchBestImage(src, onProgress) {
        const candidates = buildCandidates(src);
        const errors = [];

        for (let i = 0; i < candidates.length; i++) {
            const url = candidates[i];
            onProgress && onProgress(`正在获取 (${i + 1}/${candidates.length})…`);
            try {
                const blob = await gmGet(url);
                if (!blob || blob.size < 512) throw new Error(`太小 ${blob && blob.size}`);
                if (blob.type && !/^image\//.test(blob.type)) throw new Error(`不是图片 ${blob.type}`);

                const bmp = await loadBitmap(blob);
                const w = bmp.naturalWidth || bmp.width || 0;
                const h = bmp.naturalHeight || bmp.height || 0;
                log('候选成功', url, w, h, blob.size);
                if (w < 16 || h < 16) throw new Error('尺寸异常');

                return { blob, url, bmp, width: w, height: h };
            } catch (e) {
                log('候选失败', url, e.message);
                errors.push(`${url} -> ${e.message}`);
            }
        }
        throw new Error('全部候选均失败：\n' + errors.join('\n'));
    }

    /** blob -> ImageBitmap，失败则退回 <img>（两者都能直接喂给 drawImage） */
    function loadBitmap(blob) {
        if (typeof createImageBitmap === 'function') {
            return createImageBitmap(blob).catch(() => loadViaImg(blob));
        }
        return loadViaImg(blob);
    }

    function loadViaImg(blob) {
        return new Promise((resolve, reject) => {
            const url = URL.createObjectURL(blob);
            const im = new Image();
            im.onload = () => { setTimeout(() => URL.revokeObjectURL(url), 10000); resolve(im); };
            im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode failed')); };
            im.src = url;
        });
    }

    // ============ 保存 ============
    function sanitizeId(src) {
        try {
            const u = new URL(src);
            const seg = u.pathname.split('/').filter(Boolean).pop() || 'twitter-image';
            return seg.replace(/\.[a-z0-9]+$/i, '').replace(/[^\w\-]+/g, '_');
        } catch (_) { return 'twitter-image'; }
    }

    function extFrom(blob, src) {
        const map = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
        if (blob.type && map[blob.type]) return map[blob.type];
        const m = /\.([a-z0-9]+)(?:\?|$)/i.exec(src);
        return m ? m[1].toLowerCase() : 'jpg';
    }

    function humanSize(bytes) {
        if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
        return Math.round(bytes / 1024) + ' KB';
    }

    function saveBlob(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.style.display = 'none';
        document.body.appendChild(a);
        a.click();
        // 立即 revoke 在部分浏览器会截断下载，延迟释放
        setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 60000);
    }

    /** 对原图字节做本地无损 PNG 转换（不缩放、不重采样） */
    async function toPngBlob(bmp) {
        const w = bmp.naturalWidth || bmp.width;
        const h = bmp.naturalHeight || bmp.height;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(bmp, 0, 0);
        const out = await new Promise(res => canvas.toBlob(res, 'image/png'));
        if (!out) throw new Error('PNG 编码失败');
        return out;
    }

    // ============ 交互 ============
    function closeMenu() {
        menu.style.display = 'none';
        currentImg = null;
    }

    function openMenu(x, y, img) {
        currentImg = img;
        const src = img.currentSrc || img.src;
        // 先显示页面预览尺寸，真实原图大小由 HEAD 补齐
        const preview = `预览 ${img.naturalWidth}×${img.naturalHeight}`;
        infoEl.textContent = `${preview} · 保存原图`;

        // 后台探测将要下载的字节数：只发 HEAD，不下载图片本身
        probeBestSize(src).then(n => {
            if (!n || currentImg !== img || menu.style.display === 'none') return;
            infoEl.textContent = `${preview} · 原图 ${humanSize(n)}`;
        });

        menu.style.display = 'block';
        // 先显示再加宽度量位置，避免溢出
        const r = menu.getBoundingClientRect();
        const left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
        const top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
        menu.style.left = left + 'px';
        menu.style.top = top + 'px';
    }

    document.addEventListener('contextmenu', e => {
        const img = getMediaImg(e.target);
        if (!img) { closeMenu(); return; }
        if (CFG.NATIVE_MENU_ON_SHIFT && e.shiftKey) { closeMenu(); return; } // Shift = 原生菜单

        e.preventDefault();
        e.stopPropagation();
        openMenu(e.clientX, e.clientY, img);
    }, true);

    document.addEventListener('click', e => {
        if (!menu.contains(e.target)) closeMenu();
    }, true);

    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeMenu(); });

    menu.addEventListener('click', async e => {
        const item = e.target.closest('.xdl-item');
        if (!item || !currentImg) return;

        e.stopPropagation();
        e.preventDefault();

        const act = item.dataset.act;
        const src = currentImg.currentSrc || currentImg.src;
        const imgRef = currentImg;
        closeMenu();

        // 复制直链
        if (act === 'copy') {
            const url = buildCandidates(src)[0];
            try {
                await navigator.clipboard.writeText(url);
                showToast('已复制原图直链');
            } catch (_) {
                showToast('复制失败：' + url);
            }
            return;
        }

        const asPng = act === 'png';
        showToast('正在获取原图…', 60000);

        try {
            const best = await fetchBestImage(src, msg => showToast(msg, 60000));

            let blob = best.blob;
            let ext = extFrom(blob, best.url);

            if (asPng) {
                blob = await toPngBlob(best.bmp);
                ext = 'png';
            }

            const filename = `${sanitizeId(best.url)}_${best.width}x${best.height}.${ext}`;
            saveBlob(blob, filename);

            showToast(`已保存 ${best.width}×${best.height} ${ext.toUpperCase()} · ${humanSize(blob.size)}`);

            if (best.width < 1000 && imgRef) {
                console.warn('[XDL] 取到的原图宽度偏小，可能这条推文的原图已经被 X 限制。', best.url);
            }
        } catch (err) {
            console.error('[XDL]', err);
            showToast('原图下载失败：' + String(err.message).split('\n')[0], 5000);
        }
    });

    log('已注入 v2.1');
})();
