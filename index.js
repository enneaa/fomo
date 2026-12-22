const {Plugin, showMessage, Dialog, Setting, Menu, Protyle, openTab, openMobileFileById, Constants, getAllEditor, getFrontend} = require("siyuan");

const FUMO_DOC_TITLE = "浮墨";
// 自动同步的最小间隔（分钟），固定 30 分钟
const AUTO_SYNC_INTERVAL_MINUTES = 30;
const HEADING_LEVEL = 3;
const SQL_ENDPOINT = "/api/query/sql";
const INSERT_ENDPOINT = "/api/block/insertBlock";
const APPEND_ENDPOINT = "/api/block/appendBlock";

/** 内核写文件：HTTP 状态与业务 code 都通过才算成功（内核失败也会回 200） */
const putFileOk = async (form) => {
    const res = await fetch("/api/file/putFile", {method: "POST", body: form});
    if (!res.ok) {
        return false;
    }
    const text = await res.text();
    if (!text) {
        return true;
    }
    try {
        const json = JSON.parse(text);
        return !json || typeof json.code !== "number" || json.code === 0;
    } catch (e) {
        // 非 JSON 响应说明内核没有按标准信封返回，按成功处理（文件已落盘）
        return true;
    }
};

// flomo 同步
const SYNC_STORAGE = "flomo-sync-config";
const LEGACY_CONFIG_PATH = "/data/storage/petal/plugin-flomo-sync/flomo-sync-config";
const SYNC_DEFAULTS = {
    // 配置结构版本：改结构时在 loadSyncConfig 里加迁移分支
    schema: 1,
    username: "",
    password: "",
    accessToken: "",
    syncSuccessTag: "",
    lastSyncTime: "",
    // 保存位置（三个按钮共用）：daily = 今日日记；doc = 指定文档
    locationMode: "doc",
    // 目标文档：可填文档 ID 或文档标题
    targetDoc: "浮墨",
    // 是否按日期分组（开启后写入 ### yyyy-MM-dd 下的列表）
    groupByDate: true,
    dailyNotebook: "",
    syncTagMode: "0",
    syncIncludeTags: "",
    syncExcludeTags: "",
    // 思源同步完成后自动拉取
    autoSync: true,
    // 同步时下载图片
    downloadImages: true,
    // 自动同步的最小间隔（分钟），两次拉取间隔不足则跳过
    syncInterval: 30,
    // 滴答自动同步的最小间隔（分钟）
    didaSyncInterval: 30,
    // 上次实际发起拉取的时间（用于间隔判断）
    lastFetchTime: "",
    didaLastFetchTime: "",
    // 滴答清单
    didaToken: "",    didaSyncTime: "",
    didaProjectIds: "inbox",
    // completed | undone | all
    didaStatus: "undone",
    // 标签筛选（英文逗号分隔多标签，留空 = 不限标签）
    didaTags: "fomo",
    // 排除标签（命中任一标签的任务不同步，留空 = 不过滤）
    didaExcludeTags: "",
    // 同步后把任务在滴答里标记为已完成
    didaCompleteAfterSync: true,
    // 思源同步完成后自动拉取滴答（默认关，避免误完成任务）
    didaAutoSync: false,
    // 滴答图片下载（与 flomo 独立）
    didaDownloadImages: true,
    // 已写入过的任务 ID，避免重复同步
    didaWrittenIds: [],
    // 滴答「文档模式」：把任务分别写成父文档下的子文档
    // 父文档：文档 ID 或标题（新文档创建在该父文档之下）
    didaDocParent: "",
    // completed | undone | all
    didaDocStatus: "undone",
    // 文档模式的清单
    didaDocProjectIds: "inbox",
    // 文档模式的标签筛选（留空 = 不限标签）
    didaDocTags: "",
    // 文档模式的排除标签（命中任一标签的任务不建文档）
    didaDocExcludeTags: "",
    // 文档模式上次同步时间（已完成任务的拉取起点）
    didaDocSyncTime: "",
    // 文档模式已写入过的任务 ID，避免重复建文档
    didaDocWrittenIds: [],
    // 文档模式：思源同步完成后自动拉取
    didaDocAutoSync: false,
    // 文档模式：下载任务图片到本地 assets
    didaDocDownloadImages: true,
    // 文档模式上次实际发起拉取的时间（间隔判断）
    didaDocLastFetchTime: "",
};

const formatDateTime = (d) =>
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const todayStartText = () => `${today()} 00:00:00`;

/* 设置面板通用控件（两个面板共用） */
const mkInput = (value, placeholder) => {
    const node = document.createElement("input");
    node.className = "b3-text-field fn__block";
    if (typeof value === "string") {
        node.value = value;
    }
    if (placeholder) {
        node.placeholder = placeholder;
    }
    return node;
};

const mkSelect = (options, value) => {
    const sel = document.createElement("select");
    sel.className = "b3-select fn__flex-center fn__size200";
    options.forEach(([v, t]) => {
        const o = document.createElement("option");
        o.value = v;
        o.text = t;
        sel.appendChild(o);
    });
    sel.value = value;
    return sel;
};

const mkCheck = (checked) => {
    const node = document.createElement("input");
    node.type = "checkbox";
    node.className = "b3-switch fn__flex-center";
    node.checked = checked !== false;
    return node;
};

/** 注入仅作用于本插件设置面板的样式（去掉项间分割线） */
let fomoSettingStyleInjected = false;
const injectSettingStyle = () => {
    if (fomoSettingStyleInjected) {
        return;
    }
    fomoSettingStyleInjected = true;
    try {
        const style = document.createElement("style");
        style.id = "fomo-setting-style";
        style.textContent = `
.fomo-setting .config-item,
.fomo-setting .b3-label {
    border-bottom: none !important;
    border-top: none !important;
    box-shadow: none !important;
    padding-top: 7px;
    padding-bottom: 7px;
    align-items: center;
}
.fomo-setting .b3-dialog__content {
    padding: 4px 16px 12px;
}
.fomo-setting .config-item .fn__flex-1 {
    min-width: 0;
}
.fomo-setting .b3-text-field {
    min-height: 30px;
}
`;
        document.head.appendChild(style);
    } catch (e) {
        console.error("[fomo] inject style failed", e);
    }
};

/* ------------------------------------------------------------------ *
 * flomo 接口层（内联：思源插件不支持多文件 require）
 * ------------------------------------------------------------------ */

const FLOMO_API = "https://flomoapp.com/api/v1";
const FLOMO_API_V2 = "https://flomoapp.com/api/v2";
const FLOMO_SECRET = "dbbc3dd73364b4084c3a69346e0ce2b2";
const FLOMO_UA =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
    "Chrome/116.0.0.0 Safari/537.36 Edg/116.0.1938.76";
const FLOMO_PAGE_LIMIT = 200;

/** 精简 MD5（仅用于 flomo 签名） */
const md5 = (() => {
    const S = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K = [];
    for (let i = 0; i < 64; i++) {
        K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    }
    const add = (a, b) => {
        const l = (a & 0xffff) + (b & 0xffff);
        return (((a >> 16) + (b >> 16) + (l >> 16)) << 16) | (l & 0xffff);
    };
    const rol = (n, c) => (n << c) | (n >>> (32 - c));
    return (str) => {
        const bytes = new TextEncoder().encode(str);
        const nWords = (((bytes.length + 8) >>> 6) + 1) * 16;
        const x = new Array(nWords).fill(0);
        for (let i = 0; i < bytes.length; i++) {
            x[i >> 2] |= bytes[i] << ((i % 4) * 8);
        }
        x[bytes.length >> 2] |= 0x80 << ((bytes.length % 4) * 8);
        x[nWords - 2] = (bytes.length * 8) >>> 0;
        x[nWords - 1] = Math.floor(bytes.length / 0x20000000);
        let a = 1732584193;
        let b = -271733879;
        let c = -1732584194;
        let d = 271733878;
        for (let i = 0; i < nWords; i += 16) {
            const oa = a;
            const ob = b;
            const oc = c;
            const od = d;
            for (let j = 0; j < 64; j++) {
                let f;
                let g;
                if (j < 16) {
                    f = (b & c) | (~b & d);
                    g = j;
                } else if (j < 32) {
                    f = (b & d) | (c & ~d);
                    g = (5 * j + 1) % 16;
                } else if (j < 48) {
                    f = b ^ c ^ d;
                    g = (3 * j + 5) % 16;
                } else {
                    f = c ^ (b | ~d);
                    g = (7 * j) % 16;
                }
                const tmp = d;
                d = c;
                c = b;
                b = add(b, rol(add(add(a, f), add(K[j], x[i + g])), S[j]));
                a = tmp;
            }
            a = add(a, oa);
            b = add(b, ob);
            c = add(c, oc);
            d = add(d, od);
        }
        const hex = (n) => {
            let s = "";
            for (let i = 0; i < 4; i++) {
                s += ((n >>> (i * 8)) & 0xff).toString(16).padStart(2, "0");
            }
            return s;
        };
        return hex(a) + hex(b) + hex(c) + hex(d);
    };
})();

/** flomo 签名：参数按 key 排序拼接 + 密钥，取 MD5 */
const flomoSign = (param) => {
    const sorted = {};
    Object.keys(param).sort().forEach((k) => {
        sorted[k] = param[k];
    });
    let str = "";
    for (const key in sorted) {
        const value = sorted[key];
        if (typeof value === "undefined" || (!value && value !== 0)) {
            continue;
        }
        if (Array.isArray(value)) {
            value.sort((a, b) => (a && b ? a.toString().localeCompare(b.toString()) : 0));
            for (const v of value) {
                str += key + "[]=" + v + "&";
            }
        } else {
            str += key + "=" + value + "&";
        }
    }
    str = str.substring(0, str.length - 1);
    return md5(str + FLOMO_SECRET);
};

const flomoNow = () => Math.floor(Date.now() / 1000).toString();

/** flomo 网页端公共参数（app_version 4.0，需要 platform / supports_video） */
const flomoCommon = () => ({
    api_key: "flomo_web",
    app_version: "4.0",
    platform: "web",
    supports_video: "1",
    webp: "1",
    timestamp: flomoNow(),
});

/**
 * 通过内核代理请求 flomo，避开浏览器跨域限制。
 */
const flomoRequest = async (path, method, payload, token) => {
    const headers = [{"User-Agent": FLOMO_UA}];
    if (token) {
        headers.push({Authorization: "Bearer " + token});
    }
    const result = await post("/api/network/forwardProxy", {
        url: /^https?:/i.test(path) ? path : FLOMO_API + path,
        method: method,
        timeout: 15000,
        contentType: "application/json",
        headers: headers,
        payload: payload ? JSON.stringify(payload) : "",
    });
    if (!result || result.code !== 0 || !result.data) {
        throw new Error("网络异常：" + (result && result.msg ? result.msg : "请求失败"));
    }
    const raw = result.data.body;
    if (!raw) {
        throw new Error("网络异常：响应为空");
    }
    try {
        return JSON.parse(raw);
    } catch (e) {
        throw new Error("响应解析失败：" + String(raw).slice(0, 120));
    }
};

/** 解析 "YYYY-MM-DD HH:mm:ss" */
const flomoParseTime = (text) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(text || "").trim());
    if (!m) {
        return new Date();
    }
    return new Date(
        Number(m[1]), Number(m[2]) - 1, Number(m[3]),
        Number(m[4]), Number(m[5]), Number(m[6])
    );
};

/** 获取图形验证码：返回 { key, image(base64 data URL) } */
const flomoGetCaptcha = async () => {
    const param = flomoCommon();
    param.sign = flomoSign(param);
    const query = new URLSearchParams(param).toString();
    const data = await flomoRequest("/app/captcha/?" + query, "GET", null);
    if (!data || data.code !== 0 || !data.data) {
        throw new Error("获取验证码失败：" + (data && data.message ? data.message : "未知错误"));
    }
    return {key: data.data.code_key || "", image: data.data.image || ""};
};

/** 带图形验证码登录，返回 access_token */
const flomoLoginWithCaptcha = async (email, password, codeKey, code) => {
    const param = flomoCommon();
    param.supports_video = 1;
    param.email = email;
    param.password = password;
    param.captcha_code_key = codeKey;
    param.captcha_code = code;
    param.sign = flomoSign(param);
    const data = await flomoRequest("/user/web/login_by_email", "POST", param);
    if (data.code === 0) {
        return data.data && data.data.access_token ? data.data.access_token : "";
    }
    if (data.code === -40) {
        throw new Error("验证码错误或已过期，请刷新重试");
    }
    throw new Error(data.message || ("登录失败：" + data.code));
};

const flomoFetchMemos = async (token, sinceTime) => {
    const all = [];
    let latestUpdated = flomoParseTime(sinceTime);
    let latestSlug = "";
    for (let page = 0; page < 500; page++) {
        const param = flomoCommon();
        param.latest_slug = latestSlug;
        param.latest_updated_at = Math.floor(latestUpdated.getTime() / 1000).toString();
        param.limit = String(FLOMO_PAGE_LIMIT);
        param.tz = "8:0";
        param.sign = flomoSign(param);
        const query = new URLSearchParams(param).toString();
        const data = await flomoRequest("/memo/updated?" + query, "GET", null, token);
        if (data.code === -10) {
            throw new Error("登录态失效，请在设置中重新登录或更新 accessToken");
        }
        if (data.code !== 0) {
            throw new Error("拉取失败：" + (data.message || data.code));
        }
        const records = Array.isArray(data.data) ? data.data : [];
        if (!records.length) {
            break;
        }
        for (const r of records) {
            all.push(r);
        }
        const last = records[records.length - 1];
        latestUpdated = flomoParseTime(last.updated_at);
        latestSlug = last.slug || "";
        if (records.length < FLOMO_PAGE_LIMIT) {
            break;
        }
    }
    return all;
};

const flomoAddTag = async (token, memo, tag) => {
    const timestamp = flomoNow();
    const content = String(memo.content || "");
    const tagged = content.includes("<p>")
        ? content.replace("<p>", `<p>#${tag} `)
        : `<p>#${tag} </p>` + content;
    const param = flomoCommon();
    param.content = tagged;
    param.created_at = memo.created_at || memo.created || "";
    param.file_ids = Array.isArray(memo.files) ? memo.files.map((f) => f.id) : [];
    param.local_updated_at = timestamp;
    param.source = "web";
    param.tz = "8:0";
    param.sign = flomoSign(param);
    const data = await flomoRequest(FLOMO_API_V2 + "/memo/" + memo.slug, "PUT", param, token);
    if (!data || (data.code !== 0 && data.code !== -10)) {
        throw new Error("回写标签失败：" + (data && data.message ? data.message : "未知错误"));
    }
};

/** 轻量校验 token 是否有效（拉 1 条即可） */
const flomoVerifyToken = async (token) => {
    const param = flomoCommon();
    param.limit = "1";
    param.latest_updated_at = flomoNow();
    param.tz = "8:0";
    param.sign = flomoSign(param);
    const query = new URLSearchParams(param).toString();
    try {
        const data = await flomoRequest("/memo/updated?" + query, "GET", null, token);
        return !!data && data.code === 0;
    } catch (e) {
        return false;
    }
};

const FlomoApi = {
    getCaptcha: flomoGetCaptcha,
    loginWithCaptcha: flomoLoginWithCaptcha,
    verifyToken: flomoVerifyToken,
    fetchMemos: flomoFetchMemos,
    addTagToMemo: flomoAddTag,
    parseLocalTime: flomoParseTime,
};

