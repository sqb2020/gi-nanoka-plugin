#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Diff 页面截图脚本 - Selenium 版本
功能：访问 https://gi.nanoka.cc/diff 并截取全页面截图，
      使用 manifest 中的版本号作为截图文件名。

使用方法：
  python screenshot_diff.py

环境要求：
  pip install selenium
"""

import io
import json
import os
import subprocess
import sys
import time
import urllib.request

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
)

# ============================================================
# 配置区域
# ============================================================
BASE_URL = "https://gi.nanoka.cc/diff"
OUTPUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "diff")
HEADLESS = True
WINDOW_WIDTH = 1920
WINDOW_HEIGHT = 1080
# 等待页面渲染的最长时间（SPA 可能需要 60 秒以上加载 CDN 数据）
RENDER_TIMEOUT = 120
# ============================================================


def fetch_manifest_versions():
    """从 manifest 获取可用版本列表，用于截图文件名"""
    try:
        req = urllib.request.Request(
            "https://static.nanoka.cc/manifest.json",
            headers={"User-Agent": "Mozilla/5.0"}
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        gi = data.get("gi", {})
        available = gi.get("available", [])
        if len(available) >= 2:
            sorted_ver = sorted(available)
            return {"from": sorted_ver[-2], "to": sorted_ver[-1]}
        elif len(available) == 1:
            return {"from": available[0], "to": available[0]}
        return None
    except Exception as e:
        print(f"  获取 manifest 失败: {e}")
        return None


def wait_for_spa_render(driver, timeout=RENDER_TIMEOUT):
    """等待 SPA 页面渲染出实质性内容"""
    print(f"  等待 SPA 渲染完成(最长 {timeout} 秒)...")
    start = time.time()
    while time.time() - start < timeout:
        # 检查是否渲染出实质性内容
        has_content = driver.execute_script("""
            var text = document.body ? document.body.textContent || '' : '';
            var imgs = document.querySelectorAll('img').length;
            var headings = document.querySelectorAll('h1, h2, h3').length;
            // 内容已加载：有足够文本、图片或标题
            return text.trim().length > 50 || imgs > 2 || headings > 1;
        """)
        if has_content:
            elapsed = round(time.time() - start, 1)
            print(f"  页面内容已渲染 ({elapsed}秒)")
            return True
        time.sleep(2)
    elapsed = round(time.time() - start, 1)
    print(f"  警告: 页面渲染超时 ({elapsed}秒)，内容可能未完全加载")
    return False


def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)

    # ===== 1. 获取 manifest 版本信息 =====
    versions = fetch_manifest_versions()
    if versions:
        from_ver, to_ver = versions["from"], versions["to"]
        version_tag = f"{from_ver}->{to_ver}"
        print(f"manifest 版本: {from_ver} → {to_ver}")
    else:
        from_ver = to_ver = version_tag = None
        print("未获取到 manifest 版本信息")

    # ===== 2. 尝试获取更精确的版本号（从 API 的 version-diff 端点） =====
    # 如果 manifest 有两版本，尝试直接访问带参数的 diff 页面以获取精确版本
    diff_url = BASE_URL
    if versions:
        diff_url = f"{BASE_URL}?from={from_ver}&to={to_ver}"
        print(f"使用精确版本参数: from={from_ver}, to={to_ver}")

    # ===== 3. 构造输出文件名 =====
    if version_tag:
        output_filename = f"diff_{from_ver}→{to_ver}.png"
    else:
        output_filename = "diff.png"
    screenshot_file = os.path.join(OUTPUT_DIR, output_filename)

    # 跳过已存在的截图
    if os.path.exists(screenshot_file) and os.stat(screenshot_file).st_size > 1024:
        print(f"跳过：{output_filename} 已存在 ({os.stat(screenshot_file).st_size / 1024:.1f} KB)")
        return

    # ===== 4. 启动浏览器并截图 =====
    driver = create_driver(headless=HEADLESS, window_width=WINDOW_WIDTH, window_height=WINDOW_HEIGHT)

    try:
        print(f"正在访问: {diff_url}")
        # 设置页面加载超时
        driver.set_page_load_timeout(RENDER_TIMEOUT + 30)
        driver.get(diff_url)

        # 等待 SPA 渲染出主要内容
        rendered = wait_for_spa_render(driver, timeout=RENDER_TIMEOUT)

        # 页面诊断
        title = (driver.execute_script("return document.title") or "")
        scroll_h = driver.execute_script("return document.documentElement.scrollHeight") or 0
        body_len = driver.execute_script("return (document.body ? document.body.textContent || '' : '').length") or 0
        img_count = driver.execute_script("return document.querySelectorAll('img').length") or 0
        print(f"  诊断: 标题='{title}', 文本长度={body_len}, 图片数={img_count}, 高度={scroll_h}px")

        # 如果页面没渲染出内容，额外等待
        if not rendered:
            print("  页面未完全渲染，额外等待 30 秒...")
            time.sleep(30)

        # 滚动到底部触发懒加载
        print("滚动触发懒加载...")
        scroll_to_bottom(driver, step_delay_ms=1600, max_stale=6, final_wait=4)

        # 再次获取高度（懒加载后可能变化）
        scroll_h_final = driver.execute_script("return document.documentElement.scrollHeight") or 0
        print(f"  滚动后高度: {scroll_h_final}px")

        print("正在截取全页面截图...")
        capture_full_page_screenshot(driver, screenshot_file)

        if os.path.exists(screenshot_file):
            file_size = os.stat(screenshot_file).st_size
            print(f"成功 ({file_size / 1024:.1f} KB)")
        else:
            print("失败：截图文件未生成")
            # 尝试备用方法：直接视口截图
            print("尝试备用截图方法（视口截图）...")
            png = driver.get_screenshot_as_png()
            with open(screenshot_file, "wb") as f:
                f.write(png)
            file_size = os.stat(screenshot_file).st_size
            print(f"备用截图完成 ({file_size / 1024:.1f} KB)")

        # ===== 5. 可选：清理并重新截图变更项 =====
        # （此功能依赖 API，不可用时优雅跳过）
        if versions:
            try:
                diff_url_api = f"https://static.nanoka.cc/gi/{to_ver}/diff/from-{from_ver}/en.json"
                req = urllib.request.Request(
                    diff_url_api, headers={"User-Agent": "Mozilla/5.0"}
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                items = data.get("items", [])
                if items:
                    print("\n=== 清理变更项并重新截图 ===")
                    cleanup_and_rescreenshot_local(items)
            except Exception:
                pass  # API 不可用，跳过清理

        print(f"输出: {os.path.abspath(screenshot_file)}")

    except Exception as e:
        print(f"\n发生错误: {e}")
        import traceback
        traceback.print_exc()
        # 出错时也尝试保留截图
        try:
            png = driver.get_screenshot_as_png()
            with open(screenshot_file, "wb") as f:
                f.write(png)
            print(f"错误后备用截图已保存: {screenshot_file}")
        except Exception:
            pass

    finally:
        driver.quit()


def cleanup_and_rescreenshot_local(items):
    """删除变更项的本地数据并重新截图（仅删除文件夹，不依赖 API 获取名称）"""
    data_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data")
    script_dir = os.path.dirname(os.path.abspath(__file__))

    by_entity = {}
    for item in items:
        entity = item.get("entity")
        if entity in ("character", "weapon", "artifact"):
            by_entity.setdefault(entity, []).append({
                "id": item.get("id", item.get("name", "")),
                "displayName": item.get("name", item.get("id", "")),
            })

    if not by_entity:
        print("  无变更项需要清理")
        return

    print(f"  变更分类: {', '.join(f'{k}={len(v)}' for k, v in by_entity.items())}")

    for entity, id_list in by_entity.items():
        entity_dir = os.path.join(data_dir, entity)
        script_path = os.path.join(script_dir, f"screenshot_{entity}.py")

        for entry in id_list:
            folder_name = sanitize_filename(entry["displayName"] or entry["id"])
            target_dir = os.path.join(entity_dir, folder_name)
            if os.path.isdir(target_dir):
                import shutil
                shutil.rmtree(target_dir, ignore_errors=True)
                print(f"    已删除: {folder_name}")

        tmp_file = os.path.join(script_dir, f"_update_{entity}.json")
        try:
            with open(tmp_file, "w", encoding="utf-8") as f:
                json.dump({entity + "s": id_list}, f, ensure_ascii=False, indent=2)
            subprocess.run(
                [sys.executable, script_path, "--update-list", tmp_file],
                check=True, timeout=300,
            )
        except subprocess.TimeoutExpired:
            print(f"    重新截图 {entity} 超时")
        except subprocess.CalledProcessError as e:
            print(f"    重新截图 {entity} 失败: {e}")
        except Exception as e:
            print(f"    重新截图 {entity} 出错: {e}")
        finally:
            try:
                os.remove(tmp_file)
            except Exception:
                pass


if __name__ == "__main__":
    main()
