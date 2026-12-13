/* Offline Threads Archive Web UI (zero network calls, IndexedDB persistence, strict CSP). */
(function () {
  "use strict";

  const Parser = window.ThreadsExportParser;
  const DB_NAME = "threads-cli-offline-archive";
  const DB_VERSION = 4;
  const STORE_POSTS = "posts";
  const STORE_META = "meta";
  const STORE_MEDIA = "media";
  const STORE_COLLECTIONS = "collections";
  const STORE_OVERRIDES = "overrides";
  const PAGE_SIZE = 50;

  const THEME_KEY = "threads-cli-theme";
  const LANG_KEY = "threads-cli-lang";
  const OB_SEEN_KEY = "threads_onboarding_seen_v1";
  const OB_MUTE_KEY = "threads_onboarding_mute_v1";
  const SPLASH_SEEN_KEY = "threads_splash_seen_v1";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const SCOPE_ICON = { saved: "i-bookmark", liked: "i-heart", threads: "i-pen" };
  const IMPORT_STAGES = ["read", "extract", "merge", "save"];
  const GUIDE_ASSET_RE = /^\.\/assets\/guide-step-[1-6]\.webp$/;
  const OB_STEP_COUNT = 6;
  const OB_LAST_STEP = OB_STEP_COUNT - 1;

  // 3 seamlessly stitched cubic Bezier vine segments (all start x=17 y=0, end x=17 y=100)
  const VINE_VARIANTS = [
    { d: "M 17 0 C 22 28, 12 72, 17 100", cp1x: 22, cp2x: 12 },
    { d: "M 17 0 C 12 30, 22 70, 17 100", cp1x: 12, cp2x: 22 },
    { d: "M 17 0 C 20 34, 14 66, 17 100", cp1x: 20, cp2x: 14 },
  ];
  const VINE_TAIL_D = "M 17 0 C 18.5 10, 15.5 18, 17 28";

  const I18N = {
    zh: {
      appTitle: "Threads 记忆",
      heroLoaded: "Threads 记忆",
      offlineBadge: "100% 离线 · 零上传",
      appSubtitle: "在手机浏览器本地解析 Meta 官方导出 ZIP，毫秒检索收藏、点赞与原创帖。",
      cspLock: "CSP connect-src 'none' 网络已锁死",
      skipDm: "自动跳过私信 messages/inbox/*",
      fixMojibake: "自动修复 Meta 导出中文乱码",
      webviewTitle: "检测到内置浏览器",
      webviewDesc:
        "Threads / 微信 / Instagram 内嵌页面可能限制文件选择或本地存储。请点击右上角菜单，选择「在系统浏览器中打开」（Safari / Chrome / Edge）。",
      dismiss: "知道了",
      guideOpenBtn: "导出教程",
      fabLabel: "导入与导出教程",
      backToTop: "回到顶部",
      emptyGuideLink: "看 6 步导出图文教程 →",
      dataMgrTitle: "数据管理",
      dataEmptyNote: "当前尚未导入任何本地归档。",
      dataPickBtn: "导入 / 更新 ZIP 文件",
      pwaInstallBtn: "安装到手机桌面",
      pwaInstallHint: "若在 Threads 内置页打开，请先点右上角「⋯ → 在浏览器中打开」；iOS Safari 点「分享 → 添加到主屏幕」，安卓浏览器点菜单 →「添加到主屏幕 / 安装应用」。",
      dataPrivacyNote: "100% 本地离线处理，自动跳过私信，随时可一键清空。",
      emptyLead: "把 Meta 官方导出的 Threads ZIP 选进来，随时离线翻找记忆。",
      iabZipTip: "脆内置页不会自动筛出 .zip，点右上角「⋯ → 在浏览器中打开」更好找文件。",
      iabStep6Warn: "脆内置页不自动筛出 .zip，点右上角「⋯ → 在浏览器中打开」更好找；若直接选：安卓点左上角 ☰ →「下载」（若看不到，点「手机型号」→「Download」文件夹），iOS 点「浏览 → 下载项」。",
      zipFindTip: "找不到刚下的 ZIP？安卓点左上角 ☰ →「下载」（若看不到，点「手机型号」→「Download」文件夹）；iOS 点「浏览 → 下载项」。",
      guideShot1: "设置 → Meta 账户",
      guideShot2: "信息与权限 → 导出",
      guideShot3: "仅选 Threads 主页",
      guideShot4: "点「格式」(默认HTML)",
      guideShot5: "务必改选 JSON 保存",
      guideShot6: "当前动态 → 下载 ZIP",
      obSteps: [
        {
          title: "第 1 步 · 进入 Meta 账户中心",
          desc: "打开 Threads App，点右上角菜单进入「设置」，点击顶部的「Meta 账户」。",
          warn: "",
        },
        {
          title: "第 2 步 · 打开「导出你的信息」",
          desc: "在「你的信息和权限」中点击「导出你的信息」（注意不要点最底部的「应用连接」）。",
          warn: "",
        },
        {
          title: "第 3 步 · 仅勾选 Threads 主页",
          desc: "点击「创建导出任务」，只勾选你的 Threads 个人主页，再选「导出到设备」。",
          warn: "",
        },
        {
          title: "第 4 步 · 在配置页点击「格式」",
          desc: "进入导出配置页后，建议把「日期范围」改为全部时间、「影音质量」改为低质量，然后点开「格式」。",
          warn: "防踩坑：Meta 默认导出格式是 HTML，直接点开始导出会导致手机无法秒搜，请务必进入「格式」切换为 JSON。",
        },
        {
          title: "第 5 步 · 改选 JSON 并开始导出",
          desc: "勾选「JSON」后点保存并开始导出。点「开始导出」后通常需要等待约 5 分钟（收藏和点赞越多等得越久），可以先切走做别的事，准备好后会收到通知。",
          warn: "再次确认：已选中 JSON（而非 HTML）。无需留在页面干等，收到通知后再回来下载。",
        },
        {
          title: "第 6 步 · 回到「导出你的信息」下载 ZIP",
          desc: "几分钟后回到「导出你的信息 → 当前动态」，点卡片下方「下载」把 .zip 存到手机。",
          warn: "无需解压 .zip。找不到刚下的文件？安卓点左上角 ☰ →「下载」（若看不到，点「手机型号」→「Download」文件夹）；iOS 点「浏览 → 下载项」。",
        },
      ],
      obBrowse: "先逛逛",
      obPrev: "上一步",
      obNext: "下一步",
      obFinishPick: "选择导出 ZIP",
      obDirectPick: "已下好 ZIP？立即选择文件",
      obMute: "下次不再自动弹出",
      obMutedToast: "已设置不再自动弹出，可随时点右下角「+」重开教程。",
      closeLightbox: "关闭",
      pickFile: "选择 Threads 导出 ZIP",
      clearAll: "清空本地数据",
      stageRead: "读取文件",
      stageExtract: "解压筛选",
      stageMerge: "修复合并",
      stageSave: "本地索引",
      statTotal: "记忆",
      statSaved: "收藏",
      statLiked: "点赞",
      statThreads: "原创",
      statAuthors: "作者",
      statPhotos: "本地附图",
      spanLine: (from, to, months) => `${from} — ${to} · 跨越 ${months} 个月`,
      searchPlaceholder: "搜索关键词或 @作者（支持简繁）…",
      quickSearchHint: "搜索关键词或 @作者…",
      scopeAll: "全部",
      scopeSaved: "收藏",
      scopeLiked: "点赞",
      scopeThreads: "原创",
      viewTimeline: "时间轴",
      viewDeck: "抽卡",
      filterBtn: "筛选",
      filterRegionLabel: "分类筛选",
      activeTagsLabel: "已选分类",
      saveSearchAsCat: "存为分类",
      newCatBtn: "新建分类",
      aiTagsBtn: "AI 分类包",
      authorMonthBtn: "作者 / 年月 ↗",
      clearCatsBtn: "清空",
      newCatHint: "想按追星 / 校园 / 某城市整理？输入空格分隔关键词即可建专属分类",
      editCatTermsHint: "修改名称或增删关键词（保存后保留既有单帖手工覆写）",
      editCatAiHint: "AI 分类包（支持重命名，既有短码与单帖手工覆写完整保留）",
      newCatNamePh: "分类名（如：日本旅行）",
      newCatTermsPh: "关键词（空格分隔，如：东京 大阪 机票）",
      cancelBtn: "取消",
      saveCatBtn: "保存",
      updateCatBtn: "更新",
      editCustomCatAria: (name) => `编辑分类：${name}`,
      catUpdatedToast: (name, n) => `已更新分类「${name}」（匹配 ${n} 条）`,
      catNameOnlyRequired: "请填写分类名。",
      curateBtnAria: "整理此帖分类",
      curateTitle: "整理分类",
      curateCustomGroup: "自建 / AI 分类",
      curateBuiltinGroup: "内置机筛分类",
      curateNewCatBtn: "新建分类并归入此帖",
      curateBadgeAuto: "机筛",
      curateBadgeCustom: "自建",
      curateBadgeAi: "AI",
      curateBadgeManual: "手动",
      curateBadgeExcluded: "已踢出",
      aiTagsManualCopyHint: "剪贴板受限：已为你选中下方文本，直接长按或点「复制」即可",
      aiTagsGuide: "① 导出清单 → ② 发给手机任意 AI（ChatGPT / Gemini / DeepSeek / 豆包）→ ③ 贴回 JSON",
      aiTagsExportBtn: (n) => `① 导出清单 (.md · ${n})`,
      aiTagsCopyPromptBtn: "② 复制指令",
      aiTagsBatchHint: (n) => `当前筛选含 ${n} 条正文；超过 500 条建议先按筛选或年月分批导出，AI 归类更准。`,
      aiTagsPickFileBtn: "选 JSON 文件",
      aiTagsTextareaPh: "③ 粘贴 AI 返回的 JSON（支持自动剥离 ```json 围栏与前后客套话）",
      aiTagsImportBtn: "导入分类",
      aiTagsPromptText:
        "请阅读附件里的 Threads 收藏清单（.md），将帖子按主题归纳为 4–10 个清晰简洁的分类（每个分类名 ≤12 字，跳过纯表情或无上下文短评）。\n要求：仅输出紧凑标准 JSON，顶层键必须为 threads_memory_tags，值为每条开头的短码数组，无需任何解释：\n{\"threads_memory_tags\":{\"分类名\":[\"短码1\",\"短码2\"]}}",
      aiTagsPromptCopied: "已复制 AI 分类指令（发给 AI 时一并附上导出的 .md 清单即可）",
      aiTagsPromptCopyFail: "剪贴板受限——导出的 .md 清单文件头已内置同款指令，直接发给 AI 即可",
      aiTagsDigestDownloaded: (n, filename) =>
        `已导出 ${filename || "threads-ai-digest.md"}（${n} 条正文，已存入「下载 / Download」目录，文件头已内置分类指令）`,
      aiTagsCopyDigestBtn: (n) => (n <= 150 ? `复制全部 ${n} 条清单` : "安全复制前 150 条清单"),
      aiTagsSafeDigestCopied: (shown, total, chars) =>
        shown < total
          ? `已安全复制前 ${shown} / ${total} 条含指令清单（${chars} 字），直接发给 AI 即可`
          : `已复制全部 ${shown} 条含指令清单（${chars} 字），直接发给 AI 即可`,
      aiTagsSafeDigestCopyFail: "当前内置页剪贴板受限：请点右上角 ⋯ 选择「在系统浏览器中打开」即可导出 .md",
      mdSharedToast: (filename) => `已通过系统分享发送 ${filename}`,
      iabExportBlockedHint:
        "Threads / 微信内置浏览器会拦截文件下载：请点右上角 ⋯ 选择「在系统浏览器中打开」即可下载 .md",
      aiTagsEmptyInput: "请先粘贴 AI 返回的 JSON，或点左下角「选 JSON 文件」",
      aiTagsInvalid: "未识别到有效的 threads_memory_tags 分类包，请检查 JSON 格式",
      aiTagsImportedToast: (cats, covered) => `已导入 ${cats} 个 AI 分类（覆盖 ${covered} 条记忆）`,
      aiTagsImportedMultiToast: (cats, covered) =>
        `已导入 ${cats} 个 AI 分类（覆盖 ${covered} 条记忆），点上方分类胶囊即可查看`,
      aiTagsZeroMatchToast: (cats) =>
        `已保存 ${cats} 个分类，但当前库命中 0 条——请确认已导入对应 ZIP，或点上方「① 导出清单」再发给 AI`,
      catPreviewCount: (n) => `匹配 ${n} 条`,
      catNameRequired: "请填写分类名和至少一个关键词。",
      catSavedToast: (name, n) => `已保存分类「${name}」（匹配 ${n} 条）`,
      catDeletedToast: (name) => `已删除分类「${name}」`,
      removeTagAria: (name) => `移除筛选：${name}`,
      deleteCustomCatAria: (name) => `删除自定义分类：${name}`,
      noCategoriesHint: "当前范围下暂无可筛选分类",
      timeJumpShort: "时光跳跃",
      timeJumpTitle: "时光跳跃",
      tjBackToLatest: "回到最新",
      returnToDeck: "返回抽卡",
      dismissReturnDeck: "关闭返回抽卡提示",
      topAuthorsLabel: "高频作者（点选即筛）",
      clearAuthorFilter: "清除筛选",
      monthHeatmapLabel: "按年月直达",
      monthsTotalMeta: (n) => `共 ${n} 个月份`,
      downloadMd: "导出 Markdown (.md)",
      downloadMdCount: (n) => `导出当前筛选 (.md · ${n} 条)`,
      loadMore: "加载更多",
      footerNote: "纯本地离线阅读，数据仅保存在你的浏览器中。",
      footerCliPrefix: "终端或 AI Agent 用户可搭配 ",
      dataCliHint: "终端或 AI Agent 搭配",
      emptyNoArchive: "尚未导入数据。选择 Threads 官方导出 ZIP，即可在本地展开记忆时间轴。",
      emptyNoMatch: "当前筛选条件下没有匹配的帖子，试试更短的关键词或切换上方范围。",
      parsing: "正在本地离线解析 ZIP/JSON…",
      importDone: (s) =>
        `本地导入完成：共 ${s.totalPosts} 条去重帖子（收藏 ${s.counts.saved} · 点赞 ${s.counts.liked} · 原创 ${s.counts.threads}${s.mediaExtracted > 0 ? ` · 附图 ${s.mediaExtracted} 张` : ""} · 跨集合互补拼全 ${s.complementaryMerged} 条，已跳过 ${s.filesSkipped} 个辅助/私信文件）。`,
      importToast: (s) =>
        `已导入 ${s.totalPosts} 条记忆${s.mediaExtracted > 0 ? `（含 ${s.mediaExtracted} 张附图）` : ""}`,
      notLiked: "未点赞",
      notSaved: "未收藏",
      importEmpty: "未在所选文件中识别到 Threads 导出数据（saved_threads.json / liked_threads.json / threads_and_replies.json）。",
      importErr: (msg) => `解析失败：${msg}`,
      clearedMsg: "已清空当前浏览器中的本地归档数据。",
      downloadedMsg: (n, filename) =>
        `已导出 ${filename || "threads-archive.md"}（${n} 条，已存入「下载 / Download」目录）`,
      metaMatches: () => " 条结果",
      openOriginal: "原帖",
      noTextMetaOnly: "官方导出的点赞记录不含正文，点右侧「原帖」查看",
      likedScopeNotice: "Meta 官方导出包仅对「收藏 / 原创」附带正文；纯点赞仅含作者、时间与链接，支持搜 @作者、按月翻阅或点右侧跳原帖。",
      scopeLabel: { saved: "收藏", liked: "点赞", threads: "原创" },
      selfName: "我发布的",
      excerptName: "收藏摘录",
      showMore: "展开全文",
      showLess: "收起",
      monthLabel: (y, m) => `${y} 年 ${m} 月`,
      monthShort: (m) => `${m} 月`,
      monthCompact: (y, m) => `${y}.${pad2(m)}`,
      monthCount: (n) => `· ${n} 条`,
      undated: "未标注时间",
      agoThisMonth: "本月",
      agoMonths: (n) => `${n} 个月前`,
      agoYears: (n) => `${n} 年前`,
      daysAgo: (n) => (n <= 0 ? "今天" : `${n} 天前`),
      postTime: (d) => `${d.getMonth() + 1}月${d.getDate()}日 ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
      fullDate: (d) => `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`,
      deckPrev: "上一条",
      deckNext: "下一条",
      deckShuffle: "随机一张",
      deckLocate: "在时间轴定位",
      deckHint: "左右滑切卡片 · 键盘 ← / → 翻阅",
      deckCounter: (cur, tot) => `第 ${cur} / ${tot} 张记忆`,
      deckEmpty: "当前筛选条件下没有可抽卡的帖子。",
      themeToDark: "切换到深色模式",
      themeToLight: "切换到浅色模式",
    },
    en: {
      appTitle: "Threads Offline Search",
      heroLoaded: "Threads Memory",
      offlineBadge: "100% Offline · Local Only",
      appSubtitle: "Parse your official Meta Threads export ZIP directly in your mobile browser and search Saved, Liked, and authored posts in milliseconds.",
      cspLock: "CSP connect-src 'none' locked",
      skipDm: "Skips messages/inbox/* DMs",
      fixMojibake: "Auto-repairs Meta UTF-8 mojibake",
      webviewTitle: "In-App Browser Detected",
      webviewDesc:
        "In-app browsers (Threads, Instagram, WeChat) may restrict file picking or IndexedDB storage. Tap the top-right menu and choose Open in System Browser (Safari / Chrome / Edge).",
      dismiss: "Dismiss",
      guideOpenBtn: "Guide",
      fabLabel: "Import & Export Guide",
      backToTop: "Back to top",
      emptyGuideLink: "View 6-step export guide →",
      dataMgrTitle: "Archive & Data",
      dataEmptyNote: "No local archive imported yet.",
      dataPickBtn: "Import / Update ZIP",
      pwaInstallBtn: "Install to Home Screen",
      pwaInstallHint: "If opened inside Threads, tap ⋯ → Open in Browser first. iOS Safari: Share → Add to Home Screen; Android browser: Menu → Add to Home screen / Install app.",
      dataPrivacyNote: "100% offline on this device. DMs are automatically skipped and data can be cleared anytime.",
      emptyLead: "Pick your official Meta Threads export ZIP to browse and search offline.",
      iabZipTip: "Threads' in-app page won't filter .zip files — tap ⋯ → Open in Browser for easier picking.",
      iabStep6Warn: "In-app page won't filter .zip — tap ⋯ → Open in Browser for easier picking, or pick directly: Android tap ☰ → Downloads (or your phone model → Download folder); iOS tap Browse → Downloads.",
      zipFindTip: "Can't find your ZIP? Android: tap ☰ (top-left) → Downloads (or your phone model → Download folder). iOS: Browse → Downloads.",
      guideShot1: "Settings → Meta Account",
      guideShot2: "Permissions → Export",
      guideShot3: "Pick Threads profile",
      guideShot4: "Tap Format (default HTML)",
      guideShot5: "Select JSON & Save",
      guideShot6: "Current activity → Download ZIP",
      obSteps: [
        {
          title: "Step 1 · Open Meta Accounts Center",
          desc: "Open Threads → tap the menu for Settings → tap Meta Accounts Center at the top.",
          warn: "",
        },
        {
          title: "Step 2 · Tap Export your information",
          desc: "Under Your information and permissions, choose Export your information (not App connections at the bottom).",
          warn: "",
        },
        {
          title: "Step 3 · Select only your Threads profile",
          desc: "Tap Create export, select your Threads profile only, and pick Export to device.",
          warn: "",
        },
        {
          title: "Step 4 · Open Format in export settings",
          desc: "Optionally set Date range to All time and Media quality to Low, then tap Format.",
          warn: "Important: Meta defaults to HTML. You must open Format and switch to JSON so this offline page can index and cross-merge posts.",
        },
        {
          title: "Step 5 · Pick JSON and Start export",
          desc: "Select JSON, tap Save, and tap Start export. Meta usually takes ~5 minutes to prepare the file (longer with more saves/likes) — switch away and wait for the notification.",
          warn: "Double-check JSON is selected (not HTML). No need to stay on this screen while it prepares.",
        },
        {
          title: "Step 6 · Download Your ZIP",
          desc: "A few minutes later, reopen Export your information → Current activity and tap Download.",
          warn: "No need to unzip. Can't find the file? Android: tap ☰ → Downloads (or your phone model → Download folder); iOS: Browse → Downloads.",
        },
      ],
      obBrowse: "Browse first",
      obPrev: "Previous",
      obNext: "Next",
      obFinishPick: "Select Export ZIP",
      obDirectPick: "Already have the ZIP? Pick file now",
      obMute: "Don't show automatically",
      obMutedToast: 'Auto-popup muted. Tap the bottom-right "+" button anytime.',
      closeLightbox: "Close",
      pickFile: "Select Threads Export ZIP",
      clearAll: "Clear Local Data",
      stageRead: "Read",
      stageExtract: "Extract",
      stageMerge: "Merge",
      stageSave: "Index",
      statTotal: "memories",
      statSaved: "saved",
      statLiked: "liked",
      statThreads: "authored",
      statAuthors: "authors",
      statPhotos: "photos",
      spanLine: (from, to, months) => `${from} — ${to} · ${months} ${months === 1 ? "month" : "months"}`,
      searchPlaceholder: "Search keywords or @handle locally…",
      quickSearchHint: "Search memory…",
      scopeAll: "All",
      scopeSaved: "Saved",
      scopeLiked: "Liked",
      scopeThreads: "Authored",
      viewTimeline: "Timeline",
      viewDeck: "Deck",
      filterBtn: "Filter",
      filterRegionLabel: "Category filters",
      activeTagsLabel: "Active filters",
      saveSearchAsCat: "Save as Category",
      newCatBtn: "New Category",
      aiTagsBtn: "AI Tags",
      authorMonthBtn: "Authors / Months ↗",
      clearCatsBtn: "Clear",
      newCatHint: "Organizing fandom, campus, or a city? Enter space-separated keywords.",
      editCatTermsHint: "Edit name or keywords (existing per-post overrides stay intact).",
      editCatAiHint: "AI Tag collection (rename safely; linked codes & overrides stay intact).",
      newCatNamePh: "Name (e.g. Japan Trip)",
      newCatTermsPh: "Keywords (space-separated, OR match)",
      cancelBtn: "Cancel",
      saveCatBtn: "Save",
      updateCatBtn: "Update",
      editCustomCatAria: (name) => `Edit category: ${name}`,
      catUpdatedToast: (name, n) => `Updated "${name}" (${n} ${n === 1 ? "match" : "matches"})`,
      catNameOnlyRequired: "Please enter a category name.",
      curateBtnAria: "Edit post categories",
      curateTitle: "Edit Categories",
      curateCustomGroup: "Custom & AI Categories",
      curateBuiltinGroup: "Auto Categories",
      curateNewCatBtn: "New category & add this post",
      curateBadgeAuto: "Auto",
      curateBadgeCustom: "Rule",
      curateBadgeAi: "AI",
      curateBadgeManual: "Manual",
      curateBadgeExcluded: "Excluded",
      aiTagsManualCopyHint: "Clipboard blocked: text is pre-selected below — tap Copy manually.",
      aiTagsGuide: "① Export digest → ② Send to any AI (ChatGPT / Gemini / DeepSeek) → ③ Paste JSON",
      aiTagsExportBtn: (n) => `① Export (.md · ${n})`,
      aiTagsCopyPromptBtn: "② Copy Prompt",
      aiTagsBatchHint: (n) =>
        `${n} text posts in current view — above 500, filter by month or scope in batches for sharper AI tagging.`,
      aiTagsPickFileBtn: "Pick JSON",
      aiTagsTextareaPh: "③ Paste AI reply JSON (auto-strips ```json fences & prose)",
      aiTagsImportBtn: "Import Tags",
      aiTagsPromptText:
        "Read the attached Threads digest (.md) and group posts into 4–10 concise topic categories (each name ≤24 chars; skip emoji-only or contextless reactions).\nOutput compact valid JSON ONLY using top-level key threads_memory_tags mapping each category to an array of post codes (no explanation):\n{\"threads_memory_tags\":{\"Category Name\":[\"code1\",\"code2\"]}}",
      aiTagsPromptCopied: "Copied AI prompt — send it along with your exported .md digest",
      aiTagsPromptCopyFail: "Clipboard blocked — the exported .md digest already embeds this prompt at the top",
      aiTagsDigestDownloaded: (n, filename) =>
        `Saved ${filename || "threads-ai-digest.md"} (${n} text posts) to Downloads folder — prompt embedded at top`,
      aiTagsCopyDigestBtn: (n) => (n <= 150 ? `Copy all ${n} items` : "Copy first 150 items"),
      aiTagsSafeDigestCopied: (shown, total, chars) =>
        shown < total
          ? `Copied first ${shown} / ${total} items with prompt (${chars} chars) — paste to your AI`
          : `Copied all ${shown} items with prompt (${chars} chars) — paste to your AI`,
      aiTagsSafeDigestCopyFail:
        "Clipboard blocked in this in-app browser: tap ⋯ at top-right → \"Open in system browser\" to download .md.",
      mdSharedToast: (filename) => `Shared ${filename} via system share sheet`,
      iabExportBlockedHint:
        "Threads / WeChat in-app browser blocks file downloads: tap ⋯ at top-right → \"Open in system browser\" to download .md.",
      aiTagsEmptyInput: "Paste AI reply JSON first, or click Pick JSON below.",
      aiTagsInvalid: "No valid threads_memory_tags pack found. Check the JSON format.",
      aiTagsImportedToast: (cats, covered) =>
        `Imported ${cats} AI ${cats === 1 ? "category" : "categories"} (${covered} ${covered === 1 ? "memory" : "memories"})`,
      aiTagsImportedMultiToast: (cats, covered) =>
        `Imported ${cats} AI categories (${covered} ${covered === 1 ? "memory" : "memories"}) — tap any chip above to filter`,
      aiTagsZeroMatchToast: (cats) =>
        `Saved ${cats} ${cats === 1 ? "category" : "categories"}, but 0 matched your current archive — check the loaded ZIP or export the digest above for your AI.`,
      catPreviewCount: (n) => `${n} ${n === 1 ? "match" : "matches"}`,
      catNameRequired: "Enter both a category name and at least one keyword.",
      catSavedToast: (name, n) => `Saved category "${name}" (${n} ${n === 1 ? "match" : "matches"})`,
      catDeletedToast: (name) => `Deleted category "${name}"`,
      removeTagAria: (name) => `Remove filter: ${name}`,
      deleteCustomCatAria: (name) => `Delete custom category: ${name}`,
      noCategoriesHint: "No categories in this scope",
      timeJumpShort: "Jump",
      timeJumpTitle: "Time Jump",
      tjBackToLatest: "Latest",
      returnToDeck: "Back to Deck",
      dismissReturnDeck: "Dismiss back to deck",
      topAuthorsLabel: "Top Authors (tap to filter)",
      clearAuthorFilter: "Clear filter",
      monthHeatmapLabel: "Jump by Month",
      monthsTotalMeta: (n) => `${n} ${n === 1 ? "month" : "months"}`,
      downloadMd: "Export Markdown (.md)",
      downloadMdCount: (n) => `Export Filtered (.md · ${n})`,
      loadMore: "Load More",
      footerNote: "100% local offline reader — your data never leaves this browser.",
      footerCliPrefix: "Prefer a terminal or AI Agent workflow? Try the companion ",
      dataCliHint: "Terminal / AI Agent",
      emptyNoArchive: "No local archive yet. Pick your official Meta Threads JSON ZIP to start browsing offline.",
      emptyNoMatch: "No archived posts match your current query or scope filter.",
      parsing: "Parsing ZIP/JSON locally offline…",
      importDone: (s) =>
        `Imported locally: ${s.totalPosts} unique posts (Saved ${s.counts.saved} · Liked ${s.counts.liked} · Authored ${s.counts.threads}${s.mediaExtracted > 0 ? ` · ${s.mediaExtracted} ${s.mediaExtracted === 1 ? "photo" : "photos"}` : ""} · ${s.complementaryMerged} cross-merged, skipped ${s.filesSkipped} non-post/DM files).`,
      importToast: (s) =>
        `Imported ${s.totalPosts} memories${s.mediaExtracted > 0 ? ` (${s.mediaExtracted} ${s.mediaExtracted === 1 ? "photo" : "photos"})` : ""}`,
      notLiked: "Not liked",
      notSaved: "Not saved",
      importEmpty: "No supported Threads export JSON found (saved_threads.json / liked_threads.json / threads_and_replies.json).",
      importErr: (msg) => `Import failed: ${msg}`,
      clearedMsg: "Cleared all local archive data from this browser.",
      downloadedMsg: (n, filename) =>
        `Saved ${filename || "threads-archive.md"} (${n} items) to Downloads folder.`,
      metaMatches: (n) => (n === 1 ? " match" : " matches"),
      openOriginal: "Open",
      noTextMetaOnly: "Official Meta like exports omit post text — tap Open to view",
      likedScopeNotice: "Official Meta exports include post text only for Saved & Authored items. Like-only rows support @author search, month jump, and opening the original post.",
      scopeLabel: { saved: "Saved", liked: "Liked", threads: "Authored" },
      selfName: "My thread",
      excerptName: "Saved excerpt",
      showMore: "Show more",
      showLess: "Show less",
      monthLabel: (y, m) => `${MONTHS_EN[m - 1]} ${y}`,
      monthShort: (m) => MONTHS_EN[m - 1],
      monthCompact: (y, m) => `${MONTHS_EN[m - 1]} ${y}`,
      monthCount: (n) => `· ${n} ${n === 1 ? "post" : "posts"}`,
      undated: "Undated",
      agoThisMonth: "This month",
      agoMonths: (n) => `${n} ${n === 1 ? "month" : "months"} ago`,
      agoYears: (n) => `${n} ${n === 1 ? "year" : "years"} ago`,
      daysAgo: (n) => (n <= 0 ? "today" : `${n}d ago`),
      postTime: (d) => `${MONTHS_EN[d.getMonth()]} ${d.getDate()}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`,
      fullDate: (d) => `${MONTHS_EN[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`,
      deckPrev: "Prev",
      deckNext: "Next",
      deckShuffle: "Random",
      deckLocate: "Locate in timeline",
      deckHint: "Swipe left / right · Keyboard ← / →",
      deckCounter: (cur, tot) => `Memory ${cur} / ${tot}`,
      deckEmpty: "No posts match the current filter.",
      themeToDark: "Switch to dark mode",
      themeToLight: "Switch to light mode",
    },
  };

  function pad2(n) {
    return n < 10 ? `0${n}` : String(n);
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : v > hi ? hi : v;
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  }

  function storageGet(store, key) {
    try {
      return window[store].getItem(key);
    } catch (_) {
      return null;
    }
  }

  function storageSet(store, key, value) {
    try {
      window[store].setItem(key, value);
    } catch (_) {
      /* storage unavailable in private mode / webview */
    }
  }

  const savedLang = storageGet("localStorage", LANG_KEY);

  let state = {
    lang: savedLang === "zh" || savedLang === "en" ? savedLang : (/^zh\b/i.test(navigator.language || "") ? "zh" : "en"),
    posts: [],
    filtered: [],
    scope: "all",
    userTouchedScope: false,
    query: "",
    customCollections: [],
    customMatchedMap: new Map(),
    overridesMap: new Map(),
    selectedCats: new Set(),
    filterOpen: false,
    newCatOpen: false,
    newCatFromSearch: false,
    editingCatId: "",
    pendingCuratePostCode: "",
    curatePostCode: "",
    aiTagsOpen: false,
    viewMode: "timeline", // "timeline" | "deck"
    deckIndex: 0,
    renderedCount: 0,
    lastSearchMs: 0,
    lastSummary: null,
    monthCounts: new Map(),
    monthOrder: [],
    topAuthors: [],
    activeMonthKey: "",
    isComposing: false,
    importSeq: 0,
    obStep: 0,
    timeJumpOpen: false,
    returnDeckIndex: null,
    returnDeckShownAt: 0,
    chromeState: "expanded", // "expanded" | "reading-compact" | "quick-search"
  };

  const els = {
    splashOverlay: document.getElementById("splash-overlay"),
    topNav: document.getElementById("top-nav"),
    brandTopBtn: document.getElementById("brand-top-btn"),
    fabTopBtn: document.getElementById("fab-top-btn"),
    fabGuideBtn: document.getElementById("fab-guide-btn"),
    returnDeckPill: document.getElementById("return-deck-pill"),
    returnDeckBtn: document.getElementById("return-deck-btn"),
    returnDeckDismiss: document.getElementById("return-deck-dismiss"),
    dataMgrBtn: document.getElementById("data-mgr-btn"),
    themeToggle: document.getElementById("theme-toggle"),
    langToggle: document.getElementById("lang-toggle"),
    obLangBtn: document.getElementById("ob-lang-btn"),
    webviewBanner: document.getElementById("webview-banner"),
    dismissWebview: document.getElementById("dismiss-webview"),
    profile: document.getElementById("profile"),
    profileTitle: document.getElementById("profile-title"),
    dropZone: document.getElementById("drop-zone"),
    searchPanel: document.getElementById("search-panel"),
    fileInput: document.getElementById("file-input"),
    pickFileBtn: document.getElementById("pick-file-btn"),
    emptyIabTip: document.getElementById("empty-iab-tip"),
    clearDataBtn: document.getElementById("clear-data-btn"),
    emptyGuideTrigger: document.getElementById("empty-guide-trigger"),
    importProgress: document.getElementById("import-progress"),
    statusLine: document.getElementById("status-line"),
    dataDialog: document.getElementById("data-dialog"),
    dataCloseBtn: document.getElementById("data-close-btn"),
    dataEmptyNote: document.getElementById("data-empty-note"),
    dataLoadedStats: document.getElementById("data-loaded-stats"),
    dataSpan: document.getElementById("data-span"),
    pwaInstallWrap: document.getElementById("pwa-install-wrap"),
    pwaInstallBtn: document.getElementById("pwa-install-btn"),
    pwaInstallHint: document.getElementById("pwa-install-hint"),
    statTotal: document.getElementById("stat-total"),
    statSaved: document.getElementById("stat-saved"),
    statLiked: document.getElementById("stat-liked"),
    statThreads: document.getElementById("stat-threads"),
    statAuthors: document.getElementById("stat-authors"),
    statPhotos: document.getElementById("stat-photos"),
    searchInput: document.getElementById("search-input"),
    clearQueryBtn: document.getElementById("clear-query-btn"),
    scopeTabs: document.getElementById("scope-tabs"),
    scopeIndicator: document.getElementById("scope-indicator"),
    scopeButtons: Array.from(document.querySelectorAll(".tab[data-scope]")),
    viewSwitch: document.getElementById("view-switch"),
    viewIndicator: document.getElementById("view-indicator"),
    viewButtons: Array.from(document.querySelectorAll(".view-btn[data-view]")),
    downloadMdBtn: document.getElementById("download-md-btn"),
    downloadMdLabel: document.getElementById("download-md-label"),
    dataExportHint: document.getElementById("data-export-hint"),
    searchStatusBar: document.getElementById("search-status-bar"),
    resultMeta: document.getElementById("result-meta"),
    saveSearchCatBtn: document.getElementById("save-search-cat-btn"),
    likedScopeNotice: document.getElementById("liked-scope-notice"),
    filterCardNav: document.getElementById("filter-card-nav"),
    filterToggleBtn: document.getElementById("filter-toggle-btn"),
    filterToggleLabel: document.getElementById("filter-toggle-label"),
    filterToggleBadge: document.getElementById("filter-toggle-badge"),
    filterDrawerWrap: document.getElementById("filter-drawer-wrap"),
    filterDrawerPanel: document.getElementById("filter-drawer-panel"),
    categoryChipRail: document.getElementById("category-chip-rail"),
    newCatToggleBtn: document.getElementById("new-cat-toggle-btn"),
    aiTagsToggleBtn: document.getElementById("ai-tags-toggle-btn"),
    openTimejumpToolBtn: document.getElementById("open-timejump-tool-btn"),
    clearCatsBtn: document.getElementById("clear-cats-btn"),
    newCatForm: document.getElementById("new-cat-form"),
    newCatHint: document.getElementById("new-cat-hint"),
    newCatName: document.getElementById("new-cat-name"),
    newCatTerms: document.getElementById("new-cat-terms"),
    newCatPreview: document.getElementById("new-cat-preview"),
    newCatCancel: document.getElementById("new-cat-cancel"),
    newCatSubmit: document.getElementById("new-cat-submit"),
    aiTagsPanel: document.getElementById("ai-tags-panel"),
    aiTagsExportBtn: document.getElementById("ai-tags-export-btn"),
    aiTagsExportLabel: document.getElementById("ai-tags-export-label"),
    aiTagsBatchHint: document.getElementById("ai-tags-batch-hint"),
    aiTagsCopyBtn: document.getElementById("ai-tags-copy-btn"),
    aiTagsCopyDigestBtn: document.getElementById("ai-tags-copy-digest-btn"),
    aiTagsCopyDigestLabel: document.getElementById("ai-tags-copy-digest-label"),
    aiTagsPickBtn: document.getElementById("ai-tags-pick-btn"),
    aiTagsFileInput: document.getElementById("ai-tags-file-input"),
    aiTagsTextarea: document.getElementById("ai-tags-textarea"),
    aiTagsStatus: document.getElementById("ai-tags-status"),
    aiTagsCopyFallback: document.getElementById("ai-tags-copy-fallback"),
    aiTagsCancel: document.getElementById("ai-tags-cancel"),
    aiTagsSubmit: document.getElementById("ai-tags-submit"),
    postCurateDialog: document.getElementById("post-curate-dialog"),
    curateCloseBtn: document.getElementById("curate-close-btn"),
    curatePostPreview: document.getElementById("curate-post-preview"),
    curateCatList: document.getElementById("curate-cat-list"),
    curateNewCatBtn: document.getElementById("curate-new-cat-btn"),
    activeTagsBar: document.getElementById("active-tags-bar"),
    memoryDeck: document.getElementById("memory-deck"),
    deckCounter: document.getElementById("deck-counter"),
    deckLocateBtn: document.getElementById("deck-locate-btn"),
    deckStage: document.getElementById("deck-stage"),
    deckCard: document.getElementById("deck-card"),
    deckPrevBtn: document.getElementById("deck-prev-btn"),
    deckShuffleBtn: document.getElementById("deck-shuffle-btn"),
    deckNextBtn: document.getElementById("deck-next-btn"),
    resultsList: document.getElementById("results-list"),
    loadMoreWrap: document.getElementById("load-more-wrap"),
    loadMoreBtn: document.getElementById("load-more-btn"),
    vineCursor: document.getElementById("vine-mouse-cursor"),
    timejumpSheet: document.getElementById("timejump-sheet"),
    tjDragHandle: document.getElementById("tj-drag-handle"),
    tjTopBtn: document.getElementById("tj-top-btn"),
    tjCloseBtn: document.getElementById("tj-close-btn"),
    tjBody: document.getElementById("tj-body"),
    tjAuthorsSection: document.getElementById("tj-authors-section"),
    tjAuthors: document.getElementById("tj-authors"),
    tjClearAuthor: document.getElementById("tj-clear-author"),
    tjMonthsMeta: document.getElementById("tj-months-meta"),
    tjMonths: document.getElementById("tj-months"),
    onboardingDialog: document.getElementById("onboarding-dialog"),
    obBody: document.getElementById("ob-body"),
    obProgress: document.getElementById("ob-progress"),
    obSegments: Array.from(document.querySelectorAll(".ob-seg[data-step]")),
    obCounter: document.getElementById("ob-counter"),
    obCloseBtn: document.getElementById("ob-close-btn"),
    obViewport: document.getElementById("ob-viewport"),
    obTrack: document.getElementById("ob-track"),
    obSlides: Array.from(document.querySelectorAll(".ob-slide")),
    obArrowPrev: document.getElementById("ob-arrow-prev"),
    obArrowNext: document.getElementById("ob-arrow-next"),
    obStepTitle: document.getElementById("ob-step-title"),
    obStepDesc: document.getElementById("ob-step-desc"),
    obWarnBox: document.getElementById("ob-warn-box"),
    obWarnText: document.getElementById("ob-warn-text"),
    obPrevBtn: document.getElementById("ob-prev-btn"),
    obNextBtn: document.getElementById("ob-next-btn"),
    obDirectPick: document.getElementById("ob-direct-pick"),
    obMuteBtn: document.getElementById("ob-mute-btn"),
    toast: document.getElementById("toast"),
    lightboxDialog: document.getElementById("lightbox-dialog"),
    lightboxImg: document.getElementById("lightbox-img"),
    lightboxCaption: document.getElementById("lightbox-caption"),
    lightboxClose: document.getElementById("lightbox-close"),
  };

  function t(key) {
    const dict = I18N[state.lang];
    if (dict && Object.prototype.hasOwnProperty.call(dict, key)) return dict[key];
    if (Object.prototype.hasOwnProperty.call(I18N.en, key)) return I18N.en[key];
    return key;
  }

  // ---------- Small DOM helpers (strictly zero innerHTML / zero HTML style attr) ----------

  function svgIcon(id, extraClass) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", extraClass ? `ic ${extraClass}` : "ic");
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS, "use");
    use.setAttribute("href", `#${id}`);
    svg.appendChild(use);
    return svg;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function hashString(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function postDate(p) {
    return p && p.takenAt > 0 ? new Date(p.takenAt * 1000) : null;
  }

  function monthKeyOf(p) {
    const d = postDate(p);
    return d ? `${d.getFullYear()}-${pad2(d.getMonth() + 1)}` : "undated";
  }

  function formatMonthCompact(key) {
    if (!key || key === "undated") return t("undated");
    const [ys, ms] = key.split("-");
    return t("monthCompact")(Number(ys), Number(ms));
  }

  // ---------- P0: Semantic 3-state identity + clean avatarGlyph (zero ? / zero @unknown) ----------

  function isSelfPost(p) {
    return p && p.username === "self" && Array.isArray(p.scopes) && p.scopes.includes("threads");
  }

  function avatarGlyph(username) {
    const cleaned = String(username || "").replace(/^[_.\-@]+/, "");
    const m = cleaned.match(/[\p{L}\p{N}]/u);
    if (!m) return "";
    const ch = m[0];
    return /^[a-z]$/.test(ch) ? ch.toUpperCase() : ch;
  }

  function identityOf(p) {
    if (isSelfPost(p)) {
      return { kind: "self", label: t("selfName"), glyph: "" };
    }
    if (p && p.username) {
      return { kind: "author", label: `@${p.username}`, glyph: avatarGlyph(p.username) };
    }
    return { kind: "excerpt", label: t("excerptName"), glyph: "" };
  }

  function buildIdentityNode(p) {
    const id = identityOf(p);
    if (id.kind === "self") {
      const node = el("span", "vine-node is-self");
      node.setAttribute("aria-hidden", "true");
      node.appendChild(svgIcon("i-at-mouse", "ic-thin"));
      return node;
    }
    if (id.kind === "excerpt") {
      const node = el("span", "vine-node is-excerpt");
      node.setAttribute("aria-hidden", "true");
      node.appendChild(svgIcon("i-vine-leaf", "ic-thin"));
      return node;
    }
    const tone = hashString(String(p.username || "")) % 8;
    const node = el("span", `vine-node tone-${tone}`);
    node.setAttribute("aria-hidden", "true");
    if (id.glyph) {
      node.textContent = id.glyph;
    } else {
      const fallbackIcon = Array.isArray(p.scopes) && p.scopes.includes("saved") ? "i-vine-leaf" : "i-heart";
      node.appendChild(svgIcon(fallbackIcon, "ic-thin"));
    }
    return node;
  }

  // ---------- Bidirectional Circular Reveal Theme Toggle (NeriPlayer-inspired, #87) ----------

  let themeTransitionActive = false;

  function effectiveTheme() {
    const pinned = document.documentElement.getAttribute("data-theme");
    if (pinned === "light" || pinned === "dark") return pinned;
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  function syncThemeColorMeta() {
    const color = effectiveTheme() === "dark" ? "#101010" : "#ffffff";
    const metas = document.querySelectorAll('meta[name="theme-color"]');
    for (const m of metas) {
      if (document.documentElement.getAttribute("data-theme")) {
        m.setAttribute("content", color);
      }
    }
  }

  function syncThemeToggleLabel() {
    if (!els.themeToggle) return;
    const label = effectiveTheme() === "dark" ? t("themeToLight") : t("themeToDark");
    els.themeToggle.setAttribute("aria-label", label);
    els.themeToggle.setAttribute("title", label);
    syncThemeColorMeta();
  }

  function initTheme() {
    const saved = storageGet("localStorage", THEME_KEY);
    if (saved === "light" || saved === "dark") {
      document.documentElement.setAttribute("data-theme", saved);
    }
    if (window.matchMedia) {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      const onChange = () => syncThemeToggleLabel();
      if (typeof mq.addEventListener === "function") mq.addEventListener("change", onChange);
    }
  }

  function applyThemeDirect(next) {
    document.documentElement.setAttribute("data-theme", next);
    storageSet("localStorage", THEME_KEY, next);
    syncThemeToggleLabel();
  }

  function toggleTheme(ev) {
    const cur = effectiveTheme();
    const next = cur === "dark" ? "light" : "dark";
    const goingDark = next === "dark";

    if (
      prefersReducedMotion() ||
      typeof document.startViewTransition !== "function" ||
      document.visibilityState === "hidden"
    ) {
      document.documentElement.classList.remove("theme-transition-reverse", "theme-transitioning");
      applyThemeDirect(next);
      return;
    }

    // Re-entrancy guard (mirrors NeriPlayer shouldBlockThemeModeChange)
    if (themeTransitionActive) return;

    let cx = window.innerWidth - 64;
    let cy = 27;
    let startR = 18;
    if (els.themeToggle) {
      const r = els.themeToggle.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        cx = r.left + r.width / 2;
        cy = r.top + r.height / 2;
        startR = Math.max(r.width, r.height) / 2;
      }
    }
    if (ev && typeof ev.clientX === "number" && (ev.clientX > 0 || ev.clientY > 0)) {
      cx = ev.clientX;
      cy = ev.clientY;
    }

    const maxR = Math.hypot(Math.max(cx, window.innerWidth - cx), Math.max(cy, window.innerHeight - cy));
    const root = document.documentElement;
    const isReverse = !goingDark;
    themeTransitionActive = true;
    root.classList.add("theme-transitioning");
    if (isReverse) {
      root.classList.add("theme-transition-reverse");
    } else {
      root.classList.remove("theme-transition-reverse");
    }

    let vt;
    try {
      vt = document.startViewTransition(() => {
        applyThemeDirect(next);
      });
    } catch (_) {
      root.classList.remove("theme-transition-reverse", "theme-transitioning");
      themeTransitionActive = false;
      applyThemeDirect(next);
      return;
    }

    vt.ready
      .then(() => {
        const fromCircle = `circle(${startR.toFixed(1)}px at ${cx.toFixed(1)}px ${cy.toFixed(1)}px)`;
        const toCircle = `circle(${maxR.toFixed(1)}px at ${cx.toFixed(1)}px ${cy.toFixed(1)}px)`;
        if (isReverse) {
          // Dark -> Light: strictly 2-keyframe clipPath (zero mid-way braking) + separate linear tail fade (last 12%)
          root.animate(
            [
              { clipPath: toCircle },
              { clipPath: `circle(0px at ${cx.toFixed(1)}px ${cy.toFixed(1)}px)` },
            ],
            {
              duration: 400,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              pseudoElement: "::view-transition-old(root)",
              fill: "both",
            }
          );
          root.animate(
            [{ opacity: 1 }, { opacity: 0 }],
            {
              delay: 352,
              duration: 48,
              easing: "linear",
              pseudoElement: "::view-transition-old(root)",
              fill: "both",
            }
          );
        } else {
          // Light -> Dark: strictly 2-keyframe smooth expand, zero startup delay
          root.animate(
            [
              { clipPath: fromCircle },
              { clipPath: toCircle },
            ],
            {
              duration: 440,
              easing: "cubic-bezier(0.22, 1, 0.36, 1)",
              pseudoElement: "::view-transition-new(root)",
              fill: "both",
            }
          );
        }
      })
      .catch(() => {
        /* ignore if transition skipped */
      });

    vt.finished
      .catch(() => {})
      .finally(() => {
        root.classList.remove("theme-transition-reverse", "theme-transitioning");
        themeTransitionActive = false;
      });
  }

  // ---------- Partial Text Transition Helper (SPT 11.3 + 26.2) ----------

  function swapPartialSlot(slotEl, nextText) {
    if (!slotEl || slotEl.textContent === nextText) return;
    if (prefersReducedMotion()) {
      slotEl.textContent = nextText;
      return;
    }
    slotEl.classList.add("is-swap");
    slotEl.textContent = nextText;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => slotEl.classList.remove("is-swap"));
    });
  }

  // ---------- Highlighting (text nodes + <mark> only, zero innerHTML) ----------

  function highlightTerms() {
    const q = String(state.query || "").trim().toLowerCase();
    if (!q) return [];
    const out = new Set();
    for (const raw of q.split(/\s+/)) {
      const term = raw.startsWith("@") ? raw.slice(1) : raw;
      if (!term) continue;
      out.add(term);
      if (Parser && typeof Parser.toTraditionalHint === "function") {
        const trad = Parser.toTraditionalHint(term).toLowerCase();
        if (trad && trad !== term) out.add(trad);
      }
    }
    return Array.from(out);
  }

  function appendHighlighted(parent, text, terms) {
    if (!terms.length) {
      parent.textContent = text;
      return;
    }
    const lower = text.toLowerCase();
    if (lower.length !== text.length) {
      parent.textContent = text;
      return;
    }
    const ranges = [];
    for (const term of terms) {
      let from = 0;
      while (from <= lower.length - term.length) {
        const idx = lower.indexOf(term, from);
        if (idx === -1) break;
        ranges.push([idx, idx + term.length]);
        from = idx + term.length;
      }
    }
    if (!ranges.length) {
      parent.textContent = text;
      return;
    }
    ranges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
    const merged = [];
    for (const r of ranges) {
      const last = merged[merged.length - 1];
      if (last && r[0] <= last[1]) {
        last[1] = Math.max(last[1], r[1]);
      } else {
        merged.push([r[0], r[1]]);
      }
    }
    let cursor = 0;
    for (const [s, e] of merged) {
      if (s > cursor) parent.appendChild(document.createTextNode(text.slice(cursor, s)));
      parent.appendChild(el("mark", "", text.slice(s, e)));
      cursor = e;
    }
    if (cursor < text.length) parent.appendChild(document.createTextNode(text.slice(cursor)));
  }

  // ---------- SPT 10.5 Liquid Tab Indicator + Interruptible Takeover (11.5) ----------

  let tabIndicatorSeq = 0;
  let tabIndicatorTimer = 0;

  function positionLiquidIndicator(container, indicator, activeEl, animate) {
    if (!container || !indicator || !activeEl) return;
    const cRect = container.getBoundingClientRect();
    const aRect = activeEl.getBoundingClientRect();
    if (aRect.width <= 0) return;

    const targetX = aRect.left - cRect.left;
    const targetW = aRect.width;

    if (!animate || prefersReducedMotion()) {
      indicator.classList.remove("is-anim");
      indicator.style.transform = `translate3d(${targetX.toFixed(1)}px, 0, 0)`;
      indicator.style.width = `${targetW.toFixed(1)}px`;
      return;
    }

    // Interruptible takeover from current visual geometry
    const curRect = indicator.getBoundingClientRect();
    const curX = curRect.width > 0 ? curRect.left - cRect.left : targetX;
    const curW = curRect.width > 0 ? curRect.width : targetW;

    const seq = ++tabIndicatorSeq;
    if (tabIndicatorTimer) clearTimeout(tabIndicatorTimer);

    // Phase 1: leading edge stretches smoothly across jump span
    const spanLeft = Math.min(curX, targetX);
    const spanRight = Math.max(curX + curW, targetX + targetW);
    const stretchW = Math.min(spanRight - spanLeft, Math.max(targetW * 1.45, curW * 1.3));
    const stretchX = targetX >= curX ? curX : Math.max(targetX, curX + curW - stretchW);

    indicator.classList.remove("is-anim");
    indicator.style.transform = `translate3d(${curX.toFixed(1)}px, 0, 0)`;
    indicator.style.width = `${curW.toFixed(1)}px`;

    requestAnimationFrame(() => {
      if (seq !== tabIndicatorSeq) return;
      indicator.classList.add("is-anim");
      indicator.style.transform = `translate3d(${stretchX.toFixed(1)}px, 0, 0)`;
      indicator.style.width = `${stretchW.toFixed(1)}px`;

      tabIndicatorTimer = setTimeout(() => {
        if (seq !== tabIndicatorSeq) return;
        indicator.style.transform = `translate3d(${targetX.toFixed(1)}px, 0, 0)`;
        indicator.style.width = `${targetW.toFixed(1)}px`;
      }, 75);
    });
  }

  function syncScopeIndicator(animate) {
    const active = els.scopeButtons.find((b) => b.classList.contains("active")) || els.scopeButtons[0];
    positionLiquidIndicator(els.scopeTabs, els.scopeIndicator, active, animate);
  }

  function setActiveScopeUi(nextScope, animate) {
    state.scope = nextScope || "all";
    for (const b of els.scopeButtons) {
      const active = b.getAttribute("data-scope") === state.scope;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", active ? "true" : "false");
    }
    syncScopeIndicator(Boolean(animate));
  }

  function hasTextlessLikedPosts(posts) {
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      const scopes = Array.isArray(p.scopes) ? p.scopes : [];
      if (scopes.includes("liked") && !(p.text && String(p.text).trim())) {
        return true;
      }
    }
    return false;
  }

  function shouldDefaultToSavedOnFirstImport(posts) {
    let hasRichSaved = false;
    let hasTextlessLikedOnly = false;
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      const scopes = Array.isArray(p.scopes) ? p.scopes : [];
      const hasText = Boolean(p.text && String(p.text).trim());
      const hasMedia = Array.isArray(p.mediaUris) && p.mediaUris.length > 0;
      if (!hasRichSaved && scopes.includes("saved") && (hasText || hasMedia)) {
        hasRichSaved = true;
      }
      if (
        !hasTextlessLikedOnly &&
        scopes.includes("liked") &&
        !scopes.includes("saved") &&
        !scopes.includes("threads") &&
        !hasText
      ) {
        hasTextlessLikedOnly = true;
      }
      if (hasRichSaved && hasTextlessLikedOnly) return true;
    }
    return false;
  }

  function syncLikedScopeNotice() {
    if (!els.likedScopeNotice) return;
    const show =
      state.posts.length > 0 &&
      state.scope === "liked" &&
      hasTextlessLikedPosts(state.posts);
    els.likedScopeNotice.classList.toggle("hidden", !show);
    if (show) {
      els.likedScopeNotice.textContent = t("likedScopeNotice");
    }
  }

  function syncViewIndicator(animate) {
    if (!els.viewSwitch || els.viewSwitch.classList.contains("hidden")) return;
    const active = els.viewButtons.find((b) => b.classList.contains("active")) || els.viewButtons[0];
    if (!active || !els.viewIndicator) return;
    const cRect = els.viewSwitch.getBoundingClientRect();
    const aRect = active.getBoundingClientRect();
    if (aRect.width <= 0) return;
    const x = aRect.left - cRect.left;
    if (!animate || prefersReducedMotion()) {
      els.viewIndicator.style.transition = "none";
      els.viewIndicator.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
      els.viewIndicator.style.width = `${aRect.width.toFixed(1)}px`;
      requestAnimationFrame(() => {
        els.viewIndicator.style.transition = "";
      });
    } else {
      els.viewIndicator.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
      els.viewIndicator.style.width = `${aRect.width.toFixed(1)}px`;
    }
  }

  // ---------- Offline Local Media Blob URL Cache (authored posts only, zero DM media) ----------

  const mediaUrlCache = new Map(); // normalized uri -> blob: URL
  const mediaBlobUrls = new Set(); // active blob: URLs owned by this session

  function registerMediaBlobs(mediaMap) {
    if (!mediaMap || typeof mediaMap.entries !== "function") return;
    for (const [uri, blob] of mediaMap.entries()) {
      if (!uri || !(blob instanceof Blob)) continue;
      const prev = mediaUrlCache.get(uri);
      if (prev) {
        try {
          URL.revokeObjectURL(prev);
        } catch (_) {
          /* ignore */
        }
        mediaBlobUrls.delete(prev);
      }
      const objUrl = URL.createObjectURL(blob);
      mediaUrlCache.set(uri, objUrl);
      mediaBlobUrls.add(objUrl);
    }
  }

  function revokeAllMediaUrls() {
    for (const url of mediaBlobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch (_) {
        /* ignore */
      }
    }
    mediaBlobUrls.clear();
    mediaUrlCache.clear();
  }

  function buildPostMediaGrid(p) {
    if (!p || !Array.isArray(p.mediaUris) || p.mediaUris.length === 0) return null;
    const resolved = [];
    for (const uri of p.mediaUris) {
      const objUrl = mediaUrlCache.get(uri);
      if (objUrl) resolved.push({ uri, url: objUrl });
    }
    if (resolved.length === 0) return null;

    const grid = el("div", resolved.length === 1 ? "post-media-grid is-single" : "post-media-grid is-multi");
    const d = postDate(p);
    const baseCap = d ? `${identityOf(p).label} · ${t("fullDate")(d)}` : identityOf(p).label;

    for (let i = 0; i < resolved.length; i++) {
      const item = resolved[i];
      const btn = el("button", "post-media-btn");
      btn.type = "button";
      const cap = resolved.length > 1 ? `${baseCap} (${i + 1}/${resolved.length})` : baseCap;
      btn.setAttribute("aria-label", cap);

      const img = el("img", "post-media-img");
      img.src = item.url;
      img.alt = cap;
      img.loading = "lazy";
      btn.appendChild(img);

      btn.addEventListener("click", () => openGuideLightbox(item.url, cap));
      grid.appendChild(btn);
    }
    return grid;
  }

  // ---------- Lightbox ----------

  function openGuideLightbox(src, captionText) {
    const allowed = GUIDE_ASSET_RE.test(src) || mediaBlobUrls.has(src);
    if (!allowed || !els.lightboxDialog) return;
    els.lightboxImg.src = src;
    els.lightboxImg.alt = captionText || "";
    els.lightboxCaption.textContent = captionText || "";
    if (typeof els.lightboxDialog.showModal === "function") {
      if (!els.lightboxDialog.open) els.lightboxDialog.showModal();
    } else {
      els.lightboxDialog.setAttribute("open", "");
    }
    if (document.activeElement === els.lightboxClose) {
      els.lightboxDialog.setAttribute("tabindex", "-1");
      els.lightboxDialog.focus({ preventScroll: true });
    }
  }

  function closeGuideLightbox() {
    if (!els.lightboxDialog) return;
    if (typeof els.lightboxDialog.close === "function" && els.lightboxDialog.open) {
      els.lightboxDialog.close();
    } else {
      els.lightboxDialog.removeAttribute("open");
    }
  }

  // ---------- P0: 5-Step Auto-Popup Onboarding Modal (SPT 02.6 + 03.6 + 11.4) ----------

  let lastOnboardingTrigger = null;

  function preloadAdjacentGuideImages(step) {
    const idxs = [step - 1, step, step + 1].filter((i) => i >= 0 && i < els.obSlides.length);
    for (const idx of idxs) {
      const img = els.obSlides[idx].querySelector("img");
      if (img && img.loading !== "eager") img.loading = "eager";
    }
  }

  function renderOnboardingStep(step, animate) {
    const clamped = clamp(step, 0, OB_LAST_STEP);
    state.obStep = clamped;
    preloadAdjacentGuideImages(clamped);

    if (!animate || prefersReducedMotion()) {
      els.obTrack.classList.add("is-dragging");
      els.obTrack.style.transform = `translate3d(${-clamped * 100}%, 0, 0)`;
      requestAnimationFrame(() => els.obTrack.classList.remove("is-dragging"));
    } else {
      els.obTrack.classList.remove("is-dragging");
      els.obTrack.style.transform = `translate3d(${-clamped * 100}%, 0, 0)`;
    }

    for (let i = 0; i < els.obSegments.length; i++) {
      const seg = els.obSegments[i];
      const active = i === clamped;
      seg.classList.toggle("active", active);
      seg.classList.toggle("is-done", i < clamped);
      seg.setAttribute("aria-selected", active ? "true" : "false");
    }
    els.obCounter.textContent = `${clamped + 1} / ${OB_STEP_COUNT}`;

    const steps = t("obSteps");
    const info = steps[clamped] || steps[0];
    els.obStepTitle.textContent = info.title;
    els.obStepDesc.textContent = info.desc;

    const warnMsg = clamped === OB_LAST_STEP && isInAppWebView() ? t("iabStep6Warn") : info.warn;
    if (warnMsg) {
      els.obWarnText.textContent = warnMsg;
      els.obWarnBox.classList.remove("hidden");
    } else {
      els.obWarnBox.classList.add("hidden");
    }

    els.obPrevBtn.textContent = clamped === 0 ? t("obBrowse") : t("obPrev");
    els.obNextBtn.textContent = clamped === OB_LAST_STEP ? t("obFinishPick") : t("obNext");
    if (els.obDirectPick) els.obDirectPick.classList.toggle("hidden", clamped === OB_LAST_STEP);
    if (els.obBody) els.obBody.scrollTop = 0;
    els.obArrowPrev.disabled = clamped === 0;
    els.obArrowNext.disabled = clamped === OB_LAST_STEP;
  }

  function openOnboardingModal(step, triggerEl) {
    if (!els.onboardingDialog) return;
    lastOnboardingTrigger = triggerEl || document.activeElement;
    storageSet("sessionStorage", OB_SEEN_KEY, "1");
    renderOnboardingStep(typeof step === "number" ? step : 0, false);
    setChromeState("expanded");
    if (typeof els.onboardingDialog.showModal === "function") {
      if (!els.onboardingDialog.open) els.onboardingDialog.showModal();
    } else {
      els.onboardingDialog.setAttribute("open", "");
    }
    if (document.activeElement && document.activeElement.classList && document.activeElement.classList.contains("ob-seg")) {
      els.onboardingDialog.setAttribute("tabindex", "-1");
      els.onboardingDialog.focus({ preventScroll: true });
    }
  }

  function closeOnboardingModal(restoreFocus) {
    if (!els.onboardingDialog) return;
    if (typeof els.onboardingDialog.close === "function" && els.onboardingDialog.open) {
      els.onboardingDialog.close();
    } else {
      els.onboardingDialog.removeAttribute("open");
    }
    if (restoreFocus !== false && lastOnboardingTrigger && typeof lastOnboardingTrigger.focus === "function") {
      lastOnboardingTrigger.focus();
    }
  }

  // SPT 11.4 Axis-locked swipe for Onboarding 5-step modal
  function wireOnboardingSwipe() {
    if (!els.obViewport) return;
    let tracking = false;
    let axis = ""; // "" | "x" | "y"
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let sampleX = 0;
    let sampleTs = 0;
    let width = 360;

    function beginDrag(x, y, target) {
      if (target && target.closest(".ob-side-btn")) return;
      tracking = true;
      axis = "";
      startX = lastX = sampleX = x;
      startY = y;
      sampleTs = performance.now();
      width = Math.max(els.obViewport.clientWidth, 1);
    }

    function moveDrag(x, y, rawEv) {
      if (!tracking) return;
      const now = performance.now();
      const dx = x - startX;
      const dy = y - startY;
      if (now - sampleTs > 75) {
        sampleX = lastX;
        sampleTs = now;
      }
      lastX = x;
      if (!axis) {
        if (Math.hypot(dx, dy) < 6) return;
        if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
          axis = "x";
          els.obTrack.classList.add("is-dragging");
        } else {
          axis = "y";
          return;
        }
      }
      if (axis !== "x") return;
      if (rawEv && rawEv.cancelable) rawEv.preventDefault();
      let effDx = dx;
      if ((state.obStep === 0 && dx > 0) || (state.obStep === OB_LAST_STEP && dx < 0)) {
        effDx = dx * 0.28;
      }
      const basePx = -state.obStep * width;
      els.obTrack.style.transform = `translate3d(${(basePx + effDx).toFixed(1)}px, 0, 0)`;
    }

    function endDrag() {
      if (!tracking) return;
      tracking = false;
      if (axis !== "x") return;
      const dx = lastX - startX;
      const dt = Math.max(performance.now() - sampleTs, 8);
      const vx = (lastX - sampleX) / dt;
      let nextStep = state.obStep;
      if ((dx < -width * 0.18 || vx < -0.25) && state.obStep < OB_LAST_STEP) nextStep++;
      else if ((dx > width * 0.18 || vx > 0.25) && state.obStep > 0) nextStep--;
      renderOnboardingStep(nextStep, true);
    }

    els.obViewport.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 1) return;
      beginDrag(ev.touches[0].clientX, ev.touches[0].clientY, ev.target);
    }, { passive: true });
    els.obViewport.addEventListener("touchmove", (ev) => {
      if (!tracking || ev.touches.length !== 1) return;
      moveDrag(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    }, { passive: false });
    els.obViewport.addEventListener("touchend", endDrag);
    els.obViewport.addEventListener("touchcancel", endDrag);

    els.obViewport.addEventListener("mousedown", (ev) => {
      if (ev.button !== 0) return;
      beginDrag(ev.clientX, ev.clientY, ev.target);
    });
    window.addEventListener("mousemove", (ev) => moveDrag(ev.clientX, ev.clientY, null));
    window.addEventListener("mouseup", endDrag);
  }

  // ---------- Data Management Dialog & Smart ZIP Picker ----------

  let lastDataTrigger = null;

  function setDataExportHint(msg) {
    if (!els.dataExportHint) return;
    const text = String(msg || "").trim();
    els.dataExportHint.textContent = text;
    els.dataExportHint.classList.toggle("hidden", !text);
  }

  function openDataDialog(triggerEl) {
    if (!els.dataDialog) return;
    lastDataTrigger = triggerEl || document.activeElement;
    setDataExportHint("");
    updateStatsUi();
    setChromeState("expanded");
    if (typeof els.dataDialog.showModal === "function") {
      if (!els.dataDialog.open) els.dataDialog.showModal();
    } else {
      els.dataDialog.setAttribute("open", "");
    }
    if (document.activeElement === els.dataCloseBtn) {
      els.dataDialog.setAttribute("tabindex", "-1");
      els.dataDialog.focus({ preventScroll: true });
    }
  }

  function closeDataDialog(restoreFocus) {
    if (!els.dataDialog) return;
    setDataExportHint("");
    if (typeof els.dataDialog.close === "function" && els.dataDialog.open) {
      els.dataDialog.close();
    } else {
      els.dataDialog.removeAttribute("open");
    }
    if (restoreFocus !== false && lastDataTrigger && typeof lastDataTrigger.focus === "function") {
      lastDataTrigger.focus();
    }
  }

  async function triggerFilePick() {
    if (typeof window.showOpenFilePicker === "function") {
      try {
        const handles = await window.showOpenFilePicker({
          multiple: true,
          startIn: "downloads",
          types: [
            {
              description: "Threads Export (ZIP / JSON)",
              accept: {
                "application/zip": [".zip"],
                "application/json": [".json"],
              },
            },
          ],
        });
        const files = [];
        for (const h of handles) {
          if (h && typeof h.getFile === "function") {
            files.push(await h.getFile());
          }
        }
        if (files.length > 0) handleFiles(files);
        return;
      } catch (err) {
        if (err && err.name === "AbortError") return;
      }
    }
    els.fileInput.click();
  }

  // ---------- Toast ----------

  let toastTimer = null;
  function showToast(msg) {
    els.toast.textContent = msg;
    els.toast.classList.remove("hidden");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2600);
  }

  // ---------- i18n ----------

  function applyI18n() {
    document.documentElement.lang = state.lang === "zh" ? "zh-CN" : "en";
    const langNextLabel = state.lang === "zh" ? "EN" : "中";
    els.langToggle.textContent = langNextLabel;
    if (els.obLangBtn) els.obLangBtn.textContent = langNextLabel;
    for (const node of document.querySelectorAll("[data-i18n]")) {
      const k = node.getAttribute("data-i18n");
      const val = t(k);
      if (typeof val === "string") node.textContent = val;
    }
    for (const node of document.querySelectorAll("[data-i18n-placeholder]")) {
      const k = node.getAttribute("data-i18n-placeholder");
      const val = t(k);
      if (typeof val === "string") node.setAttribute("placeholder", val);
    }
    if (state.lastSummary) {
      setStatusMessage(t("importDone")(state.lastSummary));
    }
    if (els.dataMgrBtn) {
      const dm = t("dataMgrTitle");
      els.dataMgrBtn.setAttribute("aria-label", dm);
      els.dataMgrBtn.setAttribute("title", dm);
    }
    syncAiTagsExportUi();
    if (els.fabGuideBtn) {
      const fl = t("fabLabel");
      els.fabGuideBtn.setAttribute("aria-label", fl);
      els.fabGuideBtn.setAttribute("title", fl);
    }
    if (els.brandTopBtn) {
      const bt = t("backToTop");
      els.brandTopBtn.setAttribute("aria-label", bt);
      els.brandTopBtn.setAttribute("title", bt);
    }
    if (els.fabTopBtn) {
      const bt = t("backToTop");
      els.fabTopBtn.setAttribute("aria-label", bt);
      els.fabTopBtn.setAttribute("title", bt);
    }
    if (els.returnDeckPill) {
      els.returnDeckPill.setAttribute("aria-label", t("returnToDeck"));
    }
    if (els.returnDeckDismiss) {
      const dd = t("dismissReturnDeck");
      els.returnDeckDismiss.setAttribute("aria-label", dd);
      els.returnDeckDismiss.setAttribute("title", dd);
    }
    syncThemeToggleLabel();
    updateStatsUi();
    if (els.categoryChipRail) els.categoryChipRail.setAttribute("aria-label", t("filterRegionLabel"));
    if (els.activeTagsBar) els.activeTagsBar.setAttribute("aria-label", t("activeTagsLabel"));
    syncFilterToggleUi();
    renderCategoryChips(true);
    renderActiveTagsBar();
    updateNewCatPreview();
    if (els.downloadMdLabel) {
      const n = state.filtered.length;
      els.downloadMdLabel.textContent = n > 0 ? t("downloadMdCount")(n) : t("downloadMd");
    }
    renderOnboardingStep(state.obStep, false);
    syncLikedScopeNotice();
    renderResults(false);
    if (state.viewMode === "deck") renderDeckCard();
    if (state.timeJumpOpen) renderTimeJumpSheet();
    if (els.postCurateDialog && els.postCurateDialog.open) renderPostCurateDialog();
    requestAnimationFrame(() => {
      syncScopeIndicator(false);
      syncViewIndicator(false);
    });
  }

  const IAB_DISMISS_KEY = "threads_cli_web_iab_dismissed";

  function isInAppWebView() {
    return /(Barcelona|Threads|Instagram|MicroMessenger|WeChat|FBAN|FBAV|Line\/|QQ\/)/i.test(navigator.userAgent || "");
  }

  function detectInAppWebView() {
    const inApp = isInAppWebView();
    if (els.emptyIabTip) {
      els.emptyIabTip.classList.toggle("hidden", !inApp);
    }
    if (state.obStep === OB_LAST_STEP) {
      renderOnboardingStep(state.obStep, false);
    }
    // Only show top warning banner if IndexedDB is genuinely unavailable, and honor persistent dismissal.
    if (typeof indexedDB === "undefined" && storageGet("localStorage", IAB_DISMISS_KEY) !== "1") {
      els.webviewBanner.classList.remove("hidden");
    } else if (els.webviewBanner) {
      els.webviewBanner.classList.add("hidden");
    }
  }

  // ---------- IndexedDB helpers ----------

  function openDb() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === "undefined") {
        resolve(null);
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_POSTS)) {
          db.createObjectStore(STORE_POSTS, { keyPath: "code" });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
        if (!db.objectStoreNames.contains(STORE_MEDIA)) {
          db.createObjectStore(STORE_MEDIA, { keyPath: "uri" });
        }
        if (!db.objectStoreNames.contains(STORE_COLLECTIONS)) {
          db.createObjectStore(STORE_COLLECTIONS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_OVERRIDES)) {
          db.createObjectStore(STORE_OVERRIDES, { keyPath: "code" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // Strictly preserves STORE_COLLECTIONS so re-importing a new Meta ZIP never wipes user custom categories
  async function savePostsToDb(posts, summary, mediaBlobs) {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const storeNames = db.objectStoreNames.contains(STORE_MEDIA)
        ? [STORE_POSTS, STORE_META, STORE_MEDIA]
        : [STORE_POSTS, STORE_META];
      const tx = db.transaction(storeNames, "readwrite");
      const postStore = tx.objectStore(STORE_POSTS);
      const metaStore = tx.objectStore(STORE_META);
      postStore.clear();
      for (const p of posts) {
        postStore.put({
          code: p.code,
          username: p.username,
          text: p.text,
          timestamp: p.timestamp,
          takenAt: p.takenAt,
          url: p.url,
          scopes: p.scopes,
          mediaUris: Array.isArray(p.mediaUris) ? p.mediaUris : [],
        });
      }
      metaStore.put({ key: "summary", value: summary });
      if (mediaBlobs && mediaBlobs.size > 0 && db.objectStoreNames.contains(STORE_MEDIA)) {
        const mediaStore = tx.objectStore(STORE_MEDIA);
        for (const [uri, blob] of mediaBlobs.entries()) {
          if (blob instanceof Blob) {
            mediaStore.put({ uri, blob });
          }
        }
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function saveCollectionToDb(col) {
    const db = await openDb();
    if (!db || !db.objectStoreNames.contains(STORE_COLLECTIONS)) {
      if (db) db.close();
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_COLLECTIONS], "readwrite");
      const record =
        col.kind === "codes"
          ? {
              id: col.id,
              name: col.name,
              kind: "codes",
              codes: Array.isArray(col.codes) ? col.codes : [],
              createdAt: col.createdAt || Date.now(),
              updatedAt: col.updatedAt || col.createdAt || Date.now(),
            }
          : {
              id: col.id,
              name: col.name,
              kind: "terms",
              terms: Array.isArray(col.terms) ? col.terms : [],
              createdAt: col.createdAt || Date.now(),
            };
      tx.objectStore(STORE_COLLECTIONS).put(record);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function deleteCollectionFromDb(id) {
    const db = await openDb();
    if (!db || !db.objectStoreNames.contains(STORE_COLLECTIONS)) {
      if (db) db.close();
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_COLLECTIONS], "readwrite");
      tx.objectStore(STORE_COLLECTIONS).delete(id);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function saveOverrideToDb(rec) {
    const norm = Parser.normalizePostOverride(rec);
    if (!norm) {
      if (rec && rec.code) await deleteOverrideFromDb(rec.code);
      return;
    }
    const db = await openDb();
    if (!db || !db.objectStoreNames.contains(STORE_OVERRIDES)) {
      if (db) db.close();
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_OVERRIDES], "readwrite");
      tx.objectStore(STORE_OVERRIDES).put(norm);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function deleteOverrideFromDb(code) {
    if (!code) return;
    const db = await openDb();
    if (!db || !db.objectStoreNames.contains(STORE_OVERRIDES)) {
      if (db) db.close();
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction([STORE_OVERRIDES], "readwrite");
      tx.objectStore(STORE_OVERRIDES).delete(String(code));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function loadPostsFromDb() {
    const db = await openDb();
    if (!db) return { posts: [], summary: null, mediaBlobs: new Map(), collections: [], overrides: new Map() };
    return new Promise((resolve, reject) => {
      const hasMediaStore = db.objectStoreNames.contains(STORE_MEDIA);
      const hasColStore = db.objectStoreNames.contains(STORE_COLLECTIONS);
      const hasOvStore = db.objectStoreNames.contains(STORE_OVERRIDES);
      const storeNames = [STORE_POSTS, STORE_META];
      if (hasMediaStore) storeNames.push(STORE_MEDIA);
      if (hasColStore) storeNames.push(STORE_COLLECTIONS);
      if (hasOvStore) storeNames.push(STORE_OVERRIDES);
      const tx = db.transaction(storeNames, "readonly");
      const postReq = tx.objectStore(STORE_POSTS).getAll();
      const metaReq = tx.objectStore(STORE_META).get("summary");
      const mediaReq = hasMediaStore ? tx.objectStore(STORE_MEDIA).getAll() : null;
      const colReq = hasColStore ? tx.objectStore(STORE_COLLECTIONS).getAll() : null;
      const ovReq = hasOvStore ? tx.objectStore(STORE_OVERRIDES).getAll() : null;
      tx.oncomplete = () => {
        db.close();
        const posts = (postReq.result || []).sort((a, b) => (b.takenAt || 0) - (a.takenAt || 0));
        const summary = metaReq.result ? metaReq.result.value : null;
        const mediaBlobs = new Map();
        if (mediaReq && Array.isArray(mediaReq.result)) {
          for (const row of mediaReq.result) {
            if (row && row.uri && row.blob instanceof Blob) {
              mediaBlobs.set(row.uri, row.blob);
            }
          }
        }
        const collections =
          colReq && Array.isArray(colReq.result)
            ? colReq.result
                .filter(
                  (c) =>
                    c &&
                    c.id &&
                    c.name &&
                    ((c.kind === "codes" && Array.isArray(c.codes)) || Array.isArray(c.terms))
                )
                .map((c) =>
                  c.kind === "codes"
                    ? { ...c, kind: "codes", codes: c.codes }
                    : { ...c, kind: "terms", terms: c.terms }
                )
                .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
            : [];
        const overrides = new Map();
        if (ovReq && Array.isArray(ovReq.result)) {
          for (let i = 0; i < ovReq.result.length; i++) {
            const norm = Parser.normalizePostOverride(ovReq.result[i]);
            if (norm) overrides.set(norm.code, norm);
          }
        }
        resolve({ posts, summary, mediaBlobs, collections, overrides });
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  async function clearDb() {
    const db = await openDb();
    if (!db) return;
    await new Promise((resolve, reject) => {
      const hasMediaStore = db.objectStoreNames.contains(STORE_MEDIA);
      const hasColStore = db.objectStoreNames.contains(STORE_COLLECTIONS);
      const hasOvStore = db.objectStoreNames.contains(STORE_OVERRIDES);
      const storeNames = [STORE_POSTS, STORE_META];
      if (hasMediaStore) storeNames.push(STORE_MEDIA);
      if (hasColStore) storeNames.push(STORE_COLLECTIONS);
      if (hasOvStore) storeNames.push(STORE_OVERRIDES);
      const tx = db.transaction(storeNames, "readwrite");
      tx.objectStore(STORE_POSTS).clear();
      tx.objectStore(STORE_META).clear();
      if (hasMediaStore) tx.objectStore(STORE_MEDIA).clear();
      if (hasColStore) tx.objectStore(STORE_COLLECTIONS).clear();
      if (hasOvStore) tx.objectStore(STORE_OVERRIDES).clear();
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  }

  function applyOverridesToPost(p) {
    if (!p) return;
    if (!Array.isArray(p._baseCats)) {
      p._baseCats = Parser.classifyPostCategories(p);
    }
    const ov = state.overridesMap.get(p.code);
    p._cats = Parser.applyBuiltinCategoryOverride(p._baseCats, ov);
    p._catMask = Parser.categoriesToMask(p._cats);
  }

  function hydrateSearchIndex(posts) {
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      p._hay = `${p.username || ""} ${p.text || ""} ${p.code || ""}`.toLowerCase();
      p._normHay = Parser.toSimplifiedNorm(p._hay);
      p._baseCats = Parser.classifyPostCategories(p);
      applyOverridesToPost(p);
    }
    return posts;
  }

  function rebuildCustomCollectionCache() {
    const map = new Map();
    for (let c = 0; c < state.customCollections.length; c++) {
      const col = state.customCollections[c];
      const matched = new Set();
      const cid = col.id;
      const codeSet = col.kind === "codes" ? new Set(Array.isArray(col.codes) ? col.codes : []) : null;
      for (let i = 0; i < state.posts.length; i++) {
        const p = state.posts[i];
        const baseHit = codeSet ? codeSet.has(p.code) : Parser.matchCustomCollection(p, col.terms);
        const ov = state.overridesMap.get(p.code);
        const removed = Boolean(ov && ov.removeCats.includes(cid));
        const added = Boolean(ov && ov.addCats.includes(cid));
        if ((baseHit || added) && !removed) {
          matched.add(p.code);
        }
      }
      map.set(cid, matched);
    }
    state.customMatchedMap = map;
  }

  // ---------- Memory Profile Header & Top Authors ----------

  function archiveSpan() {
    let min = 0;
    let max = 0;
    for (const p of state.posts) {
      const ts = p.takenAt || 0;
      if (ts <= 0) continue;
      if (!min || ts < min) min = ts;
      if (ts > max) max = ts;
    }
    if (!min) return null;
    const a = new Date(min * 1000);
    const b = new Date(max * 1000);
    const months = (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + 1;
    return {
      from: `${a.getFullYear()}.${pad2(a.getMonth() + 1)}`,
      to: `${b.getFullYear()}.${pad2(b.getMonth() + 1)}`,
      months,
    };
  }

  function recomputeTopAuthors() {
    const freq = new Map();
    for (const p of state.posts) {
      if (!p.username || isSelfPost(p)) continue;
      const key = p.username.toLowerCase();
      const prev = freq.get(key);
      if (prev) prev.count++;
      else freq.set(key, { name: p.username, count: 1 });
    }
    state.topAuthors = Array.from(freq.values())
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
      .slice(0, 10);
  }

  function updateStatsUi() {
    const posts = state.posts;
    const loaded = posts.length > 0;
    if (els.profile) els.profile.classList.toggle("is-loaded", loaded);
    els.dropZone.classList.toggle("is-loaded", loaded);
    if (els.searchPanel) els.searchPanel.classList.toggle("hidden", !loaded);
    els.profileTitle.setAttribute("data-i18n", loaded ? "heroLoaded" : "appTitle");
    els.profileTitle.textContent = t(loaded ? "heroLoaded" : "appTitle");

    if (!loaded) {
      if (els.dataEmptyNote) els.dataEmptyNote.classList.remove("hidden");
      if (els.dataLoadedStats) els.dataLoadedStats.classList.add("hidden");
      if (els.dataSpan) {
        els.dataSpan.textContent = "";
        els.dataSpan.classList.add("hidden");
      }
      els.clearDataBtn.classList.add("hidden");
      state.topAuthors = [];
      closeTimeJumpSheet(false);
      closeFilterDrawer(false);
      hideReturnDeckPill();
      setViewMode("timeline", false);
      return;
    }

    let saved = 0;
    let liked = 0;
    let threads = 0;
    const authors = new Set();
    for (const p of posts) {
      if (p.scopes.includes("saved")) saved++;
      if (p.scopes.includes("liked")) liked++;
      if (p.scopes.includes("threads")) threads++;
      if (p.username && !isSelfPost(p)) authors.add(p.username.toLowerCase());
    }

    const span = archiveSpan();

    if (els.dataEmptyNote) els.dataEmptyNote.classList.add("hidden");
    if (els.dataLoadedStats) els.dataLoadedStats.classList.remove("hidden");
    if (els.dataSpan) {
      if (span) {
        els.dataSpan.textContent = t("spanLine")(span.from, span.to, span.months);
        els.dataSpan.classList.remove("hidden");
      } else {
        els.dataSpan.textContent = "";
        els.dataSpan.classList.add("hidden");
      }
    }
    els.statTotal.textContent = String(posts.length);
    els.statSaved.textContent = String(saved);
    els.statLiked.textContent = String(liked);
    els.statThreads.textContent = String(threads);
    els.statAuthors.textContent = String(authors.size);
    if (els.statPhotos) els.statPhotos.textContent = String(mediaUrlCache.size);
    els.clearDataBtn.classList.remove("hidden");
    recomputeTopAuthors();
    requestAnimationFrame(() => {
      syncScopeIndicator(false);
      syncViewIndicator(false);
    });
  }

  // ---------- Result Meta & Search Save Bar (hidden when idle; minimal match count + '+ 存为分类' while searching) ----------

  let metaCountSlot = null;
  let metaSuffixNode = null;

  function renderResultMeta(total) {
    const hasQuery = Boolean(String(state.query || "").trim());
    if (!state.posts.length || !hasQuery) {
      els.resultMeta.textContent = "";
      els.resultMeta.classList.add("hidden");
      if (els.saveSearchCatBtn) els.saveSearchCatBtn.classList.add("hidden");
      if (els.searchStatusBar) els.searchStatusBar.classList.add("hidden");
      metaCountSlot = null;
      metaSuffixNode = null;
      return;
    }
    if (els.searchStatusBar) els.searchStatusBar.classList.remove("hidden");
    els.resultMeta.classList.remove("hidden");
    if (els.saveSearchCatBtn) els.saveSearchCatBtn.classList.remove("hidden");
    const suffix = t("metaMatches")(total);
    if (!metaCountSlot || !els.resultMeta.contains(metaCountSlot)) {
      els.resultMeta.textContent = "";
      metaCountSlot = el("span", "partial-slot", String(total));
      els.resultMeta.appendChild(metaCountSlot);
      metaSuffixNode = document.createTextNode(suffix);
      els.resultMeta.appendChild(metaSuffixNode);
      return;
    }
    swapPartialSlot(metaCountSlot, String(total));
    metaSuffixNode.nodeValue = suffix;
  }

  // ---------- SPT 20.1 Card Nav Filter Drawer + SPT 19.1 Multi-select Chips + SPT 19.2 Removable Tags ----------

  let filterAnimSeq = 0;

  function getCategoryLabel(catId) {
    if (catId === Parser.UNCATEGORIZED_META.id) {
      return state.lang === "zh" ? Parser.UNCATEGORIZED_META.zh : Parser.UNCATEGORIZED_META.en;
    }
    for (let i = 0; i < Parser.BUILTIN_CATEGORIES.length; i++) {
      const b = Parser.BUILTIN_CATEGORIES[i];
      if (b.id === catId) return state.lang === "zh" ? b.zh : b.en;
    }
    for (let i = 0; i < state.customCollections.length; i++) {
      if (state.customCollections[i].id === catId) return state.customCollections[i].name;
    }
    return catId;
  }

  function computeCategoryCountsForScope() {
    const sc = state.scope || "all";
    const builtinCounts = new Map();
    const customCounts = new Map();
    for (let i = 0; i < state.customCollections.length; i++) {
      customCounts.set(state.customCollections[i].id, 0);
    }

    for (let i = 0; i < state.posts.length; i++) {
      const p = state.posts[i];
      if (sc !== "all" && !p.scopes.includes(sc)) continue;
      const cats = Array.isArray(p._cats) ? p._cats : Parser.classifyPostCategories(p);
      for (let c = 0; c < cats.length; c++) {
        const cid = cats[c];
        builtinCounts.set(cid, (builtinCounts.get(cid) || 0) + 1);
      }
      for (let ci = 0; ci < state.customCollections.length; ci++) {
        const col = state.customCollections[ci];
        const set = state.customMatchedMap.get(col.id);
        if (set && set.has(p.code)) {
          customCounts.set(col.id, (customCounts.get(col.id) || 0) + 1);
        }
      }
    }

    const items = [];
    // User custom collections appear first (always visible once created so user sees them immediately)
    for (let i = 0; i < state.customCollections.length; i++) {
      const col = state.customCollections[i];
      items.push({
        id: col.id,
        label: col.name,
        count: customCounts.get(col.id) || 0,
        isCustom: true,
      });
    }

    // 10 built-in categories with count > 0, sorted descending by count
    const built = [];
    for (let i = 0; i < Parser.BUILTIN_CATEGORIES.length; i++) {
      const b = Parser.BUILTIN_CATEGORIES[i];
      const cnt = builtinCounts.get(b.id) || 0;
      if (cnt > 0 || state.selectedCats.has(b.id)) {
        built.push({
          id: b.id,
          label: state.lang === "zh" ? b.zh : b.en,
          count: cnt,
          isCustom: false,
          order: i,
        });
      }
    }
    built.sort((a, b) => (b.count !== a.count ? b.count - a.count : a.order - b.order));
    items.push(...built);

    // Uncategorized at tail if count > 0 (or selected)
    const unc = builtinCounts.get(Parser.UNCATEGORIZED_META.id) || 0;
    if (unc > 0 || state.selectedCats.has(Parser.UNCATEGORIZED_META.id)) {
      items.push({
        id: Parser.UNCATEGORIZED_META.id,
        label: state.lang === "zh" ? Parser.UNCATEGORIZED_META.zh : Parser.UNCATEGORIZED_META.en,
        count: unc,
        isCustom: false,
      });
    }
    return items;
  }

  function syncFilterToggleUi() {
    if (!els.filterToggleBtn) return;
    const n = state.selectedCats.size;
    els.filterToggleBtn.classList.toggle("has-active", n > 0);
    if (els.filterToggleBadge) {
      if (n > 0) {
        els.filterToggleBadge.textContent = `· ${n}`;
        els.filterToggleBadge.classList.remove("hidden");
      } else {
        els.filterToggleBadge.textContent = "";
        els.filterToggleBadge.classList.add("hidden");
      }
    }
    if (els.clearCatsBtn) {
      els.clearCatsBtn.classList.toggle("hidden", n === 0);
    }
  }

  function buildChipButton(item) {
    const selected = state.selectedCats.has(item.id);
    const btn = el("button", selected ? "cat-chip is-selected" : "cat-chip");
    btn.type = "button";
    btn.setAttribute("data-cat-id", item.id);
    btn.setAttribute("aria-pressed", selected ? "true" : "false");

    const checkWrap = el("span", "cat-chip-check");
    checkWrap.setAttribute("aria-hidden", "true");
    checkWrap.appendChild(svgIcon("i-check"));
    btn.appendChild(checkWrap);

    btn.appendChild(el("span", "cat-chip-label", item.label));
    btn.appendChild(el("span", "cat-chip-count", String(item.count)));

    btn.addEventListener("click", () => toggleCategorySelection(item.id));
    return btn;
  }

  // SPT 19.1: When forceRebuild is false, updates existing chips IN-PLACE so checkmark width smoothly expands & shifts neighbors
  function renderCategoryChips(forceRebuild) {
    const rail = els.categoryChipRail;
    if (!rail) return;

    if (!forceRebuild && rail.children.length > 0) {
      const chips = rail.querySelectorAll(".cat-chip[data-cat-id]");
      for (let i = 0; i < chips.length; i++) {
        const btn = chips[i];
        const cid = btn.getAttribute("data-cat-id");
        const sel = state.selectedCats.has(cid);
        btn.classList.toggle("is-selected", sel);
        btn.setAttribute("aria-pressed", sel ? "true" : "false");
        const wrap = btn.closest(".cat-chip-custom-wrap");
        if (wrap) wrap.classList.toggle("is-selected", sel);
      }
      syncFilterToggleUi();
      return;
    }

    const items = computeCategoryCountsForScope();
    rail.textContent = "";
    if (items.length === 0) {
      rail.appendChild(el("span", "chip-rail-empty", t("noCategoriesHint")));
      syncFilterToggleUi();
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.isCustom) {
        const wrap = el("span", state.selectedCats.has(item.id) ? "cat-chip-custom-wrap is-selected" : "cat-chip-custom-wrap");
        wrap.setAttribute("data-custom-wrap", item.id);
        wrap.appendChild(buildChipButton(item));
        const editBtn = el("button", "cat-chip-edit");
        editBtn.type = "button";
        editBtn.setAttribute("aria-label", t("editCustomCatAria")(item.label));
        editBtn.setAttribute("title", t("editCustomCatAria")(item.label));
        editBtn.appendChild(svgIcon("i-pen"));
        editBtn.addEventListener("click", () => openEditCatForm(item.id));
        wrap.appendChild(editBtn);
        const delBtn = el("button", "cat-chip-del");
        delBtn.type = "button";
        delBtn.setAttribute("aria-label", t("deleteCustomCatAria")(item.label));
        delBtn.setAttribute("title", t("deleteCustomCatAria")(item.label));
        delBtn.appendChild(svgIcon("i-close"));
        delBtn.addEventListener("click", () => deleteCustomCollection(item.id));
        wrap.appendChild(delBtn);
        frag.appendChild(wrap);
      } else {
        frag.appendChild(buildChipButton(item));
      }
    }
    rail.appendChild(frag);
    syncFilterToggleUi();
  }

  function toggleCategorySelection(catId) {
    if (!catId) return;
    if (state.selectedCats.has(catId)) {
      state.selectedCats.delete(catId);
    } else {
      state.selectedCats.add(catId);
    }
    renderCategoryChips(false);
    renderActiveTagsBar();
    runSearch();
  }

  function clearSelectedCategories(restoreFocus) {
    if (state.selectedCats.size === 0) return;
    state.selectedCats.clear();
    renderCategoryChips(false);
    renderActiveTagsBar();
    runSearch();
    if (restoreFocus && els.filterToggleBtn) {
      els.filterToggleBtn.focus({ preventScroll: true });
    }
  }

  // SPT 19.2 Removable Tags strip (collapsed filter state only)
  function renderActiveTagsBar() {
    const bar = els.activeTagsBar;
    if (!bar) return;
    const show = !state.filterOpen && state.selectedCats.size > 0 && state.posts.length > 0;
    bar.textContent = "";
    bar.classList.toggle("hidden", !show);
    if (!show) return;

    const frag = document.createDocumentFragment();
    for (const cid of state.selectedCats) {
      const label = getCategoryLabel(cid);
      const tag = el("span", "active-tag");
      tag.setAttribute("data-cat-id", cid);
      tag.appendChild(el("span", "active-tag-label", label));

      const rmBtn = el("button", "active-tag-remove");
      rmBtn.type = "button";
      rmBtn.setAttribute("data-remove-cat", cid);
      rmBtn.setAttribute("aria-label", t("removeTagAria")(label));
      rmBtn.appendChild(svgIcon("i-close"));
      rmBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        removeActiveTagAnimated(cid, tag);
      });
      tag.appendChild(rmBtn);
      frag.appendChild(tag);
    }
    bar.appendChild(frag);
  }

  function removeActiveTagAnimated(catId, tagEl) {
    if (!tagEl || tagEl.dataset.removing === "1") return;
    tagEl.dataset.removing = "1";

    // Choose focus destination before DOM removal (SPT 19.2: next tag -> prev tag -> filter button)
    const bar = els.activeTagsBar;
    const activeRmButtons = bar
      ? Array.from(bar.querySelectorAll(".active-tag:not([data-removing='1']) .active-tag-remove"))
      : [];
    let nextFocusEl = null;
    const rmBtn = tagEl.querySelector(".active-tag-remove");
    const wasFocused = document.activeElement === rmBtn || tagEl.contains(document.activeElement);
    if (wasFocused) {
      const siblings = bar ? Array.from(bar.querySelectorAll(".active-tag")) : [];
      const idx = siblings.indexOf(tagEl);
      for (let i = idx + 1; i < siblings.length; i++) {
        if (siblings[i].dataset.removing !== "1") {
          nextFocusEl = siblings[i].querySelector(".active-tag-remove");
          break;
        }
      }
      if (!nextFocusEl) {
        for (let i = idx - 1; i >= 0; i--) {
          if (siblings[i].dataset.removing !== "1") {
            nextFocusEl = siblings[i].querySelector(".active-tag-remove");
            break;
          }
        }
      }
      if (!nextFocusEl) {
        nextFocusEl = activeRmButtons[0] || els.filterToggleBtn;
      }
    }

    // Immediately update business state & feed (decoupled from exit animation!)
    state.selectedCats.delete(catId);
    renderCategoryChips(false);
    runSearch();

    if (nextFocusEl && nextFocusEl.isConnected) {
      try {
        nextFocusEl.focus({ preventScroll: true });
      } catch (_) {}
    }

    const finalize = () => {
      if (tagEl.isConnected) tagEl.remove();
      if (bar && bar.querySelectorAll(".active-tag").length === 0) {
        bar.classList.add("hidden");
      }
    };

    if (prefersReducedMotion()) {
      finalize();
      return;
    }

    // Phase 1: shrink + fade out (140ms) -> Phase 2: release layout footprint (150ms)
    tagEl.classList.add("is-removing");
    setTimeout(() => {
      if (!tagEl.isConnected) return;
      tagEl.classList.add("is-collapsing");
      setTimeout(finalize, 155);
    }, 135);
  }

  // SPT 20.1 Card Nav in-place height expansion with race-safe sequence token & inert lock
  function openFilterDrawer() {
    if (!els.filterCardNav || !els.filterDrawerWrap || !els.filterDrawerPanel) return;
    if (state.posts.length === 0) return;
    const seq = ++filterAnimSeq;
    state.filterOpen = true;
    els.filterToggleBtn.setAttribute("aria-expanded", "true");
    els.filterCardNav.classList.add("is-open");
    if (els.activeTagsBar) els.activeTagsBar.classList.add("hidden");

    renderCategoryChips(true);

    const wrap = els.filterDrawerWrap;
    wrap.inert = false;
    wrap.setAttribute("aria-hidden", "false");

    if (prefersReducedMotion()) {
      wrap.style.height = "auto";
      wrap.style.overflow = "visible";
      els.filterCardNav.classList.add("is-content-visible");
      return;
    }

    const curH = wrap.getBoundingClientRect().height;
    wrap.style.overflow = "hidden";
    wrap.style.height = "auto";
    const targetH = els.filterDrawerPanel.scrollHeight;
    wrap.style.height = `${curH}px`;
    void wrap.offsetHeight;
    wrap.style.height = `${targetH}px`;
    els.filterCardNav.classList.add("is-content-visible");

    const onDone = () => {
      if (seq !== filterAnimSeq) return;
      wrap.removeEventListener("transitionend", onEnd);
      wrap.style.height = "auto";
      wrap.style.overflow = "visible";
    };
    const onEnd = (ev) => {
      if (ev.target === wrap && ev.propertyName === "height") onDone();
    };
    wrap.addEventListener("transitionend", onEnd);
    setTimeout(onDone, 310);
  }

  function closeFilterDrawer(restoreFocus) {
    if (!els.filterCardNav || !els.filterDrawerWrap) return;
    const wasOpen = state.filterOpen || els.filterCardNav.classList.contains("is-open");
    const seq = ++filterAnimSeq;
    state.filterOpen = false;
    state.newCatOpen = false;
    state.newCatFromSearch = false;
    state.editingCatId = "";
    state.pendingCuratePostCode = "";
    state.aiTagsOpen = false;
    if (els.newCatForm) els.newCatForm.classList.add("hidden");
    if (els.newCatToggleBtn) els.newCatToggleBtn.setAttribute("aria-expanded", "false");
    if (els.aiTagsPanel) els.aiTagsPanel.classList.add("hidden");
    if (els.aiTagsToggleBtn) els.aiTagsToggleBtn.setAttribute("aria-expanded", "false");
    setAiTagsStatus("");
    hideAiCopyFallback();
    if (els.filterToggleBtn) els.filterToggleBtn.setAttribute("aria-expanded", "false");

    const wrap = els.filterDrawerWrap;
    if (!wasOpen) {
      wrap.style.height = "0px";
      wrap.style.overflow = "hidden";
      wrap.inert = true;
      wrap.setAttribute("aria-hidden", "true");
      els.filterCardNav.classList.remove("is-open", "is-content-visible");
      renderActiveTagsBar();
      return;
    }

    // SPT 20.1: fade cards/chips out first, then collapse outer container
    els.filterCardNav.classList.remove("is-content-visible");

    const finishClose = () => {
      if (seq !== filterAnimSeq) return;
      wrap.style.height = "0px";
      wrap.style.overflow = "hidden";
      wrap.inert = true;
      wrap.setAttribute("aria-hidden", "true");
      els.filterCardNav.classList.remove("is-open");
      renderActiveTagsBar();
      if (restoreFocus && els.filterToggleBtn) {
        try {
          els.filterToggleBtn.focus({ preventScroll: true });
        } catch (_) {}
      }
    };

    if (prefersReducedMotion()) {
      finishClose();
      return;
    }

    const curH = wrap.getBoundingClientRect().height;
    wrap.style.overflow = "hidden";
    wrap.style.height = `${curH}px`;
    void wrap.offsetHeight;

    setTimeout(() => {
      if (seq !== filterAnimSeq) return;
      wrap.style.height = "0px";
      const onEnd = (ev) => {
        if (ev.target === wrap && ev.propertyName === "height") {
          wrap.removeEventListener("transitionend", onEnd);
          finishClose();
        }
      };
      wrap.addEventListener("transitionend", onEnd);
      setTimeout(() => {
        wrap.removeEventListener("transitionend", onEnd);
        finishClose();
      }, 290);
    }, 75);
  }

  function toggleFilterDrawer() {
    if (state.filterOpen) closeFilterDrawer(false);
    else openFilterDrawer();
  }

  function updateNewCatPreview() {
    if (!els.newCatPreview) return;
    if (state.editingCatId) {
      const col = state.customCollections.find((c) => c.id === state.editingCatId);
      if (col && col.kind === "codes") {
        const sc = state.scope || "all";
        const matchedSet = state.customMatchedMap.get(col.id);
        let count = 0;
        if (matchedSet) {
          for (let i = 0; i < state.posts.length; i++) {
            const p = state.posts[i];
            if (sc !== "all" && !p.scopes.includes(sc)) continue;
            if (matchedSet.has(p.code)) count++;
          }
        }
        els.newCatPreview.textContent = t("catPreviewCount")(count);
        return;
      }
    }
    if (!els.newCatTerms) return;
    const terms = Parser.parseCategoryTerms(els.newCatTerms.value);
    if (terms.length === 0) {
      els.newCatPreview.textContent = "";
      return;
    }
    const sc = state.scope || "all";
    const editingId = state.editingCatId || "";
    let count = 0;
    for (let i = 0; i < state.posts.length; i++) {
      const p = state.posts[i];
      if (sc !== "all" && !p.scopes.includes(sc)) continue;
      const baseHit = Parser.matchCustomCollection(p, terms);
      if (editingId) {
        const ov = state.overridesMap.get(p.code);
        const removed = Boolean(ov && ov.removeCats.includes(editingId));
        const added = Boolean(ov && ov.addCats.includes(editingId));
        if ((baseHit || added) && !removed) count++;
      } else if (baseHit) {
        count++;
      }
    }
    els.newCatPreview.textContent = t("catPreviewCount")(count);
  }

  function openNewCatForm(prefillName, prefillTerms, fromSearch, curatePostCode) {
    if (!state.filterOpen) openFilterDrawer();
    if (state.aiTagsOpen) closeAiTagsPanel(false);
    state.newCatOpen = true;
    state.newCatFromSearch = Boolean(fromSearch);
    state.editingCatId = "";
    state.pendingCuratePostCode = typeof curatePostCode === "string" ? curatePostCode : "";
    if (els.newCatHint) els.newCatHint.textContent = t("newCatHint");
    if (els.newCatTerms) els.newCatTerms.classList.remove("hidden");
    if (els.newCatSubmit) els.newCatSubmit.textContent = t("saveCatBtn");
    if (els.newCatForm) els.newCatForm.classList.remove("hidden");
    if (els.newCatToggleBtn) els.newCatToggleBtn.setAttribute("aria-expanded", "true");
    if (typeof prefillName === "string" && els.newCatName) els.newCatName.value = prefillName.slice(0, 24);
    if (typeof prefillTerms === "string" && els.newCatTerms) els.newCatTerms.value = prefillTerms.slice(0, 160);
    updateNewCatPreview();
    if (els.filterDrawerWrap && state.filterOpen) {
      els.filterDrawerWrap.style.height = "auto";
      els.filterDrawerWrap.style.overflow = "visible";
    }
    if (els.newCatName) {
      requestAnimationFrame(() => {
        els.newCatName.focus();
        els.newCatName.select();
      });
    }
  }

  function openEditCatForm(colId) {
    const col = state.customCollections.find((c) => c.id === colId);
    if (!col) return;
    if (!state.filterOpen) openFilterDrawer();
    if (state.aiTagsOpen) closeAiTagsPanel(false);
    state.newCatOpen = true;
    state.newCatFromSearch = false;
    state.editingCatId = col.id;
    state.pendingCuratePostCode = "";
    const isAiCodes = col.kind === "codes";
    if (els.newCatHint) els.newCatHint.textContent = isAiCodes ? t("editCatAiHint") : t("editCatTermsHint");
    if (els.newCatTerms) {
      els.newCatTerms.classList.toggle("hidden", isAiCodes);
      els.newCatTerms.value = isAiCodes ? "" : (Array.isArray(col.terms) ? col.terms.join(" ") : "").slice(0, 160);
    }
    if (els.newCatName) els.newCatName.value = String(col.name || "").slice(0, 24);
    if (els.newCatSubmit) els.newCatSubmit.textContent = t("updateCatBtn");
    if (els.newCatForm) els.newCatForm.classList.remove("hidden");
    if (els.newCatToggleBtn) els.newCatToggleBtn.setAttribute("aria-expanded", "true");
    updateNewCatPreview();
    if (els.filterDrawerWrap && state.filterOpen) {
      els.filterDrawerWrap.style.height = "auto";
      els.filterDrawerWrap.style.overflow = "visible";
    }
    if (els.newCatName) {
      requestAnimationFrame(() => {
        els.newCatName.focus();
        els.newCatName.select();
      });
    }
  }

  function closeNewCatForm(restoreFocus) {
    const wasEditingId = state.editingCatId;
    state.newCatOpen = false;
    state.newCatFromSearch = false;
    state.editingCatId = "";
    state.pendingCuratePostCode = "";
    if (els.newCatForm) els.newCatForm.classList.add("hidden");
    if (els.newCatTerms) els.newCatTerms.classList.remove("hidden");
    if (els.newCatHint) els.newCatHint.textContent = t("newCatHint");
    if (els.newCatSubmit) els.newCatSubmit.textContent = t("saveCatBtn");
    if (els.newCatToggleBtn) els.newCatToggleBtn.setAttribute("aria-expanded", "false");
    if (els.newCatName) els.newCatName.value = "";
    if (els.newCatTerms) els.newCatTerms.value = "";
    if (els.newCatPreview) els.newCatPreview.textContent = "";
    if (restoreFocus && state.filterOpen) {
      if (wasEditingId && els.categoryChipRail) {
        const chip = els.categoryChipRail.querySelector(`.cat-chip[data-cat-id="${CSS.escape(wasEditingId)}"]`);
        if (chip) {
          chip.focus({ preventScroll: true });
          return;
        }
      }
      if (els.newCatToggleBtn) els.newCatToggleBtn.focus({ preventScroll: true });
    }
  }

  function showAiCopyFallback(text) {
    if (!els.aiTagsCopyFallback) return;
    els.aiTagsCopyFallback.value = String(text || "");
    els.aiTagsCopyFallback.classList.remove("hidden");
    try {
      els.aiTagsCopyFallback.focus({ preventScroll: true });
      els.aiTagsCopyFallback.select();
      els.aiTagsCopyFallback.setSelectionRange(0, els.aiTagsCopyFallback.value.length);
    } catch (_) {}
  }

  function hideAiCopyFallback() {
    if (!els.aiTagsCopyFallback) return;
    els.aiTagsCopyFallback.value = "";
    els.aiTagsCopyFallback.classList.add("hidden");
  }

  function setAiTagsStatus(msg) {
    if (!els.aiTagsStatus) return;
    const text = String(msg || "").trim();
    els.aiTagsStatus.textContent = text;
    els.aiTagsStatus.classList.toggle("hidden", !text);
  }

  function countAiDigestTextPosts() {
    let n = 0;
    for (let i = 0; i < state.filtered.length; i++) {
      const p = state.filtered[i];
      if (p && p.code && String(p.text || "").trim().length > 0) n++;
    }
    return n;
  }

  let shareRuntimeFailed = false;

  function canShareMarkdownFile() {
    if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function" || typeof File !== "function") {
      return false;
    }
    try {
      const probe = new File(["#"], "probe.md", { type: "text/markdown" });
      return Boolean(navigator.canShare({ files: [probe] }));
    } catch (_) {
      return false;
    }
  }

  function execCommandCopySync(text, hostEl) {
    try {
      const host = hostEl || document.body;
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.className = "sr-only";
      host.appendChild(ta);
      ta.focus({ preventScroll: true });
      ta.select();
      if (typeof ta.setSelectionRange === "function") {
        ta.setSelectionRange(0, text.length);
      }
      const ok = Boolean(document.execCommand("copy"));
      host.removeChild(ta);
      return ok;
    } catch (_) {
      return false;
    }
  }

  async function clipboardWriteWithTimeout(text) {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== "function") return false;
    try {
      await Promise.race([
        navigator.clipboard.writeText(text),
        new Promise((_, rej) => setTimeout(() => rej(new Error("clipboard timeout")), 450)),
      ]);
      return true;
    } catch (_) {
      return false;
    }
  }

  // In-app WebView prioritizes synchronous execCommand("copy") inside the click gesture frame before async Clipboard API
  async function copyPlainText(text, hostEl) {
    if (isInAppWebView()) {
      if (execCommandCopySync(text, hostEl)) return true;
      return clipboardWriteWithTimeout(text);
    }
    if (await clipboardWriteWithTimeout(text)) return true;
    return execCommandCopySync(text, hostEl);
  }

  // Unified Markdown export: normal browsers download via blob URL; in-app WebViews NEVER fake a silent blob download
  function exportMarkdownFile(md, filename, opts) {
    if (!md) return { mode: "empty", ok: false };
    const options = opts || {};
    const source = options.source || "data";
    const count = typeof options.count === "number" ? options.count : 0;

    const notify = (msg) => {
      if (source === "ai") setAiTagsStatus(msg);
      else setDataExportHint(msg);
      showToast(msg);
    };

    const notifyIabBlocked = () => {
      const msg = t("iabExportBlockedHint");
      notify(msg);
      syncAiTagsExportUi();
    };

    if (!isInAppWebView()) {
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const okMsg =
        source === "ai" ? t("aiTagsDigestDownloaded")(count, filename) : t("downloadedMsg")(count, filename);
      notify(okMsg);
      return { mode: "download", ok: true };
    }

    // In-app WebView (Threads / Instagram / WeChat): try native file share synchronously; never silent blob download
    if (canShareMarkdownFile()) {
      try {
        const file = new File([md], filename, { type: "text/markdown" });
        const p = navigator.share({ files: [file] });
        if (p && typeof p.then === "function") {
          p.then(() => {
            notify(t("mdSharedToast")(filename));
          }).catch((err) => {
            if (err && (err.name === "AbortError" || err.name === "InvalidStateError")) return;
            shareRuntimeFailed = true;
            notifyIabBlocked();
          });
        }
        return { mode: "share", ok: true };
      } catch (err) {
        if (err && (err.name === "AbortError" || err.name === "InvalidStateError")) {
          return { mode: "share-cancel", ok: false };
        }
        shareRuntimeFailed = true;
      }
    }

    notifyIabBlocked();
    return { mode: "blocked-iab", ok: false };
  }

  function syncAiTagsExportUi() {
    const n = countAiDigestTextPosts();
    if (els.aiTagsExportLabel) {
      els.aiTagsExportLabel.textContent = t("aiTagsExportBtn")(n);
    }
    if (els.aiTagsExportBtn) {
      els.aiTagsExportBtn.disabled = n === 0;
    }
    const showSafeCopy = isInAppWebView() && (!canShareMarkdownFile() || shareRuntimeFailed);
    if (els.aiTagsCopyDigestBtn) {
      els.aiTagsCopyDigestBtn.classList.toggle("hidden", !showSafeCopy);
      els.aiTagsCopyDigestBtn.disabled = n === 0;
    }
    if (els.aiTagsCopyDigestLabel) {
      els.aiTagsCopyDigestLabel.textContent = t("aiTagsCopyDigestBtn")(n);
    }
    if (els.aiTagsBatchHint) {
      if (n > 500) {
        els.aiTagsBatchHint.textContent = t("aiTagsBatchHint")(n);
        els.aiTagsBatchHint.classList.remove("hidden");
      } else {
        els.aiTagsBatchHint.textContent = "";
        els.aiTagsBatchHint.classList.add("hidden");
      }
    }
  }

  function downloadAiDigestMd() {
    const n = countAiDigestTextPosts();
    if (n === 0) return;
    const md = Parser.formatAiTagDigestMarkdown(state.filtered, { lang: state.lang });
    if (!md) return;
    exportMarkdownFile(md, "threads-ai-digest.md", { count: n, source: "ai" });
  }

  async function copySafeAiDigest() {
    const res = Parser.buildAiTagDigest(state.filtered, {
      lang: state.lang,
      maxItems: 150,
      maxTotalChars: 32000,
    });
    if (!res.markdown || res.count === 0) return;
    const copied = await copyPlainText(res.markdown, document.body);
    if (copied) {
      hideAiCopyFallback();
      const msg = t("aiTagsSafeDigestCopied")(res.count, res.totalTextPosts, res.markdown.length);
      setAiTagsStatus(msg);
      showToast(msg);
    } else {
      showAiCopyFallback(res.markdown);
      const msg = t("aiTagsManualCopyHint");
      setAiTagsStatus(msg);
      showToast(msg);
    }
  }

  function openAiTagsPanel() {
    if (!state.filterOpen) openFilterDrawer();
    if (state.newCatOpen) closeNewCatForm(false);
    state.aiTagsOpen = true;
    syncAiTagsExportUi();
    if (els.aiTagsPanel) els.aiTagsPanel.classList.remove("hidden");
    if (els.aiTagsToggleBtn) els.aiTagsToggleBtn.setAttribute("aria-expanded", "true");
    setAiTagsStatus("");
    hideAiCopyFallback();
    if (els.filterDrawerWrap && state.filterOpen) {
      els.filterDrawerWrap.style.height = "auto";
      els.filterDrawerWrap.style.overflow = "visible";
    }
    if (els.aiTagsTextarea) {
      requestAnimationFrame(() => {
        els.aiTagsTextarea.focus();
      });
    }
  }

  function closeAiTagsPanel(restoreFocus) {
    state.aiTagsOpen = false;
    if (els.aiTagsPanel) els.aiTagsPanel.classList.add("hidden");
    if (els.aiTagsToggleBtn) els.aiTagsToggleBtn.setAttribute("aria-expanded", "false");
    if (els.aiTagsTextarea) els.aiTagsTextarea.value = "";
    setAiTagsStatus("");
    hideAiCopyFallback();
    if (restoreFocus && els.aiTagsToggleBtn && state.filterOpen) {
      els.aiTagsToggleBtn.focus({ preventScroll: true });
    }
  }

  async function copyAiTagPrompt() {
    const prompt = t("aiTagsPromptText");
    const copied = await copyPlainText(prompt, document.body);
    if (copied) {
      hideAiCopyFallback();
      const msg = t("aiTagsPromptCopied");
      setAiTagsStatus(msg);
      showToast(msg);
    } else {
      showAiCopyFallback(prompt);
      const msg = t("aiTagsPromptCopyFail");
      setAiTagsStatus(msg);
      showToast(msg);
    }
  }

  function formatAiImportMessage(imported, covered) {
    if (covered === 0) return t("aiTagsZeroMatchToast")(imported);
    if (imported >= 2) return t("aiTagsImportedMultiToast")(imported, covered);
    return t("aiTagsImportedToast")(imported, covered);
  }

  async function applyAiTagCollections(incomingCols, options) {
    if (!Array.isArray(incomingCols) || incomingCols.length === 0) return { imported: 0, covered: 0 };
    const opts = options || {};
    const now = Date.now();
    const touchedIds = [];

    for (let i = 0; i < incomingCols.length; i++) {
      const inc = incomingCols[i];
      const normKey = String(inc.name || "").trim().toLowerCase();
      if (!normKey || !Array.isArray(inc.codes) || inc.codes.length === 0) continue;

      const existingIdx = state.customCollections.findIndex(
        (c) => c.kind === "codes" && String(c.name || "").trim().toLowerCase() === normKey
      );
      let col;
      if (existingIdx !== -1) {
        col = {
          ...state.customCollections[existingIdx],
          name: inc.name,
          kind: "codes",
          codes: [...inc.codes],
          updatedAt: now,
        };
        state.customCollections.splice(existingIdx, 1);
        state.customCollections.unshift(col);
      } else {
        col = {
          id: `aitag:${now.toString(36)}-${i.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
          name: inc.name,
          kind: "codes",
          codes: [...inc.codes],
          createdAt: now,
        };
        state.customCollections.unshift(col);
      }
      touchedIds.push(col.id);
      await saveCollectionToDb(col);
    }

    rebuildCustomCollectionCache();
    const coveredSet = new Set();
    for (let i = 0; i < touchedIds.length; i++) {
      const matched = state.customMatchedMap.get(touchedIds[i]);
      if (matched) {
        for (const code of matched) coveredSet.add(code);
      }
    }
    const covered = coveredSet.size;

    // Real-device UX fix (#130):
    // 1) Importing >=2 categories does NOT pre-select all (let user pick any chip to inspect).
    // 2) Importing with 0 archive hits NEVER pre-selects (never blanks out the main feed).
    if (touchedIds.length === 1 && covered > 0) {
      state.selectedCats.add(touchedIds[0]);
    }

    if (opts.openDrawer !== false && state.posts.length > 0 && !state.filterOpen) {
      openFilterDrawer();
    }
    if (state.aiTagsOpen && covered > 0) {
      closeAiTagsPanel(false);
    }
    renderCategoryChips(true);
    if (els.categoryChipRail) els.categoryChipRail.scrollLeft = 0;
    renderActiveTagsBar();
    runSearch();

    if (covered === 0 && state.aiTagsOpen) {
      setAiTagsStatus(t("aiTagsZeroMatchToast")(touchedIds.length));
    }

    return { imported: touchedIds.length, covered };
  }

  async function submitAiTagsForm(ev) {
    if (ev) ev.preventDefault();
    const raw = String(els.aiTagsTextarea ? els.aiTagsTextarea.value : "").trim();
    if (!raw) {
      const msg = t("aiTagsEmptyInput");
      setAiTagsStatus(msg);
      showToast(msg);
      if (els.aiTagsTextarea) els.aiTagsTextarea.focus();
      return;
    }
    const parsed = Parser.parseAiTagPack(raw);
    if (!parsed.ok) {
      const msg = t("aiTagsInvalid");
      setAiTagsStatus(msg);
      showToast(msg);
      if (els.aiTagsTextarea) els.aiTagsTextarea.focus();
      return;
    }
    const { imported, covered } = await applyAiTagCollections(parsed.collections, { openDrawer: true });
    showToast(formatAiImportMessage(imported, covered));
  }

  async function handleAiTagsJsonFile(fileList) {
    const file = fileList && fileList[0];
    if (!file) return;
    try {
      const txt = await file.text();
      const parsed = Parser.parseAiTagPack(txt);
      if (!parsed.ok) {
        const msg = t("aiTagsInvalid");
        setAiTagsStatus(msg);
        showToast(msg);
        return;
      }
      const { imported, covered } = await applyAiTagCollections(parsed.collections, { openDrawer: true });
      showToast(formatAiImportMessage(imported, covered));
    } catch (_) {
      const msg = t("aiTagsInvalid");
      setAiTagsStatus(msg);
      showToast(msg);
    } finally {
      if (els.aiTagsFileInput) els.aiTagsFileInput.value = "";
    }
  }

  async function submitNewCatForm(ev) {
    if (ev) ev.preventDefault();
    const name = String(els.newCatName ? els.newCatName.value : "").trim().slice(0, 24);
    const editingId = state.editingCatId;

    if (editingId) {
      const existing = state.customCollections.find((c) => c.id === editingId);
      if (!existing) {
        closeNewCatForm(false);
        return;
      }
      if (existing.kind === "codes") {
        if (!name) {
          showToast(t("catNameOnlyRequired"));
          if (els.newCatName) els.newCatName.focus();
          return;
        }
        existing.name = name;
        existing.updatedAt = Date.now();
      } else {
        const terms = Parser.parseCategoryTerms(els.newCatTerms ? els.newCatTerms.value : "");
        if (!name || terms.length === 0) {
          showToast(t("catNameRequired"));
          if (els.newCatName && !name) els.newCatName.focus();
          else if (els.newCatTerms) els.newCatTerms.focus();
          return;
        }
        existing.name = name;
        existing.terms = terms;
        existing.updatedAt = Date.now();
      }
      await saveCollectionToDb(existing);
      rebuildCustomCollectionCache();
      closeNewCatForm(true);
      renderCategoryChips(true);
      renderActiveTagsBar();
      runSearch();
      const matchedCount = state.customMatchedMap.get(existing.id)?.size || 0;
      showToast(t("catUpdatedToast")(existing.name, matchedCount));
      return;
    }

    const terms = Parser.parseCategoryTerms(els.newCatTerms ? els.newCatTerms.value : "");
    if (!name || terms.length === 0) {
      showToast(t("catNameRequired"));
      if (els.newCatName && !name) els.newCatName.focus();
      else if (els.newCatTerms) els.newCatTerms.focus();
      return;
    }

    const col = {
      id: `custom:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      kind: "terms",
      terms,
      createdAt: Date.now(),
    };
    state.customCollections.unshift(col);
    await saveCollectionToDb(col);

    // If launched from the Post Curate Sheet ("新建分类并归入此帖"), guarantee that post belongs to the new category
    const pendingCode = state.pendingCuratePostCode;
    if (pendingCode) {
      const targetPost = state.posts.find((p) => p.code === pendingCode);
      if (targetPost && !Parser.matchCustomCollection(targetPost, col.terms)) {
        const nextOv = Parser.togglePostCategoryOverride(
          targetPost.code,
          col.id,
          false,
          state.overridesMap.get(targetPost.code),
          true
        );
        if (nextOv) {
          state.overridesMap.set(targetPost.code, nextOv);
          await saveOverrideToDb(nextOv);
        }
      }
    }

    rebuildCustomCollectionCache();

    // #119-1: when saving from search bar (+ 存为分类), always clear stale query even if user broadened keywords
    const currentQ = String(state.query || "").trim();
    if (state.newCatFromSearch || (currentQ && Parser.parseCategoryTerms(currentQ).join(" ") === terms.join(" "))) {
      state.query = "";
      els.searchInput.value = "";
      els.clearQueryBtn.classList.add("hidden");
    }
    state.selectedCats.add(col.id);
    closeNewCatForm(false);
    renderCategoryChips(true);
    renderActiveTagsBar();
    runSearch();
    const matchedCount = state.customMatchedMap.get(col.id)?.size || 0;
    showToast(t("catSavedToast")(col.name, matchedCount));
  }

  // ---------- Single-Post Lightweight Curate Bottom Sheet (v11-4) ----------

  let lastCurateTrigger = null;

  function isValidActiveCategoryId(catId) {
    if (!catId || catId === "uncategorized") return false;
    for (let i = 0; i < Parser.BUILTIN_CATEGORIES.length; i++) {
      if (Parser.BUILTIN_CATEGORIES[i].id === catId) return true;
    }
    for (let i = 0; i < state.customCollections.length; i++) {
      if (state.customCollections[i].id === catId) return true;
    }
    return false;
  }

  function hasActiveOverrideForPost(code) {
    const ov = state.overridesMap.get(code);
    if (!ov) return false;
    for (let i = 0; i < ov.addCats.length; i++) {
      if (isValidActiveCategoryId(ov.addCats[i])) return true;
    }
    for (let i = 0; i < ov.removeCats.length; i++) {
      if (isValidActiveCategoryId(ov.removeCats[i])) return true;
    }
    return false;
  }

  function buildPostCurateBtn(p) {
    const curated = hasActiveOverrideForPost(p.code);
    const btn = el("button", curated ? "post-curate-btn is-curated" : "post-curate-btn");
    btn.type = "button";
    btn.setAttribute("data-curate-code", p.code);
    btn.setAttribute("aria-label", t("curateBtnAria"));
    btn.setAttribute("title", t("curateBtnAria"));
    btn.appendChild(svgIcon("i-tag"));
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openPostCurateDialog(p.code, btn);
    });
    return btn;
  }

  function syncCurateBtnStatesForCode(code) {
    const curated = hasActiveOverrideForPost(code);
    const btns = document.querySelectorAll(`.post-curate-btn[data-curate-code="${CSS.escape(code)}"]`);
    for (let i = 0; i < btns.length; i++) {
      btns[i].classList.toggle("is-curated", curated);
    }
  }

  function openPostCurateDialog(postCode, triggerEl) {
    if (!els.postCurateDialog) return;
    const post = state.posts.find((p) => p.code === postCode);
    if (!post) return;
    lastCurateTrigger = triggerEl || document.activeElement;
    state.curatePostCode = post.code;
    renderPostCurateDialog();
    setChromeState("expanded");
    if (typeof els.postCurateDialog.showModal === "function") {
      if (!els.postCurateDialog.open) els.postCurateDialog.showModal();
    } else {
      els.postCurateDialog.setAttribute("open", "");
    }
    if (document.activeElement === els.curateCloseBtn) {
      els.postCurateDialog.setAttribute("tabindex", "-1");
      els.postCurateDialog.focus({ preventScroll: true });
    }
  }

  function closePostCurateDialog(restoreFocus) {
    if (!els.postCurateDialog) return;
    const prevCode = state.curatePostCode;
    state.curatePostCode = "";
    if (typeof els.postCurateDialog.close === "function" && els.postCurateDialog.open) {
      els.postCurateDialog.close();
    } else {
      els.postCurateDialog.removeAttribute("open");
    }
    if (restoreFocus !== false) {
      let target = lastCurateTrigger && lastCurateTrigger.isConnected ? lastCurateTrigger : null;
      if (!target && prevCode) {
        target = document.querySelector(`.post-curate-btn[data-curate-code="${CSS.escape(prevCode)}"]`);
      }
      if (!target) target = els.filterToggleBtn;
      if (target && typeof target.focus === "function") {
        try {
          target.focus({ preventScroll: true });
        } catch (_) {}
      }
    }
  }

  async function togglePostCurateCategory(post, catId, isBaseHit) {
    const nextOv = Parser.togglePostCategoryOverride(
      post.code,
      catId,
      isBaseHit,
      state.overridesMap.get(post.code)
    );
    if (nextOv) {
      state.overridesMap.set(post.code, nextOv);
      await saveOverrideToDb(nextOv);
    } else {
      state.overridesMap.delete(post.code);
      await deleteOverrideFromDb(post.code);
    }
    applyOverridesToPost(post);
    rebuildCustomCollectionCache();
    renderCategoryChips(true);
    renderActiveTagsBar();
    runSearch();
    syncCurateBtnStatesForCode(post.code);
    renderPostCurateDialog();
  }

  function renderPostCurateDialog() {
    if (!els.curateCatList || !els.curatePostPreview) return;
    const post = state.posts.find((p) => p.code === state.curatePostCode);
    if (!post) return;

    const isSelf = post.username === "self" && Array.isArray(post.scopes) && post.scopes.includes("threads");
    const author = isSelf ? t("selfName") : post.username ? `@${post.username}` : t("savedExcerpt");
    const cleanText = String(post.text || "")
      .replace(/\s+/g, " ")
      .trim();
    const previewChars = Array.from(cleanText);
    const snippet =
      previewChars.length > 48 ? `${previewChars.slice(0, 47).join("").trimEnd()}…` : cleanText || t("noTextMetaOnly");
    els.curatePostPreview.textContent = `${author} · ${snippet}`;

    const ov = state.overridesMap.get(post.code) || null;
    const frag = document.createDocumentFragment();

    const buildRow = (catId, label, isBaseHit, isEffective, baseKind) => {
      const btn = el("button", "curate-row");
      btn.type = "button";
      btn.setAttribute("role", "checkbox");
      btn.setAttribute("aria-checked", isEffective ? "true" : "false");
      btn.setAttribute("data-curate-cat", catId);

      const left = el("span", "curate-row-left");
      const box = el("span", "curate-check");
      box.setAttribute("aria-hidden", "true");
      box.appendChild(svgIcon("i-check"));
      left.appendChild(box);
      left.appendChild(el("span", "curate-row-name", label));
      btn.appendChild(left);

      let badgeText = "";
      let badgeCls = "curate-badge";
      if (isEffective) {
        if (ov && ov.addCats.includes(catId) && !isBaseHit) {
          badgeText = t("curateBadgeManual");
          badgeCls = "curate-badge is-manual";
        } else if (baseKind === "auto") {
          badgeText = t("curateBadgeAuto");
        } else if (baseKind === "ai") {
          badgeText = t("curateBadgeAi");
        } else {
          badgeText = t("curateBadgeCustom");
        }
      } else if (isBaseHit && ov && ov.removeCats.includes(catId)) {
        badgeText = t("curateBadgeExcluded");
        badgeCls = "curate-badge is-excluded";
      }
      if (badgeText) {
        btn.appendChild(el("span", badgeCls, badgeText));
      }

      btn.addEventListener("click", () => togglePostCurateCategory(post, catId, isBaseHit));
      return btn;
    };

    if (state.customCollections.length > 0) {
      frag.appendChild(el("div", "curate-group-label", t("curateCustomGroup")));
      for (let i = 0; i < state.customCollections.length; i++) {
        const col = state.customCollections[i];
        const baseHit =
          col.kind === "codes"
            ? Array.isArray(col.codes) && col.codes.includes(post.code)
            : Parser.matchCustomCollection(post, col.terms);
        const effHit = Boolean(state.customMatchedMap.get(col.id)?.has(post.code));
        frag.appendChild(buildRow(col.id, col.name, baseHit, effHit, col.kind === "codes" ? "ai" : "custom"));
      }
    }

    frag.appendChild(el("div", "curate-group-label", t("curateBuiltinGroup")));
    const baseCats = Array.isArray(post._baseCats) ? post._baseCats : Parser.classifyPostCategories(post);
    const effCats = Array.isArray(post._cats) ? post._cats : baseCats;
    for (let i = 0; i < Parser.BUILTIN_CATEGORIES.length; i++) {
      const cat = Parser.BUILTIN_CATEGORIES[i];
      const baseHit = baseCats.includes(cat.id);
      const effHit = effCats.includes(cat.id);
      const label = state.lang === "zh" ? cat.zh : cat.en;
      frag.appendChild(buildRow(cat.id, label, baseHit, effHit, "auto"));
    }

    els.curateCatList.textContent = "";
    els.curateCatList.appendChild(frag);
  }

  async function deleteCustomCollection(colId) {
    const idx = state.customCollections.findIndex((c) => c.id === colId);
    if (idx === -1) return;
    // #119-2: preserve keyboard focus inside chip rail before re-rendering removes the clicked delete button
    const rail = els.categoryChipRail;
    const focusInRail = Boolean(rail && document.activeElement && rail.contains(document.activeElement));
    const prevChips = rail ? Array.from(rail.querySelectorAll(".cat-chip")) : [];
    const removedChipIdx = prevChips.findIndex((b) => b.getAttribute("data-cat-id") === colId);

    const removed = state.customCollections[idx];
    state.customCollections.splice(idx, 1);
    state.selectedCats.delete(colId);
    // #151-1: if #new-cat-form was editing this deleted category, close the form cleanly
    if (state.newCatOpen && state.editingCatId === colId) {
      closeNewCatForm(false);
    }
    // #151-2: prune stale references to deleted colId from overridesMap & IDB so curated dots clear accurately
    const affectedCodes = [];
    for (const [code, ov] of Array.from(state.overridesMap.entries())) {
      if (!ov.addCats.includes(colId) && !ov.removeCats.includes(colId)) continue;
      affectedCodes.push(code);
      const nextOv = Parser.normalizePostOverride({
        code,
        addCats: ov.addCats.filter((c) => c !== colId),
        removeCats: ov.removeCats.filter((c) => c !== colId),
        updatedAt: Date.now(),
      });
      if (nextOv) {
        state.overridesMap.set(code, nextOv);
        await saveOverrideToDb(nextOv);
      } else {
        state.overridesMap.delete(code);
        await deleteOverrideFromDb(code);
      }
    }
    rebuildCustomCollectionCache();
    await deleteCollectionFromDb(colId);
    renderCategoryChips(true);
    renderActiveTagsBar();
    runSearch();
    for (let i = 0; i < affectedCodes.length; i++) {
      syncCurateBtnStatesForCode(affectedCodes[i]);
    }
    if (els.postCurateDialog && els.postCurateDialog.open) {
      renderPostCurateDialog();
    }
    if (focusInRail || document.activeElement === document.body) {
      const nextChips = rail ? Array.from(rail.querySelectorAll(".cat-chip")) : [];
      const target =
        (removedChipIdx >= 0 && (nextChips[removedChipIdx] || nextChips[removedChipIdx - 1])) ||
        nextChips[0] ||
        els.filterToggleBtn;
      if (target && typeof target.focus === "function") {
        try {
          target.focus({ preventScroll: true });
        } catch (_) {}
      }
    }
    showToast(t("catDeletedToast")(removed.name));
  }

  // ---------- P1: Organic Growing Vine SVG Engine (Viewport Single-rAF, 0 CSS transition) ----------

  const activeVinePosts = new Set();
  let vineObserver = null;
  let revealObserver = null;
  let vineRafPending = false;
  let cursorTiltTimer = 0;
  let lastCursorTilt = 0;
  let lastScrollY = window.scrollY || 0;
  let accScrollDelta = 0;
  let scrollDirection = 0; // +1 down, -1 up

  function createVineSvg(variantIdx, isTail) {
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("class", "vine-seg");
    svg.setAttribute("viewBox", "0 0 34 100");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("aria-hidden", "true");

    const d = isTail ? VINE_TAIL_D : VINE_VARIANTS[variantIdx % VINE_VARIANTS.length].d;

    const base = document.createElementNS(SVG_NS, "path");
    base.setAttribute("class", "vine-base");
    base.setAttribute("d", d);
    base.setAttribute("pathLength", "100");
    svg.appendChild(base);

    const ink = document.createElementNS(SVG_NS, "path");
    ink.setAttribute("class", "vine-ink");
    ink.setAttribute("d", d);
    ink.setAttribute("pathLength", "100");
    ink.style.clipPath = prefersReducedMotion() ? "inset(0 0 0% 0)" : "inset(0 0 100% 0)";
    svg.appendChild(ink);

    return svg;
  }

  function evalVineX(variantIdx, u) {
    const v = VINE_VARIANTS[variantIdx % VINE_VARIANTS.length];
    const omt = 1 - u;
    return (
      omt * omt * omt * 17 +
      3 * omt * omt * u * v.cp1x +
      3 * omt * u * u * v.cp2x +
      u * u * u * 17
    );
  }

  function initVineObservers() {
    if (typeof window.IntersectionObserver !== "function") return;
    vineObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) activeVinePosts.add(entry.target);
          else activeVinePosts.delete(entry.target);
        }
        scheduleScrollFrame();
      },
      { root: null, rootMargin: "120px 0px", threshold: 0 }
    );

    revealObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-revealed");
            entry.target.classList.remove("will-reveal");
            revealObserver.unobserve(entry.target);
          }
        }
      },
      { root: null, rootMargin: "40px 0px", threshold: 0.01 }
    );
  }

  function isChromeLocked() {
    if (document.activeElement === els.searchInput) return true;
    if (state.isComposing) return true;
    if (state.timeJumpOpen) return true;
    if (state.newCatOpen) return true;
    if (state.aiTagsOpen) return true;
    if (state.viewMode === "deck") return true;
    if (els.onboardingDialog && els.onboardingDialog.open) return true;
    if (els.dataDialog && els.dataDialog.open) return true;
    if (els.postCurateDialog && els.postCurateDialog.open) return true;
    if (els.lightboxDialog && els.lightboxDialog.open) return true;
    return false;
  }

  function setChromeState(next) {
    if (state.chromeState === next) return;
    state.chromeState = next;
    document.body.classList.toggle("chrome-compact", next === "reading-compact");
  }

  function syncBackToTopButton(sy) {
    if (!els.fabTopBtn) return;
    const show = sy > 480 && state.viewMode === "timeline" && state.posts.length > 0;
    els.fabTopBtn.classList.toggle("is-visible", show);
    els.fabTopBtn.setAttribute("aria-hidden", show ? "false" : "true");
    els.fabTopBtn.tabIndex = show ? 0 : -1;
  }

  function showReturnDeckPill(deckIdx) {
    state.returnDeckIndex = deckIdx;
    state.returnDeckShownAt = performance.now();
    if (els.returnDeckPill) els.returnDeckPill.classList.remove("hidden");
  }

  function hideReturnDeckPill() {
    state.returnDeckIndex = null;
    if (els.returnDeckPill) els.returnDeckPill.classList.add("hidden");
  }

  function scrollToTopSmooth() {
    hideReturnDeckPill();
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    setChromeState("expanded");
  }

  function updateVineAndChromeFrame() {
    vineRafPending = false;

    const sy = window.scrollY || 0;
    const vh = window.innerHeight || 800;
    const prevY = lastScrollY;
    const dy = sy - prevY;
    lastScrollY = sy;

    syncBackToTopButton(sy);
    if (
      state.returnDeckIndex !== null &&
      sy <= 24 &&
      prevY > 80 &&
      performance.now() - state.returnDeckShownAt > 900
    ) {
      hideReturnDeckPill();
    }

    // 1. Direction-aware single sticky search nav (+16px down hides, -18px up reveals same real nav)
    if (isChromeLocked() || sy <= 72 || state.posts.length === 0) {
      accScrollDelta = 0;
      setChromeState("expanded");
    } else if (dy !== 0) {
      const dir = dy > 0 ? 1 : -1;
      if (dir !== scrollDirection) {
        scrollDirection = dir;
        accScrollDelta = dy;
      } else {
        accScrollDelta += dy;
      }
      if (accScrollDelta >= 16 && sy > 110) {
        setChromeState("reading-compact");
      } else if (accScrollDelta <= -18) {
        setChromeState("expanded");
      }
    }

    // 2. Vine 1:1 scroll progress (strict Read phase -> Write phase separation)
    if (state.viewMode !== "timeline" || state.filtered.length === 0) {
      els.vineCursor.classList.remove("is-visible");
      return;
    }

    const readingLine = Math.round(vh * 0.34);
    const listRect = els.resultsList.getBoundingClientRect();
    const reads = [];
    let focusPost = null;
    let focusDist = Infinity;
    let activeMonth = "";

    for (const post of activeVinePosts) {
      if (!post.isConnected) {
        activeVinePosts.delete(post);
        continue;
      }
      const rect = post.getBoundingClientRect();
      const h = Math.max(rect.height, 1);
      const p = clamp((readingLine - rect.top) / h, 0, 1);
      reads.push({ post, rect, p });

      const dist = rect.top <= readingLine && rect.bottom >= readingLine
        ? 0
        : Math.min(Math.abs(rect.top - readingLine), Math.abs(rect.bottom - readingLine));
      if (dist < focusDist) {
        focusDist = dist;
        focusPost = { post, rect, p };
        activeMonth = post.getAttribute("data-month") || "";
      }
    }

    // Write phase (zero DOM geometry reads below this line)
    const reduced = prefersReducedMotion();
    for (let i = 0; i < reads.length; i++) {
      const item = reads[i];
      if (!reduced) {
        const ink = item.post._vineInk;
        if (ink) {
          const cutPct = ((1 - item.p) * 100).toFixed(2);
          ink.style.clipPath = `inset(0 0 ${cutPct}% 0)`;
          ink.dataset.progress = item.p.toFixed(2);
        }
      }
      const node = item.post._vineNode;
      if (node) {
        const isGrown = node.dataset.grown === "1";
        if (!isGrown && item.p >= 0.22) node.dataset.grown = "1";
        else if (isGrown && item.p < 0.16) node.dataset.grown = "0";
      }
    }

    if (activeMonth && activeMonth !== state.activeMonthKey) {
      state.activeMonthKey = activeMonth;
    }

    // Update At-Mouse tip cursor strictly inside active post vine segment (never over .month-divider or 26px node)
    const inPostVine = focusPost && focusPost.rect.top <= readingLine - 6 && focusPost.rect.bottom >= readingLine + 6;
    const nearNode = focusPost && Math.abs(focusPost.rect.top + 27 - readingLine) < 24;
    const showCursor = !reduced && inPostVine && !nearNode;
    if (showCursor) {
      const vIdx = Number(focusPost.post.getAttribute("data-vine-v")) || 0;
      const curveX = evalVineX(vIdx, focusPost.p);
      const cursorX = listRect.left + curveX - 11;
      const cursorY = clamp(readingLine - 11, listRect.top + 8, listRect.bottom - 24);
      if (Math.abs(dy) >= 2) {
        lastCursorTilt = dy > 0 ? 5 : -5;
        if (cursorTiltTimer) clearTimeout(cursorTiltTimer);
        cursorTiltTimer = setTimeout(() => {
          lastCursorTilt = 0;
          scheduleScrollFrame();
        }, 180);
      }
      els.vineCursor.classList.remove("hidden");
      els.vineCursor.classList.add("is-visible");
      els.vineCursor.style.transform = `translate3d(${cursorX.toFixed(1)}px, ${cursorY.toFixed(1)}px, 0) rotate(${lastCursorTilt}deg)`;
    } else {
      els.vineCursor.classList.remove("is-visible");
    }
  }

  function scheduleScrollFrame() {
    if (vineRafPending) return;
    vineRafPending = true;
    requestAnimationFrame(updateVineAndChromeFrame);
  }

  // ---------- Timeline Feed Builder ----------

  function buildMonthGroup(key, isYearBoundary) {
    const section = el("section", "month-group");
    section.setAttribute("data-month", key);

    const h2 = el("h2", "month-divider");
    const btn = el("button", "month-divider-btn");
    btn.type = "button";
    btn.setAttribute("data-jump-month", key);
    btn.addEventListener("click", () => openTimeJumpSheet(key, btn));

    const count = state.monthCounts.get(key) || 0;
    if (isYearBoundary && key !== "undated") {
      btn.appendChild(svgIcon("i-vine-leaf", "month-year-ornament ic-thin"));
    }

    if (key === "undated") {
      btn.appendChild(el("span", "month-label", t("undated")));
      btn.appendChild(el("span", "month-count", t("monthCount")(count)));
    } else {
      const [ys, ms] = key.split("-");
      const y = Number(ys);
      const m = Number(ms);
      btn.appendChild(el("span", "month-label", t("monthLabel")(y, m)));
      btn.appendChild(el("span", "month-count", t("monthCount")(count)));
      const now = new Date();
      const diff = (now.getFullYear() - y) * 12 + (now.getMonth() + 1 - m);
      let ago = "";
      if (diff === 0) ago = t("agoThisMonth");
      else if (diff >= 12) ago = t("agoYears")(Math.floor(diff / 12));
      else if (diff > 0) ago = t("agoMonths")(diff);
      if (ago) btn.appendChild(el("span", "month-ago", ago));
    }

    btn.appendChild(svgIcon("i-chevron", "month-jump-chev"));
    h2.appendChild(btn);
    section.appendChild(h2);

    const list = el("div", "month-posts");
    section.appendChild(list);
    return { section, list };
  }

  function isLongPostText(text) {
    if (!text) return false;
    if (text.length > 260) return true;
    let lines = 1;
    for (let i = 0; i < text.length; i++) {
      if (text.charCodeAt(i) === 10 && ++lines > 7) return true;
    }
    return false;
  }

  // SPT 09.5 Animated Text Disclosure with measured scrollHeight
  function wireLongPostDisclosure(wrap, toggleBtn) {
    let expanded = false;
    toggleBtn.addEventListener("click", () => {
      expanded = !expanded;
      toggleBtn.setAttribute("aria-expanded", expanded ? "true" : "false");
      toggleBtn.firstChild.textContent = expanded ? t("showLess") : t("showMore");

      if (prefersReducedMotion()) {
        wrap.classList.toggle("is-clamped", !expanded);
        wrap.style.maxHeight = "";
        return;
      }

      if (expanded) {
        const startH = wrap.getBoundingClientRect().height;
        wrap.classList.remove("is-clamped");
        const targetH = wrap.scrollHeight;
        wrap.style.maxHeight = `${startH}px`;
        requestAnimationFrame(() => {
          wrap.style.maxHeight = `${targetH}px`;
        });
        const onEnd = () => {
          if (expanded) wrap.style.maxHeight = "";
          wrap.removeEventListener("transitionend", onEnd);
        };
        wrap.addEventListener("transitionend", onEnd);
      } else {
        const curH = wrap.scrollHeight;
        wrap.style.maxHeight = `${curH}px`;
        requestAnimationFrame(() => {
          wrap.classList.add("is-clamped");
          wrap.style.maxHeight = "";
        });
      }
    });
  }

  function buildPostStatusBar(p) {
    const scopes = Array.isArray(p.scopes) ? p.scopes : [];
    const isLiked = scopes.includes("liked");
    const isSaved = scopes.includes("saved");
    const isThreads = scopes.includes("threads");
    const labels = t("scopeLabel");

    const row = el("div", "post-status-icons");

    const likeEl = el("span", isLiked ? "status-ic is-liked" : "status-ic is-off");
    likeEl.setAttribute("aria-label", isLiked ? labels.liked : t("notLiked"));
    if (isLiked) likeEl.title = labels.liked;
    likeEl.appendChild(svgIcon("i-heart"));
    row.appendChild(likeEl);

    const saveEl = el("span", isSaved ? "status-ic is-saved" : "status-ic is-off");
    saveEl.setAttribute("aria-label", isSaved ? labels.saved : t("notSaved"));
    if (isSaved) saveEl.title = labels.saved;
    saveEl.appendChild(svgIcon("i-bookmark"));
    row.appendChild(saveEl);

    if (isThreads) {
      row.appendChild(el("span", "authored-tag", labels.threads));
    }

    return row;
  }

  function buildPostCard(p, terms, indexInFiltered, monthKey, isLastInMonth, isSameAuthorBurst) {
    const card = el("article", isSameAuthorBurst ? "post is-same-author-burst" : "post");
    card.setAttribute("data-code", p.code);
    card.setAttribute("data-index", String(indexInFiltered));
    card.setAttribute("data-month", monthKey);
    const variantIdx = indexInFiltered % VINE_VARIANTS.length;
    card.setAttribute("data-vine-v", String(variantIdx));

    // Left 34px organic vine rail + 26px stationery node
    const rail = el("div", "post-vine-rail");
    const vineSvg = createVineSvg(variantIdx, isLastInMonth);
    const node = buildIdentityNode(p);
    if (prefersReducedMotion()) node.dataset.grown = "1";
    rail.appendChild(vineSvg);
    rail.appendChild(node);
    card.appendChild(rail);
    card._vineInk = vineSvg.querySelector(".vine-ink");
    card._vineNode = node;

    const main = el("div", "post-main");
    const head = el("div", "post-head");
    const id = identityOf(p);
    const authorClass = id.kind === "self" ? "post-author is-self" : id.kind === "excerpt" ? "post-author is-excerpt" : "post-author";
    const authorEl = el("span", authorClass);
    if (id.kind === "author") {
      appendHighlighted(authorEl, id.label, terms);
    } else {
      authorEl.textContent = id.label;
    }
    head.appendChild(authorEl);

    const d = postDate(p);
    if (d || p.timestamp) {
      const timeEl = el("time", "post-time", d ? t("postTime")(d) : p.timestamp);
      if (d) timeEl.dateTime = d.toISOString();
      if (p.timestamp) timeEl.title = p.timestamp;
      head.appendChild(timeEl);
    }
    main.appendChild(head);

    const mediaGrid = buildPostMediaGrid(p);
    if (p.text && isLongPostText(p.text)) {
      const wrap = el("div", "post-body-wrap is-clamped");
      const body = el("p", "post-body");
      appendHighlighted(body, p.text, terms);
      wrap.appendChild(body);
      main.appendChild(wrap);

      const expandBtn = el("button", "post-expand-btn");
      expandBtn.type = "button";
      expandBtn.setAttribute("aria-expanded", "false");
      expandBtn.appendChild(el("span", "", t("showMore")));
      expandBtn.appendChild(svgIcon("i-chevron"));
      wireLongPostDisclosure(wrap, expandBtn);
      main.appendChild(expandBtn);
    } else if (p.text || !mediaGrid) {
      const body = el("p", p.text ? "post-body" : "post-body muted");
      if (p.text) appendHighlighted(body, p.text, terms);
      else body.textContent = t("noTextMetaOnly");
      main.appendChild(body);
    }
    if (mediaGrid) {
      main.appendChild(mediaGrid);
    }

    const foot = el("div", "post-foot");
    foot.appendChild(buildPostStatusBar(p));

    const actions = el("div", "post-foot-actions");
    actions.appendChild(buildPostCurateBtn(p));
    if (p.url) {
      const link = el("a", "post-link");
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.appendChild(el("span", "", t("openOriginal")));
      link.appendChild(svgIcon("i-external"));
      actions.appendChild(link);
    }
    foot.appendChild(actions);
    main.appendChild(foot);
    card.appendChild(main);

    if (vineObserver) vineObserver.observe(card);
    if (revealObserver && !prefersReducedMotion() && indexInFiltered >= 4) {
      card.classList.add("will-reveal");
      revealObserver.observe(card);
    }
    return card;
  }

  let isAppendingMore = false;
  let pendingAutoLoadRaf = 0;
  let loadMoreObserver = null;
  let feedCursor = { key: null, list: null, lastYear: "" };

  function hasMoreResults() {
    return state.renderedCount < state.filtered.length;
  }

  function cancelPendingAutoLoad() {
    if (pendingAutoLoadRaf) {
      cancelAnimationFrame(pendingAutoLoadRaf);
      pendingAutoLoadRaf = 0;
    }
  }

  function syncLoadMoreObserver() {
    if (!loadMoreObserver) return;
    loadMoreObserver.unobserve(els.loadMoreWrap);
    if (state.viewMode === "timeline" && hasMoreResults() && !els.loadMoreWrap.classList.contains("hidden")) {
      loadMoreObserver.observe(els.loadMoreWrap);
    }
  }

  function loadNextBatch() {
    if (isAppendingMore || !hasMoreResults() || state.viewMode !== "timeline") return;
    isAppendingMore = true;
    try {
      renderResults(true);
    } finally {
      isAppendingMore = false;
    }
  }

  function ensureRenderedThrough(targetIndex) {
    while (state.renderedCount <= targetIndex && hasMoreResults()) {
      renderResults(true);
    }
  }

  function initLoadMoreObserver() {
    if (typeof window.IntersectionObserver !== "function") return;
    loadMoreObserver = new IntersectionObserver(
      (entries) => {
        if (isAppendingMore || pendingAutoLoadRaf || !hasMoreResults() || state.viewMode !== "timeline") return;
        for (const entry of entries) {
          if (entry.isIntersecting) {
            pendingAutoLoadRaf = requestAnimationFrame(() => {
              pendingAutoLoadRaf = 0;
              loadNextBatch();
            });
            break;
          }
        }
      },
      { root: null, rootMargin: "240px 0px", threshold: 0 }
    );
  }

  function recomputeMonthCounts() {
    const counts = new Map();
    const order = [];
    for (const p of state.filtered) {
      const k = monthKeyOf(p);
      if (!counts.has(k)) order.push(k);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    state.monthCounts = counts;
    state.monthOrder = order;
    state.activeMonthKey = order[0] || "";
  }

  function renderEmpty(iconId, text) {
    const empty = el("div", "empty-state");
    empty.appendChild(svgIcon(iconId, "ic-thin"));
    empty.appendChild(el("p", "", text));
    els.resultsList.appendChild(empty);
  }

  function renderResults(appendMore) {
    const total = state.filtered.length;
    if (!appendMore) {
      cancelPendingAutoLoad();
      activeVinePosts.clear();
      if (vineObserver) vineObserver.disconnect();
      if (revealObserver) revealObserver.disconnect();
      els.resultsList.textContent = "";
      state.renderedCount = 0;
      feedCursor = { key: null, list: null, lastYear: "" };
      recomputeMonthCounts();
    }

    const hasArchive = state.posts.length > 0;
    els.downloadMdBtn.disabled = total === 0;
    if (els.downloadMdLabel) {
      els.downloadMdLabel.textContent = total > 0 ? t("downloadMdCount")(total) : t("downloadMd");
    }

    if (!hasArchive) {
      renderResultMeta(0);
      els.loadMoreWrap.classList.add("hidden");
      els.vineCursor.classList.remove("is-visible");
      syncLoadMoreObserver();
      renderEmpty("i-at-mouse", t("emptyNoArchive"));
      return;
    }

    if (total === 0) {
      renderResultMeta(0);
      els.loadMoreWrap.classList.add("hidden");
      els.vineCursor.classList.remove("is-visible");
      syncLoadMoreObserver();
      renderEmpty("i-search", t("emptyNoMatch"));
      return;
    }

    const terms = highlightTerms();
    const nextEnd = Math.min(total, state.renderedCount + PAGE_SIZE);
    const frag = document.createDocumentFragment();
    for (let i = state.renderedCount; i < nextEnd; i++) {
      const p = state.filtered[i];
      const key = monthKeyOf(p);
      const year = key === "undated" ? "" : key.slice(0, 4);
      if (key !== feedCursor.key || !feedCursor.list) {
        const isYearBoundary = Boolean(year && feedCursor.lastYear && year !== feedCursor.lastYear);
        const group = buildMonthGroup(key, isYearBoundary);
        frag.appendChild(group.section);
        feedCursor = { key, list: group.list, lastYear: year || feedCursor.lastYear };
      }
      const nextPost = i + 1 < total ? state.filtered[i + 1] : null;
      const isLastInMonth = !nextPost || monthKeyOf(nextPost) !== key;
      const prevPost = i > 0 ? state.filtered[i - 1] : null;
      const isSameAuthorBurst = Boolean(
        prevPost &&
          monthKeyOf(prevPost) === key &&
          p.username &&
          !isSelfPost(p) &&
          prevPost.username &&
          prevPost.username.toLowerCase() === p.username.toLowerCase() &&
          p.takenAt > 0 &&
          prevPost.takenAt > 0 &&
          Math.abs(prevPost.takenAt - p.takenAt) <= 600
      );
      feedCursor.list.appendChild(buildPostCard(p, terms, i, key, isLastInMonth, isSameAuthorBurst));
    }
    els.resultsList.appendChild(frag);
    state.renderedCount = nextEnd;

    renderResultMeta(total);
    if (state.viewMode === "timeline" && state.renderedCount < total) {
      els.loadMoreWrap.classList.remove("hidden");
    } else {
      els.loadMoreWrap.classList.add("hidden");
    }
    syncLoadMoreObserver();
    scheduleScrollFrame();
  }

  // ---------- P2: Dual-View Fluid Switch (Timeline <-> Memory Deck) ----------

  let deckAnimSeq = 0;

  function findVisibleAnchorIndex() {
    const readingLine = Math.round((window.innerHeight || 800) * 0.34);
    let bestIdx = 0;
    let bestDist = Infinity;
    for (const post of activeVinePosts) {
      if (!post.isConnected) continue;
      const r = post.getBoundingClientRect();
      const d = r.top <= readingLine && r.bottom >= readingLine
        ? 0
        : Math.min(Math.abs(r.top - readingLine), Math.abs(r.bottom - readingLine));
      if (d < bestDist) {
        bestDist = d;
        bestIdx = Number(post.getAttribute("data-index")) || 0;
      }
    }
    return clamp(bestIdx, 0, Math.max(0, state.filtered.length - 1));
  }

  function setViewMode(mode, animate, overrideDeckIndex) {
    if (mode !== "timeline" && mode !== "deck") return;
    const prev = state.viewMode;
    state.viewMode = mode;
    hideReturnDeckPill();

    for (const btn of els.viewButtons) {
      const active = btn.getAttribute("data-view") === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    }
    syncViewIndicator(animate !== false);

    const isDeck = mode === "deck" && state.posts.length > 0;
    els.memoryDeck.classList.toggle("hidden", !isDeck);
    els.resultsList.classList.toggle("hidden", isDeck);
    if (isDeck) {
      els.loadMoreWrap.classList.add("hidden");
      els.vineCursor.classList.remove("is-visible");
      syncBackToTopButton(0);
      setChromeState("expanded");
      if (typeof overrideDeckIndex === "number" && Number.isFinite(overrideDeckIndex)) {
        state.deckIndex = clamp(overrideDeckIndex, 0, Math.max(0, state.filtered.length - 1));
      } else if (prev === "timeline" && state.filtered.length > 0) {
        state.deckIndex = findVisibleAnchorIndex();
      } else {
        state.deckIndex = clamp(state.deckIndex, 0, Math.max(0, state.filtered.length - 1));
      }
      renderDeckCard();
    } else {
      if (hasMoreResults() && state.posts.length > 0) {
        els.loadMoreWrap.classList.remove("hidden");
      }
      syncLoadMoreObserver();
      scheduleScrollFrame();
    }
  }

  function renderDeckCard() {
    const total = state.filtered.length;
    els.deckCard.textContent = "";
    els.deckCard.style.transform = "";
    els.deckCard.style.opacity = "";

    if (total === 0) {
      els.deckCounter.textContent = "";
      els.deckPrevBtn.disabled = true;
      els.deckNextBtn.disabled = true;
      els.deckShuffleBtn.disabled = true;
      els.deckLocateBtn.disabled = true;
      els.deckCard.appendChild(el("p", "deck-card-body muted", t("deckEmpty")));
      return;
    }

    state.deckIndex = clamp(state.deckIndex, 0, total - 1);
    const p = state.filtered[state.deckIndex];
    els.deckCounter.textContent = t("deckCounter")(state.deckIndex + 1, total);
    els.deckPrevBtn.disabled = state.deckIndex <= 0;
    els.deckNextBtn.disabled = state.deckIndex >= total - 1;
    els.deckShuffleBtn.disabled = total <= 1;
    els.deckLocateBtn.disabled = false;

    const top = el("div", "deck-card-top");
    const node = buildIdentityNode(p);
    node.dataset.grown = "1";
    top.appendChild(node);

    const idWrap = el("div", "deck-card-id");
    const id = identityOf(p);
    idWrap.appendChild(
      el("span", id.kind === "excerpt" ? "deck-card-author is-excerpt" : "deck-card-author", id.label)
    );
    const d = postDate(p);
    if (d) {
      const days = Math.floor((Date.now() - d.getTime()) / 86400000);
      const dateStr = `${t("fullDate")(d)} · ${t("daysAgo")(days)}`;
      idWrap.appendChild(el("span", "deck-card-date", dateStr));
    } else if (p.timestamp) {
      idWrap.appendChild(el("span", "deck-card-date", p.timestamp));
    }
    top.appendChild(idWrap);
    els.deckCard.appendChild(top);

    const deckMedia = buildPostMediaGrid(p);
    if (p.text || !deckMedia) {
      const body = el("p", p.text ? "deck-card-body" : "deck-card-body muted");
      if (p.text) appendHighlighted(body, p.text, highlightTerms());
      else body.textContent = t("noTextMetaOnly");
      els.deckCard.appendChild(body);
    }
    if (deckMedia) {
      els.deckCard.appendChild(deckMedia);
    }

    const foot = el("div", "deck-card-foot");
    foot.appendChild(buildPostStatusBar(p));

    const actions = el("div", "post-foot-actions");
    actions.appendChild(buildPostCurateBtn(p));
    if (p.url) {
      const link = el("a", "post-link");
      link.href = p.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.appendChild(el("span", "", t("openOriginal")));
      link.appendChild(svgIcon("i-external"));
      actions.appendChild(link);
    }
    foot.appendChild(actions);
    els.deckCard.appendChild(foot);
  }

  function stepDeck(delta) {
    const total = state.filtered.length;
    if (total === 0) return;
    const next = clamp(state.deckIndex + delta, 0, total - 1);
    if (next === state.deckIndex) return;
    if (prefersReducedMotion()) {
      state.deckIndex = next;
      renderDeckCard();
      return;
    }
    const seq = ++deckAnimSeq;
    const flyX = delta > 0 ? -140 : 140;
    const rot = delta > 0 ? -4 : 4;
    els.deckCard.classList.remove("is-dragging");
    els.deckCard.classList.add("is-settling");
    els.deckCard.style.transform = `translate3d(${flyX}px, 0, 0) rotate(${rot}deg)`;
    els.deckCard.style.opacity = "0";
    setTimeout(() => {
      if (seq !== deckAnimSeq) return;
      state.deckIndex = next;
      els.deckCard.classList.remove("is-settling");
      renderDeckCard();
    }, 170);
  }

  function shuffleDeck() {
    const total = state.filtered.length;
    if (total <= 1) return;
    let next = state.deckIndex;
    for (let tries = 0; tries < 6 && next === state.deckIndex; tries++) {
      next = Math.floor(Math.random() * total);
    }
    if (next === state.deckIndex) next = (state.deckIndex + 1) % total;
    state.deckIndex = next;
    renderDeckCard();
  }

  function locateCurrentDeckInTimeline() {
    const total = state.filtered.length;
    if (!total) return;
    const idx = clamp(state.deckIndex, 0, total - 1);
    const targetCode = state.filtered[idx].code;
    setViewMode("timeline", true);
    showReturnDeckPill(idx);
    ensureRenderedThrough(idx);
    requestAnimationFrame(() => {
      const card = els.resultsList.querySelector(`.post[data-code="${CSS.escape(targetCode)}"]`);
      if (card) {
        card.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "center" });
        card.classList.add("is-locate-flash");
        setTimeout(() => card.classList.remove("is-locate-flash"), 950);
      }
      scheduleScrollFrame();
    });
  }

  function returnToDeckFromTimeline() {
    const savedIdx = state.returnDeckIndex;
    hideReturnDeckPill();
    setViewMode("deck", true, typeof savedIdx === "number" ? savedIdx : undefined);
    window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }

  // SPT 11.4 Axis-Lock + 11.5 Interruptible Takeover + 11.7 Rubber-Band on Memory Deck
  function wireDeckSwipe() {
    if (!els.deckCard) return;
    let tracking = false;
    let axis = "";
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let sampleX = 0;
    let sampleTs = 0;

    function beginDrag(x, y, target) {
      if (state.viewMode !== "deck" || state.filtered.length === 0) return;
      if (target && target.closest("a, button")) return;
      deckAnimSeq++;
      tracking = true;
      axis = "";
      startX = lastX = sampleX = x;
      startY = y;
      sampleTs = performance.now();
    }

    function moveDrag(x, y, rawEv) {
      if (!tracking) return;
      const now = performance.now();
      const dx = x - startX;
      const dy = y - startY;
      if (now - sampleTs > 75) {
        sampleX = lastX;
        sampleTs = now;
      }
      lastX = x;
      if (!axis) {
        if (Math.hypot(dx, dy) < 6) return;
        if (Math.abs(dx) >= Math.abs(dy) * 0.85) {
          axis = "x";
          els.deckCard.classList.remove("is-settling");
          els.deckCard.classList.add("is-dragging");
        } else {
          axis = "y";
          return;
        }
      }
      if (axis !== "x") return;
      if (rawEv && rawEv.cancelable) rawEv.preventDefault();
      let effDx = dx;
      const atStart = state.deckIndex === 0 && dx > 0;
      const atEnd = state.deckIndex === state.filtered.length - 1 && dx < 0;
      if (atStart || atEnd) effDx = dx * 0.28;
      const rot = clamp(effDx / 40, -5.5, 5.5);
      els.deckCard.style.transform = `translate3d(${effDx.toFixed(1)}px, 0, 0) rotate(${rot.toFixed(2)}deg)`;
    }

    function endDrag() {
      if (!tracking) return;
      tracking = false;
      if (axis !== "x") return;
      els.deckCard.classList.remove("is-dragging");
      const dx = lastX - startX;
      const dt = Math.max(performance.now() - sampleTs, 8);
      const vx = (lastX - sampleX) / dt;
      const cardW = Math.max(els.deckCard.clientWidth, 260);
      if ((dx < -cardW * 0.17 || vx < -0.25) && state.deckIndex < state.filtered.length - 1) {
        stepDeck(1);
      } else if ((dx > cardW * 0.17 || vx > 0.25) && state.deckIndex > 0) {
        stepDeck(-1);
      } else {
        els.deckCard.classList.add("is-settling");
        els.deckCard.style.transform = "translate3d(0, 0, 0) rotate(0deg)";
        els.deckCard.style.opacity = "1";
      }
    }

    const touchSurface = els.deckStage || els.deckCard;
    touchSurface.addEventListener("touchstart", (ev) => {
      if (ev.touches.length !== 1) return;
      beginDrag(ev.touches[0].clientX, ev.touches[0].clientY, ev.target);
    }, { passive: true });
    touchSurface.addEventListener("touchmove", (ev) => {
      if (!tracking || ev.touches.length !== 1) return;
      moveDrag(ev.touches[0].clientX, ev.touches[0].clientY, ev);
    }, { passive: false });
    touchSurface.addEventListener("touchend", endDrag);
    touchSurface.addEventListener("touchcancel", endDrag);

    els.deckCard.addEventListener("mousedown", (ev) => {
      if (ev.button !== 0) return;
      beginDrag(ev.clientX, ev.clientY, ev.target);
    });
    window.addEventListener("mousemove", (ev) => moveDrag(ev.clientX, ev.clientY, null));
    window.addEventListener("mouseup", endDrag);
  }

  // ---------- P1: Non-Modal Time Jump Bottom Sheet (SPT 26.3) ----------

  function renderTimeJumpSheet() {
    // Top 10 Authors quick chips
    els.tjAuthors.textContent = "";
    const curQ = String(state.query || "").trim().toLowerCase();
    const hasAuthors = state.topAuthors.length > 0;
    els.tjAuthorsSection.classList.toggle("hidden", !hasAuthors);
    els.tjClearAuthor.classList.toggle("hidden", !curQ.startsWith("@"));

    if (hasAuthors) {
      for (const a of state.topAuthors) {
        const chip = el("button", "tj-author-chip");
        chip.type = "button";
        const isActive = curQ === `@${a.name.toLowerCase()}`;
        if (isActive) chip.classList.add("active");
        chip.appendChild(el("span", "", `@${a.name}`));
        chip.appendChild(el("em", "", String(a.count)));
        chip.addEventListener("click", () => {
          const nextQ = isActive ? "" : `@${a.name}`;
          state.query = nextQ;
          els.searchInput.value = nextQ;
          els.clearQueryBtn.classList.toggle("hidden", !nextQ);
          runSearch();
          renderTimeJumpSheet();
        });
        els.tjAuthors.appendChild(chip);
      }
    }

    // Year/Month mini heatmap grid
    els.tjMonths.textContent = "";
    const order = state.monthOrder;
    els.tjMonthsMeta.textContent = t("monthsTotalMeta")(order.length);
    let maxCount = 1;
    for (const k of order) {
      const c = state.monthCounts.get(k) || 0;
      if (c > maxCount) maxCount = c;
    }

    const byYear = new Map();
    for (const k of order) {
      const yr = k === "undated" ? t("undated") : k.slice(0, 4);
      if (!byYear.has(yr)) byYear.set(yr, []);
      byYear.get(yr).push(k);
    }

    for (const [yr, keys] of byYear.entries()) {
      const grp = el("div", "tj-year-group");
      grp.appendChild(el("div", "tj-year-title", yr));
      const grid = el("div", "tj-year-grid");
      for (const k of keys) {
        const count = state.monthCounts.get(k) || 0;
        const tile = el("button", k === state.activeMonthKey ? "tj-month-tile active" : "tj-month-tile");
        tile.type = "button";
        tile.setAttribute("data-month", k);

        const row = el("div", "tj-tile-row");
        const mLabel = k === "undated" ? t("undated") : t("monthShort")(Number(k.split("-")[1]));
        row.appendChild(el("span", "tj-tile-label", mLabel));
        row.appendChild(el("span", "tj-tile-count", String(count)));
        tile.appendChild(row);

        const barTrack = el("div", "tj-bar-track");
        const barFill = el("div", "tj-bar-fill");
        barFill.style.width = `${Math.max(12, Math.round((count / maxCount) * 100))}%`;
        barTrack.appendChild(barFill);
        tile.appendChild(barTrack);

        tile.addEventListener("click", () => jumpToMonth(k));
        grid.appendChild(tile);
      }
      grp.appendChild(grid);
      els.tjMonths.appendChild(grp);
    }
  }

  function jumpToMonth(monthKey) {
    if (!state.filtered.length) return;
    const idx = state.filtered.findIndex((p) => monthKeyOf(p) === monthKey);
    if (idx === -1) return;

    state.activeMonthKey = monthKey;

    if (state.viewMode === "deck") {
      state.deckIndex = idx;
      renderDeckCard();
      closeTimeJumpSheet(false);
      return;
    }

    ensureRenderedThrough(idx);
    closeTimeJumpSheet(false);
    requestAnimationFrame(() => {
      const section = els.resultsList.querySelector(`.month-group[data-month="${CSS.escape(monthKey)}"]`);
      if (section) {
        const y = section.getBoundingClientRect().top + window.scrollY - 62;
        window.scrollTo({ top: Math.max(0, y), behavior: prefersReducedMotion() ? "auto" : "smooth" });
      }
      scheduleScrollFrame();
    });
  }

  let timeJumpTriggerEl = null;

  function openTimeJumpSheet(focusMonth, triggerEl) {
    if (!state.posts.length) return;
    timeJumpTriggerEl =
      triggerEl instanceof HTMLElement
        ? triggerEl
        : document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
    if (focusMonth) state.activeMonthKey = focusMonth;
    state.timeJumpOpen = true;
    renderTimeJumpSheet();
    els.timejumpSheet.inert = false;
    els.timejumpSheet.style.transform = "";
    els.timejumpSheet.classList.add("is-open");
    els.timejumpSheet.setAttribute("aria-hidden", "false");
    document.body.classList.add("sheet-open");
    setChromeState("expanded");
  }

  function closeTimeJumpSheet(restoreFocus) {
    if (!state.timeJumpOpen) return;
    state.timeJumpOpen = false;
    els.timejumpSheet.style.transform = "";
    els.timejumpSheet.classList.remove("is-open", "is-dragging");
    els.timejumpSheet.setAttribute("aria-hidden", "true");
    els.timejumpSheet.inert = true;
    document.body.classList.remove("sheet-open");
    if (restoreFocus !== false && timeJumpTriggerEl && timeJumpTriggerEl.isConnected) {
      try {
        timeJumpTriggerEl.focus({ preventScroll: true });
      } catch (_) {}
    }
    timeJumpTriggerEl = null;
  }

  // SPT 26.3: Separate inner list scroll vs handle drag-down close
  function wireTimeJumpDragClose() {
    if (!els.tjDragHandle || !els.timejumpSheet) return;
    let dragging = false;
    let startY = 0;
    let curDy = 0;

    function onStart(ev) {
      if (!state.timeJumpOpen) return;
      if (ev.target.closest(".tj-body") && els.tjBody.scrollTop > 0) return;
      dragging = true;
      startY = ev.clientY;
      curDy = 0;
      els.timejumpSheet.classList.add("is-dragging");
    }

    function onMove(ev) {
      if (!dragging) return;
      curDy = Math.max(0, ev.clientY - startY);
      els.timejumpSheet.style.transform = `translate3d(-50%, ${curDy.toFixed(1)}px, 0)`;
    }

    function onEnd() {
      if (!dragging) return;
      dragging = false;
      els.timejumpSheet.classList.remove("is-dragging");
      if (curDy > 80) {
        closeTimeJumpSheet();
      } else {
        els.timejumpSheet.style.transform = "";
      }
    }

    els.tjDragHandle.addEventListener("pointerdown", onStart);
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  // ---------- Search & Four-Stage Real Import Stream (SPT 22.1 + 22.3 + 24) ----------

  function setImportProgressStage(stageId) {
    const targets = [els.importProgress].filter(Boolean);
    const activeIdx = IMPORT_STAGES.indexOf(stageId);
    for (const list of targets) {
      if (!stageId) {
        list.classList.add("hidden");
        continue;
      }
      list.classList.remove("hidden");
      const items = list.querySelectorAll(".imp-stage");
      for (let i = 0; i < items.length; i++) {
        const li = items[i];
        li.classList.toggle("is-done", stageId === "done" || i < activeIdx);
        li.classList.toggle("is-active", stageId !== "done" && i === activeIdx);
      }
    }
  }

  function setStatusMessage(msg) {
    const targets = [els.statusLine].filter(Boolean);
    for (const elNode of targets) {
      if (!msg) {
        elNode.textContent = "";
        elNode.classList.add("hidden");
      } else {
        elNode.textContent = msg;
        elNode.classList.remove("hidden");
      }
    }
  }

  function runSearch() {
    hideReturnDeckPill();
    const t0 = performance.now();
    state.filtered = Parser.searchPosts(
      state.posts,
      state.query,
      state.scope,
      state.selectedCats,
      state.customMatchedMap
    );
    state.lastSearchMs = performance.now() - t0;
    state.deckIndex = 0;
    syncAiTagsExportUi();
    syncLikedScopeNotice();
    renderResults(false);
    if (state.viewMode === "deck") renderDeckCard();
    return {
      total: state.filtered.length,
      ms: state.lastSearchMs,
    };
  }

  function onArchiveLoaded(posts, summary, opts) {
    const options = opts || {};
    state.posts = hydrateSearchIndex(posts);
    state.lastSummary = summary;
    if (
      options.isFirstImportFromEmpty &&
      !state.userTouchedScope &&
      shouldDefaultToSavedOnFirstImport(state.posts)
    ) {
      setActiveScopeUi("saved", false);
    }
    rebuildCustomCollectionCache();
    updateStatsUi();
    renderCategoryChips(true);
    renderActiveTagsBar();
    runSearch();
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    const wasEmptyLibrary = state.posts.length === 0;
    const mySeq = ++state.importSeq;
    if (els.onboardingDialog && els.onboardingDialog.open) {
      closeOnboardingModal(false);
    }

    setImportProgressStage("read");
    setStatusMessage(t("parsing"));

    try {
      const { posts, summary, mediaBlobs, aiTagCollections } = await Parser.parseImportInputs(files, state.posts, (stage) => {
        if (mySeq === state.importSeq) setImportProgressStage(stage);
      });
      if (mySeq !== state.importSeq) return; // SPT 22.3 stale import isolation

      const hasArchiveFiles = summary.filesProcessed.length > 0;
      const hasAiTags = Array.isArray(aiTagCollections) && aiTagCollections.length > 0;

      if (!hasArchiveFiles && !hasAiTags) {
        setImportProgressStage(null);
        const emptyMsg = t("importEmpty");
        setStatusMessage(emptyMsg);
        showToast(emptyMsg);
        return;
      }

      setImportProgressStage("save");
      if (hasArchiveFiles) {
        if (mediaBlobs && mediaBlobs.size > 0) {
          registerMediaBlobs(mediaBlobs);
        }
        onArchiveLoaded(posts, summary, { isFirstImportFromEmpty: wasEmptyLibrary });
        await savePostsToDb(state.posts, summary, mediaBlobs);
        if (mySeq !== state.importSeq) return;
      }

      let aiRes = { imported: 0, covered: 0 };
      if (hasAiTags) {
        aiRes = await applyAiTagCollections(aiTagCollections, { openDrawer: true });
        if (mySeq !== state.importSeq) return;
      }

      setImportProgressStage("done");
      if (hasArchiveFiles) {
        setStatusMessage(t("importDone")(summary));
        showToast(hasAiTags ? formatAiImportMessage(aiRes.imported, aiRes.covered) : t("importToast")(summary));
      } else {
        const aiMsg = formatAiImportMessage(aiRes.imported, aiRes.covered);
        setStatusMessage(aiMsg);
        showToast(aiMsg);
      }
      setTimeout(() => {
        if (mySeq === state.importSeq) setImportProgressStage(null);
      }, 900);
    } catch (err) {
      if (mySeq !== state.importSeq) return;
      setImportProgressStage(null);
      const errMsg = t("importErr")(err && err.message ? err.message : String(err));
      setStatusMessage(errMsg);
      showToast(errMsg);
    } finally {
      els.fileInput.value = "";
    }
  }

  // ---------- Export / Clear ----------

  function downloadFilteredMd() {
    if (state.filtered.length === 0) return;
    const catLabels = Array.from(state.selectedCats).map((cid) => getCategoryLabel(cid));
    const md = Parser.formatCompactMarkdown(state.filtered, state.query, state.scope, catLabels);
    const filename = `threads-archive-${state.scope}.md`;
    exportMarkdownFile(md, filename, { count: state.filtered.length, source: "data" });
  }

  async function handleClearAll() {
    state.importSeq++;
    setImportProgressStage(null);
    revokeAllMediaUrls();
    await clearDb();
    state.posts = [];
    state.filtered = [];
    state.lastSummary = null;
    state.customCollections = [];
    state.customMatchedMap = new Map();
    state.overridesMap = new Map();
    state.editingCatId = "";
    state.pendingCuratePostCode = "";
    state.selectedCats.clear();
    state.query = "";
    state.userTouchedScope = false;
    state.deckIndex = 0;
    closePostCurateDialog(false);
    closeFilterDrawer(false);
    els.searchInput.value = "";
    els.clearQueryBtn.classList.add("hidden");
    setActiveScopeUi("all", false);
    syncLikedScopeNotice();
    setStatusMessage(t("clearedMsg"));
    setChromeState("expanded");
    updateStatsUi();
    renderResults(false);
    closeDataDialog(false);
    showToast(t("clearedMsg"));
  }

  // ---------- Event Wiring ----------

  els.dismissWebview.addEventListener("click", () => {
    storageSet("localStorage", IAB_DISMISS_KEY, "1");
    els.webviewBanner.classList.add("hidden");
  });

  function toggleLanguage() {
    state.lang = state.lang === "zh" ? "en" : "zh";
    storageSet("localStorage", LANG_KEY, state.lang);
    applyI18n();
  }

  els.langToggle.addEventListener("click", toggleLanguage);
  if (els.obLangBtn) {
    els.obLangBtn.addEventListener("click", toggleLanguage);
  }

  if (els.themeToggle) {
    els.themeToggle.addEventListener("click", toggleTheme);
  }

  if (els.topNav) {
    els.topNav.addEventListener("focusin", () => setChromeState("expanded"));
  }
  if (els.brandTopBtn) {
    els.brandTopBtn.addEventListener("click", scrollToTopSmooth);
  }
  if (els.fabTopBtn) {
    els.fabTopBtn.addEventListener("click", scrollToTopSmooth);
  }
  if (els.returnDeckBtn) {
    els.returnDeckBtn.addEventListener("click", returnToDeckFromTimeline);
  }
  if (els.returnDeckDismiss) {
    els.returnDeckDismiss.addEventListener("click", hideReturnDeckPill);
  }
  if (els.fabGuideBtn) {
    els.fabGuideBtn.addEventListener("click", () => openOnboardingModal(0, els.fabGuideBtn));
  }
  els.emptyGuideTrigger.addEventListener("click", () => openOnboardingModal(0, els.emptyGuideTrigger));
  if (els.dataMgrBtn) {
    els.dataMgrBtn.addEventListener("click", () => openDataDialog(els.dataMgrBtn));
  }
  if (els.dataCloseBtn) {
    els.dataCloseBtn.addEventListener("click", (ev) => closeDataDialog(ev.detail === 0));
  }
  if (els.dataDialog) {
    els.dataDialog.addEventListener("click", (ev) => {
      if (ev.target === els.dataDialog) closeDataDialog(false);
    });
  }
  if (els.curateCloseBtn) {
    els.curateCloseBtn.addEventListener("click", () => closePostCurateDialog(true));
  }
  if (els.postCurateDialog) {
    els.postCurateDialog.addEventListener("click", (ev) => {
      if (ev.target === els.postCurateDialog) closePostCurateDialog(true);
    });
    els.postCurateDialog.addEventListener("cancel", (ev) => {
      ev.preventDefault();
      closePostCurateDialog(true);
    });
  }
  if (els.curateNewCatBtn) {
    els.curateNewCatBtn.addEventListener("click", () => {
      const code = state.curatePostCode;
      closePostCurateDialog(false);
      openNewCatForm("", "", false, code);
    });
  }

  els.pickFileBtn.addEventListener("click", () => triggerFilePick());
  els.fileInput.addEventListener("change", (ev) => handleFiles(ev.target.files));

  document.body.addEventListener("dragover", (ev) => {
    if (ev.dataTransfer && Array.from(ev.dataTransfer.types || []).includes("Files")) {
      ev.preventDefault();
    }
  });
  document.body.addEventListener("drop", (ev) => {
    if (ev.dataTransfer && ev.dataTransfer.files && ev.dataTransfer.files.length > 0) {
      ev.preventDefault();
      if (!els.dropZone.contains(ev.target)) {
        handleFiles(ev.dataTransfer.files);
      }
    }
  });

  els.dropZone.addEventListener("dragover", (ev) => {
    ev.preventDefault();
    els.dropZone.classList.add("dragover");
  });
  els.dropZone.addEventListener("dragleave", () => {
    els.dropZone.classList.remove("dragover");
  });
  els.dropZone.addEventListener("drop", (ev) => {
    ev.preventDefault();
    els.dropZone.classList.remove("dragover");
    if (ev.dataTransfer && ev.dataTransfer.files) {
      handleFiles(ev.dataTransfer.files);
    }
  });

  // SPT 24 Chinese IME Composition Guard
  els.searchInput.addEventListener("compositionstart", () => {
    state.isComposing = true;
    setChromeState("expanded");
  });
  els.searchInput.addEventListener("compositionend", () => {
    state.isComposing = false;
    state.query = els.searchInput.value;
    els.clearQueryBtn.classList.toggle("hidden", !state.query);
    runSearch();
  });
  els.searchInput.addEventListener("focus", () => setChromeState("expanded"));
  els.searchInput.addEventListener("input", () => {
    if (state.isComposing) return;
    state.query = els.searchInput.value;
    els.clearQueryBtn.classList.toggle("hidden", !state.query);
    runSearch();
  });
  els.searchInput.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && (state.isComposing || ev.isComposing)) {
      ev.preventDefault();
    }
  });

  els.clearQueryBtn.addEventListener("click", () => {
    state.query = "";
    els.searchInput.value = "";
    els.clearQueryBtn.classList.add("hidden");
    runSearch();
    els.searchInput.focus();
  });

  for (const btn of els.scopeButtons) {
    btn.addEventListener("click", () => {
      state.userTouchedScope = true;
      setActiveScopeUi(btn.getAttribute("data-scope") || "all", true);
      renderCategoryChips(true);
      renderActiveTagsBar();
      updateNewCatPreview();
      runSearch();
    });
  }

  if (els.filterToggleBtn) {
    els.filterToggleBtn.addEventListener("click", toggleFilterDrawer);
  }
  if (els.saveSearchCatBtn) {
    els.saveSearchCatBtn.addEventListener("click", () => {
      const q = String(state.query || "").trim();
      if (!q) return;
      openNewCatForm(q, q, true);
    });
  }
  if (els.newCatToggleBtn) {
    els.newCatToggleBtn.addEventListener("click", () => {
      if (state.newCatOpen) closeNewCatForm(false);
      else openNewCatForm("", "", false);
    });
  }
  if (els.aiTagsToggleBtn) {
    els.aiTagsToggleBtn.addEventListener("click", () => {
      if (state.aiTagsOpen) closeAiTagsPanel(false);
      else openAiTagsPanel();
    });
  }
  if (els.aiTagsExportBtn) {
    els.aiTagsExportBtn.addEventListener("click", downloadAiDigestMd);
  }
  if (els.aiTagsCopyBtn) {
    els.aiTagsCopyBtn.addEventListener("click", copyAiTagPrompt);
  }
  if (els.aiTagsCopyDigestBtn) {
    els.aiTagsCopyDigestBtn.addEventListener("click", copySafeAiDigest);
  }
  if (els.aiTagsPickBtn && els.aiTagsFileInput) {
    els.aiTagsPickBtn.addEventListener("click", () => els.aiTagsFileInput.click());
    els.aiTagsFileInput.addEventListener("change", (ev) => handleAiTagsJsonFile(ev.target.files));
  }
  if (els.aiTagsPanel) {
    els.aiTagsPanel.addEventListener("submit", submitAiTagsForm);
  }
  if (els.aiTagsCancel) {
    els.aiTagsCancel.addEventListener("click", () => closeAiTagsPanel(true));
  }
  if (els.openTimejumpToolBtn) {
    els.openTimejumpToolBtn.addEventListener("click", () => {
      openTimeJumpSheet(state.activeMonthKey, els.openTimejumpToolBtn);
    });
  }
  if (els.clearCatsBtn) {
    els.clearCatsBtn.addEventListener("click", () => clearSelectedCategories(false));
  }
  if (els.newCatForm) {
    els.newCatForm.addEventListener("submit", submitNewCatForm);
  }
  if (els.newCatCancel) {
    els.newCatCancel.addEventListener("click", () => closeNewCatForm(true));
  }
  if (els.newCatTerms) {
    els.newCatTerms.addEventListener("input", updateNewCatPreview);
  }

  for (const btn of els.viewButtons) {
    btn.addEventListener("click", () => {
      const mode = btn.getAttribute("data-view") || "timeline";
      setViewMode(mode, true);
    });
  }

  els.vineCursor.addEventListener("click", () => openTimeJumpSheet(state.activeMonthKey, els.vineCursor));
  if (els.tjTopBtn) {
    els.tjTopBtn.addEventListener("click", () => {
      closeTimeJumpSheet(false);
      if (state.viewMode === "deck") {
        state.deckIndex = 0;
        renderDeckCard();
      } else {
        scrollToTopSmooth();
      }
    });
  }
  els.tjCloseBtn.addEventListener("click", () => closeTimeJumpSheet(true));
  els.tjClearAuthor.addEventListener("click", () => {
    state.query = "";
    els.searchInput.value = "";
    els.clearQueryBtn.classList.add("hidden");
    runSearch();
    renderTimeJumpSheet();
  });

  els.downloadMdBtn.addEventListener("click", downloadFilteredMd);
  els.loadMoreBtn.addEventListener("click", loadNextBatch);
  els.clearDataBtn.addEventListener("click", handleClearAll);

  // Memory Deck controls
  els.deckPrevBtn.addEventListener("click", () => stepDeck(-1));
  els.deckNextBtn.addEventListener("click", () => stepDeck(1));
  els.deckShuffleBtn.addEventListener("click", shuffleDeck);
  els.deckLocateBtn.addEventListener("click", locateCurrentDeckInTimeline);

  // Onboarding Modal controls
  for (const seg of els.obSegments) {
    seg.addEventListener("click", () => renderOnboardingStep(Number(seg.getAttribute("data-step")) || 0, true));
  }
  els.obArrowPrev.addEventListener("click", () => renderOnboardingStep(state.obStep - 1, true));
  els.obArrowNext.addEventListener("click", () => renderOnboardingStep(state.obStep + 1, true));
  els.obCloseBtn.addEventListener("click", (ev) => closeOnboardingModal(ev.detail === 0));
  els.obPrevBtn.addEventListener("click", (ev) => {
    if (state.obStep === 0) closeOnboardingModal(ev.detail === 0);
    else renderOnboardingStep(state.obStep - 1, true);
  });
  els.obNextBtn.addEventListener("click", () => {
    if (state.obStep < OB_LAST_STEP) renderOnboardingStep(state.obStep + 1, true);
    else triggerFilePick();
  });
  els.obDirectPick.addEventListener("click", () => triggerFilePick());
  els.obMuteBtn.addEventListener("click", (ev) => {
    storageSet("localStorage", OB_MUTE_KEY, "1");
    closeOnboardingModal(ev.detail === 0);
    showToast(t("obMutedToast"));
  });
  els.onboardingDialog.addEventListener("click", (ev) => {
    if (ev.target === els.onboardingDialog) closeOnboardingModal(false);
  });
  els.onboardingDialog.addEventListener("cancel", () => {
    storageSet("sessionStorage", OB_SEEN_KEY, "1");
  });

  for (const zoomBtn of document.querySelectorAll(".ob-img-zoom")) {
    zoomBtn.addEventListener("click", () => {
      const src = zoomBtn.getAttribute("data-src") || "";
      const key = zoomBtn.getAttribute("data-caption-key") || "";
      openGuideLightbox(src, key && typeof t(key) === "string" ? t(key) : "");
    });
  }

  if (els.lightboxClose) {
    els.lightboxClose.addEventListener("click", closeGuideLightbox);
  }
  if (els.lightboxDialog) {
    els.lightboxDialog.addEventListener("click", (ev) => {
      if (ev.target === els.lightboxDialog) closeGuideLightbox();
    });
  }

  // Global keyboard navigation (Onboarding arrows, Memory Deck arrows, Time Jump Escape)
  window.addEventListener("keydown", (ev) => {
    if (els.lightboxDialog && els.lightboxDialog.open) return;
    if (els.dataDialog && els.dataDialog.open) return;
    if (els.postCurateDialog && els.postCurateDialog.open) return;

    if (els.onboardingDialog && els.onboardingDialog.open) {
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        renderOnboardingStep(state.obStep + 1, true);
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        renderOnboardingStep(state.obStep - 1, true);
      }
      return;
    }

    if (ev.key === "Escape" && state.timeJumpOpen) {
      ev.preventDefault();
      closeTimeJumpSheet(true);
      return;
    }

    if (ev.key === "Escape" && state.newCatOpen) {
      ev.preventDefault();
      closeNewCatForm(true);
      return;
    }

    if (ev.key === "Escape" && state.aiTagsOpen) {
      ev.preventDefault();
      closeAiTagsPanel(true);
      return;
    }

    if (ev.key === "Escape" && state.filterOpen) {
      ev.preventDefault();
      closeFilterDrawer(true);
      return;
    }

    if (
      state.viewMode === "deck" &&
      document.activeElement !== els.searchInput &&
      !(document.activeElement && (document.activeElement.tagName === "INPUT" || document.activeElement.tagName === "TEXTAREA")) &&
      !ev.metaKey &&
      !ev.ctrlKey &&
      !ev.altKey
    ) {
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        stepDeck(1);
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        stepDeck(-1);
      }
    }
  });

  window.addEventListener("scroll", scheduleScrollFrame, { passive: true });
  window.addEventListener("resize", () => {
    syncScopeIndicator(false);
    syncViewIndicator(false);
    scheduleScrollFrame();
  });

  wireOnboardingSwipe();
  wireDeckSwipe();
  wireTimeJumpDragClose();

  // ---------- PWA Install Prompt (inside Data Manager only) & Offline SW ----------

  let deferredInstallPrompt = null;
  let swRegistered = false;

  function isStandalonePwa() {
    return (
      (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) ||
      window.navigator.standalone === true
    );
  }

  function syncPwaInstallUi() {
    if (!els.pwaInstallWrap) return;
    els.pwaInstallWrap.classList.toggle("hidden", isStandalonePwa());
  }

  window.addEventListener("beforeinstallprompt", (ev) => {
    ev.preventDefault();
    deferredInstallPrompt = ev;
    syncPwaInstallUi();
  });

  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    if (els.pwaInstallWrap) els.pwaInstallWrap.classList.add("hidden");
  });

  if (els.pwaInstallBtn) {
    els.pwaInstallBtn.addEventListener("click", async () => {
      if (deferredInstallPrompt && typeof deferredInstallPrompt.prompt === "function") {
        const promptEv = deferredInstallPrompt;
        deferredInstallPrompt = null;
        try {
          await promptEv.prompt();
          const choice = await promptEv.userChoice;
          if (choice && choice.outcome === "accepted" && els.pwaInstallWrap) {
            els.pwaInstallWrap.classList.add("hidden");
          }
        } catch (_) {
          if (els.pwaInstallHint) els.pwaInstallHint.classList.remove("hidden");
        }
        return;
      }
      if (els.pwaInstallHint) {
        els.pwaInstallHint.classList.toggle("hidden");
      }
    });
  }

  function registerOfflineServiceWorker() {
    if (
      !("serviceWorker" in navigator) ||
      (location.protocol !== "https:" && location.hostname !== "127.0.0.1" && location.hostname !== "localhost")
    ) {
      return;
    }
    const doRegister = () => {
      navigator.serviceWorker
        .register("./sw.js", { scope: "./" })
        .then(() => {
          swRegistered = true;
        })
        .catch(() => {});
    };
    if (document.readyState === "complete") doRegister();
    else window.addEventListener("load", doRegister, { once: true });
  }

  // ---------- Cold-Start Single-Stroke Splash (SPT 13.7 + 01.1) ----------

  let splashDoneResolve = null;
  const splashDonePromise = new Promise((resolve) => {
    splashDoneResolve = resolve;
  });
  let splashActive = false;

  function initSplash() {
    const overlay = els.splashOverlay;
    if (!overlay) {
      splashDoneResolve();
      return;
    }
    const skip = storageGet("sessionStorage", SPLASH_SEEN_KEY) === "1" || prefersReducedMotion();
    if (skip) {
      overlay.classList.add("hidden");
      overlay.setAttribute("aria-hidden", "true");
      splashDoneResolve();
      return;
    }

    storageSet("sessionStorage", SPLASH_SEEN_KEY, "1");
    splashActive = true;
    overlay.classList.add("is-playing");

    let fadeTimer = 0;
    let doneTimer = 0;

    function finishSplash(immediate) {
      if (!splashActive) return;
      splashActive = false;
      if (fadeTimer) clearTimeout(fadeTimer);
      if (doneTimer) clearTimeout(doneTimer);
      overlay.removeEventListener("click", onSkip);
      window.removeEventListener("keydown", onSkip);
      if (immediate) {
        overlay.classList.add("hidden");
        overlay.classList.remove("is-playing", "is-exiting");
        overlay.setAttribute("aria-hidden", "true");
        splashDoneResolve();
        return;
      }
      overlay.classList.add("is-exiting");
      doneTimer = setTimeout(() => {
        overlay.classList.add("hidden");
        overlay.classList.remove("is-playing", "is-exiting");
        overlay.setAttribute("aria-hidden", "true");
        splashDoneResolve();
      }, 390);
    }

    function onSkip() {
      finishSplash(true);
    }

    overlay.addEventListener("click", onSkip, { once: true });
    window.addEventListener("keydown", onSkip, { once: true });
    fadeTimer = setTimeout(() => finishSplash(false), 560);
  }

  // Read-only test diagnostics hook (numeric/state metadata only, zero secrets)
  window.__threadsOfflineDebug = {
    getStats: () => ({
      totalPosts: state.posts.length,
      scope: state.scope,
      likedNoticeVisible: Boolean(els.likedScopeNotice && !els.likedScopeNotice.classList.contains("hidden")),
      filteredCount: state.filtered.length,
      renderedCount: state.renderedCount,
      lastSearchMs: state.lastSearchMs,
      lastSummary: state.lastSummary,
      monthGroups: state.monthCounts.size,
      theme: effectiveTheme(),
      chromeState: state.chromeState,
      viewMode: state.viewMode,
      deckIndex: state.deckIndex,
      returnDeckVisible: Boolean(els.returnDeckPill && !els.returnDeckPill.classList.contains("hidden")),
      backToTopVisible: Boolean(els.fabTopBtn && els.fabTopBtn.classList.contains("is-visible")),
      splashVisible: Boolean(els.splashOverlay && !els.splashOverlay.classList.contains("hidden")),
      activeMonthKey: state.activeMonthKey,
      timeJumpOpen: state.timeJumpOpen,
      filterOpen: state.filterOpen,
      newCatOpen: state.newCatOpen,
      editingCatId: state.editingCatId,
      aiTagsOpen: state.aiTagsOpen,
      selectedCats: Array.from(state.selectedCats),
      customCollectionsCount: state.customCollections.length,
      overridesCount: state.overridesMap.size,
      curateDialogOpen: !!(els.postCurateDialog && els.postCurateDialog.open),
      customCollections: state.customCollections.map((c) => ({
        id: c.id,
        name: c.name,
        kind: c.kind || "terms",
        size: c.kind === "codes" ? (c.codes || []).length : (c.terms || []).length,
      })),
      activeTagsVisible: Boolean(els.activeTagsBar && !els.activeTagsBar.classList.contains("hidden")),
      onboardingOpen: !!(els.onboardingDialog && els.onboardingDialog.open),
      onboardingStep: state.obStep,
      dataDialogOpen: !!(els.dataDialog && els.dataDialog.open),
      dropZoneLoaded: els.dropZone.classList.contains("is-loaded"),
      topAuthorsCount: state.topAuthors.length,
      mediaCount: mediaUrlCache.size,
      hasReverseThemeClass: document.documentElement.classList.contains("theme-transition-reverse"),
      hasTransitioningClass: document.documentElement.classList.contains("theme-transitioning"),
      swRegistered,
      isStandalone: isStandalonePwa(),
      isInAppWebView: isInAppWebView(),
      canShareMarkdownFile: canShareMarkdownFile(),
    }),
    avatarGlyph,
    runSearch,
    clearAll: handleClearAll,
    openOnboarding: (s) => openOnboardingModal(s || 0),
    openDataDialog: () => openDataDialog(),
    setViewMode,
    openTimeJump: (m, elArg) => openTimeJumpSheet(m, elArg),
    getCategoryCounts: () => computeCategoryCountsForScope(),
  };

  function maybeOpenOnboardingAfterSplash() {
    if (
      storageGet("sessionStorage", OB_SEEN_KEY) === "1" ||
      storageGet("localStorage", OB_MUTE_KEY) === "1"
    ) {
      return;
    }
    splashDonePromise.then(() => {
      setTimeout(() => {
        if (state.posts.length === 0 && !els.onboardingDialog.open) {
          openOnboardingModal(0, els.fabGuideBtn);
        }
      }, 120);
    });
  }

  // Boot
  initTheme();
  initSplash();
  if (els.timejumpSheet) els.timejumpSheet.inert = true;
  if (els.filterDrawerWrap) els.filterDrawerWrap.inert = true;
  syncPwaInstallUi();
  registerOfflineServiceWorker();
  detectInAppWebView();
  initLoadMoreObserver();
  initVineObservers();
  applyI18n();

  loadPostsFromDb()
    .then(({ posts, summary, mediaBlobs, collections, overrides }) => {
      state.customCollections = Array.isArray(collections) ? collections : [];
      state.overridesMap = overrides instanceof Map ? overrides : new Map();
      if (mediaBlobs && mediaBlobs.size > 0) {
        registerMediaBlobs(mediaBlobs);
      }
      if (posts.length > 0) {
        onArchiveLoaded(posts, summary);
        if (summary) {
          setStatusMessage(t("importDone")(summary));
        }
      } else {
        maybeOpenOnboardingAfterSplash();
      }
    })
    .catch(() => {
      maybeOpenOnboardingAfterSplash();
    });
})();
