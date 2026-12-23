"""Surface reconstruction. Keep the original point cloud intact for export."""

import os
import shutil
import subprocess
import sys
from pathlib import Path

import cv2
import numpy as np

from . import cuda
from .cloud import Cloud


def batches(folder, report):
    # The CPU writer stores a contiguous block for each reference camera.
    with (folder / "dense.ply").open("rb") as src:
        while True:
            line = src.readline(512)
            if line.strip() == b"end_header":
                break
            if not line or src.tell() > 4096:
                raise ValueError("Invalid dense PLY header")
        for image_id, count in report["reference_counts"]:
            yield image_id, np.fromfile(src, dtype=Cloud.record, count=count)


def oriented_cloud(folder, rec, report):
    """Fit tangent planes in small neighborhoods, oriented toward the observing camera."""
    target = folder / "oriented.ply"
    with Cloud(target, normals=True) as dst:
        for image_id, points in batches(folder, report):
            xyz = np.ascontiguousarray(points["xyz"])
            if len(xyz) < 12:
                continue
            camera = rec.images[image_id].projection_center()
            index = cv2.flann_Index(xyz, {"algorithm": 1, "trees": 4})
            for start in range(0, len(xyz), 32768):
                block = xyz[start : start + 32768]
                ids, _ = index.knnSearch(block, 12, params={"checks": 32})
                neighbors = xyz[ids]
                neighbors -= neighbors.mean(axis=1, keepdims=True)
                values, axes = np.linalg.eigh(neighbors.transpose(0, 2, 1) @ neighbors)
                normals = axes[:, :, 0].copy()
                normals[np.sum(normals * (camera - block), axis=1) < 0] *= -1
                keep = (values[:, 1] > 0) & (values[:, 0] < 0.5 * values[:, 1])
                dst.append(
                    block[keep], points["rgb"][start : start + len(block)][keep], normals[keep]
                )
    if dst.count < 50:
        raise ValueError("Too few reliable surface normals for Poisson.")
    return target


def triangulate(pixels, depth, width, height, spacing):
    """Delaunay in the reference image. Cut triangles across holes and depth steps."""
    x, y = np.rint(pixels).astype(int).T
    inside = (x >= 0) & (x < width) & (y >= 0) & (y < height) & (depth > 0)
    lookup = np.full((height, width), -1, np.int32)
    lookup[y[inside], x[inside]] = np.flatnonzero(inside)
    coords = np.column_stack((x[inside], y[inside])).astype(np.float32)
    if len(coords) < 3:
        return np.empty((0, 3), np.int32)
    subdiv = cv2.Subdiv2D((0, 0, width, height))
    subdiv.insert(coords)
    triangles = np.asarray(subdiv.getTriangleList(), dtype=int).reshape(-1, 3, 2)
    sides = triangles - np.roll(triangles, 1, axis=1)
    close = np.max((sides * sides).sum(2), axis=1) <= (spacing * 3.5) ** 2
    triangles = triangles[close]
    faces = lookup[triangles[:, :, 1], triangles[:, :, 0]]
    z = depth[faces]
    return faces[np.ptp(z, axis=1) < 0.05 * np.min(z, axis=1), ::-1]


def landmarks(rec):
    for image in rec.images.values():
        observations = image.get_observation_points2D()
        if len(observations) < 3:
            continue
        points = np.empty(len(observations), Cloud.record)
        for i, obs in enumerate(observations):
            point = rec.points3D[obs.point3D_id]
            points[i] = (point.xyz, point.color)
        yield image.image_id, points


def view_mesh(folder, rec, report):
    """Triangulate measured CPU depths in their own calibrated image planes."""
    count = 0
    groups = landmarks(rec) if report["dense_backend"] == "off" else batches(folder, report)
    # Stream vertices and faces separately so the mesh size can exceed available RAM.
    with (folder / "faces.bin").open("wb") as face_file, Cloud(folder / "vertices.ply") as vertices:
        for image_id, points in groups:
            image = rec.images[image_id]
            camera = image.camera
            local = image.cam_from_world() * points["xyz"].astype(float)
            pixels = camera.img_from_cam(local) - 0.5
            faces = triangulate(
                pixels,
                local[:, 2],
                camera.width,
                camera.height,
                report.get("cpu_stride", max(camera.width, camera.height) / 75),
            )
            if not len(faces):
                continue
            used, indices = np.unique(faces.ravel(), return_inverse=True)
            records = np.empty(len(faces), [("count", "u1"), ("indices", "<i4", 3)])
            records["count"] = 3
            records["indices"] = indices.reshape(-1, 3) + vertices.count
            records.tofile(face_file)
            vertices.append(points["xyz"][used], points["rgb"][used])
            count += len(faces)
    if not count:
        raise ValueError("Insufficient continuous surfaces for Delaunay.")
    with (folder / "mesh.ply").open("wb") as dest, vertices.path.open("rb") as src:
        for line in src:
            if line.strip() == b"end_header":
                break
            dest.write(line)
        dest.write(
            f"element face {count}\nproperty list uchar int vertex_indices\nend_header\n".encode()
        )
        shutil.copyfileobj(src, dest)
        with (folder / "faces.bin").open("rb") as faces:
            shutil.copyfileobj(faces, dest)
    vertices.path.unlink()
    (folder / "faces.bin").unlink()


def build(folder, rec, report, colmap, log):
    target = folder / "mesh.ply"
    backend = report["dense_backend"]
    if report["mesh"] == "poisson":
        source = oriented_cloud(folder, rec, report) if backend == "cpu" else folder / "dense.ply"
        # Native Poisson writes PR_* files in its working directory and can
        # exit the process on bad input. Keep the point cloud and report safe.
        subprocess.run(
            [
                sys.executable,
                "-I",
                "-B",
                str(Path(__file__).with_name("poisson.py")),
                source.name,
                target.name,
                str(report["poisson_depth"]),
                str(report["threads"]),
            ],
            cwd=folder,
            check=True,
        )
    elif backend == "cpu" or (backend == "off" and report["sparse_backend"] == "cpu"):
        log("Delaunay triangulation of CPU samples by camera view")
        view_mesh(folder, rec, report)
    else:
        run = cuda.runner(colmap, folder, report, log, require_cuda=False)
        source = folder / report["model_path"]
        if backend == "cuda":
            source = folder / "stereo"
            # Fusion left the matching .vis file in the workspace.
            try:
                os.link(folder / "dense.ply", source / "fused.ply")
            except OSError:
                shutil.copyfile(folder / "dense.ply", source / "fused.ply")
        run(
            "delaunay_mesher",
            "--input_type",
            "dense" if backend == "cuda" else "sparse",
            "--input_path",
            source,
            "--output_path",
            target,
            "--DelaunayMeshing.num_threads",
            report["threads"],
            timeout=1800,
        )

    with target.open("rb") as mesh:
        header = mesh.read(4096).split(b"end_header")[0]
    count = next(
        (
            int(line.split()[-1])
            for line in header.splitlines()
            if line.startswith(b"element face ")
        ),
        0,
    )
    if count < 1:
        raise ValueError("No triangles. Check overlap or change the meshing settings.")
    report["mesh_faces"] = count
    log(f"Mesh ready with {count:,} faces")
