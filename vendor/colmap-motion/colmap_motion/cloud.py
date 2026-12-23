"""Write standard binary PLY incrementally, including on multi-minute walks."""

import numpy as np


class Cloud:
    record = np.dtype([("xyz", "<f4", 3), ("rgb", "u1", 3)])

    def __init__(self, path, normals=False):
        self.normals = normals
        if normals:
            self.record = np.dtype([("xyz", "<f4", 3), ("normal", "<f4", 3), ("rgb", "u1", 3)])
        self.path = path
        self.partial = path.with_suffix(".ply.part")
        self.count = 0

    def __enter__(self):
        self.file = self.partial.open("xb")
        self.header()
        return self

    def header(self):
        self.file.seek(0)
        self.file.write(
            (
                "ply\nformat binary_little_endian 1.0\n"
                f"element vertex {self.count:<16d}\n"
                "property float x\nproperty float y\nproperty float z\n"
                + (
                    "property float nx\nproperty float ny\nproperty float nz\n"
                    if self.normals
                    else ""
                )
                + "property uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n"
            ).encode("ascii")
        )

    def append(self, xyz, colors, normals=None):
        points = np.empty(len(xyz), self.record)
        points["xyz"], points["rgb"] = xyz, colors
        if self.normals:
            points["normal"] = normals
        self.file.write(points.tobytes())
        self.count += len(xyz)

    def __exit__(self, exc_type, exc, tb):
        try:
            if exc_type is None and self.count:
                self.header()
        finally:
            self.file.close()
        if exc_type is None and self.count:
            self.partial.rename(self.path)
        else:
            self.partial.unlink(missing_ok=True)


def evaluate(rec, folder, report):
    points = list(rec.points3D.values())
    xyz = np.array([p.xyz for p in points])
    colors = np.array([p.color for p in points])
    errors = np.array([p.error for p in points])
    lengths = np.array([p.track.length() for p in points])
    keep = (lengths >= 3) & (errors <= 1.0) & np.isfinite(xyz).all(axis=1)
    if keep.any():
        center = np.median(xyz[keep], axis=0)
        radius = np.linalg.norm(xyz - center, axis=1)
        # Only remove very distant points from the filtered export.
        keep &= radius <= 4 * np.percentile(radius[keep], 90)
        with Cloud(folder / "clean.ply") as cloud:
            cloud.append(xyz[keep], colors[keep])
    report.update(
        points=len(points),
        tracks_3plus=int((lengths >= 3).sum()),
        clean_points=int(keep.sum()),
        mean_track_length=float(lengths.mean()),
        mean_error_px=float(errors.mean()),
        p90_error_px=float(np.percentile(errors, 90)),
        registered_fraction=rec.num_reg_images() / report["selected"],
    )
    warnings = report["warnings"]
    if report["registered_fraction"] < 0.85 or report["models"] > 1:
        warnings.append(
            "Incomplete walk or disconnected models. Try a shorter continuous segment "
            "with more overlap. Only the largest connected model is exported."
        )
    if keep.sum() < 0.6 * len(points) or keep.sum() < 150:
        warnings.append(
            "Few well-supported landmarks. Use sharper footage with more sideways parallax."
        )
    if report["mean_error_px"] > 1.0:
        warnings.append(
            "High reprojection error. Check for changing zoom, stabilization and moving subjects."
        )
    registered = sorted(im.name for im in rec.images.values())
    (folder / "registered.txt").write_text("\n".join(registered) + "\n", encoding="utf-8")
