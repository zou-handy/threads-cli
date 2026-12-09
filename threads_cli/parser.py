"""Pure-function SSR and GraphQL response parsers for threads-cli."""

from __future__ import annotations

import datetime
import json
import re
from typing import Any

from .models import Author, Comment, Media, Metrics, Post, PostDetail, ThreadGroup
from .ssr import extract_media_page_info

# Lightweight Simplified -> Traditional hint table for Meta's TW/HK-heavy logged-out search index
_S2T_SRC = (
    "产经习运营业务发计设术软脑网络数据验证评测码员师厂岗职历简录频视语词问题复杂逻辑统构优化资"
    "销户买卖钱赚跃节动讯团队华为机学课书写读听说讲谈论观点线实际现场应联协调沟报档标准规划战"
    "竞争态势长转换闭环链阶层类专项补错误败胜权责义价质稳险难轻单打开关进选择决断帮觉识认记忆"
    "绘图画显隐检寻获传输载装备终键盘响迟缓冲帧宽带无从与仅虽这个们么样没还会对时间过来见给让"
    "变处释话讨荐广货铺医药养锻炼护脏脉压劳烦虑郁紧张松兴欢乐爱骂梦戏电剧车飞铁桥门厅馆园绩奖"
    "赛亲妈爷导监总东创伙递签约辞离涨赔亏税账汇兑贷债边区县镇乡沪湾陆亚欧国当艺灵审镜头辑制弹"
    "赞丝号议条违举级"
)
_S2T_DST = (
    "產經習運營業務發計設術軟腦網絡數據驗證評測碼員師廠崗職歷簡錄頻視語詞問題複雜邏輯統構優化資"
    "銷戶買賣錢賺躍節動訊團隊華為機學課書寫讀聽說講談論觀點線實際現場應聯協調溝報檔標準規劃戰"
    "競爭態勢長轉換閉環鏈階層類專項補錯誤敗勝權責義價質穩險難輕單打開關進選擇決斷幫覺識認記憶"
    "繪圖畫顯隱檢尋獲傳輸載裝備終鍵盤響遲緩衝幀寬帶無從與僅雖這個們麼樣沒還會對時間過來見給讓"
    "變處釋話討薦廣貨鋪醫藥養鍛煉護臟脈壓勞煩慮鬱緊張鬆興歡樂愛罵夢戲電劇車飛鐵橋門廳館園績獎"
    "賽親媽爺導監總東創夥遞簽約辭離漲賠虧稅賬匯兌貸債邊區縣鎮鄉滬灣陸亞歐國當藝靈審鏡頭輯制彈"
    "讚絲號議條違舉級"
)
_S2T_TABLE = str.maketrans(_S2T_SRC, _S2T_DST)


def to_traditional_hint(text: str) -> str:
    return text.translate(_S2T_TABLE)


def walk_thread_items(obj: Any, out_groups: list[list[Any]]) -> None:
    if isinstance(obj, dict):
        if "thread_items" in obj and isinstance(obj["thread_items"], list):
            out_groups.append(obj["thread_items"])
        for val in obj.values():
            walk_thread_items(val, out_groups)
    elif isinstance(obj, list):
        for item in obj:
            walk_thread_items(item, out_groups)


def walk_media_posts(obj: Any, out_posts: list[dict[str, Any]]) -> None:
    if isinstance(obj, dict):
        if obj.get("code") and ("text_post_app_info" in obj or "caption" in obj):
            out_posts.append(obj)
        for val in obj.values():
            walk_media_posts(val, out_posts)
    elif isinstance(obj, list):
        for item in obj:
            walk_media_posts(item, out_posts)


