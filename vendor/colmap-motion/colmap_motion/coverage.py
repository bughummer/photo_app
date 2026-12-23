"""Make gaps in a reconstruction visible without relying on the point count."""

import csv

import numpy as np


def write_coverage(rec, folder, report):
    sequence = folder / "frames.csv"
    if not sequence.is_file():
        return
    by_name = {im.name: im for im in rec.images.values()}
    with sequence.open(encoding="utf-8", newline="") as f:
        frames = list(csv.DictReader(f))
    coverage = []
    lost = longest = 0
    with (folder / "trajectory.csv").open("w", encoding="utf-8", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(
            [
                "frame",
                "seconds",
                "file",
                "registered",
                "observations",
                "grid_coverage",
                "center_x",
                "center_y",
                "center_z",
            ]
        )
        for row in frames:
            prefix = [row["frame"], row["seconds"], row["file"]]
            image = by_name.get(row["file"])
            if image is None:
                lost += 1
                longest = max(lost, longest)
                writer.writerow(prefix + [0, 0, 0.0, "", "", ""])
                continue
            lost = 0
            obs = image.get_observation_points2D()
            xy = np.array([o.xy for o in obs]).reshape(-1, 2)
            cells, _, _ = np.histogram2d(
                xy[:, 0],
                xy[:, 1],
                bins=(8, 6),
                range=((0, image.camera.width), (0, image.camera.height)),
            )
            fraction = float((cells >= 2).mean())
            coverage.append(fraction)
            writer.writerow(prefix + [1, len(obs), round(fraction, 4), *image.projection_center()])
    report["longest_unregistered_run"] = longest
    report["median_image_coverage"] = float(np.median(coverage)) if coverage else 0.0
    if report["median_image_coverage"] < 0.25:
        report["warnings"].append(
            "Most views have landmarks in less than a quarter of the frame. "
            "Try a better-lit section with detail across the scene."
        )
    if longest >= 3:
        report["warnings"].append(
            f"{longest} consecutive selected views are missing from the main model. "
            "See trajectory.csv and check for fast turns or cuts."
        )
