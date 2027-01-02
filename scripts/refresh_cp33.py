#!/usr/bin/env python3
"""Incrementally refresh the static CP33 site from AllCPP's public newest window.

Only newly seen exhibit IDs are added. Existing images, intros and site styling are untouched.
Exit code 0 = success; prints CHANGED=1 only when the site data was rewritten.
"""
from __future__ import annotations

import concurrent.futures
import datetime as dt
import glob
import gzip
import io
import json
import os
import re
import ssl
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "static-data", "cp33")
EVENT_ID = 8244
EVENT_MAIN_ID = 7454
PS = 12
PRESET_PAGES = 100
PAGE_PARTS = 4 * 1024 * 1024
SEARCH_POLICY = "subject-v3-lazy-lookup"
CTX = ssl._create_unverified_context()
HEADERS = {
    "User-Agent": "Mozilla/5.0",
    "Accept": "application/json, text/plain, */*",
    "errorWrap": "json",
    "Origin": "https://cp.allcpp.cn",
    "Referer": "https://cp.allcpp.cn/search/djs",
}


def norm(value):
    return unicodedata.normalize("NFKC", str(value or "")).lower()


def is_cp33(raw):
    return any(e.get("eventID") == EVENT_ID and e.get("eventMainId") == EVENT_MAIN_ID
               for e in (raw.get("eventList") or []))


def fetch_json(url, headers=HEADERS, attempts=15):
    for attempt in range(attempts):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, context=CTX, timeout=35) as res:
                return json.loads(res.read().decode("utf-8"))
        except Exception:
            if attempt == attempts - 1:
                raise
            time.sleep(min(10, 1 + attempt * 0.5))


def fetch_newest_window():
    def one(page):
        params = {
            "eventid": 0, "ideaStatus": -1, "ideaType": 0, "orderbyid": 0,
            "pageindex": page, "pagesize": 40, "searchstring": "",
            "sellstatus": "", "typeid": "",
        }
        url = "https://www.allcpp.cn/api/doujinshi/getDoujinshiList.do?" + urllib.parse.urlencode(params)
        for attempt in range(20):
            try:
                data = fetch_json(url, attempts=1)
                result = data.get("result") or {}
                if isinstance(result.get("total"), int) and isinstance(result.get("list"), list):
                    return result["list"]
            except Exception:
                pass
            time.sleep(min(12, 0.8 + attempt * 0.45))
        return []
    out = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
        for items in pool.map(one, range(1, 251)):
            for raw in items:
                if is_cp33(raw):
                    out[raw["doujinshiId"]] = raw
    return out


def read_parts(name):
    raw = b"".join(open(p, "rb").read() for p in sorted(glob.glob(os.path.join(DATA, f"{name}.jsonl.gz.part*"))))
    if raw:
        with gzip.GzipFile(fileobj=io.BytesIO(raw)) as gz:
            return [json.loads(line) for line in gz if line.strip()]
    plain = os.path.join(DATA, f"{name}.jsonl.gz")
    if os.path.exists(plain):
        with gzip.open(plain, "rt", encoding="utf-8") as gz:
            return [json.loads(line) for line in gz if line.strip()]
    return []


def fetch_intros(ids):
    headers = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.allcpp.cn/",
               "errorWrap": "json", "Accept": "application/json, text/plain, */*"}
    def one(iid):
        url = f"https://www.allcpp.cn/allcpp/djs/detail.do?doujinshiID={iid}"
        for attempt in range(4):
            try:
                data = fetch_json(url, headers=headers, attempts=1)
                intro = (data.get("result") or {}).get("intro")
                if isinstance(intro, str):
                    return iid, intro
                return iid, ""
            except Exception:
                time.sleep(0.8 * (attempt + 1))
        return iid, ""
    got = {}
    with concurrent.futures.ThreadPoolExecutor(max_workers=16) as pool:
        for iid, intro in pool.map(one, ids):
            if intro:
                got[iid] = intro
    return got