def parse_post(post_obj: dict[str, Any]) -> Post:
    user = post_obj.get("user") or {}
    username = str(user.get("username") or "?")
    full_name = str(user.get("full_name") or "")
    user_id = str(user.get("pk") or user.get("id") or "")
    code = str(post_obj.get("code") or "")
    pk = str(post_obj.get("pk") or post_obj.get("id") or "")

    taken_at = post_obj.get("taken_at")
    ts_str = ""
    if isinstance(taken_at, (int, float)) and taken_at > 0:
        dt = datetime.datetime.fromtimestamp(taken_at, tz=datetime.timezone.utc)
        ts_str = dt.strftime("%Y-%m-%d %H:%M UTC")

    caption = str((post_obj.get("caption") or {}).get("text") or "")
    tinfo = post_obj.get("text_post_app_info") or {}
    if not caption:
        frags = ((tinfo.get("text_fragments") or {}).get("fragments")) or []
        caption = "".join(str(f.get("plaintext", "")) for f in frags if isinstance(f, dict))
    if not caption:
        quoted = ((tinfo.get("share_info") or {}).get("quoted_post")) or {}
        if isinstance(quoted, dict) and quoted.get("code"):
            qu = (quoted.get("user") or {}).get("username") or "?"
            qcap = str((quoted.get("caption") or {}).get("text") or "").strip()
            if qcap:
                caption = f"[Quoted @{qu}] {qcap}"

    metrics = Metrics(
        likes=int(post_obj.get("like_count") or 0),
        replies=int(tinfo.get("direct_reply_count") or 0),
        reposts=int(tinfo.get("repost_count") or 0),
        quotes=int(tinfo.get("quote_count") or 0),
    )

    media_list: list[Media] = []
    carousel = post_obj.get("carousel_media") or []
    if carousel:
        for item in carousel:
            if not isinstance(item, dict):
                continue
            candidates = ((item.get("image_versions2") or {}).get("candidates")) or []
            if candidates and candidates[0].get("url"):
                media_list.append(Media(url=str(candidates[0]["url"]), kind="image"))
            else:
                vids = item.get("video_versions") or []
                if vids and isinstance(vids[0], dict) and vids[0].get("url"):
                    media_list.append(Media(url=str(vids[0]["url"]), kind="video"))
    else:
        candidates = ((post_obj.get("image_versions2") or {}).get("candidates")) or []
        if candidates and candidates[0].get("url"):
            media_list.append(Media(url=str(candidates[0]["url"]), kind="image"))
        else:
            vids = post_obj.get("video_versions") or []
            if vids and isinstance(vids[0], dict) and vids[0].get("url"):
                media_list.append(Media(url=str(vids[0]["url"]), kind="video"))

    return Post(
        code=code,
        pk=pk,
        author=Author(username=username, full_name=full_name, user_id=user_id),
        text=caption.strip(),
        timestamp=ts_str,
        url=f"https://www.threads.com/@{username}/post/{code}" if code else "",
        metrics=metrics,
        media=media_list,
    )


def parse_thread_items_list(titems: list[Any]) -> list[Post]:
    items: list[Post] = []
    for ti in titems:
        post_obj = ti.get("post") if isinstance(ti, dict) else None
        if not isinstance(post_obj, dict):
            continue
        reposted = (
            ((post_obj.get("text_post_app_info") or {}).get("share_info") or {}).get(
                "reposted_post"
            )
        )
        target_obj = (
            reposted if isinstance(reposted, dict) and reposted.get("code") else post_obj
        )
        post = parse_post(target_obj)
        if post.code and (post.text or post.media):
            items.append(post)
    return items


def extract_threads_from_html(html: str) -> list[ThreadGroup]:
    scripts = re.findall(r"<script[^>]*data-sjs[^>]*>(.*?)</script>", html, flags=re.DOTALL)
    raw_groups: list[list[Any]] = []
    for s in scripts:
        if "thread_items" in s:
            try:
                data = json.loads(s)
                walk_thread_items(data, raw_groups)
            except Exception:
                pass

    parsed_groups: list[ThreadGroup] = []
    seen_sigs: set[str] = set()
    for grp in raw_groups:
        items = parse_thread_items_list(grp)
        if items:
            sig = "|".join(x.code for x in items)
            if sig not in seen_sigs:
                seen_sigs.add(sig)
                parsed_groups.append(ThreadGroup(items=items))

    if not parsed_groups:
        raw_posts: list[dict[str, Any]] = []
        for s in scripts:
            if "text_post_app_info" in s or "caption" in s:
                try:
                    data = json.loads(s)
                    walk_media_posts(data, raw_posts)
                except Exception:
                    pass
        dedup_posts: list[Post] = []
        seen_post_codes: set[str] = set()
        for po in raw_posts:
            p = parse_post(po)
            if p.code and (p.text or p.media) and p.code not in seen_post_codes:
                seen_post_codes.add(p.code)
                dedup_posts.append(p)
        if dedup_posts:
            parsed_groups.append(ThreadGroup(items=dedup_posts))

    return parsed_groups


