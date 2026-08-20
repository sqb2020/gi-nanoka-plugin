#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
武器截图脚本 - Selenium 版本（纯 DOM 交互）
功能：从 https://gi.nanoka.cc/weapon 获取武器列表，
      逐个页面 https://gi.nanoka.cc/weapon/{id} 截取全页面截图
      如果页面存在精炼滑块（input[type="range"][min="1"][max="5"]），
      则通过原生事件触发 SvelteKit 响应式更新，对 1~5 精炼等级分别截图。
      否则单张截图保存为 {name}.png
      支持 --update-list 增量模式

使用方法：
  python screenshot_weapon.py                          # 全量截图
  python screenshot_weapon.py --update-list file.json   # 增量更新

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
BASE_URL = "https://gi.nanoka.cc/weapon"
OUTPUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "weapon")
NO_SLIDER_FILE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "no-slider.json")
REFINE_LEVELS = [1, 2, 3, 4, 5]
HEADLESS = True
WINDOW_WIDTH = 1920
WINDOW_HEIGHT = 1080
# ============================================================

no_slider_set = set()


def load_no_slider_set():
    if os.path.exists(NO_SLIDER_FILE):
        try:
            with open(NO_SLIDER_FILE, "r", encoding="utf-8") as f:
                return set(json.load(f))
        except Exception:
            pass
    return set()


def save_no_slider_set():
    with open(NO_SLIDER_FILE, "w", encoding="utf-8") as f:
        json.dump(sorted(no_slider_set), f, ensure_ascii=False, indent=2)


def _set_refine_level(driver, level):
    """
    通过原生 InputEvent 触发滑块变更，让 SvelteKit 响应式更新 DOM。
    无需外部 API 数据，因为精炼数据已随页面加载完毕。
    """
    js = """
    (function() {
      var slider = document.querySelector('input[type="range"][min="1"][max="5"]');
      if (!slider) return false;
      slider.value = arguments[0];
      slider.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true }));
      slider.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    })(arguments[0])
    """
    driver.execute_script(js, str(level))
    # 等待 SvelteKit 响应式更新 DOM
    time.sleep(1.6)


def screenshot_exists(weapon_dir, base_name, no_slider):
    if no_slider:
        f = os.path.join(weapon_dir, f"{base_name}.png")
        return os.path.exists(f) and os.stat(f).st_size > 1024
    for lv in REFINE_LEVELS:
        f = os.path.join(weapon_dir, f"{base_name}_精{lv}.png")
        if not os.path.exists(f) or os.stat(f).st_size <= 1024:
            return False
    return True


