from __future__ import annotations

import datetime as dt
import argparse
import gzip
import hashlib
import html
import ipaddress
import json
import os
import re
import socket
import subprocess
import tempfile
import time
import urllib.parse
import xml.etree.ElementTree as ET
from pathlib import Path

import requests
import trafilatura
from azure.identity import DefaultAzureCredential
from azure.storage.blob import BlobServiceClient, ContentSettings, generate_blob_sas, BlobSasPermissions
from defusedxml.ElementTree import fromstring
from lxml import html as lhtml

FEED_URL = "https://lqdev.me/resources/read-later/index.rss"
ACCOUNT = os.environ.get("READ_LATER_STORAGE_ACCOUNT", "")
STATE = "state.json.gz"
OUTPUT = "latest.epub"
MAX_FEED_BYTES = 2 * 1024 * 1024
MAX_ARTICLE_BYTES = 5 * 1024 * 1024
MAX_CHAPTER_BYTES = 512 * 1024
MAX_STATE_BYTES = 32 * 1024 * 1024
MAX_BOOK_BYTES = 16 * 1024 * 1024
NS = {"q": "https://lqdev.me/resources/read-later/"}
SAFE_TAGS = {"h2", "h3", "h4", "p", "ul", "ol", "li", "blockquote", "pre", "code", "em", "strong", "a", "br"}
DROP_TAGS = {"script", "style", "iframe", "object", "embed", "form", "input", "button", "img", "video", "audio"}

def utcnow() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)

def safe_url(value: str) -> str:
    p = urllib.parse.urlsplit(value)
    if p.scheme not in ("http", "https") or not p.hostname or p.username or p.password or p.port not in (None, 80, 443):
        raise ValueError("Feed contains an unsafe URL")
    return value

def validate_public_destination(value: str) -> str:
    safe_url(value)
    p = urllib.parse.urlsplit(value)
    for result in socket.getaddrinfo(p.hostname, p.port or (443 if p.scheme == "https" else 80), type=socket.SOCK_STREAM):
        ip = ipaddress.ip_address(result[4][0])
        if not ip.is_global:
            raise ValueError("URL resolves to a non-public address")
    return value

def read_feed() -> list[dict]:
    response = requests.get(FEED_URL, timeout=(5, 15), stream=True, headers={"User-Agent": "ReadLaterEpub/1.0"})
    response.raise_for_status()
    raw = bytearray()
    for chunk in response.iter_content(65536):
        raw.extend(chunk)
        if len(raw) > MAX_FEED_BYTES:
            raise ValueError("Read Later feed exceeds the size limit")
    root = fromstring(bytes(raw))
    if root.tag != "rss" or root.find("channel") is None:
        raise ValueError("Read Later feed is invalid")
    channel = root.find("channel")
    expected = channel.find(f"{{{NS['q']}}}count")
    items = []
    seen = set()
    for item in channel.findall("item"):
        url = safe_url(item.findtext("link", ""))
        guid = item.findtext("guid", "")
        date = item.findtext("pubDate", "")
        title = item.findtext("title", "").strip() or url
        if not guid or guid in seen:
            raise ValueError("Read Later feed has missing or duplicate IDs")
        seen.add(guid)
        parsed_date = dt.datetime.strptime(date, "%a, %d %b %Y %H:%M:%S %Z").replace(tzinfo=dt.timezone.utc)
        items.append({"url": url, "guid": guid, "title": title, "date": parsed_date.isoformat()})
    if expected is None or int(expected.text or "-1") != len(items):
        raise ValueError("Read Later feed count does not match its items")
    return items

def clean_html(content: str, url: str) -> str:
    root = lhtml.fragment_fromstring(content, create_parent="div")
    for node in list(root.iter()):
        if node.tag not in SAFE_TAGS:
            if node is not root:
                if node.tag in DROP_TAGS:
                    node.drop_tree()
                else:
                    node.drop_tag()
            continue
        href = node.get("href") if node.tag == "a" else None
        node.attrib.clear()
        if node.tag == "a" and href:
            resolved = urllib.parse.urljoin(url, href)
            if urllib.parse.urlsplit(resolved).scheme in ("http", "https"):
                node.set("href", resolved)
    output = lhtml.tostring(root, encoding="unicode", method="html")
    return output[5:-6] if output.startswith("<div>") else output

