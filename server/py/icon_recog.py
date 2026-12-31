"""答题截图里的技能图标自动识别（全自动，不需要用户框选）。

流程：
  1) 缩到最长边 900（记下缩放比，候选框换算回原图坐标再裁切）
  2) 两路掩膜各自找方块候选：
     a. 硬阈值掩膜    灰度 < 200 或 max(RGB) < 220   —— 浅底截图（网页/白底表格）非常准
     b. 局部对比掩膜  max|像素 - 局部中值| > 40      —— 游戏深色面板上才分得开图标和背景；
                      中值核取 31/51/81 三档，兼容不同尺寸的图标
     两路各自做形态学开运算吃掉细文字笔画，再各自连通域，候选框合并去重
  3) 筛选：宽高比 0.55~1.8、边长 22~300px、填充率 > 0.3
  4) 每个候选按（外扩比例 × ±1px 位移）共 18 种裁法 → 缩到 96×96 → 算 dHash
  5) 与图标索引全量比汉明距离取最小值，同名去重后按距离升序取前 5

图标索引的哈希用 icons/ 目录下的 PNG 重算一遍（与查询图完全同一条代码路径）。
icon-index.json 里有 135 条哈希的极性是反的（比较方向相反），直接比对会让这些技能
永远匹配不上；重算后 472 条全部同极性，且不改动任何数据文件。

用法：
  python3 icon_recog.py <图片路径>    # stdout 打印 JSON
  from icon_recog import recognize
"""

import json
import os
import sys

import cv2
import numpy as np
from PIL import Image

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "..", "data")
INDEX_FILE = os.path.join(DATA_DIR, "icon-index.json")

MAX_SIDE = 900            # 处理前把图缩到最长边 900，控制耗时
GRAY_LIMIT = 200          # 硬阈值掩膜：偏暗像素
CHANNEL_LIMIT = 220       # 硬阈值掩膜：彩色暗块
LOCAL_KERNELS = (31, 51, 81)  # 局部中值背景核三档，覆盖不同尺寸的图标
LOCAL_DELTA = 40          # 与局部背景的最大通道差超过它才算前景
OPEN_KERNEL = 11          # 开运算核基准值，按图幅自适应到 9~13，用来吃掉文字笔画
ASPECT_MIN = 0.55
ASPECT_MAX = 1.8
SIDE_MIN = 22             # 候选边长下限（换算回原图像素）
SIDE_MAX = 300
FILL_MIN = 0.3
EXPAND_RATIOS = (0.0, 0.08)   # 裁切外扩档位：框偏紧/偏松都能兜住
SHIFTS = (-1, 0, 1)           # 候选框 ±1px 位移，抵消掩膜导致的框位偏移
TOP_N = 5

_index = None


def dhash_hex(image):
    """与图标索引一致的 dHash：灰度 → resize(9,8) → 相邻像素比较 → 16 位 hex。"""
    gray = image.convert("L").resize((9, 8), Image.LANCZOS)
    pixels = np.asarray(gray, dtype=np.int16)
    bits = (pixels[:, :-1] > pixels[:, 1:]).flatten()
    value = 0
    for bit in bits:
        value = (value << 1) | (1 if bit else 0)
    return format(value, "016x")


def popcount(values):
    """uint64 数组的位计数。"""
    x = values.astype(np.uint64)
    x = x - ((x >> np.uint64(1)) & np.uint64(0x5555555555555555))
    x = (x & np.uint64(0x3333333333333333)) + ((x >> np.uint64(2)) & np.uint64(0x3333333333333333))
    x = (x + (x >> np.uint64(4))) & np.uint64(0x0F0F0F0F0F0F0F0F)
    return (x * np.uint64(0x0101010101010101)) >> np.uint64(56)


def load_index():
    global _index
    if _index is not None:
        return _index
    with open(INDEX_FILE, "r", encoding="utf-8") as fp:
        rows = json.load(fp)

    names = []
    groups = []
    hashes = []
    for row in rows:
        if not row.get("hash") or not row.get("name"):
            continue
        names.append(row["name"])
        groups.append(row.get("group", ""))
        # 优先用图标 PNG 重算，索引里存的哈希有几条极性是反的
        icon_path = os.path.join(DATA_DIR, row.get("file", ""))
        try:
            hashes.append(int(dhash_hex(Image.open(icon_path)), 16))
        except Exception:
            hashes.append(int(row["hash"], 16))

    by_name = {}
    for i, name in enumerate(names):
        by_name.setdefault(name, []).append(i)
    _index = {
        "groups": groups,
        "names": names,
        "hashes": np.array(hashes, dtype=np.uint64),
        "by_name": by_name,
    }
    return _index


def open_kernel_size(long_side):
    size = int(min(13, max(9, round(long_side / 70.0))))
    return size if size % 2 == 1 else size + 1


