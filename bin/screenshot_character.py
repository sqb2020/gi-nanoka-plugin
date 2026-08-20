#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
角色截图脚本 - Selenium 版本
功能：从 https://gi.nanoka.cc/character 获取角色列表，
      然后逐个页面 https://gi.nanoka.cc/character/{id} 截取全页面截图
      支持 --update-list 增量模式

使用方法：
  python screenshot_character.py
  python screenshot_character.py --update-list file.json

环境要求：
  pip install selenium
"""

import io
import json
import os
import sys
import time

# 设置标准输出编码为 UTF-8，避免 Windows GBK 终端打印 Unicode 字符时报错
if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')
elif hasattr(sys.stdout, 'buffer'):
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8', errors='replace')

# 导入 Selenium 辅助模块
from selenium_helper import (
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
BASE_URL = "https://gi.nanoka.cc/character"
OUTPUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "character")
HEADLESS = True
WINDOW_WIDTH = 1920
WINDOW_HEIGHT = 1080
# ============================================================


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
    driver.execute_script("document.body.style.overflow = 'visible'")

    try:
        # ---------- 3. 获取角色列表 ----------
        print("正在加载角色列表...")
        driver.get(BASE_URL)
        # 等待角色列表加载
        wait_for_selector(driver, "a[href^='/character/']", timeout=60)

        characters = driver.execute_script("""
            const results = [];
            const seen = new Set();
            const allLinks = document.querySelectorAll('a');
            for (const link of allLinks) {
                const href = link.getAttribute('href') || '';
                if (!href.startsWith('/character/')) continue;
                const id = href.replace('/character/', '').replace(/\\/$/, '');
                if (!id || id === 'character' || seen.has(id)) continue;
                seen.add(id);
                let displayName = '';
                const img = link.querySelector('img');
                if (img) displayName = img.getAttribute('alt') || '';
                if (!displayName) displayName = link.textContent ? link.textContent.trim() : '';
                results.push({ id, displayName: displayName || id });
            }
            return results;
        """)

        print(f"共找到 {len(characters)} 个角色\n")

        # 过滤增量角色
        target_characters = characters
        if update_list_file and os.path.exists(update_list_file):
            try:
                with open(update_list_file, "r", encoding="utf-8") as f:
                    update_data = json.load(f)
                update_ids = {c["id"] for c in update_data.get("characters", [])}
                target_characters = [c for c in characters if c["id"] in update_ids]
                print(f"[增量模式] 仅更新 {len(target_characters)} 个角色\n")
            except Exception as e:
                print(f"[增量模式] 读取更新列表失败: {e}")

        # ---------- 4. 逐个截图 ----------
        success = 0
        failed = 0
        skipped = 0

        for i, ch in enumerate(target_characters, start=1):
            folder_name = (ch["displayName"] if ch["displayName"] and ch["displayName"] != ch["id"]
                           else ch["id"])
            folder_name = sanitize_filename(folder_name)

            char_dir = os.path.join(OUTPUT_DIR, folder_name)
            screenshot_file = os.path.join(char_dir, f"{folder_name}.png")

            if os.path.exists(screenshot_file) and os.stat(screenshot_file).st_size > 1024:
                print(f"[{i}/{len(target_characters)}] 跳过 {folder_name}（已完成）")
                skipped += 1
                continue

            print(f"\n[{i}/{len(target_characters)}] {folder_name}")
            os.makedirs(char_dir, exist_ok=True)

            url = f"{BASE_URL}/{ch['id']}"
            print(f"  访问: {url}")

            try:
                driver.get(url)
                # 等待页面内容加载
                wait_for_page_ready(driver)
                wait_for_selector(driver, "img[alt]", timeout=60)

                # 滚动页面触发懒加载
                scroll_to_bottom(driver, step_delay_ms=1200, max_stale=6, final_wait=2)
                # scroll_to_bottom 内部已等待

                capture_full_page_screenshot(driver, screenshot_file)

                file_size = os.stat(screenshot_file).st_size
                print(f"  成功 ({file_size / 1024:.1f} KB)")
                success += 1

            except Exception as e:
                print(f"  失败: {e}")
                failed += 1

            time.sleep(1.6)

        print("\n=== 汇总 ===")
        print(f"总计:    {len(target_characters)}")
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