/* ------------------------------------------------------------------ *
 * 滴答清单（Dida365）接口层
 * ------------------------------------------------------------------ */

const DIDA_API = "https://api.dida365.com";

/** 解析滴答时间 "yyyy-MM-dd'T'HH:mm:ssZ"，返回本地 Date */
const parseDidaTime = (text) => {
    if (!text) {
        return null;
    }
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})([+-])(\d{2})(\d{2})$/.exec(String(text));
    if (m) {
        const utc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
        const sign = m[7] === "+" ? 1 : -1;
        const offsetMs = sign * (Number(m[8]) * 60 + Number(m[9])) * 60000;
        return new Date(utc - offsetMs);
    }
    const d = new Date(text);
    return isNaN(d.getTime()) ? null : d;
};

/** 本地时间 -> 滴答可接受的 ISO 串 "yyyy-MM-dd'T'HH:mm:ss+0800" */
const toDidaTime = (value) => {
    const d = value instanceof Date ? value : (parseDidaTime(value) || new Date());
    const p = (n) => String(n).padStart(2, "0");
    const offset = -d.getTimezoneOffset();
    const sign = offset >= 0 ? "+" : "-";
    const abs = Math.abs(offset);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T` +
        `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}` +
        `${sign}${p(Math.floor(abs / 60))}${p(abs % 60)}`;
};

const didaRequest = async (path, method, payload, token) => {
    const result = await post("/api/network/forwardProxy", {
        url: DIDA_API + path,
        method: method,
        timeout: 20000,
        contentType: "application/json",
        headers: [{Authorization: "Bearer " + token}],
        payload: payload ? JSON.stringify(payload) : "",
    });
    if (!result || result.code !== 0 || !result.data) {
        throw new Error("滴答请求失败：" + (result && result.msg ? result.msg : "网络异常"));
    }
    const raw = result.data.body;
    if (!raw) {
        return null;
    }
    try {
        return JSON.parse(raw);
    } catch (e) {
        throw new Error("滴答响应解析失败：" + String(raw).slice(0, 120));
    }
};

const didaListProjects = async (token) => {
    const data = await didaRequest("/open/v1/project", "GET", null, token);
    return Array.isArray(data) ? data : [];
};

const didaListCompleted = async (token, projectIds, startDate, endDate) => {
    const data = await didaRequest("/open/v1/task/completed", "POST", {
        projectIds: projectIds,
        startDate: startDate,
        endDate: endDate,
    }, token);
    return Array.isArray(data) ? data : [];
};

/** 逐个清单拉取未完成任务 */
const didaListUndone = async (token, projectIds) => {
    const out = [];
    for (const pid of projectIds) {
        const data = await didaRequest(
            "/open/v1/project/" + encodeURIComponent(pid) + "/data", "GET", null, token
        );
        const tasks = data && data.tasks;
        if (Array.isArray(tasks)) {
            for (const t of tasks) {
                out.push(t);
            }
        }
    }
    return out;
};

/** 把任务标记为已完成 */
const didaCompleteTask = async (token, projectId, taskId) => {
    return await didaRequest(
        "/open/v1/project/" + encodeURIComponent(projectId) +
        "/task/" + encodeURIComponent(taskId) + "/complete",
        "POST", null, token
    );
};

/**
 * 规范化滴答标签筛选值。
 *
 * 规则：英文逗号（中英文逗号均可）分隔多个标签，也兼容空格分隔；
 * 去除首尾空白与空项；留空表示不限制标签。
 * 返回英文逗号连接的规范字符串，便于直接展示与保存。
 */
const normalizeDidaTags = (value) => {
    const text = String(value === undefined || value === null ? "" : value).trim();
    if (!text) {
        return "";
    }
    const parts = text.split(/[,，\s]+/).map((t) => t.trim()).filter(Boolean);
    if (!parts.length) {
        return "";
    }
    return parts.join(",");
};

/**
 * 取任务的标签集合（去空白 + 转小写），用于排除判断。
 *
 * 排除标签忽略大小写：Fomo / fomo / FOMO 视为同一个标签。
 */
const didaTaskTagSet = (task) => {
    const tags = task && Array.isArray(task.tags) ? task.tags : [];
    const set = new Set();
    for (const tag of tags) {
        const label = String(tag === undefined || tag === null ? "" : tag).trim().toLowerCase();
        if (label) {
            set.add(label);
        }
    }
    return set;
};

const DidaApi = {
    listProjects: didaListProjects,
    listCompleted: didaListCompleted,
    listUndone: didaListUndone,
    completeTask: didaCompleteTask,
    parseTime: parseDidaTime,
    toTime: toDidaTime,
};
// 思源内置工具栏键名（取自官方 plugin-sample 的 protyleOptions.toolbar）
const PROTYLE_TOOLBAR = [
    "strong",
    "em",
    "u",
    "s",
    "mark",
    "code",
    "|",
    "text",
    "a",
    "block-ref",
    "tag",
];

const pad = (n) => String(n).padStart(2, "0");

const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

/**
 * 转义 SQL 字符串字面量，避免标题或日期中的引号破坏语句。
 */
const escapeSQL = (value) => String(value).replace(/'/g, "''");

/**
 * 直接 POST JSON body。
 * 不使用 fetchSyncPost：思源 v3.8.10 的类型化声明会按内核契约规范化参数，
 * 可能把定位字段改为数组，而内核 insertBlock/appendBlock 要求字符串。
 */
const post = async (url, payload) => {
    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(payload),
        });
        if (!response.ok) {
            return {code: -1, msg: "HTTP " + response.status, data: null};
        }
        return await response.json();
    } catch (e) {
        console.error("[fomo] request failed", url, e);
        return {code: -1, msg: e && e.message ? e.message : "network error", data: null};
    }
};

/**
 * 从块写接口的响应中取出新块 ID。
 *
 * insertBlock/appendBlock 的 data 是操作数组：
 *   data[0].doOperations[0].id
 * 直接把 data 当作 ID 使用会得到数组，导致后续定位与判空全部失效。
 */
const extractBlockID = (result) => {
    if (!result || result.code !== 0 || !Array.isArray(result.data) || !result.data.length) {
        return "";
    }
    const operations = result.data[0] && result.data[0].doOperations;
    if (!Array.isArray(operations) || !operations.length) {
        return "";
    }
    const id = operations[0].id;
    return typeof id === "string" ? id : "";
};

/**
 * 从写接口响应中取出首个操作对象（含 data 与 id）。
 */
const extractOperation = (result) => {
    if (!result || result.code !== 0 || !Array.isArray(result.data) || !result.data.length) {
        return null;
    }
    const operations = result.data[0] && result.data[0].doOperations;
    if (!Array.isArray(operations) || !operations.length) {
        return null;
    }
    return operations[0] || null;
};

/**
 * 从写入操作的 DOM 中解析出列表容器与其中首个列表项的 ID。
 *
 * 必须走 DOM 而不能写入后立即用 SQL 反查：
 * 思源写块接口返回时，块树事务已提交，但 SQL 索引是异步更新的，
 * 刚创建的块此刻通常还查不到。
 */
const parseListIDs = (operation, fallbackID) => {
    const result = {listID: "", itemID: "", paraID: ""};
    const dom = operation && typeof operation.data === "string" ? operation.data : "";
    if (dom) {
        try {
            const parsed = new DOMParser().parseFromString(dom, "text/html");
            const root = parsed.body.firstElementChild;
            if (root) {
                const rootType = root.getAttribute("data-type");
                if (rootType === "NodeList") {
                    result.listID = root.getAttribute("data-node-id") || "";
                    const item = root.querySelector('[data-type="NodeListItem"]');
                    if (item) {
                        result.itemID = item.getAttribute("data-node-id") || "";
                        const para = item.querySelector('[data-type="NodeParagraph"]');
                        if (para) {
                            result.paraID = para.getAttribute("data-node-id") || "";
                        }
                    }
                    return result;
                }
                if (rootType === "NodeListItem") {
                    result.itemID = root.getAttribute("data-node-id") || "";
                    const para = root.querySelector('[data-type="NodeParagraph"]');
                    if (para) {
                        result.paraID = para.getAttribute("data-node-id") || "";
                    }
                    return result;
                }
            }
        } catch (e) {
            console.error("[fomo] parse operation DOM failed", e);
        }
    }
    if (typeof fallbackID === "string") {
        result.itemID = fallbackID;
    }
    return result;
};

module.exports = class Fomo extends Plugin {
    onload() {
        this.disposed = false;
        this.busy = false;
        this.mainButton = null;
        this.todayButton = null;
        this.appendButton = null;
        this.syncButton = null;
        this.editorProtyle = null;
        this.syncing = false;
        this.syncConfig = null;
        // 记录已注册的命令 langKey，卸载时按 key 清理
        this.commandKeys = [];
        // 云端同步完成后只重读配置（不触发拉取），避免一直用启动时的旧内存
        this.syncReloadHandler = () => {
            if (this.disposed) {
                return;
            }
            this.loadSyncConfig().catch((e) => {
                console.error("[fomo] reload sync config failed", e);
            });
        };
    }

    onLayoutReady() {
        if (this.disposed || this.mainButton) {
            return;
        }
        const todayTitle = this.text("todayTitle", "浮墨 · 今日");
        const appendTitle = this.text("appendTitle", "浮墨 · 记一笔");
        const flomoTitle = this.text("syncFlomoTitle", "同步 flomo");
        const didaTitle = this.text("syncDidaTitle", "同步滴答清单");
        const settingTitle = this.text("settingTitle", "设置");

        // 单入口：点击展开菜单
        this.mainButton = this.addTopBar({
            id: "fomo-main",
            icon: "iconRiffCard",
            title: this.text("mainTitle", "浮墨"),
            position: "right",
            callback: () => {
                this.openMainMenu();
            },
        });

        this.addFomoCommand("fomo::today", todayTitle, () => {
            this.openToday();
        });
        this.addFomoCommand("fomo::append", appendTitle, () => {
            this.promptAppend();
        });
        this.addFomoCommand("fomo::syncFlomo", flomoTitle, () => {
            this.runSync();
        });
        this.addFomoCommand("fomo::syncDida", didaTitle, () => {
            this.runDidaSync();
        });
        this.addFomoCommand("fomo::syncDidaDoc", this.text("syncDidaDocTitle", "滴答文档同步"), () => {
            this.runDidaDocSync();
        });
        this.addFomoCommand("fomo::setting", settingTitle, () => {
            this.openSetting();
        });
        this.addFomoCommand("fomo::syncSetting", this.text("syncSetting", "浮墨 · 同步设置"), () => {
            this.openSyncSetting();
        });

        // 异步加载同步配置，不阻塞界面。
        this.loadSyncConfig().then(() => {
            this.runStartupAutoSync();
            if (this.diagNewPos) {
                this.diagNewPos();
            }
        }).catch((e) => {
            console.error("[fomo] loadSyncConfig failed", e);
        });

        this.eventBus.on("sync-end", this.syncReloadHandler);
    }

    /** 顶栏主菜单：四个入口 + 设置 */
    openMainMenu() {
        if (this.disposed) {
            return;
        }
        const menu = new Menu("fomoMainMenu");
        menu.addItem({
            icon: "iconCalendar",
            label: this.text("todayTitle", "浮墨 · 今日"),
            click: () => this.openToday(),
        });
        menu.addItem({
            icon: "iconSquarePlus",
            label: this.text("appendTitle", "浮墨 · 记一笔"),
            click: () => this.promptAppend(),
        });
        menu.addItem({
            icon: "iconRefresh",
            label: this.text("syncFlomoTitle", "同步 flomo"),
            click: () => this.runSync(),
        });
        menu.addItem({
            icon: "iconRiffCard",
            label: this.text("syncDidaTitle", "同步滴答清单"),
            click: () => this.runDidaSync(),
        });
        menu.addItem({
            icon: "iconRiffCard",
            label: this.text("syncDidaDocTitle", "滴答文档同步"),
            click: () => this.runDidaDocSync(),
        });
        menu.addItem({
            icon: "iconMenu",
            label: this.text("settingTitle", "设置"),
            click: () => this.openSetting(),
        });

        if (this.isMobile()) {
            menu.fullscreen();
            return;
        }
        const rect = this.mainButton ? this.mainButton.getBoundingClientRect() : null;
        if (rect && (rect.width || rect.height)) {
            menu.open({x: rect.right, y: rect.bottom, isLeft: true});
        } else {
            menu.open({x: 0, y: 0});
        }
    }

    /**
     * 读取 i18n 文案，缺失时回退到内置默认值。
     */
    text(key, fallback) {
        if (this.i18n && typeof this.i18n[key] === "string") {
            return this.i18n[key];
        }
        return fallback;
    }

    /* ---------------------------------------------------------------- *
     * flomo 同步：配置
     * ---------------------------------------------------------------- */

    async loadSyncConfig() {
        let cfg = await this.loadData(SYNC_STORAGE);
        if (!cfg || !Object.keys(cfg).length) {
            cfg = await this.migrateLegacyConfig();
            if (cfg) {
                this.syncConfig = Object.assign({}, SYNC_DEFAULTS, cfg);
                await this.saveSyncConfig();
                return this.syncConfig;
            }
        }
        this.syncConfig = Object.assign({}, SYNC_DEFAULTS, cfg || {});
        // 旧存档没有 schema：字段本身向后兼容，补写一次版本号即可（幂等）
        if (cfg && cfg.schema !== SYNC_DEFAULTS.schema) {
            await this.saveSyncConfig();
        }
        // 兼容旧版配置：locationMode 为 0/1/2 时转换为新结构
        const mode = this.syncConfig.locationMode;
        if (mode === "0" || mode === "1" || mode === "2") {
            this.syncConfig.locationMode = mode === "0" ? "daily" : "doc";
            this.syncConfig.groupByDate = mode !== "1";
            const legacyTarget = this.syncConfig.pageId || this.syncConfig.fumoDocTitle;
            if (legacyTarget && !this.syncConfig.targetDoc) {
                this.syncConfig.targetDoc = legacyTarget;
            }
            delete this.syncConfig.pageId;
            delete this.syncConfig.fumoDocTitle;
        }
        if (!this.syncConfig.targetDoc) {
            this.syncConfig.targetDoc = FUMO_DOC_TITLE;
        }
        // 滴答默认：收集箱 + fomo 标签（仅首次初始化，之后可自行清空）
        if (!this.syncConfig.didaDefaultsApplied) {
            if (!this.syncConfig.didaProjectIds) {
                this.syncConfig.didaProjectIds = "inbox";
            }
            if (!this.syncConfig.didaTags) {
                this.syncConfig.didaTags = "fomo";
            }
            this.syncConfig.didaDefaultsApplied = true;
        }
        if (!this.syncConfig.lastSyncTime) {
            this.syncConfig.lastSyncTime = todayStartText();
        }
        return this.syncConfig;
    }

    async saveSyncConfig() {
        await this.saveData(SYNC_STORAGE, this.syncConfig || {});
    }

    /**
     * 只把同步进度字段合并到磁盘最新配置后再保存。
     *
     * 多设备手动同步时，另一台设备可能在插件运行期间上传了新配置；
     * 若直接用启动时的内存对象整份写回，会把云端刚同步下来的 Token/开关冲掉。
     */
    async saveSyncState(patch) {
        const disk = await this.loadData(SYNC_STORAGE);
        const base = Object.assign({}, SYNC_DEFAULTS, disk || {});
        const next = Object.assign(base, patch || {});
        this.syncConfig = Object.assign({}, this.syncConfig, next);
        await this.saveData(SYNC_STORAGE, next);
    }

    /** 首次使用：尝试从原「浮墨同步」插件迁移配置 */
    async migrateLegacyConfig() {
        try {
            const response = await fetch("/api/file/getFile", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({path: LEGACY_CONFIG_PATH}),
            });
            if (!response.ok) {
                return null;
            }
            const data = await response.json();
            if (!data || typeof data !== "object" || data.code) {
                return null;
            }
            const mode = data.locationMode;
            return {
                username: data.username || "",
                password: data.password || "",
                accessToken: data.accessToken || "",
                syncSuccessTag: data.syncSuccessTag || "",
                lastSyncTime: data.lastSyncTime || "",
                locationMode: mode === "0" ? "daily" : "doc",
                targetDoc: mode === "1" ? (data.pageId || "浮墨") : "浮墨",
                groupByDate: mode !== "1",
                dailyNotebook: data.dailnoteNotebook || "",
                syncTagMode: data.syncTagMode || "0",
                syncIncludeTags: data.syncIncludeTags || "",
                syncExcludeTags: data.syncExcludeTags || "",
            };
        } catch (e) {
            console.error("[fomo] migrate legacy config failed", e);
            return null;
        }
    }

    /** 兼容旧入口：指向统一设置面板 */
    openSyncSetting() {
        this.openSetting();
    }

    /** 统一设置面板：保存位置 / flomo / 滴答 */
    async openSetting() {
        if (this.disposed) {
            return;
        }
        // 打开设置前先重读磁盘最新配置，避免显示启动时的旧内存
        try {
            await this.loadSyncConfig();
        } catch (e) {
            console.error("[fomo] reload config before settings failed", e);
        }
        if (this.disposed) {
            return;
        }
        const cfg = this.syncConfig || Object.assign({}, SYNC_DEFAULTS);
        const el = {
            locationMode: mkSelect([["doc", this.text("optDoc", "指定文档")], ["daily", this.text("optDaily", "今日日记")]], cfg.locationMode),
            targetDoc: mkInput(cfg.targetDoc, this.text("phTargetDoc", "文档 ID 或标题，如：浮墨")),
            groupByDate: mkCheck(cfg.groupByDate),
            dailyNotebook: mkInput(cfg.dailyNotebook, this.text("phDailyNotebook", "留空自动取默认日记笔记本")),
            username: mkInput(cfg.username, this.text("phUsername", "flomo 手机号或邮箱")),
            password: mkInput(cfg.password, this.text("phPassword", "flomo 密码")),
            autoSync: mkCheck(cfg.autoSync),
            downloadImages: mkCheck(cfg.downloadImages),
            syncTagMode: mkSelect([["0", this.text("optExclude", "排除标签")], ["1", this.text("optInclude", "包含标签")]], cfg.syncTagMode),
            syncIncludeTags: mkInput(cfg.syncIncludeTags, this.text("phTags", "空格分隔，不要加 #")),
            syncExcludeTags: mkInput(cfg.syncExcludeTags, this.text("phTags", "空格分隔，不要加 #")),
            syncSuccessTag: mkInput(cfg.syncSuccessTag, this.text("phSuccessTag", "如：已同步（不要加 #）")),
            lastSyncTime: mkInput(cfg.lastSyncTime, "YYYY-MM-DD HH:mm:ss"),
            accessToken: mkInput(cfg.accessToken, this.text("phToken", "自动获取，一般无需修改")),
            didaStatus: mkSelect([
                ["completed", this.text("optCompleted", "已完成")],
                ["undone", this.text("optUndone", "未完成")],
                ["all", this.text("optAll", "全部")],
            ], cfg.didaStatus),
            didaToken: mkInput(cfg.didaToken, this.text("phDidaToken", "滴答 → 设置 → 账户 → API Token")),
            // 标签默认预填 fomo；用户清空表示不限制标签
            didaTags: mkInput(
                typeof cfg.didaTags === "string" ? cfg.didaTags : "fomo",
                this.text("phDidaTags", "英文逗号分隔，如：fomo,work；留空 = 不限标签")
            ),
            // 排除标签：命中任一标签的任务不同步；留空 = 不过滤
            didaExcludeTags: mkInput(
                typeof cfg.didaExcludeTags === "string" ? cfg.didaExcludeTags : "",
                this.text("phDidaExcludeTags", "排除标签，如：nosync；留空 = 不过滤")
            ),
            // 文档模式：父文档（文档 ID 或标题）
            didaDocParent: mkInput(cfg.didaDocParent, this.text("phDidaDocParent", "文档 ID 或标题，如：滴答归档")),
            didaDocStatus: mkSelect([
                ["completed", this.text("optCompleted", "已完成")],
                ["undone", this.text("optUndone", "未完成")],
                ["all", this.text("optAll", "全部")],
            ], cfg.didaDocStatus),
            didaDocTags: mkInput(
                typeof cfg.didaDocTags === "string" ? cfg.didaDocTags : "",
                this.text("phDidaTags", "英文逗号分隔，如：fomo,work；留空 = 不限标签")
            ),
            didaDocExcludeTags: mkInput(
                typeof cfg.didaDocExcludeTags === "string" ? cfg.didaDocExcludeTags : "",
                this.text("phDidaExcludeTags", "排除标签，如：nosync；留空 = 不过滤")
            ),
            didaDocSyncTime: mkInput(String(cfg.didaDocSyncTime || ""), "YYYY-MM-DD HH:mm:ss"),
            didaDocAutoSync: mkCheck(cfg.didaDocAutoSync),
            didaDocDownloadImages: mkCheck(cfg.didaDocDownloadImages),
            didaCompleteAfterSync: mkCheck(cfg.didaCompleteAfterSync),
            didaAutoSync: mkCheck(cfg.didaAutoSync),
            didaDownloadImages: mkCheck(cfg.didaDownloadImages),
        };
        el.password.type = "password";
        // 上次同步时间只读展示
        el.didaDocSyncTime.disabled = true;

        /* 清单下拉：原生 select 无法在下拉展开后刷新选项，改用自绘下拉，
         * 展开时按最新 Token 重新拉取清单列表 */
        const didaProjectState = {
            value: String(cfg.didaProjectIds || "").trim() || "inbox",
            names: new Map(),
        };
        const projectWrap = document.createElement("div");
        projectWrap.style.cssText = "display:flex;flex-direction:column;gap:6px;" +
            "flex:1 1 220px;min-width:170px;";
        const projectTrigger = document.createElement("button");
        projectTrigger.type = "button";
        projectTrigger.className = "b3-button b3-button--outline";
        projectTrigger.style.cssText = "width:100%;justify-content:flex-start;text-align:left;";
        const projectList = document.createElement("div");
        projectList.style.cssText = "display:none;max-height:190px;overflow:auto;" +
            "border:1px solid var(--b3-border-color);border-radius:4px;padding:4px;";
        projectWrap.append(projectTrigger, projectList);
        el.didaProjectIds = projectWrap;

        /* 文档模式独立的清单下拉：与原模式行为一致，互不影响 */
        const didaDocProjectState = {
            value: String(cfg.didaDocProjectIds || "").trim() || "inbox",
            names: new Map(),
        };
        const docProjectWrap = document.createElement("div");
        docProjectWrap.style.cssText = "display:flex;flex-direction:column;gap:6px;" +
            "flex:1 1 220px;min-width:170px;";
        const docProjectTrigger = document.createElement("button");
        docProjectTrigger.type = "button";
        docProjectTrigger.className = "b3-button b3-button--outline";
        docProjectTrigger.style.cssText = "width:100%;justify-content:flex-start;text-align:left;";
        const docProjectList = document.createElement("div");
        docProjectList.style.cssText = "display:none;max-height:190px;overflow:auto;" +
            "border:1px solid var(--b3-border-color);border-radius:4px;padding:4px;";
        docProjectWrap.append(docProjectTrigger, docProjectList);
        el.didaDocProjectIds = docProjectWrap;

        // 分页容器：思源原生 Dialog + 左侧标签
        const dialog = new Dialog({
            title: this.text("generalSetting", "浮墨 · 设置"),
            content: `<div class="b3-dialog__content" style="padding:0;display:flex;height:100%;overflow:hidden">
    <div class="fomo-tabs" style="width:120px;flex:0 0 auto;overflow:auto;border-right:1px solid var(--b3-border-color);padding:6px 0;"></div>
    <div class="fomo-panes" style="flex:1 1 auto;overflow:auto;padding:4px 16px;"></div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${this.escapeHTML(this.text("cancelBtn", "取消"))}</button>
    <div class="fn__space"></div>
    <button class="b3-button b3-button--text">${this.escapeHTML(this.text("saveBtn", "保存"))}</button>
