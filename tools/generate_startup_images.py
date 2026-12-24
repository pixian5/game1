#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""生成 PWA 启动图（apple-touch-startup-image）。

为什么需要这些图：页面没声明 apple-touch-startup-image 时，iOS 从主屏幕启动会先铺**纯白**，
再切到游戏的深紫界面——暗处刺眼，而且当场破掉「你手上就是一部手机」的设定。详见
docs/20261224-0934-iOS主屏启动图-豆包.md。

iOS 的硬规矩（别再踩）：
1. 只认 media **完全命中**的那一张（device-width / device-height / device-pixel-ratio 三段全对）；
   不命中**不会**拿最接近的一张缩放，直接退回白。所以每个目标机型都必须单独一张。
2. 入口只有 <link rel="apple-touch-startup-image">，manifest 里没有对应字段。
3. 由 iOS 在 WebView 启动前读取，**Service Worker 不参与**，所以生成完不要往 sw.js 的
   PRECACHE 里塞（只会让首次安装多下几百 KB）。

图面只做「深紫垂直渐变 + 中心椭圆光斑 + 暗角」，**不放任何文字与 logo**：
启动图在不同机型上会被裁切/缩放，放字必糊必偏；只铺色块，任何裁切都成立。

依赖：系统已装的 Pillow 与 numpy（不额外安装任何包，避免污染环境）。
用法：
    python3 tools/generate_startup_images.py            # 生成全部（覆盖同名文件）
    python3 tools/generate_startup_images.py --check    # 只校验现有文件尺寸是否与清单一致
"""

import argparse
import os
import sys

import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, 'assets', 'startup')

# (文件名, 逻辑宽, 逻辑高, 像素比) —— 逻辑尺寸必须与 index.html 里那条 media 完全一致
DEVICES = [
    # iPhone：当前在售主流机型 + SE 小屏
    ('iphone-390x844@3.png', 390, 844, 3),
    ('iphone-393x852@3.png', 393, 852, 3),
    ('iphone-402x874@3.png', 402, 874, 3),
    ('iphone-430x932@3.png', 430, 932, 3),
    ('iphone-440x956@3.png', 440, 956, 3),
    ('iphone-se-375x667@2.png', 375, 667, 2),
    # iPad：竖屏逻辑尺寸（scale 均为 2）。iPad 上手机框居中、四周是深紫径向渐变，
    # 所以启动图沿用同一套深紫配色，切换时不会有明显跳变。
    ('ipad-mini-744x1133@2.png', 744, 1133, 2),
    ('ipad-810x1080@2.png', 810, 1080, 2),
    ('ipad-820x1180@2.png', 820, 1180, 2),
    ('ipad-pro-834x1112@2.png', 834, 1112, 2),
    ('ipad-pro-834x1194@2.png', 834, 1194, 2),
    ('ipad-pro-1024x1366@2.png', 1024, 1366, 2),
]

# 取色对齐 #phone-frame 的 radial-gradient(ellipse at center,#1a0a2e 0%,#000 70%)：
# 顶部偏黑紫、中心因光斑抬亮、四角压暗（暗角）。
TOP = np.array([10, 4, 22], dtype=np.float64)      # 顶部基色 #0a0416
BOTTOM = np.array([6, 3, 13], dtype=np.float64)    # 底部基色 #06030d
GLOW = np.array([44, 13, 42], dtype=np.float64)    # 中心光斑叠加量（峰值）
VIGNETTE = 0.22                                    # 四角压暗比例


def make_image(w, h, quant=1):
    """返回一张 (h, w, 3) 的 RGB 数组：垂直渐变 + 中心椭圆光斑 + 暗角。"""
    ys = np.linspace(0.0, 1.0, h)[:, None]
    base = TOP[None, :] * (1.0 - ys) + BOTTOM[None, :] * ys          # (h,3)

    xs = np.linspace(-1.0, 1.0, w)[None, :]                           # 归一化横向坐标
    yy = np.linspace(-1.0, 1.0, h)[:, None]                           # 归一化纵向坐标
    # 中心光斑：略高于几何中心的椭圆（人眼看着更舒服），高斯衰减
    d2 = (xs * 0.62) ** 2 + ((yy + 0.10) * 0.40) ** 2
    glow = np.exp(-2.2 * d2)                                          # (h,w) 峰值 1
    # 暗角：离中心越远压得越暗
    vign = 1.0 - VIGNETTE * np.clip(np.sqrt(xs ** 2 + yy ** 2) / 1.414, 0.0, 1.0) ** 2

    img = base[:, None, :]                                            # (h,1,3)
    img = img + glow[:, :, None] * GLOW[None, None, :]                # 叠光斑
    img = img * vign[:, :, None]                                      # 压暗角
    if quant and quant > 1:
        # 按通道量化：深色渐变的细微抖动被抹平后 PNG 体积能掉一半，暗部肉眼看不出差别
        img = np.floor(img / quant) * quant
    img = np.clip(img, 0, 255).astype(np.uint8)
    return img


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--check', action='store_true', help='只校验现有文件与清单是否一致')
    ap.add_argument('--force', action='store_true', help='覆盖已存在的图（iPhone 那 6 张已在线上验证过，默认不动）')
    ap.add_argument('--quant', type=int, default=4, help='每通道量化步长（1=不量化；4=6bit，可把 PNG 压到一半）')
    args = ap.parse_args()

    os.makedirs(OUT_DIR, exist_ok=True)
    total = 0
    problems = []

    for name, lw, lh, scale in DEVICES:
        path = os.path.join(OUT_DIR, name)
        w, h = lw * scale, lh * scale
        if not args.check and os.path.exists(path) and not args.force:
            # 已存在就不动：iPhone 那几张是线上验证过的版本，重生成只会引入未经真机确认的视觉变化
            print(f'  {name:<30} 已存在，跳过（--force 可覆盖）')
            total += os.path.getsize(path)
            continue

        if args.check:
            if not os.path.exists(path):
                problems.append(f'缺文件 {name}')
                continue
            with Image.open(path) as im:
                if im.size != (w, h):
                    problems.append(f'尺寸不符 {name}: {im.size} != {(w, h)}')
                else:
                    total += os.path.getsize(path)
            continue

        arr = make_image(w, h, args.quant)
        Image.fromarray(arr, 'RGB').save(path, 'PNG', optimize=True)
        size = os.path.getsize(path)
        total += size
        print(f'  {name:<30} {w}x{h}  {size / 1024:.1f}KB')

    if args.check:
        print(f'校验：{len(DEVICES)} 张，合计 {total / 1024:.0f}KB，问题 {len(problems)}')
        for p in problems:
            print('  ✗ ' + p)
        return 1 if problems else 0

    print(f'完成：{len(DEVICES)} 张，合计 {total / 1024:.0f}KB → {os.path.relpath(OUT_DIR, ROOT)}')
    print('提醒：index.html 里每条 apple-touch-startup-image 的 media 必须与上面的逻辑尺寸逐字一致；')
    print('      iOS 只认完全命中的那张，不命中会退回纯白。')
    return 0


if __name__ == '__main__':
    sys.exit(main())