def fetch_article(url: str) -> tuple[str, str]:
    current = url
    for _ in range(4):
        validate_public_destination(current)
        response = requests.get(current, timeout=(5, 20), stream=True, allow_redirects=False,
                                headers={"User-Agent": "ReadLaterEpub/1.0"})
        if response.is_redirect:
            current = urllib.parse.urljoin(current, response.headers.get("Location", ""))
            continue
        response.raise_for_status()
        body = bytearray()
        for chunk in response.iter_content(65536):
            body.extend(chunk)
            if len(body) > MAX_ARTICLE_BYTES:
                raise ValueError("Article exceeds size limit")
        text = trafilatura.extract(bytes(body), url=current, output_format="html", include_comments=False,
                                   include_tables=True, include_formatting=True)
        if not text:
            raise ValueError("No readable article content")
        cleaned = clean_html(text, current)
        if len(cleaned.encode("utf-8")) > MAX_CHAPTER_BYTES:
            raise ValueError("Extracted chapter exceeds size limit")
        return cleaned, current
    raise ValueError("Too many article redirects")

def clients():
    if not ACCOUNT:
        raise RuntimeError("The Read Later storage account setting is unavailable.")
    credential = DefaultAzureCredential()
    service = BlobServiceClient(f"https://{ACCOUNT}.blob.core.windows.net", credential=credential)
    return service, service.get_container_client("read-later"), service.get_container_client("feeds")

def probe():
    _, cache, feeds = clients()
    marker = f"probe/{hashlib.sha256(os.urandom(24)).hexdigest()}"
    for container in (cache, feeds):
        blob = container.get_blob_client(marker)
        payload = os.urandom(32)
        blob.upload_blob(payload, overwrite=False)
        if blob.download_blob().readall() != payload:
            raise RuntimeError("Azure blob probe returned unexpected data")
        blob.delete_blob()
    print("Read Later storage access probe passed.")

def read_state(container) -> dict:
    blob = container.get_blob_client(STATE)
    try:
        data = blob.download_blob().readall()
        return json.loads(gzip.decompress(data))
    except Exception as ex:
        if getattr(ex, "status_code", None) == 404:
            return {"schema": 1, "items": {}}
        raise

def write_state(container, state: dict):
    raw = gzip.compress(json.dumps(state, ensure_ascii=False, separators=(",", ":")).encode(), mtime=0)
    if len(raw) > MAX_STATE_BYTES:
        raise ValueError("Cache exceeds state size limit")
    container.upload_blob(STATE, raw, overwrite=True, content_settings=ContentSettings(content_type="application/gzip"))

def sanitize_retry(entry: dict):
    entry["attempts"] = entry.get("attempts", 0) + 1
    entry["retryAt"] = (utcnow() + dt.timedelta(days=1)).isoformat()
    entry["html"] = f'<p>Article retrieval failed. <a href="{html.escape(entry["url"], quote=True)}">Open the original article.</a></p>'
    entry["status"] = "fallback"

def make_book(items: list[dict], path: Path):
    chapters = []
    for item in reversed(items):
        body = item.get("html", "")
        chapters.append(f'<h1 id="{item["guid"]}">{html.escape(item["title"])}</h1><p><a href="{html.escape(item["url"], quote=True)}">Original article</a> · Saved {html.escape(item["date"])}</p>{body}')
    document = '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Read Later</title></head><body>' + "".join(chapters) + "</body></html>"
    source = path / "book.html"
    source.write_text(document, encoding="utf-8")
    subprocess.run(["pandoc", str(source), "--from=html", "--to=epub3", "--split-level=1", "--toc", "--toc-depth=1",
                    "--metadata", "lang:en", "--output", "latest.epub"], cwd=path, check=True)
    epub = path / "latest.epub"
    if not epub.exists() or epub.stat().st_size > MAX_BOOK_BYTES:
        raise ValueError("Generated EPUB is missing or exceeds size limit")
    return epub

def active_editions(editions: list[dict], active_guids: set[str], now: dt.datetime) -> list[dict]:
    eligible = []
    for edition in editions:
        created = dt.datetime.fromisoformat(edition["created"])
        if now - created < dt.timedelta(days=5) and set(edition["guids"]).issubset(active_guids):
            eligible.append(edition)
    eligible.sort(key=lambda edition: edition["created"], reverse=True)
    return eligible[:5]

