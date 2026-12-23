"""Conservative motion masks from local clusters of inconsistent feature tracks."""

import cv2
import numpy as np
import pycolmap as pc

from .frames import resize
from .progress import progress
from .sparse import load_image


def moving_pixels(gray, neighbor):
    mask = np.zeros_like(gray)
    corners = cv2.goodFeaturesToTrack(gray, 2400, 0.006, 5)
    if corners is None or len(corners) < 40:
        return mask
    tracked, ok, err = cv2.calcOpticalFlowPyrLK(gray, neighbor, corners, None)
    back, reverse, _ = cv2.calcOpticalFlowPyrLK(neighbor, gray, tracked, None)
    good = ((ok & reverse).ravel() > 0) & (err.ravel() < 26)
    good &= np.linalg.norm((back - corners).reshape(-1, 2), axis=1) < 1.25
    a, b = corners[good, 0], tracked[good, 0]
    if len(a) < 40:
        return mask
    # A near-planar scene or pure rotation makes the epipolar model degenerate.
    H, inliers = cv2.findHomography(a, b, cv2.RANSAC, 2)
    if H is not None and inliers.mean() > 0.8:
        error = np.linalg.norm(cv2.perspectiveTransform(a[:, None], H)[:, 0] - b, axis=1)
    else:
        F, inliers = cv2.findFundamentalMat(a, b, cv2.FM_RANSAC, 1.25, 0.995)
        if F is None or F.shape != (3, 3) or inliers.mean() < 0.6:
            return mask
        lines = cv2.computeCorrespondEpilines(a[:, None], 1, F)[:, 0]
        error = np.abs((lines[:, :2] * b).sum(1) + lines[:, 2])

    # Require several tracks consistent with a moving region. Ignore isolated errors.
    x, y = np.rint(a[error > 3.5]).astype(int).T
    mask[y, x] = 1
    cluster = cv2.boxFilter(
        mask, cv2.CV_16U, (41, 41), normalize=False, borderType=cv2.BORDER_CONSTANT
    )
    mask[cluster < 5] = 0
    return cv2.dilate(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))


def build(folder, report, log):
    dest = folder / "masks"
    dest.mkdir()
    paths = sorted((folder / "images").glob("*.jpg"))
    previous, current = None, None
    count = 0
    for i in range(len(paths) + 1):
        following = None
        if i < len(paths):
            following = resize(load_image(paths[i], cv2.IMREAD_GRAYSCALE), 480)
        if current is not None:
            moving = [moving_pixels(current, n) for n in (previous, following) if n is not None]
            region = np.minimum.reduce(moving)
            if region.mean() > 0.35:
                region.fill(0)
            count += int(region.any())
            mask = cv2.resize(
                255 * (1 - region), tuple(report["working_size"]), interpolation=cv2.INTER_NEAREST
            )
            ok, data = cv2.imencode(".png", mask)
            if not ok:
                raise ValueError("Failed to encode a motion mask.")
            data.tofile(dest / (paths[i - 1].name + ".png"))
            if i == 1 or i % 5 == 0 or i == len(paths):
                progress(
                    log,
                    f"Checked motion in {i}/{len(paths)} views · {count} masked",
                    current=i,
                    total=len(paths),
                )
        previous, current = current, following
    report["masked_frames"] = count
    log(f"Masked moving regions in {count}/{len(paths)} views")


def undistort(source, model, workspace):
    """Map motion masks into the pinhole camera used by CUDA fusion."""
    original = pc.Reconstruction(str(model))
    target = pc.Reconstruction(str(workspace / "sparse"))
    dest = workspace / "masks"
    dest.mkdir()
    # Each Motion video shares a single SIMPLE_RADIAL lens.
    lens = next(iter(original.cameras.values()))
    camera = next(iter(target.cameras.values()))
    K = lens.calibration_matrix()
    pinhole = camera.calibration_matrix()
    K[:2, 2] -= 0.5
    pinhole[:2, 2] -= 0.5
    maps = cv2.initUndistortRectifyMap(
        K,
        np.array([lens.params[3], 0.0, 0.0, 0.0]),
        None,
        pinhole,
        (camera.width, camera.height),
        cv2.CV_32FC1,
    )
    for image in target.images.values():
        name = image.name + ".png"
        mask = load_image(source / name, cv2.IMREAD_GRAYSCALE)
        filtered = cv2.remap(mask, *maps, cv2.INTER_NEAREST)
        ok, data = cv2.imencode(".png", filtered)
        if not ok:
            raise ValueError("Cannot save undistorted mask.")
        data.tofile(dest / name)
    return dest
