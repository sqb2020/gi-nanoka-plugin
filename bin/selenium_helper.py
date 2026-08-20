#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
Selenium 辅助模块 - 统一的浏览器创建、等待、截图函数

使用方法：
    from selenium_helper import (
        create_driver,
        capture_full_page_screenshot,
        wait_for_selector,
        wait_for_expression,
        sanitize_filename,
        SCROLL_SCRIPT,
    )

依赖：
    pip install selenium
"""

import base64
import json
import os
import time

from selenium import webdriver
from selenium.webdriver.chrome.options import Options
from selenium.webdriver.common.by import By
from selenium.webdriver.support import expected_conditions as EC
from selenium.webdriver.support.ui import WebDriverWait

_CONFIG = None


def _get_config():
    global _CONFIG
    if _CONFIG is None:
        cfg_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "config.json")
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                _CONFIG = json.load(f)
        except Exception:
            _CONFIG = {}
    return _CONFIG


def create_driver(headless=True, window_width=1920, window_height=1080):
    """创建 Chrome WebDriver（优先使用 node_modules 下的 chromedriver）。"""
    options = Options()
    chrome_path = _get_config().get("chrome", {}).get("path", "")
    if chrome_path:
        options.binary_location = chrome_path
    if headless:
        # 使用传统 headless 模式，兼容性更好，避免 GPU 相关问题导致截图全黑。
        options.add_argument("--headless")
    options.add_argument(f"--window-size={window_width},{window_height}")
    options.add_argument("--no-sandbox")
    options.add_argument("--disable-dev-shm-usage")
    # 不能同时禁用 GPU 和软件渲染器，否则 headless 截图可能全黑。
    # options.add_argument("--disable-gpu")
    # options.add_argument("--disable-software-rasterizer")
    options.add_argument("--disable-extensions")

    # 优先使用 node_modules 下的 chromedriver，避免 Selenium Manager 自动下载。
    from selenium.webdriver.chrome.service import Service

    node_modules_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "node_modules")
    chromedriver_path = os.path.join(node_modules_dir, "chromedriver.exe")
    if os.path.exists(chromedriver_path):
        service = Service(executable_path=chromedriver_path)
        driver = webdriver.Chrome(service=service, options=options)
    else:
        driver = webdriver.Chrome(options=options)

    # 设置 DPR（仅一次 CDP 调用，不轮询）。
    dsf = _get_config().get("screenshot", {}).get("device_scale_factor", 2)
    try:
        driver.execute_cdp_cmd(
            "Emulation.setDeviceMetricsOverride",
            {
                "width": window_width,
                "height": window_height,
                "deviceScaleFactor": dsf,
                "mobile": False,
            },
        )
    except Exception:
        pass
    return driver


def capture_full_page_screenshot(driver, filepath):
    """全页面截图（增强版）。

    策略（优先使用 CDP 全页截图，无高度限制）：
      1. CDP captureBeyondViewport + clip（最可靠的全页截图方式）
      2. 调整窗口高度后取视口截图
      3. CDP captureBeyondViewport 不带 clip
      4. 最终备用：get_screenshot_as_png()
    """
    # 获取页面实际渲染尺寸（宽 + 高）。
    page_width = driver.execute_script(
        "return Math.max(document.body.scrollWidth, "
        "document.documentElement.scrollWidth, "
        "document.body.offsetWidth, "
        "document.documentElement.offsetWidth)"
    ) or 1920
    page_height = driver.execute_script(
        "return Math.max(document.body.scrollHeight, "
        "document.documentElement.scrollHeight, "
        "document.body.offsetHeight, "
        "document.documentElement.offsetHeight)"
    ) or 800

    if page_height > 200:
        try:
            result = driver.execute_cdp_cmd(
                "Page.captureScreenshot",
                {
                    "captureBeyondViewport": True,
                    "clip": {
                        "x": 0,
                        "y": 0,
                        "width": page_width,
                        "height": page_height,
                        "scale": 1,
                    },
                },
            )
            data = base64.b64decode(result["data"])
            if len(data) > 5000:
                with open(filepath, "wb") as f:
                    f.write(data)
                size = os.path.getsize(filepath)
                print(f"  截图已保存: {filepath} ({round(size / 1024, 1)} KB)")
                return
        except Exception:
            pass

    if 200 < page_height < 20000:
        try:
            original_size = driver.get_window_size()
            driver.set_window_size(int(page_width), min(int(page_height) + 200, 20000))
            time.sleep(0.5)
            png = driver.get_screenshot_as_png()
            driver.set_window_size(original_size["width"], original_size["height"])
            if len(png) > 5000:
                with open(filepath, "wb") as f:
                    f.write(png)
                size = os.path.getsize(filepath)
                print(f"  截图已保存: {filepath} ({round(size / 1024, 1)} KB)")
                return
        except Exception:
            pass

    try:
        result = driver.execute_cdp_cmd(
            "Page.captureScreenshot",
            {"captureBeyondViewport": True, "fromSurface": False},
        )
        data = base64.b64decode(result["data"])
        if len(data) > 5000:
            with open(filepath, "wb") as f:
                f.write(data)
            size = os.path.getsize(filepath)
            print(f"  截图已保存: {filepath} ({round(size / 1024, 1)} KB)")
            return
    except Exception:
        pass

    png = driver.get_screenshot_as_png()
    with open(filepath, "wb") as f:
        f.write(png)
    size = os.path.getsize(filepath)
    print(f"  截图已保存(视口模式): {filepath} ({round(size / 1024, 1)} KB)")


def wait_for_selector(driver, css_selector, timeout=60):
    """等待 CSS 选择器的元素出现在 DOM 中。"""
    try:
        WebDriverWait(driver, timeout).until(
            EC.presence_of_element_located((By.CSS_SELECTOR, css_selector))
        )
        return True
    except Exception:
        print(f"  警告: 等待选择器超时 ({timeout}s): {css_selector}")
        return False


def wait_for_expression(driver, expression, timeout=120, interval=0.5):
    """等待 JS 表达式返回真值。"""
    start = time.time()
    while time.time() - start < timeout:
        try:
            result = driver.execute_script(expression)
            if result:
                return True
        except Exception:
            pass
        time.sleep(interval)
    print(f"  警告: 等待表达式超时 ({timeout}s)")
    return False


def sanitize_filename(name):
    """清理文件名中的非法字符。"""
    invalid = "<>:'/\\|?*"
    for char in invalid:
        name = name.replace(char, "_")
    return name.strip(" .")



def wait_for_page_ready(driver, timeout=180, check_interval=0.5):
    """等待页面完全加载完成，包括 SvelteKit 渲染完毕。"""
    start = time.time()

    # 1. 等待 document.readyState === "complete"。
    while time.time() - start < timeout:
        ready = driver.execute_script("return document.readyState")
        if ready == "complete":
            break
        time.sleep(check_interval)

    # 2. 等待 loading 元素消失。
    while time.time() - start < timeout:
        has_loading = driver.execute_script("""
            var selectors = '[aria-busy="true"], .loading, .skeleton, [role="progressbar"], ' +
                           '#sveltekit-nprogress, .sveltekit-progress, ' +
                           '.loading-overlay, .spinner-container, [data-loading]';
            var els = document.querySelectorAll(selectors);
            if (els.length > 0) return true;
            var body = document.body;
            if (body && body.getAttribute('aria-busy') === 'true') return true;
            var overlays = document.querySelectorAll('.nprogress, .nprogress-custom');
            return overlays.length > 0;
        """)
        if not has_loading:
            break
        time.sleep(check_interval)

    # 3. 等待网络空闲。
    while time.time() - start < timeout:
        network_idle = driver.execute_script("""
            if (typeof window.performance !== 'undefined' &&
                typeof window.performance.getEntriesByType === 'function') {
                var entries = window.performance.getEntriesByType('resource');
                var pending = entries.filter(function(e) {
                    return e.transferSize === 0 && e.responseEnd === 0;
                });
                return pending.length === 0;
            }
            return true;
        """)
        if network_idle:
            break
        time.sleep(check_interval)

    # 4. 等待主要内容容器出现。
    while time.time() - start < timeout:
        has_ui = driver.execute_script("""
            var ui = document.querySelector('[data-ui]');
            if (ui) return true;
            var imgs = document.querySelectorAll('img[src]');
            var headings = document.querySelectorAll('h1, h2, h3');
            return imgs.length > 2 || headings.length > 0;
        """)
        if has_ui:
            break
        time.sleep(check_interval)

    # 5. 检查页面内容是否已呈现。
    while time.time() - start < timeout:
        has_content = driver.execute_script("""
            var text = document.body ? document.body.textContent || '' : '';
            var imgs = document.querySelectorAll('img');
            return text.trim().length > 100 || imgs.length > 3;
        """)
        if has_content:
            break
        time.sleep(check_interval)

    # 6. 稳定等待，让 SvelteKit 完成所有 DOM 更新与重绘。
    time.sleep(2.0)

    elapsed = round(time.time() - start, 1)
    if elapsed >= timeout:
        print(f"  警告: 页面加载等待超时 ({timeout}秒)")
    else:
        print(f"  页面已就绪 ({elapsed}秒)")
    return True



def scroll_to_bottom(driver, step_delay_ms=1200, max_stale=6, final_wait=4):
    """反复滚动到页面底部，触发所有懒加载内容，完成后回到顶部。"""
    driver.execute_async_script("""
        var callback = arguments[arguments.length - 1];
        var delay = arguments[0];
        var stale = arguments[1];
        var wait = arguments[2];
        (async () => {
            var lastHeight = -1;
            var sameCount = 0;
            while (sameCount < stale) {
                var currentHeight = document.documentElement.scrollHeight;
                if (currentHeight === lastHeight) {
                    sameCount++;
                } else {
                    sameCount = 0;
                }
                lastHeight = currentHeight;
                window.scrollTo(0, currentHeight);
                await new Promise(r => setTimeout(r, delay));
            }
            await new Promise(r => setTimeout(r, wait * 1000));
            window.scrollTo(0, 0);
            callback();
        })();
    """, step_delay_ms, max_stale, final_wait)


SCROLL_SCRIPT = """
(async () => {
    for (let i = 0; i < arguments[0]; i++) {
        window.scrollBy(0, window.innerHeight);
        await new Promise(r => setTimeout(r, arguments[1]));
    }
    window.scrollTo(0, 0);
})()
"""
