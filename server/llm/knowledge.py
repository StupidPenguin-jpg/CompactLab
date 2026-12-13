# -*- coding: utf-8 -*-
"""轻量知识库：按关键词检索压缩课程要点，拼进提示词。"""
from __future__ import annotations

CHUNKS: list[dict] = [
    {
        "title": "无损压缩与有损压缩",
        "keywords": ["无损", "有损", "区别", "原理"],
        "text": "无损压缩只去除冗余，解码后与原始数据完全一致，例如 PNG、FLAC、ZIP；有损压缩允许丢弃人眼或人耳不敏感的信息，换取更高压缩率，例如 JPEG、MP3、H.264。",
    },
    {
        "title": "PNG 与 Deflate",
        "keywords": ["png", "deflate", "预测", "调色板"],
        "text": "PNG 是无损格式，解码后与原始像素完全一致。它先对每一行做预测（None/Sub/Up/Average/Paeth），再对残差做 Deflate（LZ77 + Huffman）。适合截图、线条图和需要透明通道的素材。调色板 PNG 把颜色量化到 256 色以内，会引入有损误差。",
    },
    {
        "title": "JPEG 与 DCT",
        "keywords": ["jpeg", "jpg", "dct", "量化", "质量"],
        "text": "JPEG 是有损压缩。它把图像分成 8×8 块，做 DCT 变换，再用量化表丢弃高频系数，最后做 Huffman 编码。质量参数越低，量化步长越大，高频丢失越多，块效应越明显。色度抽样 4:2:0 还能把色度数据减少 75%（总原始数据量减半）。",
    },
    {
        "title": "色度抽样（4:2:0 / 4:2:2 / 4:4:4）",
        "keywords": ["色度", "抽样", "4:2:0", "4:2:2", "4:4:4", "subsampling", "色样"],
        "text": "人眼对亮度变化比颜色变化更敏感。JPEG 会把 RGB 转为亮度 Y 与色度 Cb/Cr：4:4:4 每个像素都保留完整颜色，适合截图、彩色小字和锐利线条；4:2:2 每 2 个水平相邻像素共用一组颜色；4:2:0 每 2×2 共 4 个像素共用一组颜色，体积最省且普通照片几乎看不出差别，是最常见的默认档位。",
    },
    {
        "title": "WebP",
        "keywords": ["webp", "vp8", "无损"],
        "text": "WebP 有有损（VP8 帧内编码）和无损两种模式，通常比同质量 JPEG 小 25% 左右；支持透明通道和动画。无损 WebP 使用预测、颜色缓存和 LZ77 类熵编码。",
    },
    {
        "title": "FLAC 与 MP3",
        "keywords": ["flac", "mp3", "音频", "心理声学", "码率"],
        "text": "FLAC 是无损音频，使用线性预测和 Rice 编码，解码后与 PCM 完全一致。MP3 利用心理声学模型，丢弃被掩蔽的频段，常见码率 128/192/320 kbps；码率越低，高频和细节损失越明显。",
    },
    {
        "title": "H.264 与 H.265",
        "keywords": ["h264", "h265", "h.264", "h.265", "hevc", "视频", "crf", "gop"],
        "text": "H.264 使用帧内预测、帧间运动补偿和 CABAC 熵编码；H.265（HEVC）把编码单元扩展到 64×64，增加更多预测模式，同画质通常比 H.264 省 30%–50% 码率。CRF 越低画质越好、体积越大；preset 越慢压缩率越高。",
    },
    {
        "title": "PSNR 与 SSIM",
        "keywords": ["psnr", "ssim", "质量评价", "指标"],
        "text": "PSNR 由均方误差计算，单位 dB，数值越高越接近原图，但对结构性失真不敏感。SSIM 从亮度、对比度、结构三方面比较，范围 0–1，越接近 1 越相似。两者都只是客观指标，最终还要结合人眼观看。",
    },
    {
        "title": "音频 SNR（信噪比）",
        "keywords": ["snr", "信噪比", "音频质量", "音质指标"],
        "text": "SNR（信噪比，单位 dB）用于衡量有损压缩后音频信号能量与失真噪声能量的比值。数值越大说明失真越小、越接近原音频，一般 20 dB 以上听感较干净；FLAC/WAV 无损编码解码后与原采样完全一致，无失真误差。",
    },
    {
        "title": "Huffman、LZ77 与 RLE",
        "keywords": ["huffman", "lz77", "rle", "熵", "算法"],
        "text": "RLE 用“字符+连续次数”表示重复片段；Huffman 按频率构建最优前缀码，高频字符用短码；LZ77 用（距离,长度,下一字符）表示此前出现过的片段。三者常组合使用：Deflate = LZ77 + Huffman。",
    },
    {
        "title": "为什么压缩后反而变大",
        "keywords": ["变大", "反而", "更大", "压缩后", "重编码", "二次压缩"],
        "text": "如果源文件已经是有损压缩（例如低码率 MP4 或 JPEG），再次编码会先解码再压缩，量化误差叠加；同时新文件还要写入编码头、GOP 和码率控制信息，所以体积可能反而变大。把 CRF 调低、质量调高、分辨率保持不变，也会让输出更大。要减小体积，应在可接受画质下提高 CRF、降低分辨率或降低码率，避免对已压缩文件反复转码。",
    },
    {
        "title": "信息熵",
        "keywords": ["熵", "entropy", "理论极限", "信息量"],
        "text": "信息熵 H = -Σp·log2(p)，表示每个符号平均需要的最少比特数。它是无损压缩的理论下界；实际编码还要加上码表、块头等开销，所以压缩率通常达不到熵给出的极限。",
    },
]


STRONG_TERMS = {
    "psnr", "ssim", "snr", "crf", "4:2:0", "4:2:2", "4:4:4",
    "rle", "lz77", "huffman", "webp", "flac", "mp3", "png", "jpeg", "jpg",
    "h264", "h265", "h.264", "h.265", "hevc", "subsampling", "信噪比", "色度", "信息熵",
}


def retrieve_scored(query: str) -> list[tuple[int, dict]]:
    q = (query or "").lower()
    scored = []
    for chunk in CHUNKS:
        score = sum(2 if kw.lower() in STRONG_TERMS else 1 for kw in chunk["keywords"] if kw.lower() in q)
        if score:
            scored.append((score, chunk))
    scored.sort(key=lambda item: item[0], reverse=True)
    return scored


def retrieve(query: str, top_k: int = 2) -> list[dict]:
    return [chunk for _, chunk in retrieve_scored(query)[:top_k]]