def publish_editions(feed_container, read_container, epub: Path | None, items: list[dict], service, state: dict):
    now = utcnow()
    active = {item["guid"] for item in items}
    editions = list(state.get("editions", []))
    if epub is not None:
        data = epub.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        blob_name = f"read-later/editions/{now:%Y%m%dT%H%M%SZ}-{digest[:12]}.epub"
        edition_blob = read_container.get_blob_client(blob_name)
        edition_blob.upload_blob(data, overwrite=False,
            content_settings=ContentSettings(content_type="application/epub+zip"))
        read_container.get_blob_client(OUTPUT).upload_blob(data, overwrite=True,
            content_settings=ContentSettings(content_type="application/epub+zip", cache_control="private, no-store"))
        editions.append({"digest": digest, "blob": blob_name, "created": now.isoformat(),
                         "guids": sorted(active), "length": len(data)})

    delegation = service.get_user_delegation_key(now - dt.timedelta(minutes=5), now + dt.timedelta(days=6))
    retained = active_editions(editions, active, now)
    old = [edition for edition in editions if edition not in retained]
    channel = ET.Element("channel")
    ET.SubElement(channel, "title").text = "Read Later EPUBs"
    ET.SubElement(channel, "link").text = "https://lqdev.me/resources/read-later/"
    ET.SubElement(channel, "description").text = "Private EPUB editions of the Read Later collection."
    for edition in editions:
        if edition not in retained:
            continue
        sas = generate_blob_sas(ACCOUNT, "read-later", edition["blob"], user_delegation_key=delegation,
                                permission=BlobSasPermissions(read=True), start=now-dt.timedelta(minutes=5),
                                expiry=now+dt.timedelta(days=5, hours=23), protocol="https")
        link = f"https://{ACCOUNT}.blob.core.windows.net/read-later/{edition['blob']}?{sas}"
        entry = ET.SubElement(channel, "item")
        ET.SubElement(entry, "title").text = f"Read Later EPUB — {edition['created'][:10]}"
        ET.SubElement(entry, "guid", {"isPermaLink": "false"}).text = edition["digest"]
        pub_date = dt.datetime.fromisoformat(edition["created"]).strftime("%a, %d %b %Y %H:%M:%S GMT")
        ET.SubElement(entry, "pubDate").text = pub_date
        ET.SubElement(entry, "link").text = link
        ET.SubElement(entry, "enclosure", {"url": link, "length": str(edition["length"]), "type": "application/epub+zip"})
    xml = ET.Element("rss", {"version": "2.0"})
    xml.append(channel)
    feed_container.upload_blob("read-later/index.xml", ET.tostring(xml, encoding="utf-8", xml_declaration=True),
                               overwrite=True, content_settings=ContentSettings(content_type="application/rss+xml"))
    state["editions"] = retained
    write_state(read_container, state)
    for edition in old:
        read_container.delete_blob(edition["blob"])

def main():
    items = read_feed()
    service, cache, feeds = clients()
    state = read_state(cache)
    active = {item["guid"]: item for item in items}
    state["items"] = {guid: entry for guid, entry in state.get("items", {}).items() if guid in active}
    new_count = 0
    failed_count = 0
    for item in items:
        entry = state["items"].get(item["guid"])
        if entry:
            entry.update(item)
            if entry.get("status") == "success" or entry.get("attempts", 0) >= 3:
                continue
            if entry.get("retryAt") and entry["retryAt"] > utcnow().isoformat():
                continue
        else:
            entry = {**item, "status": "pending", "attempts": 0}
        try:
            entry["html"], entry["finalUrl"] = fetch_article(item["url"])
            entry["status"] = "success"
            entry.pop("retryAt", None)
            new_count += 1
        except Exception:
            sanitize_retry(entry)
            failed_count += 1
        state["items"][item["guid"]] = entry
        write_state(cache, state)
        time.sleep(1)
    write_state(cache, state)
    if not items:
        empty = b'<?xml version="1.0"?><rss version="2.0"><channel><title>Read Later EPUBs</title><link>https://lqdev.me/resources/read-later/</link><description>Queue is empty.</description></channel></rss>'
        feeds.upload_blob("read-later/index.xml", empty, overwrite=True, content_settings=ContentSettings(content_type="application/rss+xml"))
        for edition in state.get("editions", []):
            cache.delete_blob(edition["blob"])
        state["editions"] = []
        write_state(cache, state)
        try:
            cache.delete_blob(OUTPUT)
        except Exception:
            pass
        return
    fingerprint = hashlib.sha256(json.dumps(
        [(item["guid"], item["title"], item["date"], state["items"][item["guid"]].get("html", "")) for item in items],
        ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()
    current = cache.get_blob_client(OUTPUT)
    recent_editions = active_editions(state.get("editions", []), {item["guid"] for item in items}, utcnow())
    needs_book = state.get("fingerprint") != fingerprint or not current.exists() or not recent_editions
    if needs_book:
        with tempfile.TemporaryDirectory(prefix="read-later-") as folder:
            epub = make_book([state["items"][item["guid"]] for item in items], Path(folder))
            result = subprocess.run(["java", "-jar", os.environ["EPUBCHECK_JAR"], str(epub)], capture_output=True, text=True)
            if result.returncode:
                raise RuntimeError("EPUB validation failed")
            publish_editions(feeds, cache, epub, items, service, state)
            state["fingerprint"] = fingerprint
            write_state(cache, state)
    else:
        publish_editions(feeds, cache, None, items, service, state)
    print(f"Read Later run complete. saved={len(items)} new={new_count} fallback={failed_count}")

if __name__ == "__main__":
    if os.sys.argv[1:] == ["--probe"]:
        probe()
    elif len(os.sys.argv) == 1:
        main()
    else:
        raise SystemExit("Supported argument: --probe")
