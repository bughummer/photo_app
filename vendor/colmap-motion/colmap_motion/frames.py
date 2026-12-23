"""Decode once. Keep useful changes of viewpoint and prefer sharp nearby frames."""

import csv
import math
from dataclasses import dataclass

import cv2
import numpy as np

from .progress import progress


@dataclass
class Frame:
    index: int
    seconds: float
    image: np.ndarray
    gray: np.ndarray
    sharpness: float


def resize(image, size):
    h, w = image.shape[:2]
    scale = size / max(h, w)
    if scale >= 1:
        return image
    return cv2.resize(
        image, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA
    )


def motion(reference, gray):
    # Use tracked corners rather than raw brightness changes as evidence of motion.
    diff = cv2.absdiff(reference, gray).mean()
    if diff < 1.5:
        return 0.0
    xy = cv2.goodFeaturesToTrack(reference, 200, 0.01, 7)
    if xy is None or len(xy) < 12:
        return 0.1 if diff > 15 else 0.0
    uv, status, err = cv2.calcOpticalFlowPyrLK(reference, gray, xy, None, maxLevel=3)
    ok = ((status == 1) & (err < 28)).ravel()
    if ok.sum() < 0.3 * len(xy):
        return 0.1 if diff > 10 else 0.0
    shifts = np.linalg.norm((uv[ok] - xy[ok]).reshape(-1, 2), axis=1)
    return float(np.percentile(shifts, 65)) / max(gray.shape)


def select(candidates, target):
    """Pick a local sharpness maximum close to the target motion. Memory is constant."""
    anchor = last_gray = best = None
    score = 0.0
    for frame in candidates:
        if anchor is None:
            anchor = frame
            last_gray = frame.gray
            yield frame
            continue
        shift = motion(anchor.gray, frame.gray)
        elapsed = frame.seconds - anchor.seconds
        held = cv2.absdiff(last_gray, frame.gray).mean() < 1.5
        last_gray = frame.gray
        if shift < 0.006:
            best = None
            score = 0.0
            continue
        # A short pause after a change is an especially good time to take a frame.
        if shift >= target * 0.5 or held or elapsed >= 0.5:
            quality = frame.sharpness * min(1.0, shift / target) ** 0.65
            if quality >= score:
                best, score = frame, quality
        if best is not None and (shift >= target * 1.15 or held or elapsed >= 0.7):
            yield best
            anchor = best
            best, score = None, 0.0
    if best is not None:
        yield best


def sample(video, folder, preset, report, log, start, end, sample_rate, uniform):
    cap = cv2.VideoCapture(str(video))
    if not cap.isOpened():
        raise ValueError(f"Cannot decode {video.name}. Try a constant-frame-rate H.264 MP4.")
    images = folder / "images"
    images.mkdir()
    fps = cap.get(cv2.CAP_PROP_FPS)
    if not math.isfinite(fps) or fps <= 0:
        cap.release()
        raise ValueError("Input has no usable frame rate. Convert it to constant-frame-rate MP4.")
    report.update(source_fps=fps, candidates=0, selected=0)
    first = round(start * fps)
    if first and not cap.set(cv2.CAP_PROP_POS_FRAMES, first):
        cap.release()
        raise ValueError("Cannot seek to the requested start time.")

    def candidates():
        next_frame = i = first
        interval = max(1.0, fps / sample_rate)
        shape = None
        last = first
        stop = round(end * fps) if end is not None else cap.get(cv2.CAP_PROP_FRAME_COUNT)
        if not math.isfinite(stop):
            stop = first
        while (end is None or i / fps < end) and cap.grab():
            idx, i = i, i + 1
            if idx < round(next_frame):
                continue
            next_frame += interval
            ok, image = cap.retrieve()
            if not ok:
                raise ValueError(f"Could not decode frame {idx}")
            report["candidates"] += 1
            if i - last >= fps or report["candidates"] == 1:
                last = i
                progress(
                    log,
                    f"Scanned {(i - first) / fps:.1f} s · {report['selected']} views kept",
                    current=i - first,
                    total=stop - first,
                )
            if shape is None:
                shape = image.shape
            if shape != image.shape:
                raise ValueError(
                    "Input resolution changed. Split this video into fixed-resolution clips."
                )
            thumb = cv2.cvtColor(resize(image, 320), cv2.COLOR_BGR2GRAY)
            sharpness = float(cv2.Laplacian(thumb, cv2.CV_32F).var())
            if not uniform and (thumb.std() < 4 or sharpness < 3):
                continue
            yield Frame(idx, idx / fps, image, thumb, sharpness)

    frames = candidates() if uniform else select(candidates(), preset.displacement)
    try:
        with (folder / "frames.csv").open("w", encoding="utf-8", newline="") as f:
            writer = csv.writer(f)
            writer.writerow(["file", "frame", "seconds", "sharpness"])
            for i, frame in enumerate(frames, 1):
                im = resize(frame.image, preset.size)
                report["working_size"] = [im.shape[1], im.shape[0]]
                name = f"{i:08d}.jpg"
                ok, buf = cv2.imencode(".jpg", im, [cv2.IMWRITE_JPEG_QUALITY, 96])
                if not ok:
                    raise ValueError(f"JPEG encoding failed at frame {frame.index}")
                buf.tofile(images / name)
                writer.writerow(
                    [name, frame.index, round(frame.seconds, 6), round(frame.sharpness, 3)]
                )
                report["selected"] = i
    finally:
        cap.release()
    if report["selected"] < 3:
        raise ValueError(
            "Fewer than three useful views. Move sideways with overlap or try a longer clip."
        )
