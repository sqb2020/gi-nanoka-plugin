#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
圣遗物截图脚本 - Selenium 版本（纯 DOM 交互）
功能：从 https://gi.nanoka.cc/artifact 获取圣遗物列表，
      逐个页面 https://gi.nanoka.cc/artifact/{id} 截取全页面截图
      支持 --update-list 增量模式

使用方法：
  python screenshot_artifact.py
  python screenshot_artifact.py --update-list file.json

环境要求：
  pip install selenium
"""

import io
import json
import os
import sys
import time
import urllib.request

# 设置标准输出编码为 UTF-8，避免 Windows GBK 终端打印 Unicode 字符时报错
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
elif hasattr(sys.stdout, 'buffer'):
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

from selenium_helper import (
    _get_config,
    capture_full_page_screenshot,
    create_driver,
    sanitize_filename,
    scroll_to_bottom,
    wait_for_page_ready,
    wait_for_selector,
)

# ============================================================
# 配置区域
# ============================================================
BASE_URL = "https://gi.nanoka.cc/artifact"
OUTPUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "artifact")
HEADLESS = True
WINDOW_WIDTH = 1920
WINDOW_HEIGHT = 1080
# ============================================================

# ============================================================
# CDN 数据源（与 JS 更新器同一数据源）
# 某些圣遗物在 CDN JSON 有数据、详情页可访问，但列表页 DOM 不渲染其链接，
# 导致纯 DOM 抓取漏掉它们 → 截不到 → 更新器反复报告「新增」。
# 改为优先从 CDN 取清单，避免依赖列表页渲染。
# ============================================================
MANIFEST_URL = "https://static.nanoka.cc/manifest.json"
CDN_BASE = "https://static.nanoka.cc/gi"


def _fetch_json(url, timeout=15):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def fetch_artifacts_from_cdn():
    """从 CDN JSON 获取圣遗物清单，返回 [{id, displayName}] 或 None。

    displayName 用 set 第一项的 name.{lang}（lang 取自 config.screenshot.language，
    默认 zh），与 JS 更新器 parseArtifactItems 的名称提取逻辑一致，
    确保截图保存的文件夹名能与 JS 端的本地目录比对匹配。
    """
    manifest = _fetch_json(MANIFEST_URL)
    latest = (manifest.get("gi") or {}).get("latest")
    if not latest:
        print("  CDN manifest 未找到 gi.latest")
        return None
    data = _fetch_json(f"{CDN_BASE}/{latest}/artifact.json")
    language = _get_config().get("screenshot", {}).get("language", "zh")
    results = []
    for key, item in data.items():
        item_id = str(item.get("id") or key)
        display_name = item_id
        set_values = list((item.get("set") or {}).values())
        if set_values:
            name_obj = set_values[0].get("name") or {}
            display_name = (name_obj.get(language) or name_obj.get("zh")
                            or name_obj.get("en") or display_name)
        results.append({"id": item_id, "displayName": display_name or item_id})
    return results


def main():
    # ---------- 解析命令行参数 ----------
    update_list_file = None
    args = sys.argv[1:]
    for idx, arg in enumerate(args):
        if arg == "--update-list" and idx + 1 < len(args):
            update_list_file = args[idx + 1]
            break

    # ---------- 2. 准备 Chrome ----------
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    driver = create_driver(headless=HEADLESS, window_width=WINDOW_WIDTH, window_height=WINDOW_HEIGHT)

    try:
        # ---------- 3. 获取圣遗物列表 ----------
        # 优先从 CDN JSON 获取（与 JS 更新器同一数据源，覆盖列表页不渲染的条目），
        # 失败再回退到列表页 DOM 抓取。
        print("正在获取圣遗物列表...")
        artifacts = None
        try:
            artifacts = fetch_artifacts_from_cdn()
            if artifacts:
                print(f"  从 CDN 获取到 {len(artifacts)} 个圣遗物")
        except Exception as e:
            print(f"  CDN 获取失败: {e}")

        if not artifacts:
            print("  回退到 DOM 抓取...")
            driver.get(BASE_URL)
            wait_for_page_ready(driver)
            wait_for_selector(driver, "a[href^='/artifact/']", timeout=60)

            artifacts = driver.execute_script("""
                const results = [];
                const seen = new Set();
                const allLinks = document.querySelectorAll('a');
                for (const link of allLinks) {
                    const href = link.getAttribute('href') || '';
                    if (!href.startsWith('/artifact/')) continue;
                    const id = href.replace('/artifact/', '').replace(/\\/$/, '');
                    if (!id || id === 'artifact' || seen.has(id)) continue;
                    seen.add(id);
                    let displayName = '';
                    const img = link.querySelector('img');
                    if (img) displayName = img.getAttribute('alt') || '';
                    if (!displayName) displayName = link.textContent ? link.textContent.trim() : '';
                    results.push({ id, displayName: displayName || id });
                }
                return results;
            """)

        print(f"共找到 {len(artifacts)} 个圣遗物\n")

        # 过滤增量圣遗物
        target_artifacts = artifacts
        if update_list_file and os.path.exists(update_list_file):
            try:
                with open(update_list_file, "r", encoding="utf-8") as f:
                    update_data = json.load(f)
                update_ids = {a["id"] for a in update_data.get("artifacts", [])}
                target_artifacts = [a for a in artifacts if a["id"] in update_ids]
                print(f"[增量模式] 仅更新 {len(target_artifacts)} 个圣遗物\n")
            except Exception as e:
                print(f"[增量模式] 读取更新列表失败: {e}")

        # ---------- 4. 逐个截图 ----------
        success = 0
        failed = 0
        skipped = 0

        for i, art in enumerate(target_artifacts, start=1):
            folder_name = (art["displayName"] if art["displayName"] and art["displayName"] != art["id"]
                           else art["id"])
            folder_name = sanitize_filename(folder_name)

            artifact_dir = os.path.join(OUTPUT_DIR, folder_name)
            screenshot_file = os.path.join(artifact_dir, f"{folder_name}.png")

            if os.path.exists(screenshot_file) and os.stat(screenshot_file).st_size > 1024:
                print(f"[{i}/{len(target_artifacts)}] 跳过 {folder_name}（已完成）")
                skipped += 1
                continue

            print(f"\n[{i}/{len(target_artifacts)}] {folder_name}")
            os.makedirs(artifact_dir, exist_ok=True)

            url = f"{BASE_URL}/{art['id']}"
            print(f"  访问: {url}")

            try:
                driver.get(url)
                # 等待页面内容加载
                wait_for_page_ready(driver)
                wait_for_selector(driver, "img[alt]", timeout=60)

                # 滚动页面触发懒加载
                scroll_to_bottom(driver, step_delay_ms=1200, max_stale=6, final_wait=2)

                capture_full_page_screenshot(driver, screenshot_file)

                file_size = os.stat(screenshot_file).st_size
                print(f"  成功 ({file_size / 1024:.1f} KB)")
                success += 1

            except Exception as e:
                print(f"  失败: {e}")
                failed += 1

            time.sleep(1.6)

        print("\n=== 汇总 ===")
        print(f"总计:    {len(target_artifacts)}")
        print(f"成功:    {success}")
        print(f"跳过:    {skipped}")
        print(f"失败:    {failed}")
        print(f"输出:    {os.path.abspath(OUTPUT_DIR)}")

    except Exception as e:
        print(f"\n发生错误: {e}")
        import traceback
        traceback.print_exc()

    finally:
        driver.quit()


if __name__ == "__main__":
    main()