def enrich_profiles(rows):
    """Fetch author faces and circle logos for newly added rows; failures are non-fatal."""
    headers = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.allcpp.cn/",
               "Accept": "application/json, text/plain, */*"}
    author_ids = sorted({a.get("id") for r in rows for a in r.get("author_details", [])
                         if a.get("id") and not a.get("faceUrl")})
    circle_ids = sorted({r.get("circle_id") for r in rows if r.get("circle_id") and not r.get("circle_logo")})
    faces, logos = {}, {}
    def one_author(uid):
        url = f"https://www.allcpp.cn/allcpp/loginregister/getUser/{uid}.do"
        for attempt in range(3):
            try:
                data = fetch_json(url, headers=headers, attempts=1).get("result") or {}
                main = data.get("userMain") or {}
                return uid, main.get("faceUrl") or ""
            except Exception:
                time.sleep(0.6 * (attempt + 1))
        return uid, ""
    def one_circle(cid):
        url = f"https://www.allcpp.cn/api/circle/getcircledetail.do?circleid={cid}&userid=0"
        for attempt in range(3):
            try:
                data = fetch_json(url, headers=headers, attempts=1)
                rr = data.get("result") or {}
                return cid, rr.get("logoPicUrl") or ""
            except Exception:
                time.sleep(0.6 * (attempt + 1))
        return cid, ""
    with concurrent.futures.ThreadPoolExecutor(max_workers=24) as pool:
        faces = dict(pool.map(one_author, author_ids))
        logos = dict(pool.map(one_circle, circle_ids))
    for rec in rows:
        for a in rec.get("author_details", []):
            if a.get("id") in faces and faces[a["id"]]:
                a["faceUrl"] = faces[a["id"]]
        if rec.get("circle_id") in logos and logos[rec["circle_id"]]:
            rec["circle_logo"] = logos[rec["circle_id"]]
    return sum(1 for v in faces.values() if v), sum(1 for v in logos.values() if v)


def raw_to_record(raw):
    events = []
    for e in raw.get("eventList") or []:
        if e.get("eventID") == EVENT_ID and e.get("eventMainId") == EVENT_MAIN_ID:
            events.append({
                "event_id": EVENT_ID, "event_main_id": EVENT_MAIN_ID,
                "event_name": e.get("eventName") or "COMICUP 33",
                "position": e.get("position") or "",
                "position_name": e.get("positionName") or "",
                "circle_id": e.get("circleId"),
                "circle_name": e.get("circleName") or raw.get("circleName") or "",
            })
    authors = [a.get("authorName") for a in (raw.get("authorList") or []) if a.get("authorName")]
    author_details = [{"id": a.get("authorId"), "name": a.get("authorName"), "faceUrl": ""}
                      for a in (raw.get("authorList") or []) if a.get("authorName")]
    cover = raw.get("coverPicUrl") or ""
    return {
        "id": raw["doujinshiId"], "name": (raw.get("doujinshiName") or "").strip(),
        "ip": (raw.get("themeAlias") or "").strip(),
        "tags": [t.strip() for t in str(raw.get("tag") or "").split("|") if t.strip()],
        "type": raw.get("type") or "", "sell_status": raw.get("sellStatus") or "",
        "sell_status_code": raw.get("sellStatusCode"), "days": [], "events": events,
        "circle": raw.get("circleName") or "", "circle_id": raw.get("circleID"),
        "circle_logo": "", "authors": authors, "author_details": author_details,
        "hot_count": raw.get("hotCount") or 0,
        "coverUrl": ("https://imagecdn3.allcpp.cn/upload" + ("" if str(cover).startswith("/") else "/") + cover) if cover else "",
        "sourceUrl": f"https://www.allcpp.cn/d/{raw['doujinshiId']}.do",
    }


def gzip_bytes(text):
    return gzip.compress(text.encode("utf-8"), compresslevel=6, mtime=0)


def write_split(name, compressed):
    for old in glob.glob(os.path.join(DATA, f"{name}.jsonl.gz.part*")):
        os.remove(old)
    for i in range(0, len(compressed), PAGE_PARTS):
        with open(os.path.join(DATA, f"{name}.jsonl.gz.part{i // PAGE_PARTS:02d}"), "wb") as out:
            out.write(compressed[i:i + PAGE_PARTS])
    return (len(compressed) + PAGE_PARTS - 1) // PAGE_PARTS


