"""Guided multi-view stereo for CPU-only machines.

A sparse depth prior initializes patch tracking. New depths are measured from
the tracks and accepted only when two independent baselines agree.
"""

import math
from functools import lru_cache

import cv2
import numpy as np

from .cloud import Cloud
from .progress import progress
from .sparse import load_image


def project(xyz, K, k):
    xy = xyz[:, :2] / np.maximum(xyz[:, 2:], 1e-8)
    return xy * (1 + k * (xy * xy).sum(1, keepdims=True)) * K[0, 0] + K[:2, 2]


def pose(image):
    mat = image.cam_from_world().matrix()
    return mat[:, :3], mat[:, 3]


def sample_reference(gray, anchors, depths, K, k, step, min_texture):
    """Use nearby sparse measurements only for initialization, never as output depths."""
    h, w = gray.shape
    sh, sw = (h + 7) // 8, (w + 7) // 8
    grid = np.zeros((sh, sw), np.float32)
    ix, iy = (anchors / 8).astype(int).T
    grid[iy.clip(0, sh - 1), ix.clip(0, sw - 1)] = 1 / depths
    dist, labels = cv2.distanceTransformWithLabels(
        (grid == 0).astype(np.uint8), cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL
    )
    values = np.zeros(labels.max() + 1, np.float32)
    values[labels[grid > 0]] = grid[grid > 0]
    prior = cv2.GaussianBlur(values[labels], (5, 5), 1.2)
    y, x = np.mgrid[7 : h - 7 : step, 7 : w - 7 : step]
    response = cv2.cornerMinEigenVal(gray, 7)
    valid = (dist[y // 8, x // 8] < max(sw, sh) * 0.10) & (response[y, x] > min_texture)
    y, x = y[valid], x[valid]
    pixels = np.column_stack((x, y)).astype(np.float32)
    if len(pixels) == 0:
        return None
    xy = cv2.undistortPoints(pixels, K, np.array([k, 0.0, 0.0, 0.0])).reshape(-1, 2)
    rays = np.column_stack((xy, np.ones(len(xy))))
    return pixels, rays, 1.0 / prior[y // 8, x // 8]


def observe(left, right, pixels, rays, prior, rotation, translation, K, k, mask=None):
    """Solve for reference camera Z using the calibrated rays in the two views."""
    rotated = rays @ rotation.T
    guess = project(rotated * prior[:, None] + translation, K, k)
    h, w = right.shape
    inside = (guess > 6).all(1) & (guess < (w - 7, h - 7)).all(1)
    idx = np.flatnonzero(inside)
    depths = np.full(len(pixels), np.nan)
    if not len(idx):
        return depths
    uv, ok, error = cv2.calcOpticalFlowPyrLK(
        left,
        right,
        pixels[idx],
        guess[idx].astype(np.float32),
        winSize=(13, 13),
        maxLevel=2,
        criteria=(cv2.TERM_CRITERIA_COUNT | cv2.TERM_CRITERIA_EPS, 12, 0.02),
        flags=cv2.OPTFLOW_USE_INITIAL_FLOW,
    )
    valid = (
        (ok.ravel() == 1) & (error.ravel() < 18) & (uv > 6).all(1) & (uv < (w - 7, h - 7)).all(1)
    )
    if mask is not None:
        x, y = np.rint(uv[valid]).astype(int).T
        valid[valid] = mask[y, x] != 0
    idx, uv = idx[valid], uv[valid]
    if not len(idx):
        return depths
    xy = cv2.undistortPoints(uv, K, np.array([k, 0.0, 0.0, 0.0])).reshape(-1, 2)
    # z * (R ray) + t must project onto xy.
    a = rotated[idx, :2] - xy * rotated[idx, 2:]
    b = xy * translation[2] - translation[:2]
    strength = (a * a).sum(1)
    z = (a * b).sum(1) / np.maximum(1e-12, strength)
    projected = rotated[idx] * z[:, None] + translation
    residual = np.linalg.norm(project(projected, K, k) - uv, axis=1)
    ok = (
        (strength > 0.018**2)
        & (projected[:, 2] > 0)
        & (residual < 1.1)
        & (z > 0.6 * prior[idx])
        & (z < 1.6 * prior[idx])
    )
    depths[idx[ok]] = z[ok]
    return depths


def choose_neighbors(i, images, observations):
    """Prefer overlapping views at useful angles on opposite sides of the reference."""
    a = images[i]
    ids, _, xyz = observations(i)
    best = []
    for j in range(max(0, i - 6), min(len(images), i + 7)):
        if j == i:
            continue
        other, _, _ = observations(j)
        overlap = np.isin(ids, other)
        if overlap.sum() < 30:
            continue
        v = xyz[overlap] - a.projection_center()
        u = xyz[overlap] - images[j].projection_center()
        cosine = (u * v).sum(1) / (np.linalg.norm(u, axis=1) * np.linalg.norm(v, axis=1))
        angle = np.degrees(np.arccos(np.clip(np.median(cosine), -1.0, 1.0)))
        if 1.1 <= angle <= 23:
            score = overlap.sum() * min(1.0, angle / 4.0, 7.0 / angle)
            best.append((score, j))
    if len(best) < 2:
        return []
    best.sort(reverse=True)
    first = best[0][1]
    opposite = [j for _, j in best if (first - i) * (j - i) < 0]
    pair = [first, opposite[0] if opposite else best[1][1]]
    return pair + [j for _, j in best if j not in pair]


def densify(rec, images_path, out, report, log, stride=3):
    images = sorted(rec.images.values(), key=lambda im: im.name)
    if rec.num_cameras() != 1 or images[0].camera.model.name != "SIMPLE_RADIAL":
        raise ValueError("CPU stereo requires a single SIMPLE_RADIAL camera.")
    camera = images[0].camera
    K = camera.calibration_matrix()
    K[:2, 2] -= 0.5
    k = float(camera.params[3])
    detail = report.get("preset") == "detail"
    min_texture = 0.000018 if detail else 0.00008
    # Bound the number of tested pixels over a whole walk, not just per frame.
    stride = max(stride, math.ceil(math.sqrt(camera.width * camera.height * len(images) / 32e6)))
    report.update(cpu_stride=stride, dense_references=0, dense_candidates=0)

    @lru_cache(16)
    def observations(i):
        obs = images[i].get_observation_points2D()
        ids = np.array([o.point3D_id for o in obs], dtype=np.int64)
        xy = np.array([o.xy for o in obs]).reshape(-1, 2) - 0.5
        xyz = np.array([rec.points3D[int(idx)].xyz for idx in ids]).reshape(-1, 3)
        return ids, xy, xyz

    @lru_cache(6)
    def gray(i):
        return load_image(images_path / images[i].name, cv2.IMREAD_GRAYSCALE)

    @lru_cache(6)
    def mask(i):
        path = images_path.parent / "masks" / (images[i].name + ".png")
        return load_image(path, cv2.IMREAD_GRAYSCALE) if path.exists() else None

    references = []
    with Cloud(out / "dense.ply") as cloud:
        for i, image in enumerate(images):
            if i % 2 == 0:
                progress(
                    log,
                    f"Stereo {i}/{len(images)} views · {cloud.count:,} points",
                    current=i,
                    total=len(images),
                )
            neighbors = choose_neighbors(i, images, observations)
            if not neighbors:
                continue
            R, t = pose(image)
            _, xy, xyz = observations(i)
            z = xyz @ R[2] + t[2]
            good = z > 1e-6
            if good.sum() < 30:
                continue
            samples = sample_reference(gray(i), xy[good], z[good], K, k, stride, min_texture)
            if samples is None:
                continue
            pixels, rays, prior = samples
            if mask(i) is not None:
                x, y = pixels.astype(int).T
                valid = mask(i)[y, x] > 0
                if not valid.any():
                    continue
                pixels, rays, prior = pixels[valid], rays[valid], prior[valid]
            report["dense_candidates"] += len(rays)
            estimates = []
            for j in neighbors[:2]:
                Rj, tj = pose(images[j])
                rel = Rj @ R.T
                estimates.append(
                    observe(gray(i), gray(j), pixels, rays, prior, rel, tj - rel @ t, K, k, mask(j))
                )
            z1, z2 = estimates
            depth = (z1 + z2) * 0.5
            keep = np.abs(z1 - z2) < 0.018 * depth
            # Try two further views only for unresolved samples in Detail mode.
            # Still require two agreeing depths measured from different images.
            if detail:
                for j in neighbors[2:4]:
                    missing = np.flatnonzero(~keep)
                    if not len(missing):
                        break
                    Rj, tj = pose(images[j])
                    rel = Rj @ R.T
                    extra = np.full(len(rays), np.nan)
                    extra[missing] = observe(
                        gray(i),
                        gray(j),
                        pixels[missing],
                        rays[missing],
                        prior[missing],
                        rel,
                        tj - rel @ t,
                        K,
                        k,
                        mask(j),
                    )
                    for other in estimates:
                        mean = (extra + other) * 0.5
                        agree = ~keep & (np.abs(extra - other) < 0.012 * mean)
                        depth[agree] = mean[agree]
                        keep |= agree
                    estimates.append(extra)
            if not keep.any():
                continue
            world = (rays[keep] * depth[keep, None] - t) @ R
            x, y = pixels[keep].astype(int).T
            color = load_image(images_path / image.name)[y, x, ::-1]
            cloud.append(world, color)
            references.append((image.image_id, len(world)))
            report["dense_references"] += 1
        progress(
            log,
            f"Stereo {len(images)}/{len(images)} views · {cloud.count:,} points",
            current=len(images),
            total=len(images),
        )
    report["dense_points"] = cloud.count
    if report.get("mesh") in ("poisson", "delaunay"):
        report["reference_counts"] = references
    if not cloud.count:
        raise ValueError(
            "No three-view depth agreement. Sparse output retained. "
            "Try a walk with more lateral motion or closer frame spacing."
        )
    if report["dense_references"] < len(images) / 2:
        report["warnings"].append(
            "Fewer than half of the registered views supported stereo. "
            "Check overlap and sideways motion."
        )