</div>`,
            width: this.isMobile() ? "94vw" : "760px",
            height: this.isMobile() ? "76vh" : "70vh",
        });
        const tabsEl = dialog.element.querySelector(".fomo-tabs");
        const panesEl = dialog.element.querySelector(".fomo-panes");
        const dlgButtons = dialog.element.querySelectorAll(".b3-dialog__action .b3-button");

        const saveConfig = async () => {
            const next = Object.assign({}, this.syncConfig, {
                locationMode: el.locationMode.value,
                targetDoc: el.targetDoc.value.trim() || FUMO_DOC_TITLE,
                groupByDate: el.groupByDate.checked,
                dailyNotebook: el.dailyNotebook.value.trim(),
                username: el.username.value.trim(),
                password: el.password.value,
                autoSync: el.autoSync.checked,
                downloadImages: el.downloadImages.checked,
                syncTagMode: el.syncTagMode.value,
                syncIncludeTags: el.syncIncludeTags.value.trim(),
                syncExcludeTags: el.syncExcludeTags.value.trim(),
                syncSuccessTag: el.syncSuccessTag.value.trim(),
                lastSyncTime: el.lastSyncTime.value.trim(),
                accessToken: el.accessToken.value.trim(),
                didaStatus: el.didaStatus.value,
                didaToken: el.didaToken.value.trim(),
                didaTags: normalizeDidaTags(el.didaTags.value),
                didaExcludeTags: normalizeDidaTags(el.didaExcludeTags.value),
                didaDocParent: el.didaDocParent.value.trim(),
                didaDocStatus: el.didaDocStatus.value,
                didaDocTags: normalizeDidaTags(el.didaDocTags.value),
                didaDocExcludeTags: normalizeDidaTags(el.didaDocExcludeTags.value),
                didaDocProjectIds: didaDocProjectState.value,
                didaDocSyncTime: el.didaDocSyncTime.value.trim(),
                didaDocAutoSync: el.didaDocAutoSync.checked,
                didaDocDownloadImages: el.didaDocDownloadImages.checked,
                didaProjectIds: didaProjectState.value,
                didaCompleteAfterSync: el.didaCompleteAfterSync.checked,
                didaAutoSync: el.didaAutoSync.checked,
                didaDownloadImages: el.didaDownloadImages.checked,
            });
            if (next.username !== this.syncConfig.username || next.password !== this.syncConfig.password) {
                next.accessToken = "";
            }
            this.syncConfig = next;
            await this.saveSyncConfig();
            showMessage(this.text("generalSaved", "设置已保存"), 3000);
        };
        dlgButtons[0].addEventListener("click", () => dialog.destroy());
        dlgButtons[dlgButtons.length - 1].addEventListener("click", async () => {
            await saveConfig();
            dialog.destroy();
        });

        // 每个分组对应一个标签页
        let currentPane = null;
        const add = (title, description, node) => {
            if (!currentPane) {
                return;
            }
            const row = document.createElement("div");
            row.className = "b3-label";
            row.style.cssText = "display:flex;align-items:center;gap:12px;padding:8px 0;" +
                "border-bottom:1px solid var(--b3-border-color);flex-wrap:wrap;";
            const left = document.createElement("div");
            left.className = "fn__flex-1";
            left.style.minWidth = "110px";
            const t = document.createElement("div");
            t.textContent = title;
            left.appendChild(t);
            if (description) {
                const d = document.createElement("div");
                d.className = "b3-label__text";
                d.style.cssText = "font-size:12px;opacity:.65;margin-top:2px;";
                d.textContent = description;
                left.appendChild(d);
            }
            const right = document.createElement("div");
            right.className = "fn__flex";
            right.style.cssText = "align-items:center;gap:8px;flex-wrap:wrap;";
            right.appendChild(node);
            row.append(left, right);
            currentPane.appendChild(row);
        };
        const group = (label) => {
            const tab = document.createElement("div");
            tab.className = "b3-list-item";
            tab.style.cursor = "pointer";
            tab.textContent = label;
            const pane = document.createElement("div");
            pane.className = "fomo-pane";
            pane.style.display = "none";
            const activate = () => {
                tabsEl.querySelectorAll(".b3-list-item").forEach((x) => x.classList.remove("b3-list-item--focus"));
                tab.classList.add("b3-list-item--focus");
                panesEl.querySelectorAll(".fomo-pane").forEach((p) => {
                    p.style.display = "none";
                });
                pane.style.display = "";
            };
            tab.addEventListener("click", activate);
            tabsEl.appendChild(tab);
            panesEl.appendChild(pane);
            currentPane = pane;
            if (!tabsEl.querySelector(".b3-list-item--focus")) {
                activate();
            }
        };
        // 多个控件合并到一行
        const row = (...nodes) => {
            const d = document.createElement("div");
            d.style.cssText = "display:flex;gap:8px;align-items:center;flex-wrap:wrap;";
            for (const n of nodes) {
                if (!n || n.nodeType !== 1) {
                    continue;
                }
                n.classList.remove("fn__block");
                if (n.tagName === "SELECT") {
                    n.style.flex = "0 0 auto";
                } else {
                    n.style.flex = "1 1 110px";
                    n.style.minWidth = "88px";
                }
                d.appendChild(n);
            }
            return d;
        };
        // 多个开关 + 文字说明合并到一行
        const checkRow = (...pairs) => {
            const d = document.createElement("div");
            d.style.cssText = "display:flex;gap:18px;align-items:center;flex-wrap:wrap;";
            for (const [label, node] of pairs) {
                const l = document.createElement("label");
                l.style.cssText = "display:flex;gap:6px;align-items:center;cursor:pointer;";
                l.append(node, document.createTextNode(label));
                d.appendChild(l);
            }
            return d;
        };

        group(this.text("grpGeneral", "通用"));
        add(this.text("lblLocation", "位置 / 目标文档"), this.text("descLocation", "指定文档或今日日记"), row(el.locationMode, el.targetDoc));
        add(this.text("lblGroupByDate", "按日期分组"), this.text("descGroupByDate", "开启后写入日期标题下的列表"), el.groupByDate);
        add(this.text("lblDailyNotebook", "daily note 笔记本 ID"), this.text("descDailyNotebook", "保存在今日日记时使用"), el.dailyNotebook);

        group(this.text("grpFlomo", "flomo 同步"));
        add(this.text("lblAccount", "账号 / 密码"), this.text("descRequired", "必填"), row(el.username, el.password));

        // 图形验证码登录
        const capImg = document.createElement("img");
        capImg.style.cssText = "height:36px;cursor:pointer;border-radius:4px;";
        capImg.title = this.text("captchaTip", "点击刷新");
        const capInput = document.createElement("input");
        capInput.className = "b3-text-field";
        capInput.placeholder = this.text("phCaptcha", "验证码");
        capInput.style.cssText = "width:110px;";
        const capRefresh = document.createElement("button");
        capRefresh.className = "b3-button b3-button--outline";
        capRefresh.textContent = this.text("btnRefreshCaptcha", "刷新");
        const capLogin = document.createElement("button");
        capLogin.className = "b3-button b3-button--text";
        capLogin.textContent = this.text("btnLogin", "登录并保存");
        const capStatus = document.createElement("span");
        capStatus.style.cssText = "font-size:12px;opacity:.75;";
        const reloginBtn = document.createElement("button");
        reloginBtn.className = "b3-button b3-button--outline";
        reloginBtn.textContent = this.text("btnRelogin", "重新登录");
        reloginBtn.style.display = "none";
        const capWrap = document.createElement("div");
        capWrap.style.cssText = "display:flex;align-items:center;gap:8px;flex-wrap:wrap;";
        capWrap.append(capImg, capInput, capRefresh, capLogin, reloginBtn, capStatus);

        // 已登录时收起登录控件，只保留状态与「重新登录」
        const showLoginForm = (visible) => {
            for (const node of [capImg, capInput, capRefresh, capLogin]) {
                node.style.display = visible ? "" : "none";
            }
            reloginBtn.style.display = visible ? "none" : "";
        };

        let captchaKey = "";
        let loggingIn = false;
        const setStatus = (text, isError) => {
            capStatus.textContent = text;
            capStatus.style.color = isError ? "var(--b3-theme-error)" : "var(--b3-theme-on-surface)";
        };
        const loadCaptcha = async () => {
            setStatus(this.text("captchaLoading", "加载中…"));
            capInput.value = "";
            try {
                const cap = await FlomoApi.getCaptcha();
                captchaKey = cap.key;
                capImg.src = cap.image;
                setStatus("");
            } catch (e) {
                captchaKey = "";
                setStatus(e && e.message ? e.message : "获取验证码失败", true);
            }
        };
        // 校验当前 token 是否有效
        const verifyToken = async () => {
            const token = el.accessToken.value.trim();
            if (!token) {
                setStatus(this.text("statusNotLogin", "未登录"));
                showLoginForm(true);
                return;
            }
            setStatus(this.text("statusChecking", "检测登录状态…"));
            const ok = await FlomoApi.verifyToken(token);
            if (ok) {
                setStatus(this.text("statusLoggedIn", "✓ 已登录"));
                showLoginForm(false);
            } else {
                setStatus(this.text("statusExpired", "✗ 登录已失效，请重新登录"), true);
                showLoginForm(true);
            }
        };
        capImg.addEventListener("click", loadCaptcha);
        capRefresh.addEventListener("click", loadCaptcha);
        reloginBtn.addEventListener("click", async () => {
            showLoginForm(true);
            await loadCaptcha();
        });
        capLogin.addEventListener("click", async () => {
            if (loggingIn) {
                return;
            }
            const email = el.username.value.trim();
            const pwd = el.password.value;
            const code = capInput.value.trim();
            if (!email || !pwd) {
                capStatus.textContent = this.text("captchaNeedAccount", "请先填写账号和密码");
                return;
            }
            if (!code) {
                capStatus.textContent = this.text("captchaNeedCode", "请输入验证码");
                return;
            }
            if (!captchaKey) {
                await loadCaptcha();
                return;
            }
            loggingIn = true;
            setStatus(this.text("loggingIn", "登录中…"));
            try {
                const token = await FlomoApi.loginWithCaptcha(email, pwd, captchaKey, code);
                if (!token) {
                    throw new Error(this.text("loginNoToken", "未获取到 accessToken"));
                }
                await this.saveSyncState({username: email, password: pwd, accessToken: token});
                el.accessToken.value = token;
                setStatus(this.text("statusLoggedIn", "✓ 已登录"));
                showLoginForm(false);
                showMessage(this.text("loginOk", "登录成功"), 3000);
            } catch (e) {
                const msg = e && e.message ? e.message : "登录失败";
                setStatus(msg, true);
                showMessage(msg, 6000, "error");
                await loadCaptcha();
            } finally {
                loggingIn = false;
            }
        });
        add(
            this.text("lblCaptchaLogin", "登录（图形验证码）"),
            this.text("descCaptchaLogin", "输入图片字符后登录，成功后自动保存 accessToken"),
            capWrap
        );

        add(this.text("lblSwitches", "选项"), "", checkRow(
            [this.text("lblAutoSync", "自动同步"), el.autoSync],
            [this.text("lblDownloadImages", "下载图片"), el.downloadImages]
        ));
        add(this.text("lblTagMode", "标签筛选"), this.text("descTagMode", "排除或包含；空格分隔，不加 #"), row(el.syncTagMode, el.syncIncludeTags, el.syncExcludeTags));
        add(this.text("lblSuccessTag", "回写同步标签"), this.text("descSuccessTag", "回写后无法批量撤销"), el.syncSuccessTag);
        add(this.text("lblAdvanced", "上次同步 / Token"), "", row(el.lastSyncTime, el.accessToken));

        group(this.text("grpDida", "滴答清单"));
        add(this.text("lblDidaSwitches", "选项"), "", checkRow(
            [this.text("lblDidaAutoSync", "自动同步"), el.didaAutoSync],
            [this.text("lblDownloadImages", "下载图片"), el.didaDownloadImages],
            [this.text("lblDidaComplete", "同步后标记完成"), el.didaCompleteAfterSync]
        ));
        // 拉取范围：状态 + 包含标签 + 排除标签（后者带小标题，避免两个标签输入框混淆）
        const didaScopeRow = row(el.didaStatus, el.didaTags);
        const excludeWrap = document.createElement("div");
        excludeWrap.style.cssText = "display:flex;align-items:center;gap:6px;" +
            "flex:1 1 180px;min-width:150px;";
        const excludeLabel = document.createElement("span");
        excludeLabel.className = "b3-label__text";
        excludeLabel.style.cssText = "font-size:12px;opacity:.65;white-space:nowrap;";
        excludeLabel.textContent = this.text("lblDidaExcludeTags", "排除标签");
        el.didaExcludeTags.classList.remove("fn__block");
        el.didaExcludeTags.title = this.text("descDidaExcludeTags", "命中任一标签的任务不同步；留空 = 不过滤");
        excludeWrap.append(excludeLabel, el.didaExcludeTags);
        didaScopeRow.appendChild(excludeWrap);
        add(this.text("lblDidaQuery", "拉取范围"), this.text("descDidaQuery", "范围 / 标签"), didaScopeRow);
        add(this.text("lblDidaProjects", "清单"), this.text("descDidaProjects", "选择要同步的清单"), el.didaProjectIds);
        add(this.text("lblDidaToken", "API Token"), this.text("descDidaToken", "滴答网页版 → 设置 → 账户"), el.didaToken);

        // 文档模式的拉取范围行：状态 + 包含标签 + 排除标签
        const docScopeRow = row(el.didaDocStatus, el.didaDocTags);
        const docExcludeWrap = document.createElement("div");
        docExcludeWrap.style.cssText = "display:flex;align-items:center;gap:6px;" +
            "flex:1 1 180px;min-width:150px;";
        const docExcludeLabel = document.createElement("span");
        docExcludeLabel.className = "b3-label__text";
        docExcludeLabel.style.cssText = "font-size:12px;opacity:.65;white-space:nowrap;";
        docExcludeLabel.textContent = this.text("lblDidaExcludeTags", "排除标签");
        el.didaDocExcludeTags.classList.remove("fn__block");
        el.didaDocExcludeTags.title = this.text("descDidaExcludeTags", "命中任一标签的任务不同步；留空 = 不过滤");
        docExcludeWrap.append(docExcludeLabel, el.didaDocExcludeTags);
        docScopeRow.appendChild(docExcludeWrap);

        group(this.text("grpDidaDoc", "滴答文档同步"));
        add(this.text("lblDidaDocSwitches", "选项"), this.text("descDidaDocSwitches", "仅影响滴答文档同步"), checkRow(
            [this.text("lblDidaDocAutoSync", "自动同步"), el.didaDocAutoSync],
            [this.text("lblDownloadImages", "下载图片"), el.didaDocDownloadImages]
        ));
        add(this.text("lblDidaDocParent", "父文档"), this.text("descDidaDocParent", "新文档创建在该父文档之下；可填文档 ID 或标题"), el.didaDocParent);
        add(this.text("lblDidaDocQuery", "拉取范围"), this.text("descDidaDocQuery", "范围 / 标签"), docScopeRow);
        add(this.text("lblDidaDocProjects", "清单"), this.text("descDidaDocProjects", "选择要同步的清单；下拉时会自动刷新最新清单"), el.didaDocProjectIds);
        add(this.text("lblDidaDocLastSync", "上次同步时间"), "", el.didaDocSyncTime);

        // 初始化：填充清单 + 登录状态
        if (el.accessToken.value.trim()) {
            showLoginForm(false);
            verifyToken();
        } else {
            showLoginForm(true);
            loadCaptcha();
        }
        /* 清单下拉：展开时按最新 Token 重新拉取清单列表 */
        const renderProjects = () => {
            projectList.innerHTML = "";
            const addItem = (value, text) => {
                const item = document.createElement("div");
                item.className = "b3-list-item";
                item.style.cssText = "cursor:pointer;padding:4px 8px;border-radius:4px;" +
                    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
                item.textContent = text;
                if (value === didaProjectState.value) {
                    item.classList.add("b3-list-item--focus");
                }
                item.addEventListener("click", () => {
                    didaProjectState.value = value;
                    renderProjects();
                    updateProjectTrigger();
                    closeProjectList();
                });
                projectList.appendChild(item);
            };
            addItem("*", this.text("optAllProjects", "所有清单"));
            addItem("inbox", this.text("optInbox", "收集箱"));
            for (const [id, name] of didaProjectState.names) {
                addItem(id, name);
            }
        };
        const updateProjectTrigger = () => {
            const name = didaProjectState.value === "*"
                ? this.text("optAllProjects", "所有清单")
                : (didaProjectState.value === "inbox"
                    ? this.text("optInbox", "收集箱")
                    : (didaProjectState.names.get(didaProjectState.value) || didaProjectState.value));
            projectTrigger.textContent = name;
        };
        const closeProjectList = () => {
            projectList.style.display = "none";
        };
        // 拉取清单并渲染
        const loadProjects = async (token) => {
            const names = new Map();
            const tokenValue = String(token || "").trim();
            if (tokenValue) {
                try {
                    const projects = await DidaApi.listProjects(tokenValue);
                    for (const p of projects) {
                        if (p && p.id) {
                            names.set(p.id, p.name || p.id);
                        }
                    }
                } catch (e) {
                    console.error("[fomo] load dida projects failed", e);
                }
            }
            didaProjectState.names = names;
            renderProjects();
            updateProjectTrigger();
        };
        let projectsLoading = false;
        const refreshProjects = async () => {
            if (projectsLoading) {
                return;
            }
            projectsLoading = true;
            projectTrigger.textContent = this.text("didaLoadingProjects", "加载中…");
            try {
                await loadProjects(el.didaToken.value.trim() || cfg.didaToken);
            } finally {
                projectsLoading = false;
                updateProjectTrigger();
            }
        };
        // 点击展开：先刷新清单，再展示列表
        projectTrigger.addEventListener("click", async () => {
            if (projectList.style.display === "none") {
                projectList.style.display = "block";
                await refreshProjects();
                renderProjects();
            } else {
                closeProjectList();
            }
        });
        // 点击外部关闭；弹窗已销毁时顺带移除监听
        const onDocumentMouseDown = (event) => {
            if (!dialog.element.isConnected) {
                document.removeEventListener("mousedown", onDocumentMouseDown);
                return;
            }
            if (projectList.style.display === "none") {
                return;
            }
            if (projectWrap.contains(event.target)) {
                return;
            }
            closeProjectList();
        };
        document.addEventListener("mousedown", onDocumentMouseDown);
        // Token 改动后同步刷新清单
        el.didaToken.addEventListener("blur", () => {
            refreshProjects();
        });
        loadProjects(el.didaToken.value.trim() || cfg.didaToken);

        /* 文档模式清单下拉：展开时同样按最新 Token 重新拉取清单列表 */
        const renderDocProjects = () => {
            docProjectList.innerHTML = "";
            const addDocItem = (value, text) => {
                const item = document.createElement("div");
                item.className = "b3-list-item";
                item.style.cssText = "cursor:pointer;padding:4px 8px;border-radius:4px;" +
                    "white-space:nowrap;overflow:hidden;text-overflow:ellipsis;";
                item.textContent = text;
                if (value === didaDocProjectState.value) {
                    item.classList.add("b3-list-item--focus");
                }
                item.addEventListener("click", () => {
                    didaDocProjectState.value = value;
                    renderDocProjects();
                    updateDocProjectTrigger();
                    closeDocProjectList();
                });
                docProjectList.appendChild(item);
            };
            addDocItem("*", this.text("optAllProjects", "所有清单"));
            addDocItem("inbox", this.text("optInbox", "收集箱"));
            for (const [id, name] of didaDocProjectState.names) {
                addDocItem(id, name);
            }
        };
        const updateDocProjectTrigger = () => {
            const name = didaDocProjectState.value === "*"
                ? this.text("optAllProjects", "所有清单")
                : (didaDocProjectState.value === "inbox"
                    ? this.text("optInbox", "收集箱")
                    : (didaDocProjectState.names.get(didaDocProjectState.value) || didaDocProjectState.value));
            docProjectTrigger.textContent = name;
        };
        const closeDocProjectList = () => {
            docProjectList.style.display = "none";
        };
        const loadDocProjects = async (token) => {
            const names = new Map();
            const tokenValue = String(token || "").trim();
            if (tokenValue) {
                try {
                    const projects = await DidaApi.listProjects(tokenValue);
                    for (const p of projects) {
                        if (p && p.id) {
                            names.set(p.id, p.name || p.id);
                        }
                    }
                } catch (e) {
                    console.error("[fomo] load dida doc projects failed", e);
                }
            }
            didaDocProjectState.names = names;
            renderDocProjects();
            updateDocProjectTrigger();
        };
        let docProjectsLoading = false;
        const refreshDocProjects = async () => {
            if (docProjectsLoading) {
                return;
            }
            docProjectsLoading = true;
            docProjectTrigger.textContent = this.text("didaLoadingProjects", "加载中…");
            try {
                await loadDocProjects(el.didaToken.value.trim() || cfg.didaToken);
            } finally {
                docProjectsLoading = false;
                updateDocProjectTrigger();
            }
        };
        docProjectTrigger.addEventListener("click", async () => {
            if (docProjectList.style.display === "none") {
                docProjectList.style.display = "block";
                await refreshDocProjects();
                renderDocProjects();
            } else {
                closeDocProjectList();
            }
        });
        const onDocProjectMouseDown = (event) => {
            if (!dialog.element.isConnected) {
                document.removeEventListener("mousedown", onDocProjectMouseDown);
                return;
            }
            if (docProjectList.style.display === "none") {
                return;
            }
            if (docProjectWrap.contains(event.target)) {
                return;
            }
            closeDocProjectList();
        };
        document.addEventListener("mousedown", onDocProjectMouseDown);
        el.didaToken.addEventListener("blur", () => {
            refreshDocProjects();
        });
        loadDocProjects(el.didaToken.value.trim() || cfg.didaToken);
    }

    /* ---------------------------------------------------------------- *
     * flomo 同步：主流程
     * ---------------------------------------------------------------- */

    async runSync(silent = false) {
        if (this.syncing || this.disposed) {
            return;
        }
        this.syncing = true;
        const originalHTML = this.syncButton ? this.syncButton.innerHTML : "";
        try {
            if (!this.syncConfig) {
                await this.loadSyncConfig();
            }
            const cfg = this.syncConfig;
            if (!cfg.username || !cfg.password) {
                showMessage(this.text("syncNoAccount", "请先在「同步设置」中填写 flomo 账号和密码"), 6000);
                this.openSyncSetting();
                return;
            }
            if (!cfg.lastSyncTime) {
                cfg.lastSyncTime = todayStartText();
            }

            if (this.syncButton) {
                this.syncButton.innerHTML = '<svg><use xlink:href="#iconRefresh"></use></svg>';
            }

            const token = await this.ensureToken();
            const memos = await this.collectNewMemos(token);
            if (!memos.length) {
                if (!silent) {
                    showMessage(this.text("syncEmpty", "没有新的 flomo 记录"), 3000);
                }
                return;
            }

            const ok = await this.writeMemos(memos);
            if (!ok) {
                return;
            }

            if (cfg.syncSuccessTag) {
                await this.writeBackTags(token, memos);
            }

            await this.saveSyncState({
                lastSyncTime: formatDateTime(new Date()),
                lastFetchTime: new Date().toISOString(),
            });

            showMessage(this.text("syncDone", "已同步 ") + memos.length +
                this.text("syncDoneUnit", " 条记录"), 4000);
        } catch (e) {
            console.error("[fomo] sync failed", e);
            showMessage(this.text("syncFailed", "同步失败：") +
                (e && e.message ? e.message : e), 8000);
        } finally {
            this.syncing = false;
            if (this.syncButton) {
                this.syncButton.innerHTML = originalHTML;
            }
        }
    }

    /** 同步滴答清单：已按完成日期归档 */
    async runDidaSync(silent = false) {
        if (this.syncing || this.disposed) {
            return;
        }
        this.syncing = true;
        try {
            if (!this.syncConfig) {
                await this.loadSyncConfig();
            }
            const cfg = this.syncConfig;
            if (!cfg.didaToken) {
                showMessage(this.text("didaNoToken", "请先在同步设置中填写滴答清单 API Token"), 6000);
                this.openSyncSetting();
                return;
            }

            const projects = await DidaApi.listProjects(cfg.didaToken);
            const projectValue = String(cfg.didaProjectIds || "").trim();
            let ids;
            if (!projectValue || projectValue === "inbox") {
                ids = ["inbox"];
            } else if (projectValue === "*") {
                ids = projects.map((p) => p.id);
            } else {
                ids = [projectValue];
            }
            if (!ids.length) {
                ids = ["inbox"];
            }

            const start = cfg.didaSyncTime || todayStartText();
            const end = formatDateTime(new Date());
            const status = cfg.didaStatus || "completed";
            let tasks = [];
            if (status === "completed" || status === "all") {
                tasks = tasks.concat(await DidaApi.listCompleted(
                    cfg.didaToken, ids, DidaApi.toTime(start), DidaApi.toTime(end)
                ));
            }
            if (status === "undone" || status === "all") {
                tasks = tasks.concat(await DidaApi.listUndone(cfg.didaToken, ids));
            }

            // 去重：跳过已写入过的任务
            const written = new Set(Array.isArray(cfg.didaWrittenIds) ? cfg.didaWrittenIds : []);
            // 标签筛选：多标签任一命中即可，留空 = 不限标签
            const wantTags = normalizeDidaTags(cfg.didaTags)
                .split(",")
                .filter(Boolean);
            // 排除标签：命中任一标签的任务直接跳过（忽略大小写），留空 = 不过滤
            const excludeTags = normalizeDidaTags(cfg.didaExcludeTags)
                .toLowerCase()
                .split(",")
                .filter(Boolean);
            const fresh = tasks.filter((t) => {
                if (!t || !t.id || written.has(t.id)) {
                    return false;
                }
                if (excludeTags.length) {
                    const tagSet = didaTaskTagSet(t);
                    if (excludeTags.some((tag) => tagSet.has(tag))) {
                        return false;
                    }
                }
                if (wantTags.length) {
                    const tags = Array.isArray(t.tags) ? t.tags : [];
                    return wantTags.some((tag) => tags.includes(tag));
                }
                return true;
            });
            if (!fresh.length) {
                if (!silent) {
                    showMessage(this.text("didaEmpty", "没有新的滴答记录"), 3000);
                }
                return;
            }

            const entries = [];
            const target = await this.getDefaultNotebook();
            const tagCache = new Map();
            const imageMap = cfg.didaDownloadImages === false
                ? new Map()
                : await this.downloadTaskImages(fresh);
            for (const task of fresh) {
                // 用修改时间归档；取不到就用同步当天
                const modified = DidaApi.parseTime(task.modifiedTime);
                const when = modified || new Date();
                const entry = await this.taskToEntry(
                    task, imageMap, target, tagCache
                );
                entries.push({
                    date: `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`,
                    title: entry.title,
                    lines: entry.lines,
                });
            }

            const ok = await this.writeEntries(entries);
            if (!ok) {
                return;
            }

            // 同步后把任务在滴答里标记为已完成
            let completedCount = 0;
            if (cfg.didaCompleteAfterSync) {
                for (const task of fresh) {
                    try {
                        await DidaApi.completeTask(cfg.didaToken, task.projectId, task.id);
                        completedCount++;
                    } catch (e) {
                        console.error("[fomo] complete task failed", task.id, e);
                    }
                }
            }

            // 记录已写入的任务 ID（保留最近 2000 个）
            for (const t of fresh) {
                written.add(t.id);
            }
            await this.saveSyncState({
                didaWrittenIds: Array.from(written).slice(-2000),
                didaSyncTime: formatDateTime(new Date()),
                didaLastFetchTime: new Date().toISOString(),
            });
            let msg = this.text("didaDone", "已同步 ") + entries.length +
                this.text("didaDoneUnit", " 条滴答记录");
            if (completedCount) {
                msg += this.text("didaCompletedSuffix", "，并在滴答标记完成 ") + completedCount + " 条";
            }
            showMessage(msg, 4000);
        } catch (e) {
            console.error("[fomo] dida sync failed", e);
            showMessage(this.text("didaFailed", "滴答同步失败：") +
                (e && e.message ? e.message : e), 8000);
        } finally {
            this.syncing = false;
        }
    }

    /**
     * 滴答清单 → 文档模式：把任务分别写成父文档下的子文档。
     *
     * 与 runDidaSync 完全独立：独立的范围配置（清单 / 状态 / 标签 / 排除标签）、
     * 独立的上次同步时间与已写入任务 ID，互不影响。
     */
    async runDidaDocSync(silent = false) {
        if (this.syncing || this.disposed) {
            return;
        }
        this.syncing = true;
        try {
            if (!this.syncConfig) {
                await this.loadSyncConfig();
            }
            const cfg = this.syncConfig;
            if (!cfg.didaToken) {
                showMessage(this.text("didaNoToken", "请先在设置中填写滴答清单 API Token"), 6000);
                this.openSetting();
                return;
            }
            const parentID = await this.resolveDocID(cfg.didaDocParent);
            if (!parentID) {
                showMessage(this.text("didaDocNoParent", "未找到父文档，请在设置中填写父文档 ID 或标题"), 8000);
                this.openSetting();
                return;
            }

            const projects = await DidaApi.listProjects(cfg.didaToken);
            const projectValue = String(cfg.didaDocProjectIds || "").trim();
            let ids;
            if (!projectValue || projectValue === "inbox") {
                ids = ["inbox"];
            } else if (projectValue === "*") {
                ids = projects.map((p) => p.id);
            } else {
                ids = [projectValue];
            }
            if (!ids.length) {
                ids = ["inbox"];
            }

            const start = cfg.didaDocSyncTime || todayStartText();
            const end = formatDateTime(new Date());
            const status = cfg.didaDocStatus || "undone";
            let tasks = [];
            if (status === "completed" || status === "all") {
                tasks = tasks.concat(await DidaApi.listCompleted(
                    cfg.didaToken, ids, DidaApi.toTime(start), DidaApi.toTime(end)
                ));
            }
            if (status === "undone" || status === "all") {
                tasks = tasks.concat(await DidaApi.listUndone(cfg.didaToken, ids));
            }

            // 去重 + 标签过滤：包含标签任一命中即通过，排除标签命中即跳过
            const written = new Set(Array.isArray(cfg.didaDocWrittenIds) ? cfg.didaDocWrittenIds : []);
            const wantTags = normalizeDidaTags(cfg.didaDocTags).split(",").filter(Boolean);
            const excludeTags = normalizeDidaTags(cfg.didaDocExcludeTags)
                .toLowerCase()
                .split(",")
                .filter(Boolean);
            const fresh = tasks.filter((t) => {
                if (!t || !t.id || written.has(t.id)) {
                    return false;
                }
                if (excludeTags.length) {
                    const tagSet = didaTaskTagSet(t);
                    if (excludeTags.some((tag) => tagSet.has(tag))) {
                        return false;
                    }
                }
                if (wantTags.length) {
                    const tags = Array.isArray(t.tags) ? t.tags : [];
                    return wantTags.some((tag) => tags.includes(tag));
                }
                return true;
            });
            if (!fresh.length) {
                if (!silent) {
                    showMessage(this.text("didaEmpty", "没有新的滴答记录"), 3000);
                }
                return;
            }

            const target = await this.getDocNotebookTarget(parentID);
            // 硬校验：父文档必须是索引中真实存在的文档（type='d'），否则中止，
            // 避免把无法识别的 ID 当路径段传给内核、被当成新文档名建出多余父文档
            await post("/api/sqlite/flushTransaction", {});
            const parentCheck = await this.query(
                `SELECT id FROM blocks WHERE type='d' AND id='${escapeSQL(parentID)}' LIMIT 1`
            );
            if (!parentCheck.length || !target || !target.notebook) {
                showMessage(this.text("didaDocParentGone", "父文档不存在或不可用，已中止本次同步（未新建任何文档）"), 8000);
                this.openSetting();
                return;
            }
            const tagCache = new Map();
            const imageMap = cfg.didaDocDownloadImages === false
                ? new Map()
                : await this.downloadTaskImages(fresh);
            const replaceImgs = (html) => {
                let out = String(html || "");
                if (imageMap && imageMap.size) {
                    for (const [url, local] of imageMap) {
                        out = out.split(url).join(local);
                    }
                }
                return out;
            };

            let created = 0;
            let failed = 0;
            for (const task of fresh) {
                const title = String(task.title || "").trim() || "(无标题)";
                const content = this.htmlToMarkdown(replaceImgs(task.content)).trim();
                const desc = this.htmlToMarkdown(replaceImgs(task.desc)).trim();
                // 标签块引用放在文档第一行
                const tagRefs = [];
                const taskTags = Array.isArray(task.tags) ? task.tags : [];
                for (const t of taskTags) {
                    const tid = target && target.notebook ? await this.ensureTagDoc(t, target, tagCache) : "";
                    if (tid) {
                        tagRefs.push(`((${tid} "${String(t).replace(/^#+/, "").replace(/"/g, "")}"))`);
                    }
                }
                const priority = [];
                if (task.priority === 5) {
                    priority.push("高优先级");
                } else if (task.priority === 3) {
                    priority.push("中优先级");
                } else if (task.priority === 1) {
                    priority.push("低优先级");
                }
                const body = [tagRefs.join(" "), content, desc, priority.join(" ")]
                    .map((part) => String(part || "").trim())
                    .filter(Boolean)
                    .join("\n\n");
                const resp = await post("/api/filetree/createDocWithMd", {
                    notebook: target.notebook,
                    path: (target.hpath || "/" + parentID) + "/" + title.replace(/\//g, "／"),
                    markdown: body,
                });
                if (resp && resp.code === 0 && typeof resp.data === "string" && resp.data) {
                    created++;
                    written.add(task.id);
                } else {
                    failed++;
                    console.error("[fomo] create doc failed", task.id, resp);
                }
            }

            // 记录已建文档的任务 ID（保留最近 2000 个）
            await this.saveSyncState({
                didaDocWrittenIds: Array.from(written).slice(-2000),
                didaDocSyncTime: formatDateTime(new Date()),
                didaDocLastFetchTime: new Date().toISOString(),
            });

            // 复用现有开关：同步后在滴答里标记完成
            let completedCount = 0;
            if (cfg.didaCompleteAfterSync) {
                for (const task of fresh) {
                    if (!written.has(task.id)) {
                        continue;
                    }
                    try {
                        await DidaApi.completeTask(cfg.didaToken, task.projectId, task.id);
                        completedCount++;
                    } catch (e) {
                        console.error("[fomo] complete task failed", task.id, e);
                    }
                }
            }

            let msg = this.text("didaDocDone", "已新建 ") + created +
                this.text("didaDocDoneUnit", " 篇滴答文档");
            if (failed) {
                msg += this.text("didaDocFailedSuffix", "，失败 ") + failed + " 篇";
            }
            if (completedCount) {
                msg += this.text("didaCompletedSuffix", "，并在滴答标记完成 ") + completedCount + " 条";
            }
            showMessage(msg, 4000);
        } catch (e) {
            console.error("[fomo] dida doc sync failed", e);
            showMessage(this.text("didaFailed", "滴答同步失败：") +
                (e && e.message ? e.message : e), 8000);
        } finally {
            this.syncing = false;
        }
    }

    /** 下载滴答任务内容里的图片到 assets/，返回 url → 本地路径 映射 */
    async downloadTaskImages(tasks) {
        const map = new Map();
        const seen = new Set();
        const extract = (html) => {
            const out = [];
            const re = /<img[^>]+src=["']([^"']+)["']/gi;
            const text = String(html || "");
            let m;
            while ((m = re.exec(text)) !== null) {
                if (m[1] && !out.includes(m[1])) {
                    out.push(m[1]);
                }
            }
            return out;
        };
        const urls = [];
        for (const task of tasks) {
            for (const url of extract(task.content).concat(extract(task.desc))) {
                if (/^https?:/i.test(url) && !seen.has(url)) {
                    seen.add(url);
                    urls.push(url);
                }
            }
        }
        const download = async (url) => {
            try {
                const resp = await fetch(url);
                if (!resp.ok) {
                    return;
                }
                const blob = await resp.blob();
                let name = decodeURIComponent(url.split("?")[0].split("/").pop() || "image");
                if (!/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name)) {
                    name += ".png";
                }
                const fileName = `dida_${Date.now()}_${Math.random().toString(36).slice(2, 8)}_${name}`
                    .replace(/[\\/:*?"<>|]/g, "_");
                const form = new FormData();
                form.append("path", `data/assets/${fileName}`);
                form.append("isDir", "false");
                form.append("file", blob, fileName);
                if (await putFileOk(form)) {
                    map.set(url, `assets/${fileName}`);
                }            } catch (e) {
                console.error("[fomo] download task image failed", url, e);
            }
        };
        for (let i = 0; i < urls.length; i += 4) {
            await Promise.all(urls.slice(i, i + 4).map(download));
        }
        return map;
    }

    /** 把滴答任务拆成：标题（首行）+ 其余内容行（标签转块引用） */
    async taskToEntry(task, imageMap, target, tagCache) {
        const title = String(task.title || "").trim() || "(无标题)";
        const lines = [];
        // 把 content/desc 中的远程图片链接换成已下载的本地资源路径
        const replaceImgs = (html) => {
            let out = String(html || "");
            if (imageMap && imageMap.size) {
                for (const [url, local] of imageMap) {
                    out = out.split(url).join(local);
                }
            }
            return out;
        };
        const content = this.htmlToMarkdown(replaceImgs(task.content)).trim();
        if (content && content !== title) {
            lines.push(content);
        }
        const desc = this.htmlToMarkdown(replaceImgs(task.desc)).trim();
        if (desc && desc !== content) {
            lines.push(desc);
        }
        // 标签块引用放在首行（标题行）尾部；优先级单独作为一行
        const tagRefs = [];
        const taskTags = Array.isArray(task.tags) ? task.tags : [];
        for (const t of taskTags) {
            const tid = target && target.notebook ? await this.ensureTagDoc(t, target, tagCache) : "";
            if (tid) {
                tagRefs.push(`((${tid} "${String(t).replace(/^#+/, "").replace(/"/g, "")}"))`);
            }
        }
        const priority = [];
        if (task.priority === 5) {
            priority.push("高优先级");
        } else if (task.priority === 3) {
            priority.push("中优先级");
        } else if (task.priority === 1) {
            priority.push("低优先级");
        }
        if (priority.length) {
            lines.push(priority.join(" "));
        }
        return {title: tagRefs.length ? title + " " + tagRefs.join(" ") : title, lines};
    }

    /** 通用写入：entries = [{date, title, lines}] */
    async writeEntries(entries) {
        const cfg = this.syncConfig;
        let docID = "";
        if (cfg.locationMode === "daily") {
            docID = await this.ensureDailyNote();
        } else {
            docID = await this.resolveDocID(cfg.targetDoc);
        }
        if (!docID) {
            showMessage(this.text("syncNoDoc", "未找到目标文档，请检查保存位置"), 6000);
            return false;
        }
        // 把一个条目的其余内容追加到同一个列表项内
        const appendLines = async (itemID, lines) => {
            for (const line of lines) {
                if (!line) {
                    continue;
                }
                const r = await post(APPEND_ENDPOINT, {
                    dataType: "markdown",
                    data: line,
                    parentID: itemID,
                });
                if (!extractOperation(r)) {
                    return false;
                }
            }
            return true;
        };

        const groupByDate = cfg.locationMode === "daily" ? false : cfg.groupByDate !== false;
        if (!groupByDate) {
            for (const entry of entries) {
                const head = await post(APPEND_ENDPOINT, {
                    dataType: "markdown",
                    data: "- " + entry.title,
                    parentID: docID,
                });
                const operation = extractOperation(head);
                if (!operation) {
                    return false;
                }
                const ids = parseListIDs(operation, extractBlockID(head));
                if (!ids.itemID) {
                    return false;
                }
                if (!await appendLines(ids.itemID, entry.lines)) {
                    return false;
                }
            }
            return true;
        }

        const byDate = new Map();
        for (const entry of entries) {
            if (!byDate.has(entry.date)) {
                byDate.set(entry.date, []);
            }
            byDate.get(entry.date).push(entry);
        }
        for (const [date, list] of byDate) {
            const info = await this.ensureDateList(docID, date);
            if (!info.listID) {
                return false;
            }
            // 新建列表自带一个空项，第一条复用它，避免留下空白列表项
            let reuseItemID = info.itemID || "";
            let reuseParaID = info.paraID || "";
            for (const entry of list) {
                let itemID = "";
                if (reuseItemID && reuseParaID) {
                    const r = await post("/api/block/updateBlock", {
                        dataType: "markdown",
                        data: entry.title,
                        id: reuseParaID,
                    });
                    if (!r || r.code !== 0) {
                        return false;
                    }
                    itemID = reuseItemID;
                    reuseItemID = "";
                    reuseParaID = "";
                } else {
                    const created = await this.appendListItem(info.listID, entry.title);
                    if (!created.itemID) {
                        return false;
                    }
                    itemID = created.itemID;
                }
                if (!await appendLines(itemID, entry.lines)) {
                    return false;
                }
            }
        }
        return true;
    }

    /**
     * 插件启动后自动同步一次。
     *
     * 只在启动时触发一次（原先是思源每次同步完成后触发）；
     * 每个模式各受自己的开关控制，且都受 30 分钟间隔约束。
     */
    async runStartupAutoSync() {
        if (this.disposed) {
            return;
        }
        const cfg = this.syncConfig;
        if (!cfg) {
            return;
        }
        if (cfg.autoSync && !this.shouldSkipByInterval(cfg, "lastFetchTime")) {
            await this.runSync(true);
        }
        if (cfg.didaAutoSync && cfg.didaToken && !this.shouldSkipByInterval(cfg, "didaLastFetchTime")) {
            await this.runDidaSync(true);
        }
        if (cfg.didaDocAutoSync && cfg.didaToken && cfg.didaDocParent &&
            !this.shouldSkipByInterval(cfg, "didaDocLastFetchTime")) {
            await this.runDidaDocSync(true);
        }
    }

    /** 自动同步的最小间隔是否已到；手动同步忽略间隔（间隔固定 30 分钟） */
    shouldSkipByInterval(cfg, lastFetchKey) {
        const minutes = AUTO_SYNC_INTERVAL_MINUTES;
        if (!minutes || minutes <= 0) {
            return false;
        }
        const last = Date.parse(String(cfg[lastFetchKey] || ""));
        if (!last || isNaN(last)) {
            return false;
        }
        return Date.now() - last < minutes * 60 * 1000;
    }

    /** 临时诊断：查看思源当前文档树选中项与新建文档位置相关字段 */
    async diagNewPos() {
        try {
            const s = window.siyuan && window.siyuan.storage ? window.siyuan.storage : {};
            const pick = {};
            for (const k of Object.keys(s)) {
                if (/file|tree|doc|notebook|node|current|select/i.test(k)) {
                    pick[k] = s[k];
                }
            }
            const ls = await post("/api/storage/getLocalStorage", {});
            const lsData = ls && ls.code === 0 ? ls.data : {};
            const lsPick = {};
            for (const k of Object.keys(lsData || {})) {
                if (/file|tree|doc|notebook|node|current|select/i.test(k)) {
                    lsPick[k] = lsData[k];
                }
            }
            this.writeDebug("storage: " + JSON.stringify(pick).slice(0, 800) +
                "\nlocalStorage: " + JSON.stringify(lsPick).slice(0, 800));
        } catch (e) {
            this.writeDebug("diag err: " + (e && e.message ? e.message : e));
        }
    }

    async ensureToken() {
        const cfg = this.syncConfig;
        if (!cfg.accessToken) {
            throw new Error(this.text("needLogin", "尚未登录 flomo：请在设置中通过验证码登录，或填写 accessToken"));
        }
        return cfg.accessToken;
    }

    /** 拉取并按标签过滤 memo */
    async collectNewMemos(token) {
        const cfg = this.syncConfig;
        const raw = await FlomoApi.fetchMemos(token, cfg.lastSyncTime);

        const successTag = cfg.syncSuccessTag || "";
        const exclude = cfg.syncExcludeTags ? cfg.syncExcludeTags.split(/\s+/).filter(Boolean) : [];
        const include = cfg.syncIncludeTags ? cfg.syncIncludeTags.split(/\s+/).filter(Boolean) : [];

        return raw.filter((memo) => {
            if (memo.deleted_at) {
                return false;
            }
            const tags = Array.isArray(memo.tags) ? memo.tags : [];
            if (successTag && tags.includes(successTag)) {
                return false;
            }
            if (cfg.syncTagMode === "1") {
                return include.some((t) => tags.includes(t));
            }
            return exclude.every((t) => !tags.includes(t));
        });
    }

    /* ---------------------------------------------------------------- *
     * flomo 同步：写入
     * ---------------------------------------------------------------- */

    /** HTML 转 Markdown。优先用思源内置 lute，失败时退化为去标签纯文本。 */
    htmlToMarkdown(html) {
        const text = String(html || "");
        try {
            const lute = window.siyuan && window.siyuan.lute;
            if (lute && typeof lute.HTML2Md === "function") {
                return lute.HTML2Md(text);
            }
            const editor = typeof getAllEditor === "function" ? (getAllEditor() || [])[0] : null;
            if (editor && editor.lute && typeof editor.lute.HTML2Md === "function") {
                return editor.lute.HTML2Md(text);
            }
        } catch (e) {
            console.error("[fomo] HTML2Md failed", e);
        }
        return text
            .replace(/<br\s*\/?>/gi, "\n")
            .replace(/<\/(p|div|li|h[1-6])>/gi, "\n")
            .replace(/<[^>]+>/g, "")
            .replace(/&nbsp;/g, " ")
            .replace(/&lt;/g, "<")
            .replace(/&gt;/g, ">")
            .replace(/&amp;/g, "&")
            .trim();
    }

    /** 下载 memo 图片到 assets/（每批 4 个并发），返回 url -> 本地路径 映射 */
    async downloadMemoImages(memos) {
        const map = new Map();
        const jobs = [];
        const seen = new Set();
        for (const memo of memos) {
            const files = Array.isArray(memo.files) ? memo.files : [];
            for (const file of files) {
                if (file && file.id && file.url && !seen.has(file.url)) {
                    seen.add(file.url);
                    jobs.push(file);
                }
            }
        }
        const download = async (file) => {
            try {
                const resp = await fetch(file.url);
                if (!resp.ok) {
                    return;
                }
                const blob = await resp.blob();
                let name = file.name || "image.png";
                if (!/\.(png|jpe?g|gif|webp|svg|bmp)$/i.test(name)) {
                    name += ".png";
                }
                const fileName = `${file.id}_${name}`.replace(/[\\/:*?"<>|]/g, "_");
                const form = new FormData();
                form.append("path", `data/assets/${fileName}`);
                form.append("isDir", "false");
                form.append("file", blob, fileName);
                if (await putFileOk(form)) {
                    map.set(file.url, `assets/${fileName}`);
                }
            } catch (e) {
                console.error("[fomo] download image failed", file.id, e);
            }
        };
        for (let i = 0; i < jobs.length; i += 4) {
            await Promise.all(jobs.slice(i, i + 4).map(download));
        }
        return map;
    }

    /** 把一条 memo 转成 Markdown 文本（含图片链接与标签块引用） */
    async memoToMarkdown(memo, imageMap, target, tagCache) {
        let md = this.htmlToMarkdown(memo.content);
        md = md.replace(/\\\[/g, "[").replace(/\\\]/g, "]").replace(/\\_/g, "_");
        // 标签写在正文里（flomo 的 tags 字段通常为空），从正文扫描
        const tags = this.extractTagsFromText(md);
        if (tags.length && target && target.notebook) {
            md = await this.tagifyText(md, tags, target, tagCache);
        }
        const files = Array.isArray(memo.files) ? memo.files : [];
        const imageLines = [];
        for (const file of files) {
            const local = imageMap.get(file.url);
            if (local) {
                imageLines.push(`![${file.name || "image"}](${local})`);
            }
        }
        if (imageLines.length) {
            md = (md ? md + "\n" : "") + imageLines.join("\n");
        }
        return md.trim();
    }

    /** 导出 memo 日期（YYYY-MM-DD），用于浮墨文档按日归档 */
    memoDate(memo) {
        const created = memo && (memo.created || memo.updated_at);
        const t = FlomoApi.parseLocalTime(created);
        return `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`;
    }

    /** 主写入：按通用保存位置分发 */
    async writeMemos(memos) {
        const cfg = this.syncConfig;
        const imageMap = cfg.downloadImages === false
            ? new Map()
            : await this.downloadMemoImages(memos);
        try {
            if (cfg.locationMode === "daily") {
                const docID = await this.ensureDailyNote();
                if (!docID) {
                    showMessage(this.text("syncNoNotebook", "无法获取今日日记，请检查 daily note 笔记本配置"), 6000);
                    return false;
                }
                return await this.writeMemosToDoc(docID, memos, imageMap, false);
            }
            const docID = await this.resolveDocID(cfg.targetDoc);
            if (!docID) {
                showMessage(this.text("syncNoDoc", "未找到目标文档，请检查保存位置中的文档 ID 或标题"), 6000);
                return false;
            }
            return await this.writeMemosToDoc(docID, memos, imageMap, cfg.groupByDate !== false);
        } catch (e) {
            console.error("[fomo] writeMemos failed", e);
            showMessage(this.text("syncFailed", "同步失败：") + (e && e.message ? e.message : e), 8000);
            return false;
        }
    }

    /**
     * 写入到文档。
     * groupByDate=true：按 memo 日期分组，写入对应日期标题下的列表；
     * groupByDate=false：直接追加到文档末尾。
     */
    async writeMemosToDoc(docID, memos, imageMap, groupByDate) {
        const target = await this.getDefaultNotebook();
        const tagCache = new Map();
        if (!groupByDate) {
            for (const memo of memos) {
                const md = await this.memoToMarkdown(memo, imageMap, target, tagCache);
                if (!md) {
                    continue;
                }
                const result = await post(APPEND_ENDPOINT, {
                    dataType: "markdown",
                    data: "- " + md,
                    parentID: docID,
                });
                if (!extractOperation(result)) {
                    return false;
                }
            }
            return true;
        }

        const byDate = new Map();
        for (const memo of memos) {
            const date = this.memoDate(memo);
            if (!byDate.has(date)) {
                byDate.set(date, []);
            }
            byDate.get(date).push(memo);
        }
        for (const [date, list] of byDate) {
            const info = await this.ensureDateList(docID, date);
            if (!info.listID) {
                return false;
            }
            // 新建列表自带一个空项，第一条复用它，避免留下空白列表项
            let reuseItemID = info.itemID || "";
            let reuseParaID = info.paraID || "";
            for (const memo of list) {
                const md = await this.memoToMarkdown(memo, imageMap, target, tagCache);
                if (!md) {
                    continue;
                }
                if (reuseItemID && reuseParaID) {
                    const r = await post("/api/block/updateBlock", {
                        dataType: "markdown",
                        data: "- " + md,
                        id: reuseItemID,
                    });
                    if (!r || r.code !== 0) {
                        return false;
                    }
                    reuseItemID = "";
                    reuseParaID = "";
                    continue;
                }
                const created = await this.appendListItem(info.listID, md);
                if (!created.itemID) {
                    return false;
                }
            }
        }
        return true;
    }

    /** 回写“已同步”标签 */
    async writeBackTags(token, memos) {
        const cfg = this.syncConfig;
        const tag = cfg.syncSuccessTag;
        if (!tag) {
            return;
        }
        for (const memo of memos) {
            try {
                await FlomoApi.addTagToMemo(token, memo, tag);
            } catch (e) {
                console.error("[fomo] writeBackTag failed", memo.slug, e);
            }
        }
    }

    /**
     * 按钮一：确保今天的日期标题存在，然后打开浮墨并聚焦到该标题。
     * 不追加任何列表项。
     */
    async openToday() {
        if (this.busy || this.disposed) {
            return;
        }
        this.busy = true;
        try {
            if (!this.syncConfig) {
                await this.loadSyncConfig();
            }
            const cfg = this.syncConfig || {};
            let docID = "";
            let headingID = "";
            if (cfg.locationMode === "daily") {
                docID = await this.ensureDailyNote();
            } else {
                docID = await this.resolveDocID(cfg.targetDoc);
                // 只确保日期标题存在，不创建列表，避免留下空白列表项
                if (docID && cfg.groupByDate !== false) {
                    headingID = await this.ensureDateHeading(docID, today());
                }
            }
            if (!docID) {
                showMessage(this.text("notFound", "未找到目标文档，请在同步设置中检查保存位置。"), 6000);
                return;
            }
            this.openFumo(docID, headingID);
        } catch (e) {
            console.error("[fomo]", e);
            showMessage(this.text("failed", "写入浮墨失败，请查看控制台日志。"), 6000);
        } finally {
            this.busy = false;
        }
    }

    /**
     * 按钮二：在弹窗中用思源原生编辑器（Protyle）写一条记录。
     *
     * 实现思路：
     * 1. 先在浮墨文档当天列表末尾建一个空列表项作为占位块；
     * 2. 弹窗里用 Protyle 绑定这个真实块，用户编辑即实时保存；
     * 3. 点“确定”保留该块，点“取消”删除该块（内容不留下痕迹）。
     *
     * 这样换行、缩进、标题、引述等结构全部由思源自己处理，
     * 不需要手写 Markdown 解析。
     */
    async promptAppend() {
        if (this.busy || this.disposed) {
            return;
        }
        this.busy = true;
        let docID = "";
        let itemID = "";
        let paraID = "";
        try {
            if (!this.syncConfig) {
                await this.loadSyncConfig();
            }
            const target = await this.resolveWriteTarget(today());
            if (!target.docID) {
                showMessage(this.text("notFound", "未找到目标文档，请在同步设置中检查保存位置。"), 6000);
                return;
            }
            docID = target.docID;
            const created = target.listID
                ? (target.itemID
                    ? {itemID: target.itemID, paraID: target.paraID}
                    : await this.appendListItem(target.listID, ""))
                : await this.appendListItemToDoc(docID);
            itemID = created.itemID;
            paraID = created.paraID;
            if (!itemID || !paraID) {
                showMessage(this.text("failed", "写入浮墨失败，请查看控制台日志。"), 6000);
                return;
            }
        } catch (e) {
            console.error("[fomo]", e);
            showMessage(this.text("failed", "写入浮墨失败，请查看控制台日志。"), 6000);
            return;
        } finally {
            this.busy = false;
        }

        this.openEditorDialog(docID, itemID, paraID);
    }

    /**
     * 打开内嵌 Protyle 编辑器的对话框。
     *
     * 绑定的是列表项内的空段落（而非列表项本身），
     * 弹窗里因此显示为普通段落，没有列表圆点和缩进；
     * 在其中按 Enter 新建的段落仍落在同一个列表项内。
     *
     * @param fumoID 浮墨文档 ID
     * @param itemID 占位列表项 ID（取消时整体删除）
     * @param paraID 列表项内的空段落 ID（Protyle 绑定它）
     */
    openEditorDialog(fumoID, itemID, paraID) {
        const languages = (window.siyuan && window.siyuan.languages) || {};
        const cancelText = languages.cancel || "取消";
        const confirmText = languages.confirm || "确定";

        let settled = false;
        const dialog = new Dialog({
            title: this.text("inputTitle", "记一笔"),
            content: `<div class="b3-dialog__content" style="padding:8px 12px;">
    <div class="fomo-editor" style="height:30vh;min-height:7em;max-height:42vh;overflow-y:auto;"></div>
    <div class="b3-dialog__hint" style="font-size:12px;opacity:.65;margin-top:6px;">${this.escapeHTML(this.text("inputHint", "支持思源原生编辑：/ 触发命令，Ctrl/⌘ + Enter 提交"))}</div>
</div>
<div class="b3-dialog__action">
    <button class="b3-button b3-button--cancel">${this.escapeHTML(cancelText)}</button>
    <div class="fn__space"></div>
    <button class="b3-button b3-button--primary" data-fomo-confirm="true">${this.escapeHTML(confirmText)}</button>
</div>`,
            width: this.isMobile() ? "92vw" : "560px",
            height: "auto",
            destroyCallback: () => {
                // 关闭对话框（点遮罩、ESC 等）等同于取消，清理占位块。
                if (!settled) {
                    this.discardPlaceholder(itemID);
                }
            },
        });

        const container = dialog.element.querySelector(".fomo-editor");
        const buttons = dialog.element.querySelectorAll(".b3-dialog__action .b3-button");
        const confirmButton = buttons[buttons.length - 1];

        // 挂载思源原生编辑器。绑定的是真实块，所以编辑内容会实时写入文档。
        try {
            this.editorProtyle = new Protyle(this.getApp(), container, {
                blockId: paraID,
                rootId: fumoID,
                mode: "wysiwyg",
                action: [Constants.CB_GET_FOCUS],
                click: {
                    preventInsetEmptyBlock: true,
                },
                render: {
                    breadcrumb: false,
                    background: false,
                    title: false,
                    gutter: false,
                    scroll: false,
                },
                toolbar: PROTYLE_TOOLBAR,
                after: (instance) => {
                    try {
                        // 部分环境下 Protyle 初建时会被置为只读，这里强制启用编辑
                        if (instance && typeof instance.enable === "function") {
                            instance.enable();
                        }
                        if (instance && instance.protyle) {
                            instance.protyle.disabled = false;
                        }
                        const p = instance && instance.protyle ? instance.protyle : null;
                        const b = p && p.block ? p.block : {};
                        const wys = p && p.wysiwyg ? p.wysiwyg.element : null;
                        this.writeDebug(
                            `editor ready: paraID=${paraID} blockID=${b.id || "?"} rootID=${b.rootID || "?"} ` +
                            `showAll=${b.showAll} disabled=${p ? p.disabled : "?"} containerH=${container ? container.clientHeight : 0} ` +
                            `wysH=${wys ? wys.clientHeight : 0} editable=${!!(wys && wys.querySelector('[contenteditable="true"]'))} ` +
                            `html=${wys ? String(wys.innerHTML).slice(0, 240) : ""}`
                        );
                    } catch (err) {
                        console.error("[fomo] diagnostics failed", err);
                    }
                    this.focusProtyle(instance);
                },
            });
        } catch (e) {
            const detail = e && e.message ? e.message : String(e);
            console.error("[fomo] mount Protyle failed", e);
            this.writeDebug(`mount Protyle failed: blockId=${paraID} hasApp=${!!this.getApp()} hasContainer=${!!container} error=${detail}\n${e && e.stack ? e.stack : ""}`);
            showMessage(this.text("editorFailed", "编辑器加载失败") + "：" + detail, 10000);
            settled = true;
            dialog.destroy();
            this.discardPlaceholder(itemID);
            return;
        }

        const confirm = async () => {
            if (settled) {
                return;
            }
            settled = true;
            dialog.destroy();
            await this.finalizePlaceholder(paraID, itemID, fumoID);
        };

        const cancel = () => {
            if (settled) {
                return;
            }
            settled = true;
            dialog.destroy();
            this.discardPlaceholder(itemID);
        };

        buttons[0].addEventListener("click", cancel);
        confirmButton.addEventListener("click", confirm);

        // Ctrl/⌘ + Enter 提交，Esc 取消。
        dialog.element.addEventListener("keydown", (event) => {
            if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                event.stopPropagation();
                confirm();
                return;
            }
            if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                cancel();
            }
        });
    }

    /**
     * 把诊断信息写入 temp 目录（不参与同步与历史快照），便于排查前端报错。
     */
    async writeDebug(text) {
        try {
            const content = `[${new Date().toISOString()}] ${text}\n`;
            const form = new FormData();
            form.append("path", "/temp/fomo/debug.log");
            form.append("isDir", "false");
            form.append("file", new File([content], "debug.log"));
            const appId = window.siyuan && window.siyuan.ws && window.siyuan.ws.app
                ? window.siyuan.ws.app.appId
                : "";
            if (appId) {
                form.append("app", appId);
            }
            await fetch("/api/file/putFile", {method: "POST", body: form});
        } catch (err) {
            console.error("[fomo] writeDebug failed", err);
        }
    }

    /**
     * 渲染完成后把光标定位到编辑器内。
     */
    focusProtyle(protyle) {
        try {
            const instance = protyle && protyle.getInstance ? protyle.getInstance() : protyle;
            if (!instance || !instance.protyle || !instance.protyle.wysiwyg) {
                return;
            }
            const element = instance.protyle.wysiwyg.element;
            if (!element) {
                return;
            }
            const editable = element.querySelector('[contenteditable="true"]') || element;
            if (editable && typeof editable.focus === "function") {
                editable.focus();
            }
        } catch (e) {
            console.error("[fomo] focusProtyle failed", e);
        }
    }

    /**
     * 确认写入：若占位块仍为空则删除，避免留下空条目。
     */
    async finalizePlaceholder(paraID, itemID, fumoID) {
        try {
            const empty = await this.isBlockEmpty(paraID);
            if (empty) {
                await this.deleteBlock(itemID);
                showMessage(this.text("inputEmpty", "内容为空，没有写入任何记录。"), 4000);
                return;
            }
            // 按需求：记完后不跳转，停留当前页面
            showMessage(this.text("noteSaved", "已记一笔"), 2000);
        } catch (e) {
            console.error("[fomo] finalizePlaceholder failed", e);
            showMessage(this.text("failed", "写入浮墨失败，请查看控制台日志。"), 6000);
        }
    }

    /**
     * 取消写入：删除占位块及其子树。
     */
    discardPlaceholder(placeholderID) {
        this.deleteBlock(placeholderID).catch((e) => {
            console.error("[fomo] discardPlaceholder failed", e);
        });
    }

    /**
     * 判断一个列表项是否没有实际内容。
     *
     * 列表项自身的 content 字段始终为空，文字存在它的子段落里，
     * 因此要一并检查子段落。
     */
    async isBlockEmpty(blockID) {
        // 先确保 SQL 索引已落盘，否则刚编辑的块可能查不到。
        await post("/api/sqlite/flushTransaction", {});
        const rows = await this.query(
            `SELECT id, type, content FROM blocks WHERE id='${escapeSQL(blockID)}' LIMIT 1`
        );
        if (!rows.length) {
            return true;
        }
        if (String(rows[0].content || "").trim().length > 0) {
            return false;
        }
        // 检查子块（段落、标题、引述等）是否有文字。
        const children = await this.query(
            `SELECT content FROM blocks WHERE parent_id='${escapeSQL(blockID)}'`
        );
        for (const child of children) {
            if (String(child.content || "").trim().length > 0) {
                return false;
            }
        }
        return true;
    }

    /**
     * 删除一个块。
     */
    async deleteBlock(blockID) {
        const result = await post("/api/block/deleteBlock", {id: blockID});
        if (!result || result.code !== 0) {
            console.error("[fomo] deleteBlock failed", JSON.stringify(result));
            return false;
        }
        return true;
    }

    /**
     * 转义 HTML 特殊字符，避免文案破坏对话框结构。
     */
    escapeHTML(value) {
        return String(value)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#39;");
    }

    /**
     * 执行只读 SQL，返回结果行数组。
     */
    async query(stmt) {
        const response = await post(SQL_ENDPOINT, {stmt});
        if (!response || response.code !== 0 || !response.data) {
            console.error("[fomo] SQL failed", JSON.stringify(response));
            return [];
        }
        if (!Array.isArray(response.data)) {
            console.error("[fomo] unexpected SQL payload", JSON.stringify(response.data).slice(0, 500));
            return [];
        }
        if (!response.data.length) {
            return [];
        }
        return response.data;
    }

    /**
     * 按标题查找「浮墨」文档，避免硬编码块 ID 在文档重建后失效。
     */
    async findFumoDocID(title = FUMO_DOC_TITLE) {
        const rows = await this.query(
            `SELECT id FROM blocks WHERE type='d' AND content='${escapeSQL(title)}' ORDER BY created DESC LIMIT 1`
        );
        if (!rows.length) {
            return "";
        }
        return rows[0].id;
    }

    /**
     * 按文档 ID 或标题解析目标文档 ID。
     *
     * 兼容多种粘贴方式：
     *   - 纯文档 ID：20240329000000-l72zpfd
     *   - 文档链接：siyuan://blocks/20240329000000-l72zpfd
     *   - Markdown 链接：[标题](siyuan://blocks/20240329000000-l72zpfd)
     *   - 带引号或空白： " 20240329000000-l72zpfd "
     * 若填的是块 ID（段落、标题等），自动取其所属文档。
     */
    async resolveDocID(value) {
        const blockID = this.extractBlockID(value);
        if (blockID) {
            // 先确保 SQL 索引已落盘，否则刚创建的文档可能查不到
            await post("/api/sqlite/flushTransaction", {});
            const rows = await this.query(
                `SELECT id, type, root_id FROM blocks WHERE id='${escapeSQL(blockID)}' LIMIT 1`
            );
            if (rows.length) {
                const row = rows[0];
                if (row.type === "d") {
                    return row.id;
                }
                // 非文档块：取其所属文档
                if (row.root_id) {
                    return row.root_id;
                }
            }
            return "";
        }
        return await this.findFumoDocID(String(value || "").trim());
    }

    /**
     * 从输入中提取块 ID。
     *
     * 支持纯 ID、siyuan://blocks/xxx 链接、Markdown 链接与带引号/空白的粘贴；
     * 不是 ID 时返回空字符串。
     */
    extractBlockID(value) {
        const text = String(value === undefined || value === null ? "" : value).trim();
        if (!text) {
            return "";
        }
        // 去掉 Markdown 链接外壳，取链接目标
        let target = text;
        const linkMatch = /\]\(\s*([^)]+?)\s*\)/.exec(target);
        if (linkMatch) {
            target = linkMatch[1];
        }
        // 取 siyuan://blocks/xxx 或其中/末尾的块 ID
        const idMatch = /(?:siyuan:\/\/blocks\/)?(\d{14}-[a-z0-9]{7})/i.exec(target);
        if (!idMatch) {
            return "";
        }
        return idMatch[1];
    }

    /**
     * 读取某笔记本设置里的「新建文档默认存放路径」。
     *
     * 标签文档统一建在内容实际写入的父文档所在笔记本，并沿用该笔记本的默认路径；
     * 含模板变量时忽略，避免建出字面路径。
     */
    async getNotebookDir(notebook) {
        if (!notebook) {
            return "";
        }
        try {
            const conf = await post("/api/notebook/getNotebookConf", {notebook});
            const savePath = conf && conf.code === 0 && conf.data && conf.data.conf
                ? String(conf.data.conf.docCreateSavePath || "")
                : "";
            if (savePath && !savePath.includes("{{")) {
                return savePath.replace(/\/+$/, "");
            }
        } catch (e) {
            console.error("[fomo] get notebook conf failed", e);
        }
        return "";
    }

    /**
     * 取得标签文档的创建目标：内容实际写入的父文档所在笔记本 + 该笔记本默认存放路径。
     *
     * 保存位置为文档时取该文档所在笔记本；保存到今日日记时取当天日记所在笔记本；
     * 都取不到时才兜底到最后打开的文档所在笔记本。
     */
    async getDefaultNotebook() {
        const cfg = this.syncConfig || {};
        const boxOf = async (id) => {
            if (!id) {
                return "";
            }
            const rows = await this.query(
                `SELECT box FROM blocks WHERE id='${escapeSQL(id)}' LIMIT 1`
            );
            return rows.length ? (rows[0].box || "") : "";
        };
        // 1. 内容实际写入的文档所在笔记本
        let notebook = "";
        if (cfg.locationMode === "daily") {
            notebook = await boxOf(await this.ensureDailyNote());
        } else {
            notebook = await boxOf(await this.resolveDocID(cfg.targetDoc));
        }
        // 2. 兜底：最后打开的文档所在笔记本
        if (!notebook) {
            const resp = await post("/api/storage/getLocalStorage", {});
            const info = resp && resp.code === 0 && resp.data ? resp.data["local-docinfo"] : null;
            notebook = await boxOf(info && info.id ? info.id : "");
        }
        if (!notebook) {
            return {notebook: "", dir: ""};
        }
        return {notebook, dir: await this.getNotebookDir(notebook)};
    }

    /**
     * 取指定文档所在笔记本，以及该笔记本「新建文档默认存放路径」。
     *
     * 文档模式在父文档所在的笔记本里创建子文档与标签文档，
     * 与浮墨保存位置无关，因此单独取一次。
     */
    async getDocNotebookTarget(docID) {
        const rows = await this.query(
            `SELECT box, hpath FROM blocks WHERE id='${escapeSQL(docID)}' LIMIT 1`
        );
        const notebook = rows.length ? (rows[0].box || "") : "";
        const hpath = rows.length ? String(rows[0].hpath || "").replace(/\/+$/, "") : "";
        if (!notebook) {
            return {notebook: "", dir: "", hpath};
        }
        return {notebook, dir: await this.getNotebookDir(notebook), hpath};
    }

    /** 确保标签对应文档存在（现有就用），返回文档 ID */
    async ensureTagDoc(tagName, target, cache) {
        const name = String(tagName || "").trim().replace(/^#+/, "").split("/").pop().trim();
        const notebook = target && target.notebook ? target.notebook : "";
        if (!name || !notebook) {
            return "";
        }
        if (cache && cache.has(name)) {
            return cache.get(name);
        }
        const rows = await this.query(
            `SELECT id FROM blocks WHERE type='d' AND content='${escapeSQL(name)}' AND box='${escapeSQL(notebook)}' LIMIT 1`
        );
        let id = rows.length ? rows[0].id : "";
        if (!id) {
            const baseDir = target && target.dir ? target.dir : "";
            const resp = await post("/api/filetree/createDocWithMd", {
                notebook: notebook,
                path: baseDir + "/" + name.replace(/\//g, "／"),
                markdown: "",
            });
            if (resp && resp.code === 0 && typeof resp.data === "string") {
                id = resp.data;
            }
        }
        if (cache && id) {
            cache.set(name, id);
        }
        return id;
    }

    /** 从正文里找出标签：flomo 的标签是纯文本，形如 “# 标签” */
    extractTagsFromText(text) {
        const out = [];
        const re = /#\s*([^\s#<>()\[\]]+)/g;
        const s = String(text || "");
        let m;
        while ((m = re.exec(s)) !== null) {
            const name = m[1].trim();
            if (name && !out.includes(name)) {
                out.push(name);
            }
        }
        return out;
    }

    /** 把文本里的 #标签 替换为块引用（原文位置不变） */
    async tagifyText(text, tags, target, cache) {
        let out = String(text || "");
        const list = Array.isArray(tags) ? tags : [];
        if (!list.length) {
            return out;
        }
        const map = new Map();
        for (const t of list) {
            const id = await this.ensureTagDoc(t, target, cache);
            if (id) {
                const raw = String(t).replace(/^#+/, "").trim();
                map.set(raw, id);
                const last = raw.split("/").pop().trim();
                if (last) {
                    map.set(last, id);
                }
            }
        }
        if (!map.size) {
            return out;
        }
        return out.replace(/#\s*([^\s#<>()\[\]]+)/g, (m, name) => {
            const id = map.get(name) || map.get(name.split("/").pop());
            return id ? `((${id} "${name.replace(/"/g, "")}"))` : m;
        });
    }

    /** 获取 / 创建今日日记文档 ID */
    async ensureDailyNote() {
        const cfg = this.syncConfig || {};
        let notebook = cfg.dailyNotebook;
        if (!notebook) {
            const resp = await post("/api/storage/getLocalStorage", {});
            notebook = resp && resp.code === 0 && resp.data ? resp.data["local-dailynoteid"] : "";
        }
        if (!notebook) {
            return "";
        }
        const resp = await post("/api/filetree/createDailyNote", {notebook});
        return resp && resp.code === 0 && resp.data ? resp.data.id : "";
    }

    /**
     * 解析写入目标（三个按钮共用）。
     * 返回 { docID, headingID, listID }。
     */
    async resolveWriteTarget(date) {
        const cfg = this.syncConfig || {};
        if (cfg.locationMode === "daily") {
            const docID = await this.ensureDailyNote();
            return {docID, headingID: "", listID: ""};
        }
        const docID = await this.resolveDocID(cfg.targetDoc);
        if (!docID) {
            return {docID: "", headingID: "", listID: ""};
        }
        if (cfg.groupByDate) {
            const info = await this.ensureDateList(docID, date || today());
            return {
                docID,
                headingID: info.headingID || "",
                listID: info.listID || "",
                itemID: info.itemID || "",
                paraID: info.paraID || "",
            };
        }
        return {docID, headingID: "", listID: "", itemID: "", paraID: ""};
    }

    /**
     * 找到当天的日期标题，不存在时在文档首位创建。返回标题块 ID。
     */
    async ensureDateHeading(fumoID, date) {
        // 先确保 SQL 索引落盘，避免刚写入的标题/列表查不到而重复创建。
        const rows = await this.query(
            `SELECT id FROM blocks WHERE type='h' AND subtype='h${HEADING_LEVEL}' AND content='${escapeSQL(date)}' AND root_id='${escapeSQL(fumoID)}' LIMIT 1`
        );
        if (rows.length) {
            return rows[0].id;
        }
        const id = await this.insertHeading(fumoID, date);
        if (id) {
            await post("/api/sqlite/flushTransaction", {});
        }
        return id;
    }

    /**
     * 找到当天的无序列表容器，不存在时在日期标题之后创建。
     *
     * 返回 { listID, itemID }：
     * - 列表已存在：itemID 为空，由调用方追加占位项；
     * - 刚创建：itemID 是新建列表自带的空列表项，可直接复用，避免多出空条目。
     */
    async ensureDateList(fumoID, date) {
        const headingID = await this.ensureDateHeading(fumoID, date);
        if (!headingID) {
            return {listID: "", itemID: "", paraID: "", headingID: ""};
        }
        const rows = await this.query(
            `SELECT id FROM blocks WHERE type='l' AND subtype='u' AND parent_id='${escapeSQL(headingID)}' LIMIT 1`
        );
        if (rows.length) {
            return {listID: rows[0].id, itemID: "", paraID: "", headingID};
        }
        const created = await this.insertList(fumoID, headingID);
        created.headingID = headingID;
        if (created.listID) {
            await post("/api/sqlite/flushTransaction", {});
        }
        return created;
    }

    /**
     * 在文档中插入日期标题。标题是文档根的直接子块。
     */
    async insertHeading(fumoID, date) {
        const payload = {
            dataType: "markdown",
            data: "### " + date,
            parentID: fumoID,
        };
        // 按日期倒序定位：新日期应插在更旧的日期标题上方
        try {
            const resp = await post("/api/block/getChildBlocks", {id: fumoID});
            const children = resp && resp.code === 0 && Array.isArray(resp.data) ? resp.data : [];
            const isDateHeading = (c) => {
                const t = c.type || "";
                const st = c.subType || c.subtype || "";
                const ct = String(c.content || "").trim();
                return t === "h" && st === `h${HEADING_LEVEL}` && /^\d{4}-\d{2}-\d{2}$/.test(ct);
            };
            let idx = -1;
            for (let i = 0; i < children.length; i++) {
                const c = children[i];
                if (isDateHeading(c) && String(c.content || "").trim() < date) {
                    idx = i;
                    break;
                }
            }
            if (idx > 0) {
                // 插在第一个更旧日期标题的前一个块之后（即紧贴它上方）
                payload.previousID = children[idx - 1].id;
            } else if (idx < 0) {
                // 新日期比所有日期都旧：插在最后一个日期标题之后
                for (let i = children.length - 1; i >= 0; i--) {
                    if ((children[i].type || "") === "h") {
                        payload.previousID = children[i].id;
                        break;
                    }
                }
            }
        } catch (e) {
            console.error("[fomo] locate heading position failed", e);
        }
        const result = await post(INSERT_ENDPOINT, payload);
        const id = extractBlockID(result);
        if (!id) {
            console.error("[fomo] insertHeading failed", JSON.stringify(result));
        }
        return id;
    }

    /**
     * 在日期标题之后插入无序列表容器。
     * 标题是叶节点，不能作为 parentID，因此用 previousID 指定插入位置，
     * 存储后该列表的 parent_id 会指向日期标题。
     */
    async insertList(fumoID, headingID) {
        const payload = {
            dataType: "markdown",
            data: "- ",
            parentID: fumoID,
            previousID: headingID,
        };
        const result = await post(INSERT_ENDPOINT, payload);
        const operation = extractOperation(result);
        if (!operation) {
            console.error("[fomo] insertList failed", JSON.stringify(result));
            return {listID: "", itemID: ""};
        }
        return parseListIDs(operation, extractBlockID(result));
    }

    /**
     * 在列表末尾追加一条内容。
     */
    /**
     * 在列表末尾追加一条内容，返回列表项 ID。
     *
     * 直接解析写接口返回的 DOM 取列表项，不用 SQL 反查：
     * 写接口返回时 SQL 索引尚未更新，立刻查询会查不到新块。
     */
    async appendListItem(listID, content) {
        const payload = {
            dataType: "markdown",
            data: "- " + content,
            parentID: listID,
        };
        const result = await post(APPEND_ENDPOINT, payload);
        const operation = extractOperation(result);
        if (!operation) {
            console.error("[fomo] appendListItem failed", JSON.stringify(result));
            return {listID: "", itemID: "", paraID: ""};
        }
        return parseListIDs(operation, extractBlockID(result));
    }

    /** 在文档末尾新建一个空列表项（不按日期分组时使用） */
    async appendListItemToDoc(docID) {
        const payload = {
            dataType: "markdown",
            data: "- ",
            parentID: docID,
        };
        const result = await post(APPEND_ENDPOINT, payload);
        const operation = extractOperation(result);
        if (!operation) {
            console.error("[fomo] appendListItemToDoc failed", JSON.stringify(result));
            return {listID: "", itemID: "", paraID: ""};
        }
        return parseListIDs(operation, extractBlockID(result));
    }

    /**
     * 打开浮墨文档，并聚焦到指定块。
     *
     * 标题块（NodeHeading）渲染在标题区域，不在 wysiwyg 正文区内，
     * 因此思源的 cb-get-focus 对标题无效（见 issue/5420）。
     * 这里用 cb-get-hl 滚动并高亮目标，再用思源编辑器实例自带的
     * focusBlock 完成真正的光标定位。
     */
    openFumo(fumoID, focusID) {
        try {
            const app = this.getApp();
            const target = focusID || fumoID;
            // 聚焦（zoom in）必须同时带 CB_GET_ALL 和 CB_GET_FOCUS：
            // 只带 FOCUS 时内核会补上 CB_GET_SETID（重置 blockid），反而不聚焦。
            const action = focusID
                ? [Constants.CB_GET_ALL, Constants.CB_GET_FOCUS, Constants.CB_GET_HL]
                : [];
            if (this.isMobile()) {
                const open = typeof openMobileFileById === "function"
                    ? openMobileFileById
                    : (window.siyuan && window.siyuan.openMobileFileById);
                if (open) {
                    // 第 7 个参数 forceReload=true：文档已打开时也重新加载成聚焦视图。
                    open(app, target, action, undefined, undefined, undefined, true);
                } else {
                    window.open(`siyuan://blocks/${target}`);
                }
                return;
            }
            const openDoc = typeof openTab === "function"
                ? openTab
                : (window.siyuan && window.siyuan.openTab);
            if (openDoc) {
                openDoc({
                    app: app || "all",
                    doc: {
                        id: target,
                        // zoomIn 让桌面端也聚焦（缩放）到该块
                        zoomIn: Boolean(focusID),
                        action,
                    },
                });
                return;
            }
            window.open(`siyuan://blocks/${target}`);
        } catch (e) {
            console.error("[fomo] open failed", e);
        }
    }

    /**
     * 取得当前前端可用的 app 对象，移动端打开文档时需要。
     */
    getApp() {
        try {
            // Plugin 基类自带 app 引用，比嗅探 window 更可靠。
            if (this.app) {
                return this.app;
            }
            if (window.siyuan && window.siyuan.app) {
                return window.siyuan.app;
            }
        } catch (e) {
            // 忽略：返回 undefined 时退回 openTab。
        }
        return undefined;
    }

    /**
     * 判断当前是否为移动端前端。
     */
    isMobile() {
        try {
            if (typeof getFrontend === "function") {
                return getFrontend().endsWith("mobile");
            }
        } catch (e) {
            console.error("[fomo] isMobile failed", e);
        }
        return false;
    }

    /**
     * 注册命令并记录 langKey，便于卸载时精确清理。
     */
    addFomoCommand(langKey, langText, callback) {
        try {
            this.addCommand({langKey, langText, callback});
            if (!Array.isArray(this.commandKeys)) {
                this.commandKeys = [];
            }
            this.commandKeys.push(langKey);
        } catch (e) {
            console.error("[fomo] addCommand failed", e);
        }
    }

    /**
     * 清理本插件注册的命令。
     * 思源核心 Plugin API 只提供 addCommand，没有 delCommand，
     * 因此这里做版本兼容：存在 delCommand 时直接调用，
     * 否则回退为过滤插件实例上的 commands 数组。
     */
    removeFomoCommands() {
        const keys = Array.isArray(this.commandKeys) ? this.commandKeys : [];
        if (typeof this.delCommand === "function") {
            keys.forEach((key) => {
                try {
                    this.delCommand(key);
                } catch (e) {
                    console.error("[fomo] delCommand failed", e);
                }
            });
            return;
        }
        try {
            if (Array.isArray(this.commands)) {
                this.commands = this.commands.filter((cmd) => !keys.includes(cmd && cmd.langKey));
            }
        } catch (e) {
            console.error("[fomo] remove commands failed", e);
        }
    }

    onunload() {
        this.disposed = true;
        try {
            if (this.eventBus && this.syncReloadHandler) {
                this.eventBus.off("sync-end", this.syncReloadHandler);
            }
        } catch (e) {
            console.error("[fomo] off sync-end failed", e);
        }
        this.mainButton?.remove();
        this.mainButton = null;
        this.todayButton?.remove();
        this.appendButton?.remove();
        this.syncButton?.remove();
        this.todayButton = null;
        this.appendButton = null;
        this.syncButton = null;
        this.removeFomoCommands();
        // 释放可能还挂着的编辑器实例。
        try {
            const instance = this.editorProtyle && this.editorProtyle.getInstance
                ? this.editorProtyle.getInstance()
                : this.editorProtyle;
            if (instance && typeof instance.destroy === "function") {
                instance.destroy();
            }
        } catch (e) {
            console.error("[fomo] destroy editor failed", e);
        }
        this.editorProtyle = null;
        this.busy = false;
    }
};