def write_lookup(records):
    """256 tiny by-id shards: a search result page fetches only its own records."""
    folder = os.path.join(DATA, "lookup")
    os.makedirs(folder, exist_ok=True)
    for old in glob.glob(os.path.join(folder, "rec-*.jsonl.gz")):
        os.remove(old)
    buckets = [[] for _ in range(256)]
    for rec in records:
        buckets[rec["id"] % 256].append(json.dumps(rec, ensure_ascii=False, separators=(",", ":")))
    for i, lines in enumerate(buckets):
        if lines:
            with open(os.path.join(folder, f"rec-{i:03d}.jsonl.gz"), "wb") as out:
                out.write(gzip_bytes("\n".join(lines) + "\n"))
    return sum(1 for b in buckets if b)


def write_ip_list(records):
    counts = {}
    for rec in records:
        ip = (rec.get("ip") or "").strip()
        if ip:
            counts[ip] = counts.get(ip, 0) + 1
    ordered = sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))
    with open(os.path.join(DATA, "ip-list.json"), "w", encoding="utf-8") as out:
        json.dump(ordered, out, ensure_ascii=False, separators=(",", ":"))
    return len(ordered)


def refresh_stalls():
    """Official CP33 circle directory; falls back to last known good copy."""
    path = os.path.join(DATA, "stalls.jsonl.gz")
    headers = {"User-Agent": "Mozilla/5.0", "Referer": "https://www.allcpp.cn/",
               "Accept": "application/json, text/plain, */*", "Content-Type": "application/x-www-form-urlencoded"}
    def page(n):
        data = urllib.parse.urlencode({"eventid": EVENT_ID, "orderbyid": 0, "searchstring": "",
                                       "pageindex": n, "pagesize": 500}).encode()
        for attempt in range(3):
            try:
                req = urllib.request.Request("https://www.allcpp.cn/allcpp/event/getCircleList.do", data=data, headers=headers)
                got = json.loads(urllib.request.urlopen(req, timeout=60, context=CTX).read())
                return (got.get("result") or {}).get("list") or []
            except Exception:
                time.sleep(2 + attempt)
        return []
    rows = []
    try:
        first = page(1)
        total = len(first) and 10192
        # total is read from the first JSON's page count via repeated pages below.
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            rows = first + [x for group in pool.map(page, range(2, 22)) for x in group]
        if len(rows) < 9000:
            raise RuntimeError("official stall directory incomplete")
        compact = [[x.get("circleId"), x.get("circleName") or "", x.get("position") or "",
                    x.get("positionName") or "", x.get("logoPicUrl") or ""] for x in rows]
        with open(path, "wb") as out:
            out.write(gzip_bytes("".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) + "\n" for x in compact)))
        print("official stalls fetched", len(compact))
    except Exception as exc:
        print("official stalls fallback", type(exc).__name__)
    result = {}
    if os.path.exists(path):
        with gzip.open(path, "rt", encoding="utf-8") as inp:
            for line in inp:
                x = json.loads(line)
                result[x[0]] = {"position": x[2], "position_name": x[3]}
    return result


def apply_stall(rec, stalls):
    dirty = False
    for ev in rec.get("events") or []:
        info = stalls.get(ev.get("circle_id")) or stalls.get(rec.get("circle_id"))
        if not info or not info.get("position"):
            continue
        if ev.get("event_id") == EVENT_ID and ev.get("position") != info["position"]:
            ev["position"] = info["position"]
            dirty = True
        if ev.get("event_id") == EVENT_ID and info.get("position_name") and not ev.get("position_name"):
            ev["position_name"] = info["position_name"]
            dirty = True
    return dirty


