/* Zero-dependency pure-JS Meta Threads Data Export parser + ZIP reader.
 * Mirrors threads_cli/export_importer.py rules:
 *  - Zero external CDN or network calls (works under CSP connect-src 'none')
 *  - Supports ZIP (STORE + DEFLATE via native DecompressionStream('deflate-raw')) and standalone JSON
 *  - Strictly skips messages/inbox/* and non-post private account files
 *  - Idempotent Meta Latin-1 UTF-8 double-encoding (mojibake) repair
 *  - Never stores fixed "👍" like placeholder as post text
 *  - Cross-scope complementary merge by post code (saved Caption + liked author & canonical URL)
 */
(function (root) {
  "use strict";

  const SKIP_PATH_FRAGMENTS = [
    "messages/",
    "inbox/",
    "ads_information/",
    "login_and_profile_creation/",
    "settings/",
    "media/",
    "personal_information.json",
    "followers.json",
    "following.json",
    "recently_unfollowed_profiles.json",
    "interest_feeds_on_threads.json",
    "not_interested",
    "your_drafts.json",
    "archived_threads.json",
  ];

  const POST_URL_RE =
    /https?:\/\/(?:www\.)?threads\.(?:com|net)\/(?:@([A-Za-z0-9._-]+)\/post\/|t\/)([A-Za-z0-9_-]+)/i;

  const S2T_SRC =
    "产经习运营业务发计设术软脑网络数据验证评测码员师厂岗职历简录频视语词问题复杂逻辑统构优化资" +
    "销户买卖钱赚跃节动讯团队华为机学课书写读听说讲谈论观点线实际现场应联协调沟报档标准规划战" +
    "竞争态势长转换闭环链阶层类专项补错误败胜权责义价质稳险难轻单打开关进选择决断帮觉识认记忆" +
    "绘图画显隐检寻获传输载装备终键盘响迟缓冲帧宽带无从与仅虽这个们么样没还会对时间过来见给让" +
    "变处释话讨荐广货铺医药养锻炼护脏脉压劳烦虑郁紧张松兴欢乐爱骂梦戏电剧车飞铁桥门厅馆园绩奖" +
    "赛亲妈爷导监总东创伙递签约辞离涨赔亏税账汇兑贷债边区县镇乡沪湾陆亚欧国当艺灵审镜头辑制弹" +
    "赞丝号议条违举级";
  const S2T_DST =
    "產經習運營業務發計設術軟腦網絡數據驗證評測碼員師廠崗職歷簡錄頻視語詞問題複雜邏輯統構優化資" +
    "銷戶買賣錢賺躍節動訊團隊華為機學課書寫讀聽說講談論觀點線實際現場應聯協調溝報檔標準規劃戰" +
    "競爭態勢長轉換閉環鏈階層類專項補錯誤敗勝權責義價質穩險難輕單打開關進選擇決斷幫覺識認記憶" +
    "繪圖畫顯隱檢尋獲傳輸載裝備終鍵盤響遲緩衝幀寬帶無從與僅雖這個們麼樣沒還會對時間過來見給讓" +
    "變處釋話討薦廣貨鋪醫藥養鍛煉護臟脈壓勞煩慮鬱緊張鬆興歡樂愛罵夢戲電劇車飛鐵橋門廳館園績獎" +
    "賽親媽爺導監總東創夥遞簽約辭離漲賠虧稅賬匯兌貸債邊區縣鎮鄉滬灣陸亞歐國當藝靈審鏡頭輯製彈" +
    "讚絲號議條違舉級";
  const S2T_MAP = new Map();
  const T2S_MAP = new Map();
  for (let i = 0; i < S2T_SRC.length; i++) {
    const s = S2T_SRC[i];
    const d = S2T_DST[i];
    S2T_MAP.set(s, d);
    if (s !== d && !T2S_MAP.has(d)) {
      T2S_MAP.set(d, s);
    }
  }
  const EXTRA_T2S = [
    ["麵", "面"], ["點", "点"], ["臺", "台"], ["帳", "账"], ["係", "系"], ["緒", "绪"],
    ["膚", "肤"], ["財", "财"], ["產", "产"], ["遊", "游"], ["飯", "饭"], ["機", "机"],
    ["簽", "签"], ["證", "证"], ["書", "书"], ["評", "评"], ["記", "记"], ["筆", "笔"],
    ["體", "体"], ["歷", "历"], ["職", "职"], ["業", "业"], ["試", "试"], ["納", "纳"],
    ["運", "运"], ["動", "动"], ["資", "资"], ["關", "关"], ["觀", "观"], ["覺", "觉"],
    ["認", "认"], ["設", "设"], ["計", "计"], ["繪", "绘"], ["攝", "摄"], ["構", "构"],
    ["築", "筑"], ["藝", "艺"], ["審", "审"], ["檔", "档"], ["擴", "扩"], ["鍵", "键"],
    ["時", "时"], ["單", "单"], ["購", "购"], ["買", "买"], ["貓", "猫"], ["寵", "宠"],
    ["飲", "饮"], ["燒", "烧"], ["鍋", "锅"], ["壽", "寿"], ["韓", "韩"], ["國", "国"],
    ["灣", "湾"], ["繩", "绳"], ["館", "馆"], ["訂", "订"], ["錄", "录"], ["紀", "纪"],
    ["劇", "剧"], ["閱", "阅"], ["讀", "读"], ["聽", "听"], ["講", "讲"], ["談", "谈"],
    ["寫", "写"], ["學", "学"], ["習", "习"], ["課", "课"], ["軟", "软"], ["碼", "码"],
    ["網", "网"], ["開", "开"], ["詞", "词"], ["號", "号"], ["語", "语"], ["數", "数"],
    ["據", "据"], ["驗", "验"], ["測", "测"], ["優", "优"], ["統", "统"], ["輯", "辑"],
    ["複", "复"], ["雜", "杂"], ["問", "问"], ["題", "题"], ["轉", "转"], ["換", "换"],
    ["閉", "闭"], ["環", "环"], ["鏈", "链"], ["階", "阶"], ["層", "层"], ["類", "类"],
    ["專", "专"], ["項", "项"], ["補", "补"], ["錯", "错"], ["誤", "误"], ["權", "权"],
    ["責", "责"], ["義", "义"], ["價", "价"], ["質", "质"], ["穩", "稳"], ["險", "险"],
    ["難", "难"], ["輕", "轻"], ["選", "选"], ["擇", "择"], ["決", "决"], ["斷", "断"],
    ["幫", "帮"], ["識", "识"], ["憶", "忆"], ["畫", "画"], ["顯", "显"], ["隱", "隐"],
    ["檢", "检"], ["尋", "寻"], ["獲", "获"], ["傳", "传"], ["輸", "输"], ["載", "载"],
    ["裝", "装"], ["備", "备"], ["終", "终"], ["盤", "盘"], ["響", "响"], ["遲", "迟"],
    ["緩", "缓"], ["幀", "帧"], ["寬", "宽"], ["帶", "带"], ["無", "无"], ["從", "从"],
    ["與", "与"], ["僅", "仅"], ["雖", "虽"], ["這", "这"], ["個", "个"], ["們", "们"],
    ["麼", "么"], ["樣", "样"], ["沒", "没"], ["還", "还"], ["會", "会"], ["對", "对"],
    ["間", "间"], ["過", "过"], ["來", "来"], ["見", "见"], ["給", "给"], ["讓", "让"],
    ["變", "变"], ["處", "处"], ["釋", "释"], ["話", "话"], ["討", "讨"], ["薦", "荐"],
    ["廣", "广"], ["貨", "货"], ["鋪", "铺"], ["醫", "医"], ["藥", "药"], ["養", "养"],
    ["鍛", "锻"], ["煉", "炼"], ["護", "护"], ["臟", "脏"], ["脈", "脉"], ["壓", "压"],
    ["勞", "劳"], ["煩", "烦"], ["慮", "虑"], ["鬱", "郁"], ["緊", "紧"], ["張", "张"],
    ["鬆", "松"], ["興", "兴"], ["歡", "欢"], ["樂", "乐"], ["愛", "爱"], ["罵", "骂"],
    ["夢", "梦"], ["戲", "戏"], ["電", "电"], ["車", "车"], ["飛", "飞"], ["鐵", "铁"],
    ["橋", "桥"], ["門", "门"], ["廳", "厅"], ["園", "园"], ["績", "绩"], ["獎", "奖"],
    ["賽", "赛"], ["親", "亲"], ["媽", "妈"], ["爺", "爷"], ["導", "导"], ["監", "监"],
    ["總", "总"], ["東", "东"], ["創", "创"], ["遞", "递"], ["約", "约"], ["辭", "辞"],
    ["離", "离"], ["漲", "涨"], ["賠", "赔"], ["虧", "亏"], ["稅", "税"], ["匯", "汇"],
    ["兌", "兑"], ["貸", "贷"], ["債", "债"], ["邊", "边"], ["區", "区"], ["縣", "县"],
    ["鎮", "镇"], ["鄉", "乡"], ["滬", "沪"], ["陸", "陆"], ["亞", "亚"], ["歐", "欧"],
    ["當", "当"], ["靈", "灵"], ["鏡", "镜"], ["頭", "头"], ["彈", "弹"], ["讚", "赞"],
    ["絲", "丝"], ["議", "议"], ["條", "条"], ["違", "违"], ["舉", "举"], ["級", "级"],
    ["實", "实"], ["際", "际"], ["現", "现"], ["場", "场"], ["應", "应"], ["聯", "联"],
    ["協", "协"], ["調", "调"], ["溝", "沟"], ["報", "报"], ["標", "标"], ["準", "准"],
    ["規", "规"], ["劃", "划"], ["戰", "战"], ["競", "竞"], ["爭", "争"], ["長", "长"],
    ["線", "线"], ["節", "节"], ["訊", "讯"], ["團", "团"], ["隊", "队"], ["華", "华"],
    ["為", "为"], ["銷", "销"], ["賣", "卖"], ["錢", "钱"], ["賺", "赚"], ["躍", "跃"],
    ["營", "营"], ["發", "发"], ["術", "术"], ["腦", "脑"], ["絡", "络"], ["員", "员"],
    ["師", "师"], ["廠", "厂"], ["崗", "岗"], ["簡", "简"], ["頻", "频"], ["視", "视"],
    ["邏", "逻"],
  ];
  for (let i = 0; i < EXTRA_T2S.length; i++) {
    T2S_MAP.set(EXTRA_T2S[i][0], EXTRA_T2S[i][1]);
  }

  function toTraditionalHint(text) {
    if (!text) return "";
    let out = "";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      out += S2T_MAP.get(ch) || ch;
    }
    return out;
  }

  function toSimplifiedNorm(text) {
    if (!text) return "";
    let out = "";
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      out += T2S_MAP.get(ch) || ch;
    }
    return out;
  }

  const UTF8_FATAL_DECODER = new TextDecoder("utf-8", { fatal: true });
  const UTF8_LENIENT_DECODER = new TextDecoder("utf-8", { fatal: false });
  const UTF8_ENCODER = new TextEncoder();

  function decodeMetaMojibake(text) {
    if (!text || typeof text !== "string") return "";
    let hasHighLatin = false;
    let allLatin1 = true;
    for (let i = 0; i < text.length; i++) {
      const cp = text.charCodeAt(i);
      if (cp >= 0x80 && cp <= 0xff) {
        hasHighLatin = true;
      } else if (cp > 0xff) {
        allLatin1 = false;
      }
    }
    if (!hasHighLatin) return text;

    if (allLatin1) {
      const bytes = new Uint8Array(text.length);
      for (let i = 0; i < text.length; i++) {
        bytes[i] = text.charCodeAt(i);
      }
      try {
        return UTF8_FATAL_DECODER.decode(bytes);
      } catch (_) {
        // fall through to chunk repair
      }
    }

    return text.replace(/[\x80-\xff]+/g, function (chunk) {
      const bytes = new Uint8Array(chunk.length);
      for (let i = 0; i < chunk.length; i++) {
        bytes[i] = chunk.charCodeAt(i);
      }
      try {
        return UTF8_FATAL_DECODER.decode(bytes);
      } catch (_) {
        return chunk;
      }
    });
  }

  // Pure-JS SHA-256 so synthetic export-self keys work deterministically even on file:// without crypto.subtle
  const SHA256_K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);

  function sha256Hex(str) {
    const data = UTF8_ENCODER.encode(str);
    const bitLen = data.length * 8;
    const paddedLen = (((data.length + 9 + 63) >> 6) << 6);
    const buf = new Uint8Array(paddedLen);
    buf.set(data);
    buf[data.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);

    let h0 = 0x6a09e667;
    let h1 = 0xbb67ae85;
    let h2 = 0x3c6ef372;
    let h3 = 0xa54ff53a;
    let h4 = 0x510e527f;
    let h5 = 0x9b05688c;
    let h6 = 0x1f83d9ab;
    let h7 = 0x5be0cd19;
    const w = new Uint32Array(64);

    for (let offset = 0; offset < paddedLen; offset += 64) {
      for (let i = 0; i < 16; i++) {
        w[i] = view.getUint32(offset + i * 4, false);
      }
      for (let i = 16; i < 64; i++) {
        const s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        const s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
        const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + temp1) >>> 0;
        d = c; c = b; b = a; a = (temp1 + temp2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }

    return [h0, h1, h2, h3, h4, h5, h6, h7]
      .map((n) => n.toString(16).padStart(8, "0"))
      .join("");
  }

  function formatUnixUtc(ts) {
    const num = Number(ts);
    if (!Number.isFinite(num) || num <= 0) {
      return { timestamp: "", epoch: 0 };
    }
    const sec = num > 1e12 ? Math.floor(num / 1000) : Math.floor(num);
    const d = new Date(sec * 1000);
    if (Number.isNaN(d.getTime())) {
      return { timestamp: "", epoch: 0 };
    }
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(d.getUTCDate()).padStart(2, "0");
    const hh = String(d.getUTCHours()).padStart(2, "0");
    const mi = String(d.getUTCMinutes()).padStart(2, "0");
    return { timestamp: `${yyyy}-${mm}-${dd} ${hh}:${mi} UTC`, epoch: sec };
  }

  function extractCodeAndHandle(url) {
    if (!url || typeof url !== "string") return { code: "", handle: "" };
    const m = POST_URL_RE.exec(url);
    if (!m) return { code: "", handle: "" };
    return { handle: (m[1] || "").trim(), code: (m[2] || "").trim() };
  }

  function shouldSkipMember(relPath) {
    const norm = String(relPath || "").replace(/\\/g, "/").toLowerCase().replace(/^\.\//, "");
    if (!norm.endsWith(".json")) return true;
    return SKIP_PATH_FRAGMENTS.some((frag) => norm.includes(frag));
  }

  function classifyJsonPayload(filename, data) {
    const name = String(filename || "").toLowerCase();
    if (data && typeof data === "object" && !Array.isArray(data)) {
      if (Array.isArray(data.text_post_app_media_likes)) return "liked";
      if (Array.isArray(data.text_post_app_text_posts)) return "threads";
      if (Array.isArray(data.saved_saved_media)) return "saved";
    }
    if (Array.isArray(data) && (name.includes("saved_threads") || name.includes("saved_posts"))) {
      return "saved";
    }
    if (Array.isArray(data) && data.length > 0 && data[0] && typeof data[0] === "object" && "label_values" in data[0]) {
      return "saved";
    }
    return null;
  }

  function parseSavedThreadsJson(data) {
    const out = [];
    if (Array.isArray(data)) {
      for (const entry of data) {
        if (!entry || typeof entry !== "object") continue;
        const { timestamp, epoch } = formatUnixUtc(entry.timestamp);
        let url = "";
        let caption = "";
        let owner = "";
        const lvs = Array.isArray(entry.label_values) ? entry.label_values : [];
        for (const lv of lvs) {
          if (!lv || typeof lv !== "object") continue;
          const label = String(lv.label || "").trim().toLowerCase();
          const title = String(lv.title || "").trim().toLowerCase();
          if (label === "url") {
            url = String(lv.href || lv.value || "").trim();
          } else if (label === "caption") {
            caption = decodeMetaMojibake(String(lv.value || "")).trim();
          } else if (title === "owner" && Array.isArray(lv.dict)) {
            for (const sub of lv.dict) {
              if (sub && typeof sub === "object") {
                const cand = decodeMetaMojibake(String(sub.value || "")).trim();
                if (cand) {
                  owner = cand.replace(/^@+/, "");
                  break;
                }
              }
            }
          }
        }
        const { code, handle } = extractCodeAndHandle(url);
        if (!code) continue;
        const username = owner || handle;
        const canonicalUrl = username
          ? `https://www.threads.com/@${username}/post/${code}`
          : (url.replace("threads.net", "threads.com") || `https://www.threads.com/t/${code}`);
        out.push({
          code,
          username,
          text: caption,
          timestamp,
          takenAt: epoch,
          url: canonicalUrl,
          scope: "saved",
        });
      }
      return out;
    }

    if (data && typeof data === "object" && Array.isArray(data.saved_saved_media)) {
      for (const entry of data.saved_saved_media) {
        if (!entry || typeof entry !== "object") continue;
        const username = decodeMetaMojibake(String(entry.title || "")).trim().replace(/^@+/, "");
        const smap = entry.string_map_data || {};
        const savedOn = smap["Saved on"] || smap["Time"] || {};
        const url = String(savedOn.href || "").trim();
        const { timestamp, epoch } = formatUnixUtc(savedOn.timestamp);
        const { code, handle } = extractCodeAndHandle(url);
        if (!code) continue;
        const effUser = username || handle;
        const canonicalUrl = effUser
          ? `https://www.threads.com/@${effUser}/post/${code}`
          : `https://www.threads.com/t/${code}`;
        out.push({
          code,
          username: effUser,
          text: "",
          timestamp,
          takenAt: epoch,
          url: canonicalUrl,
          scope: "saved",
        });
      }
    }
    return out;
  }

  function parseLikedThreadsJson(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.text_post_app_media_likes)) {
      return [];
    }
    const out = [];
    for (const entry of data.text_post_app_media_likes) {
      if (!entry || typeof entry !== "object") continue;
      const titleAuthor = decodeMetaMojibake(String(entry.title || "")).trim().replace(/^@+/, "");
      const slds = Array.isArray(entry.string_list_data) ? entry.string_list_data : [];
      for (const sld of slds) {
        if (!sld || typeof sld !== "object") continue;
        const href = String(sld.href || "").trim();
        const { code, handle } = extractCodeAndHandle(href);
        if (!code) continue;
        const username = titleAuthor || handle;
        const { timestamp, epoch } = formatUnixUtc(sld.timestamp);
        const canonicalUrl = username
          ? `https://www.threads.com/@${username}/post/${code}`
          : href.replace("threads.net", "threads.com");
        // Deliberately keep text="" so Meta's fixed "👍" value never pollutes search or overwrites saved Caption
        out.push({
          code,
          username,
          text: "",
          timestamp,
          takenAt: epoch,
          url: canonicalUrl,
          scope: "liked",
        });
      }
    }
    return out;
  }

  const IMAGE_MIME_BY_EXT = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
  };

  function normalizeSafeMediaPath(rawPath) {
    const s = String(rawPath || "").trim().replace(/\\/g, "/");
    if (!s || /^[a-z][a-z0-9+.-]*:/i.test(s)) return "";
    const parts = [];
    for (const seg of s.split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") return "";
      parts.push(seg);
    }
    if (parts.length === 0) return "";
    const norm = parts.join("/");
    const lower = norm.toLowerCase();
    // Strictly isolate private DMs (messages/inbox/*/photos/*, etc.)
    if (lower.startsWith("messages/") || lower.includes("/messages/")) return "";
    const dot = lower.lastIndexOf(".");
    if (dot < 0) return "";
    const ext = lower.slice(dot);
    if (!IMAGE_MIME_BY_EXT[ext]) return "";
    return norm;
  }

  function mediaMimeForPath(normPath) {
    const lower = String(normPath || "").toLowerCase();
    const dot = lower.lastIndexOf(".");
    return dot >= 0 ? (IMAGE_MIME_BY_EXT[lower.slice(dot)] || "") : "";
  }

  function parseThreadsAndRepliesJson(data) {
    if (!data || typeof data !== "object" || !Array.isArray(data.text_post_app_text_posts)) {
      return [];
    }
    const out = [];
    for (const entry of data.text_post_app_text_posts) {
      if (!entry || typeof entry !== "object") continue;
      const mediaEntries = Array.isArray(entry.media) ? entry.media : [];
      if (mediaEntries.length === 0) continue;

      const texts = [];
      const mediaUris = [];
      const seenUris = new Set();
      let firstUri = "";
      let firstTs = entry.creation_timestamp != null ? entry.creation_timestamp : null;
      for (const m of mediaEntries) {
        if (!m || typeof m !== "object") continue;
        if (firstTs == null && m.creation_timestamp != null) {
          firstTs = m.creation_timestamp;
        }
        const t = decodeMetaMojibake(String(m.title || "")).trim();
        if (t && !texts.includes(t)) {
          texts.push(t);
        }
        const rawUri = decodeMetaMojibake(String(m.uri || "")).trim();
        if (rawUri && !firstUri) {
          firstUri = rawUri;
        }
        const safeUri = normalizeSafeMediaPath(rawUri);
        if (safeUri && !seenUris.has(safeUri)) {
          seenUris.add(safeUri);
          mediaUris.push(safeUri);
        }
      }
      if (texts.length === 0 && entry.title) {
        const topT = decodeMetaMojibake(String(entry.title || "")).trim();
        if (topT) texts.push(topT);
      }

      const body = texts.join("\n").trim();
      if (!body && !firstUri && mediaUris.length === 0) continue;
      const { timestamp, epoch } = formatUnixUtc(firstTs);
      const digest = sha256Hex(`${epoch || 0}|${body}|${firstUri}`).slice(0, 10);
      out.push({
        code: `export-self-${epoch || 0}-${digest}`,
        username: "self",
        text: body,
        timestamp,
        takenAt: epoch,
        url: "",
        scope: "threads",
        mediaUris,
      });
    }
    return out;
  }

  // Zero-dependency ZIP reader using End-of-Central-Directory + Central Directory + DecompressionStream('deflate-raw')
  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream !== "function") {
      throw new Error("Browser lacks DecompressionStream('deflate-raw'). Please update or switch to Chrome/Safari/Edge.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const writePromise = writer.write(compressedBytes).then(() => writer.close());
    const reader = ds.readable.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        total += value.byteLength;
      }
    }
    await writePromise;
    const merged = new Uint8Array(total);
    let pos = 0;
    for (const c of chunks) {
      merged.set(c, pos);
      pos += c.byteLength;
    }
    return merged;
  }

  async function extractTargetJsonsFromZip(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const len = bytes.byteLength;

    // Locate EOCD signature 0x06054b50 scanning backward up to 65557 bytes
    const minPos = Math.max(0, len - 65557);
    let eocdOffset = -1;
    for (let i = len - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) {
      throw new Error("Invalid ZIP file: End of Central Directory not found.");
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset + cdSize > len) {
      throw new Error("Corrupt ZIP file: Central Directory exceeds file bounds.");
    }

    const candidates = [];
    let skipped = 0;
    let ptr = cdOffset;

    for (let idx = 0; idx < totalEntries && ptr + 46 <= cdOffset + cdSize; idx++) {
      const sig = view.getUint32(ptr, true);
      if (sig !== 0x02014b50) break;

      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
      const fileName = UTF8_LENIENT_DECODER.decode(nameBytes);
      ptr += 46 + nameLen + extraLen + commentLen;

      if (fileName.endsWith("/")) continue;
      if (shouldSkipMember(fileName)) {
        skipped++;
        continue;
      }

      // Parse Local File Header to locate compressed payload start
      if (localHeaderOffset + 30 > len || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
        skipped++;
        continue;
      }
      const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > len) {
        skipped++;
        continue;
      }

      const rawSlice = bytes.subarray(dataStart, dataEnd);
      let plainBytes;
      if (method === 0) {
        plainBytes = rawSlice;
      } else if (method === 8) {
        plainBytes = await inflateRaw(rawSlice);
      } else {
        skipped++;
        continue;
      }

      candidates.push({
        name: fileName,
        text: UTF8_LENIENT_DECODER.decode(plainBytes),
      });
    }

    return { candidates, skipped };
  }

  async function extractReferencedMediaFromZip(arrayBuffer, wantedUris) {
    const out = new Map();
    if (!wantedUris || wantedUris.size === 0) return out;

    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const len = bytes.byteLength;

    const minPos = Math.max(0, len - 65557);
    let eocdOffset = -1;
    for (let i = len - 22; i >= minPos; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset < 0) return out;

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdSize = view.getUint32(eocdOffset + 12, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);
    if (cdOffset + cdSize > len) return out;

    const wantedList = Array.from(wantedUris);
    let ptr = cdOffset;

    for (let idx = 0; idx < totalEntries && ptr + 46 <= cdOffset + cdSize; idx++) {
      const sig = view.getUint32(ptr, true);
      if (sig !== 0x02014b50) break;

      const method = view.getUint16(ptr + 10, true);
      const compSize = view.getUint32(ptr + 20, true);
      const nameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
      const fileName = UTF8_LENIENT_DECODER.decode(nameBytes);
      ptr += 46 + nameLen + extraLen + commentLen;

      if (fileName.endsWith("/")) continue;
      const safeName = normalizeSafeMediaPath(fileName);
      if (!safeName) continue;

      let matchedKey = "";
      if (wantedUris.has(safeName)) {
        matchedKey = safeName;
      } else {
        for (let k = 0; k < wantedList.length; k++) {
          const w = wantedList[k];
          if (safeName.endsWith(`/${w}`)) {
            matchedKey = w;
            break;
          }
        }
      }
      if (!matchedKey || out.has(matchedKey)) continue;

      if (localHeaderOffset + 30 > len || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
        continue;
      }
      const lhNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lhExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + compSize;
      if (dataEnd > len) continue;

      const rawSlice = bytes.subarray(dataStart, dataEnd);
      let plainBytes;
      if (method === 0) {
        plainBytes = rawSlice.slice();
      } else if (method === 8) {
        plainBytes = await inflateRaw(rawSlice);
      } else {
        continue;
      }

      const mime = mediaMimeForPath(safeName) || "application/octet-stream";
      if (typeof Blob !== "undefined") {
        out.set(matchedKey, new Blob([plainBytes], { type: mime }));
      } else {
        out.set(matchedKey, { bytes: plainBytes, type: mime });
      }
    }

    return out;
  }

  function mergeRecordsIntoMap(recordsMap, items) {
    let addedInScope = 0;
    let updatedInScope = 0;
    for (const item of items) {
      const existing = recordsMap.get(item.code);
      if (!existing) {
        recordsMap.set(item.code, {
          code: item.code,
          username: item.username || "",
          text: item.text || "",
          timestamp: item.timestamp || "",
          takenAt: item.takenAt || 0,
          url: item.url || "",
          scopes: [item.scope],
          mediaUris: Array.isArray(item.mediaUris) ? [...item.mediaUris] : [],
        });
        addedInScope++;
        continue;
      }

      if (Array.isArray(item.mediaUris) && item.mediaUris.length > 0) {
        if (!Array.isArray(existing.mediaUris)) existing.mediaUris = [];
        for (const u of item.mediaUris) {
          if (u && !existing.mediaUris.includes(u)) existing.mediaUris.push(u);
        }
      }

      const hadScope = existing.scopes.includes(item.scope);
      if (!hadScope) {
        existing.scopes.push(item.scope);
        existing.scopes.sort();
        addedInScope++;
      } else {
        updatedInScope++;
      }

      if (item.username && item.username !== "?" && (!existing.username || existing.username === "?")) {
        existing.username = item.username;
      }
      if (item.text && item.text.length >= existing.text.length) {
        existing.text = item.text;
      }
      if (item.url) {
        const newHasPost = item.url.includes("/post/");
        const oldHasPost = existing.url.includes("/post/");
        if (newHasPost && !oldHasPost) {
          existing.url = item.url;
        } else if (!existing.url) {
          existing.url = item.url;
        }
      }
      if (!existing.timestamp && item.timestamp) {
        existing.timestamp = item.timestamp;
      }
      if ((item.takenAt || 0) > (existing.takenAt || 0)) {
        existing.takenAt = item.takenAt;
        if (item.timestamp) existing.timestamp = item.timestamp;
      }
    }
    return { added: addedInScope, updated: updatedInScope };
  }

  async function parseImportInputs(files, existingRecords, onStage) {
    const emit = typeof onStage === "function" ? onStage : () => {};
    emit("read");
    const recordsMap = new Map();
    for (const rec of existingRecords || []) {
      recordsMap.set(rec.code, {
        ...rec,
        scopes: Array.isArray(rec.scopes) ? [...rec.scopes] : [],
        mediaUris: Array.isArray(rec.mediaUris) ? [...rec.mediaUris] : [],
      });
    }

    const rawCandidates = [];
    const zipBuffers = [];
    let filesSkipped = 0;

    for (const file of files) {
      const lower = String(file.name || "").toLowerCase();
      if (lower.endsWith(".zip")) {
        const buf = await file.arrayBuffer();
        zipBuffers.push(buf);
        emit("extract");
        const { candidates, skipped } = await extractTargetJsonsFromZip(buf);
        rawCandidates.push(...candidates);
        filesSkipped += skipped;
      } else if (lower.endsWith(".json")) {
        emit("extract");
        const txt = await file.text();
        rawCandidates.push({ name: file.name, text: txt });
      } else {
        filesSkipped++;
      }
    }

    emit("merge");
    const filesProcessed = [];
    const perScope = {};
    const aiTagCollections = [];
    const aiTagFiles = [];
    const aiTagByKey = new Map();

    const mergeAiCollections = (cols) => {
      for (let i = 0; i < cols.length; i++) {
        const c = cols[i];
        const key = c.name.trim().toLowerCase();
        const prev = aiTagByKey.get(key);
        if (prev) {
          const seen = new Set(prev.codes);
          for (let k = 0; k < c.codes.length; k++) {
            if (!seen.has(c.codes[k])) {
              seen.add(c.codes[k]);
              prev.codes.push(c.codes[k]);
            }
          }
        } else {
          const cloned = { name: c.name, kind: "codes", codes: [...c.codes] };
          aiTagByKey.set(key, cloned);
          aiTagCollections.push(cloned);
        }
      }
    };

    const orderRank = { saved: 0, liked: 1, threads: 2 };
    const classified = [];
    for (const cand of rawCandidates) {
      let payload;
      try {
        payload = JSON.parse(cand.text);
      } catch (_) {
        const aiFallback = parseAiTagPack(cand.text);
        if (aiFallback.ok) {
          mergeAiCollections(aiFallback.collections);
          aiTagFiles.push(cand.name);
        } else {
          filesSkipped++;
        }
        continue;
      }
      const aiPack = parseAiTagPack(payload);
      if (aiPack.ok) {
        mergeAiCollections(aiPack.collections);
        aiTagFiles.push(cand.name);
        continue;
      }
      const baseName = cand.name.split("/").pop() || cand.name;
      const scope = classifyJsonPayload(baseName, payload);
      if (!scope) {
        filesSkipped++;
        continue;
      }
      classified.push({ rank: orderRank[scope], name: cand.name, scope, payload });
    }

    classified.sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.name.localeCompare(b.name)));

    for (const item of classified) {
      let parsed = [];
      if (item.scope === "saved") {
        parsed = parseSavedThreadsJson(item.payload);
      } else if (item.scope === "liked") {
        parsed = parseLikedThreadsJson(item.payload);
      } else {
        parsed = parseThreadsAndRepliesJson(item.payload);
      }
      const { added, updated } = mergeRecordsIntoMap(recordsMap, parsed);
      filesProcessed.push(item.name);
      if (!perScope[item.scope]) {
        perScope[item.scope] = { parsed: 0, added: 0, updated: 0 };
      }
      perScope[item.scope].parsed += parsed.length;
      perScope[item.scope].added += added;
      perScope[item.scope].updated += updated;
    }

    const posts = Array.from(recordsMap.values()).sort((a, b) => (b.takenAt || 0) - (a.takenAt || 0));

    // Extract ONLY local images explicitly referenced by authored threads_and_replies posts (strictly excluding messages/*)
    const wantedMedia = new Set();
    for (const p of posts) {
      if (Array.isArray(p.mediaUris) && p.scopes.includes("threads")) {
        for (const u of p.mediaUris) {
          const safe = normalizeSafeMediaPath(u);
          if (safe) wantedMedia.add(safe);
        }
      }
    }
    const mediaBlobs = new Map();
    if (wantedMedia.size > 0 && zipBuffers.length > 0) {
      for (const buf of zipBuffers) {
        const found = await extractReferencedMediaFromZip(buf, wantedMedia);
        for (const [k, blob] of found.entries()) {
          if (!mediaBlobs.has(k)) mediaBlobs.set(k, blob);
        }
      }
      filesSkipped = Math.max(0, filesSkipped - mediaBlobs.size);
    }

    let complementaryMerged = 0;
    let savedCount = 0;
    let likedCount = 0;
    let threadsCount = 0;
    for (const p of posts) {
      const hasSaved = p.scopes.includes("saved");
      const hasLiked = p.scopes.includes("liked");
      const hasThreads = p.scopes.includes("threads");
      if (hasSaved) savedCount++;
      if (hasLiked) likedCount++;
      if (hasThreads) threadsCount++;
      if (hasSaved && hasLiked && p.text && p.username) {
        complementaryMerged++;
      }
    }

    return {
      posts,
      mediaBlobs,
      aiTagCollections,
      summary: {
        filesProcessed,
        filesSkipped,
        perScope,
        aiTagFiles,
        aiTagCount: aiTagCollections.length,
        totalPosts: posts.length,
        counts: { saved: savedCount, liked: likedCount, threads: threadsCount },
        complementaryMerged,
        mediaExtracted: mediaBlobs.size,
      },
    };
  }

  // ---------- Lightweight BYO-AI Tag Pack Parser (threads_memory_tags) ----------

  function normalizeAiTagCode(rawItem) {
    if (rawItem === null || rawItem === undefined) return "";
    let s = String(rawItem).trim();
    if (!s) return "";
    s = s.replace(/^[`'"]+|[`'"]+$/g, "").trim();
    if (!s) return "";
    if (s.includes("/post/") || s.includes("threads.net") || s.includes("threads.com")) {
      const parsed = extractCodeAndHandle(s);
      if (parsed.code) return parsed.code;
    }
    if (s.length > 120 || /\s/.test(s)) return "";
    return s;
  }

  function extractAiTagJsonCandidate(rawText) {
    const text = String(rawText || "").trim();
    if (!text) return null;

    // 1. Prefer Markdown fenced code blocks containing threads_memory_tags
    const fenceRe = /```(?:json|jsonc|javascript|js)?\s*([\s\S]*?)```/gi;
    let fm;
    while ((fm = fenceRe.exec(text)) !== null) {
      const inner = fm[1].trim();
      if (!inner || !inner.includes("threads_memory_tags")) continue;
      try {
        return JSON.parse(inner);
      } catch (_) {
        const sIdx = inner.indexOf("{");
        const eIdx = inner.lastIndexOf("}");
        if (sIdx !== -1 && eIdx > sIdx) {
          try {
            return JSON.parse(inner.slice(sIdx, eIdx + 1));
          } catch (__) {}
        }
      }
    }

    // 2. Direct JSON parse
    try {
      return JSON.parse(text);
    } catch (_) {}

    // 3. Extract outermost { ... } around "threads_memory_tags" (strips AI prose before/after)
    const keyIdx = text.indexOf("threads_memory_tags");
    if (keyIdx !== -1) {
      const starts = [];
      for (let i = keyIdx; i >= 0; i--) {
        if (text[i] === "{") starts.push(i);
      }
      const ends = [];
      for (let i = text.length - 1; i > keyIdx; i--) {
        if (text[i] === "}") ends.push(i);
      }
      for (let si = 0; si < starts.length; si++) {
        for (let ei = 0; ei < ends.length; ei++) {
          if (ends[ei] <= starts[si]) continue;
          try {
            const parsed = JSON.parse(text.slice(starts[si], ends[ei] + 1));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.threads_memory_tags) {
              return parsed;
            }
          } catch (_) {}
        }
      }
    }

    return null;
  }

  function parseAiTagPack(input) {
    let obj = null;
    if (input && typeof input === "object" && !Array.isArray(input)) {
      obj = input;
    } else if (typeof input === "string") {
      obj = extractAiTagJsonCandidate(input);
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      return { ok: false, collections: [], totalCodes: 0, error: "invalid_json" };
    }
    const rawMap = obj.threads_memory_tags;
    if (!rawMap || typeof rawMap !== "object" || Array.isArray(rawMap)) {
      return { ok: false, collections: [], totalCodes: 0, error: "missing_threads_memory_tags" };
    }

    const MAX_CATS = 50;
    const MAX_CODES_PER_CAT = 10000;
    const collections = [];
    const byKey = new Map();
    const uniqueCodesAll = new Set();

    const entries = Object.entries(rawMap);
    for (let i = 0; i < entries.length && collections.length < MAX_CATS; i++) {
      const rawName = entries[i][0];
      const rawItems = entries[i][1];
      const cleanName = String(rawName || "")
        .replace(/[\x00-\x1f\x7f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 24);
      if (!cleanName || !Array.isArray(rawItems)) continue;

      const key = cleanName.toLowerCase();
      let target = byKey.get(key);
      let seen = target ? new Set(target.codes) : new Set();
      const addedCodes = [];

      for (let k = 0; k < rawItems.length && seen.size < MAX_CODES_PER_CAT; k++) {
        const code = normalizeAiTagCode(rawItems[k]);
        if (!code || seen.has(code)) continue;
        seen.add(code);
        addedCodes.push(code);
        uniqueCodesAll.add(code);
      }

      if (addedCodes.length === 0) continue;
      if (target) {
        target.codes.push(...addedCodes);
      } else {
        target = { name: cleanName, kind: "codes", codes: addedCodes };
        byKey.set(key, target);
        collections.push(target);
      }
    }

    if (collections.length === 0) {
      return { ok: false, collections: [], totalCodes: 0, error: "empty_tags" };
    }
    return {
      ok: true,
      collections,
      totalCodes: uniqueCodesAll.size,
      error: "",
    };
  }

  // ---------- Offline Multi-Signal Bilingual Categorization Engine ----------
  // Domain (+3), #hashtag (+2.5), strong term (+2, cap 3), weak term (+0.75, cap 4); score >= 2 -> top 2 categories; fallback "uncategorized"

  const ASCII_ONLY_RE = /^[\x20-\x7e]+$/;
  const URL_IN_TEXT_RE = /https?:\/\/([^\s/<>"')]+)/gi;
  const HASHTAG_RE = /#([^\s#.,!?;:()[\]{}"'，。！？；：（）【】「」]+)/g;

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  const BUILTIN_CATEGORIES = [
    {
      id: "mind",
      zh: "观点心理",
      en: "Mindset",
      domains: ["paulgraham.com", "fs.blog", "waitbutwhy.com", "substack.com", "psychologytoday.com"],
      strong: [
        "心理学", "哲学", "内耗", "精神内耗", "焦虑", "焦虑症", "抑郁", "抑郁症", "躯体化",
        "情绪", "情绪价值", "自我成长", "自我客体化", "亲密关系", "原生家庭", "心理咨询",
        "共情", "自洽", "书摘", "思维模型", "第一性原理",
        "人生观", "价值观", "同理心", "正念", "冥想", "拖延症", "依恋", "课题分离", "心理健康",
        "psychology", "mindset", "philosophy", "stoicism", "therapy", "burnout", "reflection",
        "mindfulness", "cognitive", "mental health", "self-awareness",
      ],
      weak: [
        "认知", "安全感", "边界感", "清醒", "长期主义", "金句",
        "观点", "思考", "感悟", "关系", "心态", "人性", "孤独", "成长", "意义", "习惯", "自律",
        "反思", "洞察", "本质", "perspective", "habit", "meaning", "growth", "insight", "wisdom", "quote",
      ],
    },
    {
      id: "career",
      zh: "职场学习",
      en: "Career & Study",
      domains: ["linkedin.com", "coursera.org", "edx.org", "leetcode.com", "glassdoor.com", "bosszhipin.com", "104.com.tw", "cakeresume.com"],
      strong: [
        "面试", "简历", "履历", "求职", "跳槽", "职场", "升职", "加薪", "薪资", "年薪", "年终奖", "裁员", "失业",
        "实习", "大厂实习", "垂直实习", "实习工资", "实习生", "就业环境", "秋招", "春招", "校招", "校园招聘",
        "副业", "斜杠", "方法论", "汇报", "向上管理", "团队管理", "项目管理",
        "考研", "保研", "留学", "雅思", "托福", "英语学习", "背单词", "论文", "学术", "自学", "课程", "教程",
        "offer", "interview", "resume", "career", "hiring", "layoff", "salary", "promotion",
        "internship", "study", "ielts", "toefl", "mentorship", "leadership", "management",
      ],
      weak: [
        "转行", "复盘", "上班", "打工", "牛马", "离职", "辞职", "工资", "月薪", "大厂", "招聘", "考证",
        "工作", "公司", "老板", "同事", "沟通", "学习", "考试", "技能", "职业", "兼职", "远程",
        "job", "work", "skill", "course", "learn", "remote",
      ],
    },
    {
      id: "life",
      zh: "生活好物",
      en: "Lifestyle",
      domains: ["ikea.com", "muji.com", "uniqlo.com", "sephora.com", "amazon.com", "amazon.co.jp", "taobao.com", "jd.com", "shopee.tw", "momo.com.tw"],
      strong: [
        "穿搭", "护肤", "保养", "防晒", "精华", "面膜", "彩妆", "化妆技术", "洗发水",
        "家居", "收纳", "断舍离", "装修", "家电", "好物", "平替", "开箱", "测评",
        "减脂", "增肌", "力量训练", "瑜伽", "普拉提", "养生", "宠物", "猫猫", "铲屎官", "撸猫", "遛狗",
        "ootd", "skincare", "makeup", "perfume", "fashion", "outfit", "workout", "fitness", "pilates",
        "gym", "unboxing", "home decor", "declutter", "minimalism", "cat", "dog", "pet",
      ],
      weak: [
        "租房", "睡眠", "失眠", "化妆", "遮瑕", "腮红", "香水", "口红", "健身", "健身房", "肌肉", "有氧", "跑步",
        "狗狗", "猫咪", "种草", "拔草",
        "必买", "回购", "好用", "实用", "日常", "运动", "健康", "衣服", "鞋子", "包包", "桌面", "房间",
        "style", "haul", "routine", "lifestyle", "home", "health", "sleep", "bag", "shoes",
      ],
    },
    {
      id: "tech",
      zh: "科技AI",
      en: "Tech & AI",
      domains: [
        "github.com", "gitlab.com", "arxiv.org", "huggingface.co", "openai.com", "anthropic.com",
        "claude.ai", "deepmind.google", "npmjs.com", "pypi.org", "stackoverflow.com",
        "news.ycombinator.com", "producthunt.com", "vercel.com", "cloudflare.com",
        "developer.mozilla.org", "developer.chrome.com",
      ],
      strong: [
        "人工智能", "大模型", "机器学习", "深度学习", "强化学习", "预训练", "提示词", "读屏", "辅助功能",
        "开源", "编程", "程式", "代码", "算法", "架构", "前端", "后端", "全栈", "工程师", "程序员", "开发者",
        "码农", "部署", "服务器", "终端", "命令行", "数据库", "爬虫", "硬件", "芯片", "显卡", "算力",
        "claude", "chatgpt", "gpt", "vibe coding", "app store", "openai", "gemini", "grok", "qwen",
        "perplexity", "anthropic", "deepseek", "llama", "mistral", "cursor",
        "copilot", "codex", "mcp", "rag", "llm", "vlm", "agent", "prompt", "github", "docker", "kubernetes",
        "linux", "python", "javascript", "typescript", "rust", "golang", "react", "nextjs", "vue", "svelte",
        "tailwind", "sqlite", "postgres", "redis", "graphql", "wasm", "webgpu", "macbook",
        "vision pro", "ai", "api", "cli", "sdk", "css", "html", "sql", "git", "js", "ts",
        "dev", "gpu", "cpu", "vps", "ssh",
      ],
      weak: [
        "ipad", "iphone", "android", "mac", "ios",
        "科技", "软件", "软体", "应用", "系统", "电脑", "手机", "模型", "数据", "网络", "开发", "测试",
        "调试", "框架", "技术", "app", "tech", "code", "coding", "software", "browser", "cloud",
        "server", "open source", "model",
      ],
    },
    {
      id: "finance",
      zh: "财经商业",
      en: "Finance & Biz",
      domains: [
        "bloomberg.com", "wsj.com", "ft.com", "reuters.com", "cnbc.com", "seekingalpha.com",
        "tradingview.com", "finance.yahoo.com", "coinmarketcap.com", "36kr.com",
      ],
      strong: [
        "股票", "美股", "美股账户", "标普500", "纳斯达克", "台股", "港股", "a股", "基金", "定投", "基金定投",
        "债券", "理财", "投资", "估值", "财报", "消费观",
        "分红", "股息", "复利", "通胀", "降息", "加息", "美联储", "汇率", "房产", "房贷", "税务",
        "报税", "创业", "独立开发", "变现", "商业模式", "护城河", "定价", "融资", "营收", "利润",
        "现金流", "增长黑客", "营销", "转化率", "私域", "跨境", "电商",
        "etf", "sp500", "nasdaq", "btc", "bitcoin", "crypto", "saas", "mrr", "arr", "roi", "ipo", "vc",
        "startup", "indie hacker", "monetize", "revenue", "investing", "dividend", "portfolio", "stock",
        "macro", "finance", "fintech", "business", "marketing", "ecommerce", "pricing",
      ],
      weak: [
        "买房", "出海",
        "商业", "经济", "市场", "品牌", "产品", "流量", "增长", "赚钱", "存钱", "记账", "消费", "成本",
        "资产", "财富", "money", "wealth", "market", "brand", "sales", "profit", "saving", "budget", "tax",
      ],
    },
    {
      id: "travel",
      zh: "旅行攻略",
      en: "Travel",
      domains: [
        "maps.app.goo.gl", "booking.com", "airbnb.com", "agoda.com", "trip.com", "klook.com",
        "kkday.com", "skyscanner.com", "flightradar24.com", "rome2rio.com",
      ],
      strong: [
        "自由行", "独旅", "旅行团", "旅游攻略", "出境游", "订酒店", "包栋民宿",
        "行程", "机票", "廉航", "航空", "里程", "签证", "海关",
        "民宿", "青旅", "景点", "地标", "退税", "交通卡", "西瓜卡", "新干线",
        "露营", "滑雪", "温泉",
        "travel", "itinerary", "flight", "hotel", "airbnb", "visa", "passport", "hostel", "jr pass",
        "camping", "hiking", "road trip", "backpacking",
      ],
      weak: [
        "旅游", "旅行", "攻略", "酒店", "饭店", "护照", "登山", "徒步", "自驾",
        "东京", "大阪", "京都", "北海道", "冲绳", "福冈", "首尔", "釜山", "济州岛", "曼谷", "清迈", "新加坡",
        "瑞士", "冰岛", "意大利", "tokyo", "osaka", "kyoto", "seoul", "bangkok",
        "度假", "假期", "出国", "出游", "风景", "海边", "机场", "行李", "泰国",
        "trip", "vacation", "airport", "luggage", "island", "beach", "mountain", "japan", "korea",
      ],
    },
    {
      id: "food",
      zh: "美食探店",
      en: "Food & Cafes",
      domains: [
        "tabelog.com", "michelin.com", "guide.michelin.com", "yelp.com", "openrice.com",
        "dianping.com", "seriouseats.com", "bonappetit.com",
      ],
      strong: [
        "美食", "探店", "食堂", "咖啡厅", "咖啡店", "咖啡馆", "手冲", "冰美式", "美式咖啡", "抹茶",
        "拉面", "沾面", "寿司", "寿司店", "刺身", "生鱼片", "板前料理", "烧肉", "烤肉", "居酒屋",
        "麻辣锅", "麻辣烫", "早午餐", "点外卖", "垃圾外卖", "餐费",
        "提拉米苏", "可颂", "烘焙", "食谱", "菜谱", "做饭", "下厨",
        "料理", "空气炸锅", "减脂餐", "米其林", "必比登", "夜市", "小吃", "鸡尾酒", "精酿", "葡萄酒",
        "ramen", "sushi", "izakaya", "coffee", "espresso", "latte", "matcha", "brunch", "bakery",
        "pastry", "dessert", "recipe", "cooking", "baking", "michelin", "restaurant", "bistro", "foodie",
        "cocktail", "wine", "hotpot", "dim sum",
      ],
      weak: [
        "餐厅", "酒吧", "cafe", "bar", "蛋糕", "奶茶", "喝奶茶", "拿铁", "火锅", "吃火锅", "烧烤",
        "美式", "面包", "甜点", "甜品", "碳水", "难吃",
        "好吃", "美味", "咖啡", "菜单", "外卖", "早餐", "午餐", "晚餐", "宵夜", "茶饮", "牛肉", "海鲜",
        "炸鸡", "披萨", "汉堡", "意大利面", "food", "eat", "dinner", "lunch", "breakfast", "drink",
        "tea", "pizza", "burger", "pasta", "yummy", "delicious",
      ],
    },
    {
      id: "media",
      zh: "影音书单",
      en: "Media & Books",
      domains: [
        "youtube.com", "youtu.be", "bilibili.com", "b23.tv", "spotify.com", "music.apple.com",
        "imdb.com", "letterboxd.com", "rottentomatoes.com", "douban.com", "goodreads.com",
        "netflix.com", "podcasts.apple.com", "xiaoyuzhoufm.com",
      ],
      strong: [
        "电影", "看电影", "影评", "片单", "纪录片", "美剧", "日剧", "韩剧", "台剧", "英剧",
        "动画", "日本动漫", "番剧", "新番", "追番", "漫画", "播客",
        "书单", "好书", "看小说", "网络小说", "散文", "传记", "阅读", "读书笔记", "电子书",
        "音乐节", "配乐", "黑胶", "脱口秀", "话剧", "展览", "博物馆",
        "电子游戏", "打游戏", "单机游戏", "主机游戏", "手游", "任天堂",
        "movie", "film", "cinema", "documentary", "netflix", "series", "anime", "manga",
        "podcast", "book", "books", "novel", "reading", "playlist", "album", "concert", "soundtrack",
        "spotify", "letterboxd", "goodreads", "gaming", "switch", "steam", "ps5",
      ],
      weak: [
        "游戏", "game", "小说", "歌单", "专辑", "演唱会", "动漫",
        "看剧", "追剧", "看书", "听歌", "导演", "演员", "剧情", "台词", "结局", "音乐", "歌曲", "歌手",
        "乐队", "书籍", "剧集", "watch", "show", "music", "song", "band", "read", "story", "episode", "review",
      ],
    },
    {
      id: "design",
      zh: "设计审美",
      en: "Design",
      domains: [
        "figma.com", "dribbble.com", "behance.net", "pinterest.com", "awwwards.com", "mobbin.com",
        "fonts.google.com", "unsplash.com", "are.na", "cosmos.so", "layers.to",
      ],
      strong: [
        "平面设计", "交互设计", "ui设计", "ux设计", "网页设计", "字体设计", "设计灵感", "配色方案",
        "动效", "微交互", "排版", "字体", "色卡", "美学",
        "品牌设计", "插画", "海报", "包装设计", "空间设计", "室内设计", "工业设计",
        "摄影", "摄影师", "胶片", "构图", "调色", "光影", "富士", "徕卡", "索尼",
        "figma", "framer", "blender", "photoshop", "lightroom", "procreate", "typography", "branding",
        "illustration", "animation", "motion design", "architecture", "photography", "film photo",
        "color palette", "wireframe", "prototype", "design system", "aesthetic", "ui", "ux", "3d", "svg",
      ],
      weak: [
        "设计", "建筑", "审美", "配色", "视觉",
        "灵感", "质感", "极简", "留白", "风格", "复古", "色调", "画面", "作品集", "画廊", "艺术", "美术",
        "像素", "图标", "design", "visual", "layout", "font", "color", "minimal", "editorial", "portfolio",
        "art", "photo", "camera", "lens", "icon", "grid",
      ],
    },
    {
      id: "tools",
      zh: "效率工具",
      en: "Tools",
      domains: [
        "notion.so", "notion.site", "obsidian.md", "raycast.com", "linear.app", "arc.net", "readwise.io",
        "raindrop.io", "ankiweb.net", "shortcuts.gallery", "zapier.com", "make.com", "n8n.io", "excalidraw.com",
      ],
      strong: [
        "工作流", "知识管理", "第二大脑", "双链", "卡片笔记", "时间管理", "番茄钟", "待办",
        "快捷键", "插件", "扩充", "浏览器扩展", "快捷指令", "剪藏",
        "notion", "obsidian", "raycast", "alfred", "anki", "flomo", "logseq", "heynote", "readwise",
        "raindrop", "linear", "arc", "todoist", "things 3", "ticktick", "zotero", "excalidraw", "markdown",
        "shortcut", "workflow", "productivity", "second brain", "pkm", "extension", "plugin", "template",
        "automation", "rss",
      ],
      weak: [
        "清单", "效率", "脚本", "模板", "同步", "备份",
        "神器", "宝藏网站", "好用工具", "免费工具", "在线工具", "小工具", "整理", "归档", "笔记", "计划",
        "tool", "tools", "utility", "organize", "notes", "checklist", "calendar", "tracker", "focus", "bookmark",
      ],
    },
    {
      id: "kpop",
      zh: "追星韩娱",
      en: "K-pop & Fandom",
      domains: ["weverse.io", "soompi.com", "allkpop.com", "melon.com"],
      strong: [
        "kpop", "k-pop", "韩娱", "剋泡", "爱豆", "男爱豆", "女爱豆", "打歌", "直拍", "饭撒", "签售", "小卡",
        "塌房", "巡演", "回归舞台", "演唱会", "安可", "应援棒", "应援色", "打榜", "团魂", "唯粉", "团粉",
        "妈粉", "女友粉", "前担", "本命", "自担", "私联", "脱粉", "站姐", "中输", "专辑配置", "打歌服",
        "出道曲", "主打曲", "先行曲", "练习生", "韩国女团", "韩国男团", "新女团", "男团舞", "女团舞", "饭圈",
        "aespa", "karina", "柳智敏", "知珉", "金冬天", "金旼炡", "宁艺卓", "张元英", "安宥真", "金智秀",
        "权志龙", "申有娜", "申留真", "崔秀彬", "blackpink", "newjeans", "seventeen", "stray kids",
        "enhypen", "le sserafim", "gidle", "itzy", "twice", "exo", "nct", "riize", "babymonster", "illit",
        "bts", "sm娱乐", "hybe", "jyp", "yg娱乐",
      ],
      weak: [
        "舞台", "回归", "专辑", "solo", "idol", "追星", "粉丝", "音源", "出道", "团综", "周边", "cp",
        "营业", "泡泡", "门票", "抢票", "内娱", "日娱", "神图", "女团", "男团",
      ],
    },
    {
      id: "romance",
      zh: "恋爱亲密",
      en: "Love & Intimacy",
      domains: ["tinder.com", "bumble.com", "hinge.co"],
      strong: [
        "谈恋爱", "恋爱脑", "暧昧期", "前任", "前男友", "前女友", "相亲", "母胎单身", "母单", "亲密关系",
        "性生活", "性张力", "性冷淡", "性教育", "避孕", "避孕药", "安全套", "避孕套", "排卵期", "生理期",
        "大姨妈", "月经", "卫生巾", "荷尔蒙", "脱单", "表白", "告白", "暗恋", "冷暴力", "断崖式分手",
        "渣男", "渣女", "pua", "恐婚", "催婚", "离婚", "出轨", "绿帽", "约炮", "一夜情", "炮友", "法友",
        "situationship", "恋爱观", "择偶", "依恋类型", "回避型依恋", "焦虑型依恋", "处对象", "异地恋",
        "性同意", "欲求不满",
      ],
      weak: [
        "恋爱", "情感", "暧昧", "分手", "结婚", "伴侣", "另一半", "约会", "对象", "男友", "女友", "男朋友",
        "女朋友", "老公", "老婆", "单身", "心动", "喜欢的人", "两性", "性欲", "亲嘴", "接吻", "拥抱",
        "婚姻", "感情", "海王", "crush", "tinder", "yp",
      ],
    },
    {
      id: "campus",
      zh: "校园大学",
      en: "Campus & Uni",
      domains: ["chsi.com.cn", "ratemyprofessors.com"],
      strong: [
        "大学生", "大学生活", "宿舍", "寝室", "室友", "舍友", "辅导员", "导员", "期末考", "期末考试",
        "期中考试", "挂科", "重修", "选课", "抢课", "绩点", "gpa", "学分", "体测", "体考", "军训", "早八",
        "水课", "公选课", "通识课", "实验课", "小组作业", "毕业论文", "毕设", "答辩", "奖学金", "助学金",
        "校园跑", "自习室", "图书馆占座", "食堂", "宿管", "查寝", "断电", "门禁", "推免", "四六级", "教资",
        "专升本", "大一大二", "大三大四", "读大一", "读大二", "大四学生", "逃课", "代课", "班委", "综测",
        "走读", "大学城",
      ],
      weak: [
        "学校", "大学", "老师", "上课", "下课", "教室", "同学", "班级", "专业", "学院", "教授", "作业",
        "考试", "复习", "寒假", "暑假", "开学", "放假", "校园", "大一", "大二", "大三", "大四", "学长",
        "学姐", "学弟", "学妹", "本科生", "研究生", "保研", "考研", "高校", "校方", "班主任",
      ],
    },
  ];

  const UNCATEGORIZED_META = { id: "uncategorized", zh: "未分类", en: "Uncategorized" };
  const CATEGORY_INDEX_BY_ID = new Map();
  BUILTIN_CATEGORIES.forEach((cat, idx) => CATEGORY_INDEX_BY_ID.set(cat.id, idx));
  CATEGORY_INDEX_BY_ID.set(UNCATEGORIZED_META.id, BUILTIN_CATEGORIES.length); // bit 10

  // Single-pass unified index across all 10 categories (2 regex passes/post instead of 40 -> <20ms for 6,638 posts)
  const CJK_TOKEN_POSTINGS = new Map(); // token -> Array<[catIdx, weight]>
  const ASCII_TOKEN_POSTINGS = new Map(); // token -> Array<[catIdx, weight]>
  const DOMAIN_TO_CATS = []; // Array<{ dom, catIdx }>

  function addTokenPosting(map, rawTerm, catIdx, weight) {
    const norm = toSimplifiedNorm(String(rawTerm || "")).toLowerCase().trim();
    if (!norm) return;
    let list = map.get(norm);
    if (!list) {
      list = [];
      map.set(norm, list);
    }
    // Keep highest weight if a category lists the same term twice
    for (let i = 0; i < list.length; i++) {
      if (list[i][0] === catIdx) {
        if (weight > list[i][1]) list[i][1] = weight;
        return;
      }
    }
    list.push([catIdx, weight]);
  }

  for (let ci = 0; ci < BUILTIN_CATEGORIES.length; ci++) {
    const cat = BUILTIN_CATEGORIES[ci];
    for (let i = 0; i < cat.domains.length; i++) {
      DOMAIN_TO_CATS.push({ dom: cat.domains[i].toLowerCase(), catIdx: ci });
    }
    for (let i = 0; i < cat.strong.length; i++) {
      const norm = toSimplifiedNorm(String(cat.strong[i] || "")).toLowerCase().trim();
      if (!norm) continue;
      addTokenPosting(ASCII_ONLY_RE.test(norm) ? ASCII_TOKEN_POSTINGS : CJK_TOKEN_POSTINGS, norm, ci, 2);
    }
    for (let i = 0; i < cat.weak.length; i++) {
      const norm = toSimplifiedNorm(String(cat.weak[i] || "")).toLowerCase().trim();
      if (!norm) continue;
      addTokenPosting(ASCII_ONLY_RE.test(norm) ? ASCII_TOKEN_POSTINGS : CJK_TOKEN_POSTINGS, norm, ci, 1);
    }
  }

  const ALL_CJK_TOKENS = Array.from(CJK_TOKEN_POSTINGS.keys()).sort((a, b) => b.length - a.length);
  const ALL_ASCII_TOKENS = Array.from(ASCII_TOKEN_POSTINGS.keys()).sort((a, b) => b.length - a.length);
  // CJK terms are NEVER wrapped in \b; ASCII terms enforce ASCII non-alnum boundaries so "ai" never hits "said"
  const UNIFIED_CJK_RE = ALL_CJK_TOKENS.length
    ? new RegExp(ALL_CJK_TOKENS.map(escapeRegExp).join("|"), "g")
    : null;
  const UNIFIED_ASCII_RE = ALL_ASCII_TOKENS.length
    ? new RegExp(`(?:^|[^a-z0-9])(${ALL_ASCII_TOKENS.map(escapeRegExp).join("|")})(?=$|[^a-z0-9])`, "g")
    : null;
  const STRIP_URL_RE = /https?:\/\/[^\s<>"')]+/gi;

  // Reusable scratch buffers (single-threaded JS, zero per-post array allocations)
  const NUM_BUILTIN = BUILTIN_CATEGORIES.length;
  const SCORE_BUF = new Float32Array(NUM_BUILTIN);
  const STRONG_CAP = new Uint8Array(NUM_BUILTIN);
  const WEAK_CAP = new Uint8Array(NUM_BUILTIN);
  const TAG_CAP = new Uint8Array(NUM_BUILTIN);
  const DOM_SEEN = new Uint8Array(NUM_BUILTIN);

  function categoriesToMask(catIds) {
    let mask = 0;
    if (!Array.isArray(catIds)) return mask;
    for (let i = 0; i < catIds.length; i++) {
      const idx = CATEGORY_INDEX_BY_ID.get(catIds[i]);
      if (idx !== undefined) mask |= 1 << idx;
    }
    return mask;
  }

  function isBuiltinCategoryId(catId) {
    const idx = CATEGORY_INDEX_BY_ID.get(catId);
    return idx !== undefined && idx < NUM_BUILTIN;
  }

  function normalizePostOverride(rec) {
    if (!rec || !rec.code) return null;
    const code = String(rec.code).trim();
    if (!code) return null;
    const removeSet = new Set();
    const removeCats = [];
    if (Array.isArray(rec.removeCats)) {
      for (let i = 0; i < rec.removeCats.length; i++) {
        const cid = String(rec.removeCats[i] || "").trim();
        if (cid && cid !== "uncategorized" && !removeSet.has(cid)) {
          removeSet.add(cid);
          removeCats.push(cid);
        }
      }
    }
    const addSet = new Set();
    const addCats = [];
    if (Array.isArray(rec.addCats)) {
      for (let i = 0; i < rec.addCats.length; i++) {
        const cid = String(rec.addCats[i] || "").trim();
        if (cid && cid !== "uncategorized" && !removeSet.has(cid) && !addSet.has(cid)) {
          addSet.add(cid);
          addCats.push(cid);
        }
      }
    }
    if (addCats.length === 0 && removeCats.length === 0) return null;
    return {
      code,
      addCats,
      removeCats,
      updatedAt: Number(rec.updatedAt) || Date.now(),
    };
  }

  // Unified formula: effectiveBuiltin = (baseBuiltin ∪ addBuiltin) \ removeCats; fallback ["uncategorized"]
  function applyBuiltinCategoryOverride(baseCats, override) {
    const base = Array.isArray(baseCats) ? baseCats.filter((c) => isBuiltinCategoryId(c)) : [];
    const ov = normalizePostOverride(override);
    if (!ov) return base.length > 0 ? base : ["uncategorized"];

    const removeSet = new Set(ov.removeCats);
    const out = [];
    const seen = new Set();
    for (let i = 0; i < base.length; i++) {
      const cid = base[i];
      if (!removeSet.has(cid) && !seen.has(cid)) {
        seen.add(cid);
        out.push(cid);
      }
    }
    for (let i = 0; i < ov.addCats.length; i++) {
      const cid = ov.addCats[i];
      if (isBuiltinCategoryId(cid) && !removeSet.has(cid) && !seen.has(cid)) {
        seen.add(cid);
        out.push(cid);
      }
    }
    return out.length > 0 ? out : ["uncategorized"];
  }

  // Toggle membership of catId for a post given whether base rules/AI matched it; returns normalized override or null if empty
  function togglePostCategoryOverride(code, catId, isBaseHit, currentOverride, forceState) {
    const cleanCode = String(code || "").trim();
    const cid = String(catId || "").trim();
    if (!cleanCode || !cid || cid === "uncategorized") return normalizePostOverride(currentOverride);

    const prev = normalizePostOverride(currentOverride);
    const addSet = new Set(prev ? prev.addCats : []);
    const removeSet = new Set(prev ? prev.removeCats : []);

    const currentlyEffective = (Boolean(isBaseHit) || addSet.has(cid)) && !removeSet.has(cid);
    const wantEffective = typeof forceState === "boolean" ? forceState : !currentlyEffective;

    if (wantEffective) {
      removeSet.delete(cid);
      if (!isBaseHit) addSet.add(cid);
      else addSet.delete(cid);
    } else {
      addSet.delete(cid);
      if (isBaseHit) removeSet.add(cid);
      else removeSet.delete(cid);
    }

    return normalizePostOverride({
      code: cleanCode,
      addCats: Array.from(addSet),
      removeCats: Array.from(removeSet),
      updatedAt: Date.now(),
    });
  }

  function classifyPostCategories(post) {
    const rawText = String((post && post.text) || "");
    if (!rawText.trim()) return ["uncategorized"];

    SCORE_BUF.fill(0);
    STRONG_CAP.fill(0);
    WEAK_CAP.fill(0);
    TAG_CAP.fill(0);
    DOM_SEEN.fill(0);

    const hasUrl = rawText.indexOf("http") !== -1 || rawText.indexOf("HTTP") !== -1;
    let textNoUrls = rawText;
    if (hasUrl) {
      URL_IN_TEXT_RE.lastIndex = 0;
      let um;
      while ((um = URL_IN_TEXT_RE.exec(rawText)) !== null) {
        const host = um[1].toLowerCase().replace(/^www\./, "");
        if (!host || host === "threads.com" || host === "threads.net") continue;
        for (let d = 0; d < DOMAIN_TO_CATS.length; d++) {
          const entry = DOMAIN_TO_CATS[d];
          if (!DOM_SEEN[entry.catIdx] && (host === entry.dom || host.endsWith("." + entry.dom))) {
            DOM_SEEN[entry.catIdx] = 1;
            SCORE_BUF[entry.catIdx] += 3;
          }
        }
      }
      textNoUrls = rawText.replace(STRIP_URL_RE, " ");
    }

    const normText = toSimplifiedNorm(textNoUrls).toLowerCase();

    if (textNoUrls.indexOf("#") !== -1) {
      HASHTAG_RE.lastIndex = 0;
      let hm;
      while ((hm = HASHTAG_RE.exec(textNoUrls)) !== null) {
        const tagNorm = toSimplifiedNorm(hm[1]).toLowerCase();
        if (!tagNorm) continue;
        let hitMask = 0;
        if (UNIFIED_CJK_RE) {
          UNIFIED_CJK_RE.lastIndex = 0;
          let tm;
          while ((tm = UNIFIED_CJK_RE.exec(tagNorm)) !== null) {
            const postings = CJK_TOKEN_POSTINGS.get(tm[0]);
            if (postings) {
              for (let p = 0; p < postings.length; p++) hitMask |= 1 << postings[p][0];
            }
          }
        }
        if (UNIFIED_ASCII_RE) {
          UNIFIED_ASCII_RE.lastIndex = 0;
          let tm;
          while ((tm = UNIFIED_ASCII_RE.exec(tagNorm)) !== null) {
            const postings = ASCII_TOKEN_POSTINGS.get(tm[1]);
            if (postings) {
              for (let p = 0; p < postings.length; p++) hitMask |= 1 << postings[p][0];
            }
          }
        }
        if (hitMask) {
          for (let ci = 0; ci < NUM_BUILTIN; ci++) {
            if ((hitMask & (1 << ci)) && TAG_CAP[ci] < 2) {
              TAG_CAP[ci]++;
              SCORE_BUF[ci] += 2.5;
            }
          }
        }
      }
    }

    let seenTokens = null;
    if (UNIFIED_CJK_RE) {
      UNIFIED_CJK_RE.lastIndex = 0;
      let m;
      while ((m = UNIFIED_CJK_RE.exec(normText)) !== null) {
        const tok = m[0];
        if (!seenTokens) seenTokens = new Set();
        if (seenTokens.has(tok)) continue;
        seenTokens.add(tok);
        const postings = CJK_TOKEN_POSTINGS.get(tok);
        if (!postings) continue;
        for (let p = 0; p < postings.length; p++) {
          const ci = postings[p][0];
          const w = postings[p][1];
          if (w === 2) {
            if (STRONG_CAP[ci] < 3) {
              STRONG_CAP[ci]++;
              SCORE_BUF[ci] += 2;
            }
          } else if (WEAK_CAP[ci] < 4) {
            WEAK_CAP[ci]++;
            SCORE_BUF[ci] += 0.75;
          }
        }
      }
    }

    if (UNIFIED_ASCII_RE) {
      UNIFIED_ASCII_RE.lastIndex = 0;
      let m;
      while ((m = UNIFIED_ASCII_RE.exec(normText)) !== null) {
        const tok = m[1];
        if (!seenTokens) seenTokens = new Set();
        if (seenTokens.has(tok)) continue;
        seenTokens.add(tok);
        const postings = ASCII_TOKEN_POSTINGS.get(tok);
        if (!postings) continue;
        for (let p = 0; p < postings.length; p++) {
          const ci = postings[p][0];
          const w = postings[p][1];
          if (w === 2) {
            if (STRONG_CAP[ci] < 3) {
              STRONG_CAP[ci]++;
              SCORE_BUF[ci] += 2;
            }
          } else if (WEAK_CAP[ci] < 4) {
            WEAK_CAP[ci]++;
            SCORE_BUF[ci] += 0.75;
          }
        }
      }
    }

    // Pick top 2 categories with score >= 2 (no sort allocation!)
    let best1 = -1;
    let score1 = 0;
    let best2 = -1;
    let score2 = 0;
    for (let ci = 0; ci < NUM_BUILTIN; ci++) {
      const s = SCORE_BUF[ci];
      if (s < 2) continue;
      if (s > score1) {
        best2 = best1;
        score2 = score1;
        best1 = ci;
        score1 = s;
      } else if (s > score2) {
        best2 = ci;
        score2 = s;
      }
    }

    if (best1 < 0) return ["uncategorized"];
    if (best2 < 0) return [BUILTIN_CATEGORIES[best1].id];
    return [BUILTIN_CATEGORIES[best1].id, BUILTIN_CATEGORIES[best2].id];
  }

  function parseCategoryTerms(raw) {
    return String(raw || "")
      .split(/[\s,，、|;；]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }

  function matchCustomCollection(post, terms) {
    if (!post || !Array.isArray(terms) || terms.length === 0) return false;
    const hay = post._hay || `${post.username || ""} ${post.text || ""} ${post.code || ""}`.toLowerCase();
    const normHay = post._normHay || toSimplifiedNorm(hay);
    for (let i = 0; i < terms.length; i++) {
      const raw = String(terms[i] || "").trim().toLowerCase();
      if (!raw) continue;
      const clean = raw.startsWith("@") ? raw.slice(1) : raw;
      if (!clean) continue;
      const simp = toSimplifiedNorm(clean);
      const trad = toTraditionalHint(clean).toLowerCase();
      if (ASCII_ONLY_RE.test(clean) && clean.length <= 3 && !raw.startsWith("@")) {
        const re = new RegExp(`(?:^|[^a-z0-9])${escapeRegExp(clean)}(?=$|[^a-z0-9])`);
        if (re.test(hay)) return true;
      } else if (hay.includes(clean) || normHay.includes(simp) || (trad !== clean && hay.includes(trad))) {
        return true;
      }
    }
    return false;
  }

  function searchPosts(posts, query, scope, activeCatIds, customMatchedMap) {
    const q = String(query || "").trim();
    const sc = scope || "all";
    const terms = q ? q.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const simpTerms = terms.map((t) => toSimplifiedNorm(t).toLowerCase());
    const tradTerms = terms.map((t) => toTraditionalHint(t).toLowerCase());
    const hasCats = Boolean(activeCatIds && activeCatIds.size > 0);

    let builtinMask = 0;
    let customSets = null;
    if (hasCats) {
      for (const cid of activeCatIds) {
        const idx = CATEGORY_INDEX_BY_ID.get(cid);
        if (idx !== undefined) {
          builtinMask |= 1 << idx;
        } else if (customMatchedMap) {
          const s = customMatchedMap.get(cid);
          if (s) {
            if (!customSets) customSets = [];
            customSets.push(s);
          }
        }
      }
    }

    const matched = [];
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      if (sc !== "all" && !p.scopes.includes(sc)) continue;

      if (hasCats) {
        let catOk = false;
        if (builtinMask !== 0) {
          const pMask = typeof p._catMask === "number" ? p._catMask : categoriesToMask(p._cats || classifyPostCategories(p));
          if ((pMask & builtinMask) !== 0) catOk = true;
        }
        if (!catOk && customSets) {
          for (let cs = 0; cs < customSets.length; cs++) {
            if (customSets[cs].has(p.code)) {
              catOk = true;
              break;
            }
          }
        }
        if (!catOk) continue;
      }

      if (terms.length > 0) {
        const hay = p._hay || `${p.username} ${p.text} ${p.code}`.toLowerCase();
        const normHay = p._normHay || toSimplifiedNorm(hay);
        let ok = true;
        for (let j = 0; j < terms.length; j++) {
          const t = terms[j];
          const cleanT = t.startsWith("@") ? t.slice(1) : t;
          const st = simpTerms[j].startsWith("@") ? simpTerms[j].slice(1) : simpTerms[j];
          const tt = tradTerms[j].startsWith("@") ? tradTerms[j].slice(1) : tradTerms[j];
          if (!hay.includes(cleanT) && !normHay.includes(st) && (tt === cleanT || !hay.includes(tt))) {
            ok = false;
            break;
          }
        }
        if (!ok) continue;
      }
      matched.push(p);
    }
    return matched;
  }

  function formatCompactMarkdown(posts, query, scope, categoryLabels) {
    const catPart =
      Array.isArray(categoryLabels) && categoryLabels.length > 0
        ? `, categories=${categoryLabels.join(" | ")}`
        : "";
    const lines = [
      `# Threads Offline Archive Selection`,
      ``,
      `- Filter: scope=${scope || "all"}${catPart}, query=${query ? JSON.stringify(query) : "(all)"}`,
      `- Items: ${posts.length}`,
      ``,
    ];
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      const isSelf = p.username === "self" && Array.isArray(p.scopes) && p.scopes.includes("threads");
      const author = isSelf ? "My thread" : (p.username ? `@${p.username}` : "Saved excerpt");
      const timePart = p.timestamp ? ` (${p.timestamp})` : "";
      const scopePart = p.scopes.length ? ` [${p.scopes.join(", ")}]` : "";
      lines.push(`## ${i + 1}. ${author}${timePart}${scopePart}`);
      if (p.url) lines.push(`- URL: ${p.url}`);
      lines.push(`- Code: \`${p.code}\``);
      if (p.text) {
        lines.push(`- Text:`);
        for (const row of p.text.split(/\r?\n/)) {
          lines.push(`  > ${row}`);
        }
      }
      lines.push("");
    }
    return lines.join("\n").trimEnd() + "\n";
  }

  function buildAiTagDigest(posts, opts) {
    const options = opts || {};
    const lang = options.lang === "en" ? "en" : "zh";
    const maxChars = typeof options.maxChars === "number" && options.maxChars >= 40 ? options.maxChars : 160;
    const maxItems =
      typeof options.maxItems === "number" && options.maxItems > 0 ? Math.floor(options.maxItems) : Infinity;
    const maxTotalChars =
      typeof options.maxTotalChars === "number" && options.maxTotalChars > 0
        ? Math.floor(options.maxTotalChars)
        : Infinity;

    const list = Array.isArray(posts) ? posts : [];
    const allLines = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (!p || !p.code) continue;
      const clean = String(p.text || "")
        .replace(/\s+/g, " ")
        .trim();
      if (!clean) continue;
      // Slice by Unicode code points so 4-byte emoji at boundary never splits into orphan UTF-16 surrogates
      const chars = Array.from(clean);
      const snippet =
        chars.length > maxChars ? `${chars.slice(0, maxChars - 1).join("").trimEnd()}…` : clean;
      allLines.push(`- \`${p.code}\`: ${snippet}`);
    }
    const totalTextPosts = allLines.length;
    if (totalTextPosts === 0) {
      return { markdown: "", count: 0, totalTextPosts: 0, truncated: false };
    }

    const makeHeader = (shownCount) => {
      const isTrunc = shownCount < totalTextPosts;
      if (lang === "en") {
        const countLine = isTrunc
          ? `Showing first ${shownCount} of ${totalTextPosts} posts with text:`
          : `Total ${shownCount} posts with text:`;
        return [
          `# Threads AI Tagging Digest`,
          ``,
          `Group the Threads post excerpts below into 4–10 concise topic categories (each name ≤24 chars; skip emoji-only or contextless reactions).`,
          `Output compact valid JSON ONLY with top-level key \`threads_memory_tags\` mapping each category name to an array of post codes (no explanation):`,
          `{"threads_memory_tags":{"Category Name":["CODE1","CODE2"]}}`,
          ``,
          countLine,
          ``,
        ].join("\n");
      }
      const countLine = isTrunc
        ? `共截取前 ${shownCount} / ${totalTextPosts} 条含正文记忆：`
        : `共 ${shownCount} 条含正文记忆：`;
      return [
        `# Threads AI 分类待整理清单`,
        ``,
        `请阅读以下 Threads 收藏摘要，将其归纳为 4–10 个清晰简洁的主题分类（每个分类名 ≤12 字，跳过纯表情或无上下文短评）。`,
        `要求：仅输出紧凑标准 JSON（顶层键必须为 \`threads_memory_tags\`，值为短码数组，无需任何解释说明）：`,
        `{"threads_memory_tags":{"分类名":["CODE1","CODE2"]}}`,
        ``,
        countLine,
        ``,
      ].join("\n");
    };

    const cappedLimit = Math.min(totalTextPosts, maxItems);
    const chosen = [];
    // Reserve generous worst-case header length (including truncation label) so final markdown never exceeds maxTotalChars
    const worstHeaderLen = makeHeader(Math.min(cappedLimit, Math.max(0, totalTextPosts - 1))).length + 2;
    let bodyLen = 0;
    for (let i = 0; i < cappedLimit; i++) {
      const line = allLines[i];
      const nextBodyLen = bodyLen + (chosen.length > 0 ? 1 : 0) + line.length;
      if (worstHeaderLen + nextBodyLen > maxTotalChars) break;
      chosen.push(line);
      bodyLen = nextBodyLen;
    }

    if (chosen.length === 0) {
      return { markdown: "", count: 0, totalTextPosts, truncated: true };
    }

    const header = makeHeader(chosen.length);
    const markdown = `${header}\n${chosen.join("\n")}\n`;
    return {
      markdown,
      count: chosen.length,
      totalTextPosts,
      truncated: chosen.length < totalTextPosts,
    };
  }

  function formatAiTagDigestMarkdown(posts, opts) {
    return buildAiTagDigest(posts, opts).markdown;
  }

  const api = {
    decodeMetaMojibake,
    toTraditionalHint,
    toSimplifiedNorm,
    sha256Hex,
    shouldSkipMember,
    classifyJsonPayload,
    parseSavedThreadsJson,
    parseLikedThreadsJson,
    parseThreadsAndRepliesJson,
    normalizeSafeMediaPath,
    extractTargetJsonsFromZip,
    extractReferencedMediaFromZip,
    parseImportInputs,
    parseAiTagPack,
    BUILTIN_CATEGORIES,
    UNCATEGORIZED_META,
    categoriesToMask,
    normalizePostOverride,
    applyBuiltinCategoryOverride,
    togglePostCategoryOverride,
    classifyPostCategories,
    parseCategoryTerms,
    matchCustomCollection,
    searchPosts,
    formatCompactMarkdown,
    buildAiTagDigest,
    formatAiTagDigestMarkdown,
  };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.ThreadsExportParser = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : window);