def find_media_connection(
    obj: Any, *, connection_key: str = "saved_media"
) -> dict[str, Any] | None:
    """Locate a Relay connection object (``saved_media`` or ``liked_media``) in decoded JSON."""
    stack: list[Any] = [obj]
    while stack:
        cur = stack.pop()
        if isinstance(cur, dict):
            conn = cur.get(connection_key)
            if isinstance(conn, dict) and isinstance(conn.get("edges"), list):
                return conn
            stack.extend(cur.values())
        elif isinstance(cur, list):
            stack.extend(cur)
    return None


def find_saved_media_connection(obj: Any) -> dict[str, Any] | None:
    """Locate ``saved_media`` Relay connection object inside decoded JSON."""
    return find_media_connection(obj, connection_key="saved_media")


def find_liked_media_connection(obj: Any) -> dict[str, Any] | None:
    """Locate ``liked_media`` Relay connection object inside decoded JSON."""
    return find_media_connection(obj, connection_key="liked_media")


def parse_media_connection(conn: dict[str, Any]) -> tuple[list[ThreadGroup], dict[str, Any]]:
    edges = conn.get("edges") or []
    pinfo = conn.get("page_info") or {}
    groups: list[ThreadGroup] = []
    seen_sigs: set[str] = set()
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        node = edge.get("node") or {}
        titems = (
            node.get("thread_items")
            or (node.get("thread") or {}).get("thread_items")
            or []
        )
        items = parse_thread_items_list(titems)
        if not items and isinstance(node.get("post"), dict):
            post = parse_post(node["post"])
            if post.code and (post.text or post.media):
                items = [post]
        if items:
            sig = "|".join(x.code for x in items)
            if sig not in seen_sigs:
                seen_sigs.add(sig)
                groups.append(ThreadGroup(items=items))
    return groups, pinfo if isinstance(pinfo, dict) else {}


def parse_saved_connection(conn: dict[str, Any]) -> tuple[list[ThreadGroup], dict[str, Any]]:
    return parse_media_connection(conn)


def extract_collection_from_html(
    html: str, *, connection_key: str = "saved_media"
) -> tuple[list[ThreadGroup], dict[str, Any]]:
    """Extract first-screen collection posts and page_info from `/saved` or `/liked` SSR."""
    marker = f'"{connection_key}"'
    scripts = re.findall(r"<script[^>]*data-sjs[^>]*>(.*?)</script>", html, flags=re.DOTALL)
    for s in scripts:
        if marker not in s:
            continue
        try:
            data = json.loads(s)
        except Exception:
            continue
        conn = find_media_connection(data, connection_key=connection_key)
        if conn is not None:
            return parse_media_connection(conn)
    return extract_threads_from_html(html), extract_media_page_info(html)


def extract_saved_media_from_html(html: str) -> tuple[list[ThreadGroup], dict[str, Any]]:
    """Extract first-screen saved posts and page_info from `/saved` SSR `<script data-sjs>`."""
    return extract_collection_from_html(html, connection_key="saved_media")


def extract_liked_media_from_html(html: str) -> tuple[list[ThreadGroup], dict[str, Any]]:
    """Extract first-screen liked posts and page_info from `/liked` SSR `<script data-sjs>`."""
    return extract_collection_from_html(html, connection_key="liked_media")


def parse_search_graphql_edges(res: dict[str, Any]) -> list[ThreadGroup]:
    edges = ((res.get("data") or {}).get("searchResults") or {}).get("edges") or []
    parsed_groups: list[ThreadGroup] = []
    seen_sigs: set[str] = set()
    for edge in edges:
        if not isinstance(edge, dict):
            continue
        node = edge.get("node") or {}
        titems = (
            (node.get("thread") or {}).get("thread_items")
            or node.get("thread_items")
            or []
        )
        items = parse_thread_items_list(titems)
        if items:
            sig = "|".join(x.code for x in items)
            if sig not in seen_sigs:
                seen_sigs.add(sig)
                parsed_groups.append(ThreadGroup(items=items))
    return parsed_groups