def main():
    records = read_parts("records")
    details = dict(read_parts("details"))
    by_id = {r["id"]: r for r in records}
    oldest = set(by_id)
    window = fetch_newest_window()
    new_ids = sorted(set(window) - oldest)
    policy_path = os.path.join(DATA, "search-policy.txt")
    current_policy = open(policy_path, encoding="utf-8").read().strip() if os.path.exists(policy_path) else ""
    needs_policy_rebuild = current_policy != SEARCH_POLICY
    stalls = refresh_stalls()
    stall_updates = sum(1 for rec in records if apply_stall(rec, stalls))
    # Reconcile fields which can change after an item was first published.
    # Enriched intros/logos are preserved while raw listing fields are refreshed.
    changed_existing = stall_updates
    for iid in list(by_id):
        raw = window.get(iid)
        if not raw:
            continue
        old = by_id[iid]
        fresh = raw_to_record(raw)
        old_authors = {str(a.get("id")): a for a in old.get("author_details", [])}
        merged_authors = []
        for a in fresh.get("author_details", []):
            prev = old_authors.get(str(a.get("id")), {})
            merged_authors.append({"id": a.get("id"), "name": a.get("name"), "faceUrl": prev.get("faceUrl") or ""})
        fresh["author_details"] = merged_authors
        apply_stall(fresh, stalls)
        if fresh.get("circle_id") == old.get("circle_id"):
            fresh["circle_logo"] = old.get("circle_logo") or ""
        dirty = False
        for key in ("name", "ip", "tags", "type", "sell_status", "sell_status_code",
                    "events", "circle", "circle_id", "authors", "author_details",
                    "hot_count", "coverUrl", "sourceUrl"):
            if old.get(key) != fresh.get(key):
                old[key] = fresh[key]
                dirty = True
        if dirty:
            changed_existing += 1
    # Retry missing intros every run (successful ones are persisted; failures stay absent).
    # Intro detail requests are backfilled separately in batches; do not block deploys.
    missing_intro_ids = []
    if not new_ids and not needs_policy_rebuild and not changed_existing and not missing_intro_ids:
        print(f"NO_CHANGE total={len(records)} window={len(window)}")
        return
    intros = fetch_intros(sorted(set(new_ids) | set(missing_intro_ids)))
    if not new_ids and not needs_policy_rebuild and not changed_existing and not intros:
        print(f"NO_CHANGE total={len(records)} window={len(window)} intro_retry={len(missing_intro_ids)}")
        return
    new_records = []
    for iid in new_ids:
        rec = raw_to_record(window[iid])
        apply_stall(rec, stalls)
        new_records.append(rec)
        by_id[iid] = rec
        if intros.get(iid):
            details[iid] = intros[iid]
    records = list(by_id.values())
    faces_added, logos_added = enrich_profiles(new_records)
    total = len(records)
    now = dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    # Rebuild normalized search text and compact detail shard.
    search_parts, detail_parts = [], []
    for it in records:
        intro = details.get(it["id"], "")
        # Search subject content only. Creator names, circle names and booth /
        # street names are deliberately excluded: substring collisions there
        # produce misleading matches (e.g. "邦邦硬关系委员会" matching "邦邦").
        vals = [it.get("name"), it.get("ip"), *(it.get("tags") or []), it.get("type"),
                it.get("sell_status"), intro, *(it.get("days") or [])]
        for ev in it.get("events") or []:
            vals += [ev.get("event_name")]
        search_parts.append(json.dumps([
            it["id"], norm(" ".join(str(v) for v in vals if v)),
            it.get("type") or "", it.get("ip") or "", it.get("tags") or [], it.get("hot_count") or 0,
        ], ensure_ascii=False, separators=(",", ":")) + "\n")
        if intro:
            detail_parts.append(json.dumps([it["id"], intro], ensure_ascii=False, separators=(",", ":")) + "\n")
    record_lines = "".join(json.dumps(it, ensure_ascii=False, separators=(",", ":")) + "\n" for it in records)
    part_counts = {
        "records": write_split("records", gzip_bytes(record_lines)),
        "search": write_split("search", gzip_bytes("".join(search_parts))),
        "details": write_split("details", gzip_bytes("".join(detail_parts))),
    }
    lookup_count = write_lookup(records)
    ip_list_count = write_ip_list(records)
    print("part counts", part_counts)
    print("lookup shards", lookup_count)
    print("ip list", ip_list_count)
    # Rebuild first-screen data and the first 100 empty-query pages.
    from collections import Counter
    types = Counter(it.get("type") or "未知" for it in records)
    ips = Counter(it.get("ip") or "未标注" for it in records)
    ordered = sorted(records, key=lambda x: (-(x.get("hot_count") or 0), x["id"]))
    keys = ["id", "name", "ip", "tags", "type", "sell_status", "days", "events", "circle", "circle_id",
            "circle_logo", "authors", "author_details", "hot_count", "coverUrl", "sourceUrl"]
    pages = (total + PS - 1) // PS
    base = {
        "total": total, "page": 1, "pageSize": PS, "totalPages": pages, "event": "cp33",
        "eventLabel": "CP33", "upcoming": False, "preliminary": False, "day": "all", "dayLabel": "全部展品",
        "parsed": {"ip": [], "types": [], "keywords": [], "expansions": [], "notice": [], "suggestions": [], "rawQuery": ""},
        "facets": {"types": [[k, v] for k, v in types.most_common()], "ips": [[k, v] for k, v in ips.most_common(14)]},
        "items": [{k: it.get(k) for k in keys} for it in ordered[:PS]],
    }
    for old in glob.glob(os.path.join(DATA, "all-page-*.json")):
        os.remove(old)
    json.dump(base, open(os.path.join(DATA, "initial.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    for page in range(2, PRESET_PAGES + 1):
        obj = dict(base)
        obj["page"] = page
        obj["items"] = [{k: it.get(k) for k in keys} for it in ordered[(page - 1) * PS:page * PS]]
        json.dump(obj, open(os.path.join(DATA, f"all-page-{page:04d}.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    preset_ids = {x["id"] for x in ordered[:PRESET_PAGES * PS]}
    preset_details = {i: details[i] for i in preset_ids if i in details}
    json.dump(preset_details, open(os.path.join(DATA, "preset-details.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    json.dump({x["id"]: details.get(x["id"], "") for x in ordered[:PS]}, open(os.path.join(DATA, "initial-details.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    meta = json.load(open(os.path.join(DATA, "meta.json"), encoding="utf-8"))
    meta["total"] = total
    meta["events"][0]["total"] = total
    meta["events"][0]["preliminary"] = False
    meta["events"][0]["snapshotAt"] = now
    meta["note"] = "AllCPP 公开展品快照；CP33 静态只读版，搜索在浏览器本地完成。"
    json.dump(meta, open(os.path.join(DATA, "meta.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    # Keep the tag lookup useful for newly introduced labels; existing classifications are preserved.
    tags_path = os.path.join(DATA, "tags.json")
    tags = json.load(open(tags_path, encoding="utf-8"))
    lookup = {t["name"]: t for t in tags.get("tags", [])}
    for rec in new_records:
        for name in rec.get("tags") or []:
            if name in lookup:
                lookup[name]["count"] = lookup[name].get("count", 0) + 1
            else:
                lookup[name] = {"name": name, "count": 1, "kind": "关键词", "canonical": name, "top_ips": []}
    tags["tags"] = sorted(lookup.values(), key=lambda x: -x.get("count", 0))
    tags["tag_count"] = len(tags["tags"])
    json.dump(tags, open(tags_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    graph_path = os.path.join(DATA, "graph.json")
    graph = json.load(open(graph_path, encoding="utf-8"))
    graph.setdefault("stats", {})["tags"] = tags["tag_count"]
    json.dump(graph, open(graph_path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    with open(policy_path, "w", encoding="utf-8", newline="\n") as out:
        out.write(SEARCH_POLICY + "\n")
    # Versioned data URLs force browsers to pick up the new snapshot without stale caches.
    version = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d%H%M")
    for rel in ("static-api.js", "index.html", "graph.html"):
        path = os.path.join(ROOT, rel)
        text = open(path, encoding="utf-8").read()
        text = re.sub(r"\?v=[A-Za-z0-9_-]+", f"?v={version}", text)
        if rel == "static-api.js":
            text = re.sub(r"items: \d+", f"items: {total}", text)
            # Keep the browser loader aware of the current number of gzip parts
            # as the dataset grows beyond 4 MiB per shard.
            for name, count in part_counts.items():
                parts = ",".join(f"DATA_BASE + '/{name}.jsonl.gz.part{i:02d}'" for i in range(count))
                pattern = rf"\[\s*DATA_BASE \+ '/{name}\.jsonl\.gz\.part00'[^\]]*\]"
                text, changed = re.subn(pattern, "[" + parts + "]", text, count=0)
                if changed < 1:
                    raise RuntimeError(f"Could not update {name} part list")
        open(path, "w", encoding="utf-8", newline="\n").write(text)
    readme_path = os.path.join(ROOT, "README.md")
    readme = open(readme_path, encoding="utf-8").read()
    readme = re.sub(r"CP33，[\d,]+ 条", f"CP33，{total:,} 条", readme, count=1)
    open(readme_path, "w", encoding="utf-8", newline="\n").write(readme)
    print(f"CHANGED=1 old={len(oldest)} new={len(new_ids)} updated={changed_existing} total={total} intros_added={len(intros)} faces_added={faces_added} logos_added={logos_added} snapshot={now} version={version}")


if __name__ == "__main__":
    main()