def main():
    global no_slider_set

    # ---------- 解析命令行参数 ----------
    update_list_file = None
    args = sys.argv[1:]
    for idx, arg in enumerate(args):
        if arg == "--update-list" and idx + 1 < len(args):
            update_list_file = args[idx + 1]
            break

    # ---------- 2. 准备目录 ----------
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    no_slider_set = load_no_slider_set()

    # 读取增量更新列表
    update_ids = None
    if update_list_file and os.path.exists(update_list_file):
        try:
            with open(update_list_file, "r", encoding="utf-8") as f:
                update_data = json.load(f)
            update_ids = {w["id"] for w in update_data.get("weapons", [])}
            print(f"[增量模式] 仅更新 {len(update_ids)} 个武器\n")
        except Exception as e:
            print(f"[增量模式] 读取更新列表失败: {e}")
            update_ids = None

    # ---------- 3. 启动 Chrome ----------
    driver = create_driver(headless=HEADLESS, window_width=WINDOW_WIDTH, window_height=WINDOW_HEIGHT)

    try:
        # ---------- 4. 从 DOM 获取武器列表 ----------
        print("正在加载武器列表...")
        driver.get(BASE_URL)
        wait_for_page_ready(driver)
        wait_for_selector(driver, "a[href^='/weapon/']", timeout=60)

        weapons = driver.execute_script("""
            const results = [];
            const seen = new Set();
            const allLinks = document.querySelectorAll('a');
            for (const link of allLinks) {
                const href = link.getAttribute('href') || '';
                if (!href.startsWith('/weapon/')) continue;
                const id = href.replace('/weapon/', '').replace(/\\/$/, '');
                if (!id || id === 'weapon' || seen.has(id)) continue;
                seen.add(id);
                let displayName = '';
                const img = link.querySelector('img');
                if (img) displayName = img.getAttribute('alt') || '';
                if (!displayName) displayName = link.textContent ? link.textContent.trim() : '';
                results.push({ id, displayName: displayName || id });
            }
            return results;
        """)
        print(f"共找到 {len(weapons)} 个武器\n")

        # 过滤增量武器
        target_weapons = weapons
        if update_ids:
            target_weapons = [w for w in weapons if w["id"] in update_ids]
            print(f"增量更新: {len(target_weapons)}/{len(weapons)} 个武器\n")
        else:
            print(f"全量截图: {len(weapons)} 个武器\n")

        # ---------- 5. 逐个截图 ----------
        success = 0
        failed = 0
        skipped = 0

        for i, w in enumerate(target_weapons, start=1):
            folder_name = (w["displayName"] if w["displayName"] and w["displayName"] != w["id"]
                           else w["id"])
            folder_name = sanitize_filename(folder_name)

            weapon_dir = os.path.join(OUTPUT_DIR, folder_name)
            is_no_slider = folder_name in no_slider_set

            if screenshot_exists(weapon_dir, folder_name, is_no_slider):
                label = "无滑块" if is_no_slider else "5个精炼等级已完成"
                print(f"[{i}/{len(target_weapons)}] 跳过 {folder_name}（{label}）")
                skipped += 1
                continue

            print(f"\n[{i}/{len(target_weapons)}] {folder_name}")
            os.makedirs(weapon_dir, exist_ok=True)

            url = f"{BASE_URL}/{w['id']}"
            print(f"  访问: {url}")

            try:
                driver.get(url)
                # 等待页面内容加载（避免截到 loading 页面）
                wait_for_page_ready(driver)
                wait_for_selector(driver, "[data-ui]", timeout=60)

                # 滚动页面触发懒加载
                scroll_to_bottom(driver, step_delay_ms=1200, max_stale=6, final_wait=2)

                # 检查精炼滑块
                if is_no_slider:
                    screenshot_path = os.path.join(weapon_dir, f"{folder_name}.png")
                    capture_full_page_screenshot(driver, screenshot_path)
                    file_size = os.stat(screenshot_path).st_size
                    print(f"  成功（无滑块，已缓存）({file_size / 1024:.1f} KB)")
                    success += 1
                else:
                    has_slider = driver.execute_script("""
                        const inputs = document.querySelectorAll('input[type="range"]');
                        for (const el of inputs) {
                            if (el.min === '1' && el.max === '5') return true;
                        }
                        return false;
                    """)

                    if not has_slider:
                        no_slider_set.add(folder_name)
                        save_no_slider_set()

                        screenshot_path = os.path.join(weapon_dir, f"{folder_name}.png")
                        capture_full_page_screenshot(driver, screenshot_path)
                        file_size = os.stat(screenshot_path).st_size
                        print(f"  成功（无滑块）({file_size / 1024:.1f} KB)")
                        success += 1
                    else:
                        # 先设回精1让页面就绪
                        _set_refine_level(driver, 1)

                        ok_count = 0
                        for lv in REFINE_LEVELS:
                            _set_refine_level(driver, lv)

                            screenshot_path = os.path.join(weapon_dir, f"{folder_name}_精{lv}.png")
                            capture_full_page_screenshot(driver, screenshot_path)
                            file_size = os.stat(screenshot_path).st_size
                            print(f"    精{lv} 成功 ({file_size / 1024:.1f} KB)")
                            ok_count += 1

                        if ok_count == len(REFINE_LEVELS):
                            success += 1
                        else:
                            failed += 1

            except Exception as e:
                print(f"  失败: {e}")
                failed += 1

            time.sleep(1.6)

        print("\n=== 汇总 ===")
        print(f"总计:    {len(target_weapons)}")
        print(f"成功:    {success}")
        print(f"跳过:    {skipped}")
        print(f"失败:    {failed}")
        print(f"无滑块:  {len(no_slider_set)}")
        print(f"输出:    {os.path.abspath(OUTPUT_DIR)}")

    except Exception as e:
        print(f"\n发生错误: {e}")
        import traceback
        traceback.print_exc()

    finally:
        driver.quit()
        save_no_slider_set()


if __name__ == "__main__":
    main()



