// ==UserScript==
// @name         X/Twitter 原图下载
// @namespace    https://tampermonkey.net/
// @version      2.2
// @author       Surfish
// @description  右键下载 X/Twitter 图片的真正原图：自动取 name=orig 保持原始格式与最大分辨率，可选本地无损转 PNG
// @match        https://twitter.com/*
// @match        https://x.com/*
// @grant        GM_xmlhttpRequest
// @connect      pbs.twimg.com
// @connect      cdn.syndication.twimg.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    // ============ 配置 ============
    const CFG = {
        // 尺寸候选，按优先级从大到小。orig 是真原图，后面是兜底
        // 实测：orig 返回原字节；4096x4096 是边界框，常规图与 orig 等价；large 为 2048 宽；不带 name 时默认 1200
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
        <div class="xdl-item" data-act="all" id="xdl-all" style="display:none">
            <span class="xdl-ico">☰</span><span id="xdl-all-text">下载全部图片</span>
        </div>
        <div class="xdl-item" data-act="zip" id="xdl-zip" style="display:none">
            <span class="xdl-ico">📦</span><span id="xdl-zip-text">打包下载全部图片（ZIP）</span>
        </div>
        <div class="xdl-sep"></div>
        <div class="xdl-item" data-act="copy">
            <span class="xdl-ico">🔗</span><span>复制原图直链</span>
        </div>
    `;
    document.body.appendChild(menu);

    const infoEl = menu.querySelector('#xdl-info');
    const allItem = menu.querySelector('#xdl-all');
    const zipItem = menu.querySelector('#xdl-zip');
    const allText = menu.querySelector('#xdl-all-text');
    const zipText = menu.querySelector('#xdl-zip-text');

    const toast = document.createElement('div');
    toast.id = 'xdl-toast';
    document.body.appendChild(toast);

    let toastTimer = null;
    /** ms = 0 表示常驻，直到显式调用 hideToast() */
    function showToast(msg, ms = 2600) {
        toast.textContent = msg;
        toast.classList.add('xdl-show');
        clearTimeout(toastTimer);
        toastTimer = null;
        if (ms > 0) toastTimer = setTimeout(() => toast.classList.remove('xdl-show'), ms);
    }

    function hideToast() {
        clearTimeout(toastTimer);
        toastTimer = null;
        toast.classList.remove('xdl-show');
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

    /** 构造候选直链：只替换 name，保留 format 等其余参数（改错会让 CDN 先缩图或直接 404） */
    function buildCandidates(src) {
        // 头像/卡片图这类路径改 name 只会 404，直接用原地址
        if (CFG.NO_ORIG_PATHS.some(p => src.includes(p))) return [{ url: src, tag: '原图' }];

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
                const tag = size === 'orig' ? '原图' : size === '4096x4096' ? '4096 档' : `${size} 档`;
                out.push({ url: u.toString(), tag });
            } catch (e) { /* ignore */ }
        }
        // 兜底：原样
        out.push({ url: src, tag: '页面原地址' });

        // 去重：同一地址只保留首次出现的那档
        const seen = new Set();
        const uniq = [];
        for (const c of out) {
            if (seen.has(c.url)) continue;
            seen.add(c.url);
            uniq.push(c);
        }
        return uniq;
    }

    // ============ 网络 ============
    /** 下载整张图；onProgress(loaded, total) 用于进度提示，total 可能为 0（未知长度） */
    function gmGet(url, onProgress) {
        return new Promise((resolve, reject) => {
            GM_xmlhttpRequest({
                method: 'GET',
                url,
                responseType: 'blob',
                timeout: 90000,
                onprogress: r => onProgress && onProgress(r.loaded || 0, r.total || 0),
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
        for (const { url } of buildCandidates(src)) {
            const n = await headSize(url);
            if (n > 0) return n;
        }
        return 0;
    }

    /** 依次尝试候选，返回第一个有效的图片 Blob 和它的尺寸 */
    async function fetchBestImage(src, onStatus, onBytes) {
        const candidates = buildCandidates(src);
        const errors = [];

        for (let i = 0; i < candidates.length; i++) {
            const { url, tag } = candidates[i];
            if (i === 0) onStatus && onStatus('正在获取原图…');
            else onStatus && onStatus(`原图不可用，改试${tag}…`);
            try {
                const blob = await gmGet(url, onBytes);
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

    // ============ 推文信息 ============
    /** 从 pbs.twimg.com/media/<id> 里取媒体 ID */
    function mediaIdOf(src) {
        const m = /\/media\/([^/?#.]+)/.exec(src || '');
        return m ? m[1] : '';
    }

    function localDate(v) {
        const d = new Date(v);
        if (isNaN(d)) return '';
        const p = n => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
    }

    /** 推文 ID 的高 41 位是发布毫秒；取不到 <time> 时用它兜底 */
    function dateFromTweetId(id) {
        try {
            return localDate(Number((BigInt(id) >> 22n) + 1288834974657n));
        } catch (_) { return ''; }
    }

    /** 收集图片所属推文的作者、推文 ID、发布时间与图片序号 */
    function tweetContext(img) {
        const art = img.closest && img.closest('article');
        if (!art) return null;

        let href = '';
        const statusLink = art.querySelector('a[href*="/status/"]');
        if (statusLink) href = statusLink.getAttribute('href') || '';
        const sm = /\/status\/(\d+)/.exec(href);
        const id = sm ? sm[1] : '';

        let handle = '';
        const userLink = art.querySelector('[data-testid="User-Name"] a[href^="/"]') || statusLink;
        if (userLink) {
            const first = (userLink.getAttribute('href') || '').split('/').filter(Boolean)[0];
            if (first && first !== 'i') handle = first;
        }

        const timeEl = art.querySelector('time[datetime]');
        const date = (timeEl && localDate(timeEl.getAttribute('datetime'))) || dateFromTweetId(id);

        let index = '';
        const ids = [];
        for (const im of art.querySelectorAll('img[src*="pbs.twimg.com/media"]')) {
            const mid = mediaIdOf(im.currentSrc || im.src || '');
            if (mid && !ids.includes(mid)) ids.push(mid);
        }
        const self = mediaIdOf(img.currentSrc || img.src || '');
        if (self && ids.includes(self)) index = String(ids.indexOf(self) + 1);

        if (!handle && !id && !date) return null;
        return { handle, id, date, index };
    }

    /** 文件名：作者_日期_推文ID_序号_宽x高.扩展名；信息缺失时退回媒体 ID */
    function composeFilename(mediaId, ctx, width, height, ext) {
        const parts = [];
        if (ctx) {
            if (ctx.handle) parts.push(ctx.handle);
            if (ctx.date) parts.push(ctx.date);
            if (ctx.id) parts.push(ctx.id);
            if (ctx.index) parts.push(ctx.index);
        }
        if (!parts.length) parts.push(mediaId || 'twitter-image');
        parts.push(`${width}x${height}`);
        return parts.join('_').replace(/[^\w.-]+/g, '_') + '.' + ext;
    }

    /** 取整条推文的图片清单（公开接口，无需登录）；失败时由调用方用 DOM 兜底 */
    function fetchTweetMedia(tweetId) {
        if (mediaCache.has(tweetId)) return Promise.resolve(mediaCache.get(tweetId));
        return new Promise((resolve, reject) => {
            const token = ((Number(tweetId) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
            GM_xmlhttpRequest({
                method: 'GET',
                url: `https://cdn.syndication.twimg.com/tweet-result?id=${tweetId}&lang=en&token=${token}`,
                timeout: 15000,
                onload: r => {
                    if (r.status < 200 || r.status >= 300) return reject(new Error(`HTTP ${r.status}`));
                    try {
                        const j = JSON.parse(r.responseText || '{}');
                        const list = (j.mediaDetails || [])
                            .filter(m => m.type === 'photo' && m.media_url_https)
                            .map((m, i) => ({ url: m.media_url_https, index: i + 1 }));
                        if (!list.length) return reject(new Error('没有图片'));
                        mediaCache.set(tweetId, list);
                        resolve(list);
                    } catch (_) { reject(new Error('解析失败')); }
                },
                onerror: () => reject(new Error('network error')),
                ontimeout: () => reject(new Error('timeout'))
            });
        });
    }

    /** 页面 DOM 里的媒体图，作为接口失败时的兜底 */
    function domMediaList(img) {
        try {
            const art = img.closest && img.closest('article');
            if (!art || !art.querySelectorAll) return [];
            const ids = [];
            for (const im of art.querySelectorAll('img[src*="pbs.twimg.com/media"]')) {
                const mid = mediaIdOf(im.currentSrc || im.src || '');
                if (mid && !ids.includes(mid)) ids.push(mid);
            }
            return ids.map((id, i) => ({ url: `https://pbs.twimg.com/media/${id}?format=jpg&name=orig`, index: i + 1 }));
        } catch (_) { return []; }
    }

    function extFrom(blob, src) {
        const map = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'image/avif': 'avif' };
        if (blob.type && map[blob.type]) return map[blob.type];
        const m = /\.([a-z0-9]+)(?:\?|$)/i.exec(src);
        return m ? m[1].toLowerCase() : 'jpg';
    }

    function humanSize(bytes) {
        if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
        if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
        return bytes + ' B';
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

    // 只存储不压缩：JPEG/PNG 本身已压缩，deflate 几乎没有收益
    const crcTable = (() => {
        const t = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let c = i;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            t[i] = c >>> 0;
        }
        return t;
    })();

    function crc32(bytes) {
        let c = -1;
        for (let i = 0; i < bytes.length; i++) c = (c >>> 8) ^ crcTable[(c ^ bytes[i]) & 0xFF];
        return (c ^ -1) >>> 0;
    }

    function dosDateTime(d) {
        return {
            time: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
            date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
        };
    }

    /** 把多张图打成一个 ZIP（store 方式），避免浏览器拦连续下载 */
    async function makeZip(files) {
        const enc = new TextEncoder();
        const { time, date } = dosDateTime(new Date());
        const parts = [];
        const central = [];
        let offset = 0;

        for (const f of files) {
            const nameBytes = enc.encode(f.name);
            const data = new Uint8Array(await f.blob.arrayBuffer());
            const crc = crc32(data);

            const local = new Uint8Array(30 + nameBytes.length);
            const lv = new DataView(local.buffer);
            lv.setUint32(0, 0x04034B50, true);
            lv.setUint16(4, 20, true);
            lv.setUint16(6, 0x0800, true);  // 文件名用 UTF-8
            lv.setUint16(8, 0, true);       // store
            lv.setUint16(10, time, true);
            lv.setUint16(12, date, true);
            lv.setUint32(14, crc, true);
            lv.setUint32(18, data.length, true);
            lv.setUint32(22, data.length, true);
            lv.setUint16(26, nameBytes.length, true);
            lv.setUint16(28, 0, true);
            local.set(nameBytes, 30);
            parts.push(local, data);

            const cd = new Uint8Array(46 + nameBytes.length);
            const cv = new DataView(cd.buffer);
            cv.setUint32(0, 0x02014B50, true);
            cv.setUint16(4, 20, true);
            cv.setUint16(6, 20, true);
            cv.setUint16(8, 0x0800, true);
            cv.setUint16(10, 0, true);
            cv.setUint16(12, time, true);
            cv.setUint16(14, date, true);
            cv.setUint32(16, crc, true);
            cv.setUint32(20, data.length, true);
            cv.setUint32(24, data.length, true);
            cv.setUint16(28, nameBytes.length, true);
            cv.setUint32(42, offset, true);
            cd.set(nameBytes, 46);
            central.push(cd);

            offset += local.length + data.length;
        }

        let cdSize = 0;
        for (const c of central) cdSize += c.length;

        const eocd = new Uint8Array(22);
        const ev = new DataView(eocd.buffer);
        ev.setUint32(0, 0x06054B50, true);
        ev.setUint16(8, files.length, true);
        ev.setUint16(10, files.length, true);
        ev.setUint32(12, cdSize, true);
        ev.setUint32(16, offset, true);

        return new Blob([...parts, ...central, eocd], { type: 'application/zip' });
    }

    // ============ 交互 ============
    function closeMenu() {
        menu.style.display = 'none';
        currentImg = null;
    }

    /** 控制「下载全部」两行的显示与数量文案 */
    function setBatchItems(n) {
        const show = n > 1;
        if (allItem) {
            allItem.style.display = show ? 'flex' : 'none';
            if (allText) allText.textContent = `下载全部 ${n} 张（逐张保存）`;
        }
        if (zipItem) {
            zipItem.style.display = show ? 'flex' : 'none';
            if (zipText) zipText.textContent = `打包下载全部 ${n} 张（ZIP）`;
        }
    }

    function openMenu(x, y, img) {
        currentImg = img;
        try { imgCtx.set(img, tweetContext(img)); } catch (_) { imgCtx.set(img, null); }
        const src = img.currentSrc || img.src;
        // 先显示页面预览尺寸，真实原图大小由 HEAD 补齐
        const preview = `预览 ${img.naturalWidth}×${img.naturalHeight}`;
        infoEl.textContent = `${preview} · 保存原图`;

        // 批量下载入口：先用 DOM 能看到的数量占位，再由接口补全
        setBatchItems(0);
        mediaList.delete(img);
        const ctx = imgCtx.get(img);
        const domList = domMediaList(img);
        if (domList.length > 1) {
            mediaList.set(img, domList);
            setBatchItems(domList.length);
        }
        if (ctx && ctx.id) {
            fetchTweetMedia(ctx.id).then(list => {
                if (currentImg !== img || menu.style.display === 'none') return;
                mediaList.set(img, list);
                setBatchItems(list.length);
            }).catch(() => { /* DOM 列表已在上方兜底 */ });
        }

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

    // 同一张图同时只允许一个下载，避免重复点击存出多份
    const downloading = new Set();
    // 右键时的推文信息缓存，供下载完成时拼文件名
    const imgCtx = new WeakMap();
    // 当前图片所属推文的完整图片列表（接口或 DOM 提供）
    const mediaList = new WeakMap();
    // 按推文 ID 缓存媒体列表，避免反复请求
    const mediaCache = new Map();
    let batchBusy = false;

    async function runDownload(img, asPng) {
        const src = img.currentSrc || img.src;
        if (downloading.has(src)) {
            showToast('这张图正在下载中，请稍候…', 2400);
            return;
        }
        downloading.add(src);

        // 进度文字最多每 120ms 刷新一次，避免高频重排
        let lastPaint = 0;
        const paint = text => showToast(text, 0);
        const onBytes = (loaded, total) => {
            const now = Date.now();
            if (now - lastPaint < 120) return;
            lastPaint = now;
            if (total > 0) {
                const pct = Math.min(99, Math.floor(loaded / total * 100));
                paint(`正在下载 ${pct}% · ${humanSize(loaded)} / ${humanSize(total)}`);
            } else {
                paint(`正在下载 · ${humanSize(loaded)}`);
            }
        };

        try {
            paint('正在获取原图…');
            const best = await fetchBestImage(src, paint, onBytes);

            let blob = best.blob;
            let ext = extFrom(blob, best.url);

            if (asPng) {
                paint('正在转换为 PNG…');
                blob = await toPngBlob(best.bmp);
                ext = 'png';
            }

            const filename = composeFilename(sanitizeId(best.url), imgCtx.get(img), best.width, best.height, ext);
            saveBlob(blob, filename);

            showToast(`已保存 ${best.width}×${best.height} ${ext.toUpperCase()} · ${humanSize(blob.size)}`, 6000);

            if (best.width < 1000) {
                console.warn('[XDL] 取到的原图宽度偏小，可能这条推文的原图已经被 X 限制。', best.url);
            }
        } catch (err) {
            console.error('[XDL]', err);
            showToast('原图下载失败：' + String(err.message).split('\n')[0], 6000);
        } finally {
            downloading.delete(src);
        }
    }

    /** 下载整条推文的图片：逐张保存，或打包成一个 ZIP */
    async function runBatch(img, asZip) {
        if (batchBusy) { showToast('批量下载进行中，请稍候…', 2400); return; }
        const ctx = imgCtx.get(img) || {};
        let list = mediaList.get(img);
        if (!list || !list.length) {
            list = ctx.id
                ? await fetchTweetMedia(ctx.id).catch(() => domMediaList(img))
                : domMediaList(img);
        }
        if (!list || !list.length) { showToast('没有找到这条推文的图片', 4000); return; }

        batchBusy = true;
        const packed = [];
        let ok = 0;
        let fail = 0;

        try {
            for (let i = 0; i < list.length; i++) {
                const item = list[i];
                const idx = item.index || i + 1;
                const at = `（${i + 1}/${list.length}）`;
                showToast(`正在下载第 ${i + 1}/${list.length} 张…`, 0);
                try {
                    const best = await fetchBestImage(
                        item.url,
                        t => showToast(t + at, 0),
                        (loaded, total) => {
                            const pct = total > 0 ? Math.min(99, Math.floor((loaded / total) * 100)) : -1;
                            showToast(pct >= 0
                                ? `下载中 ${i + 1}/${list.length} · ${pct}% · ${humanSize(loaded)} / ${humanSize(total)}`
                                : `下载中 ${i + 1}/${list.length} · ${humanSize(loaded)}`, 0);
                        }
                    );
                    const ext = extFrom(best.blob, best.url);
                    const name = composeFilename(sanitizeId(best.url), { ...ctx, index: String(idx) }, best.width, best.height, ext);
                    if (asZip) packed.push({ name, blob: best.blob });
                    else saveBlob(best.blob, name);
                    ok++;
                } catch (err) {
                    console.error('[XDL] 批量下载失败', item.url, err);
                    fail++;
                }
            }

            if (asZip) {
                if (!packed.length) { showToast('全部下载失败，未生成压缩包', 5000); return; }
                showToast(`正在打包 ${packed.length} 张…`, 0);
                const zipBlob = await makeZip(packed);
                const stem = [ctx.handle, ctx.date, ctx.id].filter(Boolean).join('_') || 'twitter_images';
                saveBlob(zipBlob, `${stem}.zip`);
                showToast(`已打包 ${packed.length} 张${fail ? `，${fail} 张失败` : ''} · ${humanSize(zipBlob.size)}`, 6000);
            } else {
                showToast(fail ? `已保存 ${ok} 张，${fail} 张失败` : `已保存全部 ${ok} 张`, 6000);
            }
        } finally {
            batchBusy = false;
        }
    }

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
            const url = buildCandidates(src)[0].url;
            try {
                await navigator.clipboard.writeText(url);
                showToast('已复制原图直链');
            } catch (_) {
                showToast('复制失败：' + url);
            }
            return;
        }

        if (act === 'all') { runBatch(imgRef, false); return; }
        if (act === 'zip') { runBatch(imgRef, true); return; }

        runDownload(imgRef, act === 'png');
    });

    log('已注入 v2.2');
})();