def filter_groups(
    groups: list[ThreadGroup],
    terms: list[str] | None,
    *,
    require_all: bool = False,
) -> list[ThreadGroup]:
    if not terms:
        return groups
    matched: list[ThreadGroup] = []
    for grp in groups:
        combined = "\n".join(x.text for x in grp.items).lower()
        checks = [
            (t.lower() in combined) or (to_traditional_hint(t).lower() in combined)
            for t in terms
        ]
        if all(checks) if require_all else any(checks):
            matched.append(grp)
    return matched


def extract_ld_post(html: str) -> PostDetail | None:
    """Extract main SocialMediaPosting and featured comments from JSON-LD."""
    for m in re.finditer(r"<script[^>]*ld\+json[^>]*>(.*?)</script>", html, flags=re.DOTALL):
        try:
            data = json.loads(m.group(1))
        except Exception:
            continue
        ent = data.get("mainEntity") if isinstance(data, dict) else None
        if not isinstance(ent, dict) or ent.get("@type") != "SocialMediaPosting":
            continue
        author = ent.get("author") or {}
        username = str(
            author.get("alternateName")
            or (author.get("identifier") or {}).get("value")
            or "?"
        )
        code = str((ent.get("identifier") or {}).get("value") or "")
        stats: dict[str, int] = {}
        for st in ent.get("interactionStatistic") or []:
            itype = str(st.get("interactionType") or "")
            cnt = int(st.get("userInteractionCount") or 0)
            if "LikeAction" in itype:
                stats["likes"] = cnt
            elif "CommentAction" in itype:
                stats["replies"] = cnt
            elif "ShareAction" in itype:
                stats["reposts"] = cnt
            elif "ViewAction" in itype:
                stats["views"] = cnt

        images = [
            Media(url=str(img["url"]), kind="image")
            for img in (ent.get("image") or [])
            if isinstance(img, dict) and img.get("url")
        ]

        comments: list[Comment] = []
        for c in ent.get("comment") or []:
            if not isinstance(c, dict):
                continue
            c_auth = c.get("author") or {}
            c_user = str(c_auth.get("alternateName") or c_auth.get("name") or "?")
            c_likes = 0
            c_st = c.get("interactionStatistic")
            if isinstance(c_st, dict):
                c_likes = int(c_st.get("userInteractionCount") or 0)
            elif isinstance(c_st, list):
                for s in c_st:
                    if isinstance(s, dict) and "LikeAction" in str(s.get("interactionType") or ""):
                        c_likes = int(s.get("userInteractionCount") or 0)
            c_imgs = [
                Media(url=str(i["url"]), kind="image")
                for i in (c.get("image") or [])
                if isinstance(i, dict) and i.get("url")
            ]
            comments.append(
                Comment(
                    username=c_user,
                    text=str(c.get("text") or "").strip(),
                    timestamp=str(c.get("dateCreated") or ""),
                    likes=c_likes,
                    url=str(c.get("url") or ""),
                    media=c_imgs,
                )
            )

        post = Post(
            code=code,
            pk="",
            author=Author(username=username, full_name=str(author.get("name") or "")),
            text=str(ent.get("articleBody") or ent.get("headline") or "").strip(),
            timestamp=str(ent.get("datePublished") or ent.get("dateCreated") or ""),
            url=str(ent.get("url") or f"https://www.threads.com/@{username}/post/{code}"),
            metrics=Metrics(
                likes=stats.get("likes", 0),
                replies=stats.get("replies", 0),
                reposts=stats.get("reposts", 0),
                views=stats.get("views", 0),
            ),
            media=images,
        )
        return PostDetail(post=post, comments=comments)
    return None


def find_parent_posts(groups: list[ThreadGroup], target_code: str) -> list[Post]:
    """Return upstream parent posts when target_code is a reply inside a thread chain."""
    if not target_code or not groups:
        return []
    for grp in groups:
        for idx, item in enumerate(grp.items):
            if item.code == target_code and idx > 0:
                return grp.items[:idx]
    return []