def hard_mask(rgb):
    gray = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
    max_channel = rgb.max(axis=2)
    return ((gray < GRAY_LIMIT) | (max_channel < CHANNEL_LIMIT)).astype(np.uint8) * 255


def local_mask(rgb, kernel):
    kernel = kernel if kernel % 2 == 1 else kernel + 1
    background = cv2.medianBlur(rgb, kernel).astype(np.int16)
    diff = np.abs(rgb.astype(np.int16) - background).max(axis=2)
    return (diff > LOCAL_DELTA).astype(np.uint8) * 255


def boxes_from_mask(mask, kernel_size):
    opened = cv2.morphologyEx(
        mask, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (kernel_size, kernel_size))
    )
    count, _, stats, _ = cv2.connectedComponentsWithStats(opened, connectivity=8)

    boxes = []
    for i in range(1, count):
        x, y, w, h, area = stats[i]
        if w < SIDE_MIN or h < SIDE_MIN or w > SIDE_MAX or h > SIDE_MAX:
            continue
        if not (ASPECT_MIN <= w / float(h) <= ASPECT_MAX):
            continue
        if area / float(w * h) < FILL_MIN:
            continue
        boxes.append((int(x), int(y), int(w), int(h)))
    return boxes


def merge_boxes(boxes):
    """同一图标被两路掩膜重复找到时只留一个（重合度 > 50% 视为重复）。"""
    kept = []
    for box in sorted(boxes, key=lambda b: -(b[2] * b[3])):
        bx, by, bw, bh = box
        duplicated = False
        for kx, ky, kw, kh in kept:
            ix = min(bx + bw, kx + kw) - max(bx, kx)
            iy = min(by + bh, ky + kh) - max(by, ky)
            if ix > 0 and iy > 0 and ix * iy / float(bw * bh) > 0.5:
                duplicated = True
                break
        if not duplicated:
            kept.append(box)
    return kept


def find_boxes(rgb):
    kernel_size = open_kernel_size(max(rgb.shape[0], rgb.shape[1]))
    boxes = boxes_from_mask(hard_mask(rgb), kernel_size)
    for kernel in LOCAL_KERNELS:
        boxes += boxes_from_mask(local_mask(rgb, kernel), kernel_size)
    return merge_boxes(boxes)


def crop_box(image, box, ratio, dx, dy):
    x, y, w, h = box
    x += dx
    y += dy
    pad_x = w * ratio
    pad_y = h * ratio
    left = max(0, int(round(x - pad_x)))
    top = max(0, int(round(y - pad_y)))
    right = min(image.width, int(round(x + w + pad_x)))
    bottom = min(image.height, int(round(y + h + pad_y)))
    if right - left < 8 or bottom - top < 8:
        return None
    return image.crop((left, top, right, bottom)).resize((96, 96), Image.LANCZOS)


def recognize(img_path):
    source = Image.open(img_path).convert("RGB")
    width, height = source.size
    long_side = max(width, height)
    if long_side > MAX_SIDE:
        ratio = MAX_SIDE / float(long_side)
        small = source.resize((int(round(width * ratio)), int(round(height * ratio))), Image.LANCZOS)
    else:
        small = source

    boxes = find_boxes(np.asarray(small))
    index = load_index()
    if not boxes:
        return {"candidates": [], "boxes": 0}

    queries = []
    for box in boxes:
        for ratio in EXPAND_RATIOS:
            for dx in SHIFTS:
                for dy in SHIFTS:
                    patch = crop_box(source, box, ratio, dx, dy)
                    if patch is not None:
                        queries.append(int(dhash_hex(patch), 16))
    query_hashes = np.array(queries, dtype=np.uint64)[:, None]
    distances = popcount(query_hashes ^ index["hashes"][None, :]).astype(np.int32)
    per_icon = distances.min(axis=0)

    best = {}
    for name, positions in index["by_name"].items():
        distance = int(per_icon[positions].min())
        current = best.get(name)
        if current is None or distance < current["distance"]:
            best[name] = {
                "name": name,
                "group": index["groups"][positions[0]],
                "distance": distance,
            }

    candidates = sorted(best.values(), key=lambda item: item["distance"])[:TOP_N]
    return {"candidates": candidates, "boxes": len(boxes)}


def main():
    if len(sys.argv) < 2:
        print(json.dumps({"candidates": [], "boxes": 0, "error": "缺少图片路径"}, ensure_ascii=False))
        return 1
    try:
        result = recognize(sys.argv[1])
    except Exception as err:  # 图坏了 / 依赖缺失都回结构化错误，别抛栈给 Node
        print(json.dumps({"candidates": [], "boxes": 0, "error": str(err)}, ensure_ascii=False))
        return 1
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
