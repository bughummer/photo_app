"""Optional CUDA feature extraction, matching and stereo through a standalone native COLMAP executable."""

import os
import re
import shutil
import sqlite3
import subprocess
from pathlib import Path

import pycolmap as pc

from . import masks, sparse
from .progress import progress


def executable(provided):
    requested = provided or os.environ.get("COLMAP_BIN")
    if requested:
        path = Path(requested).expanduser()
        if not path.is_file():
            raise ValueError(f"COLMAP executable not found at {path}")
        if os.name == "nt" and path.suffix.lower() != ".exe":
            raise ValueError("Specify the native colmap.exe in the bin folder.")
        return path.resolve()
    if os.name == "nt" and os.environ.get("LOCALAPPDATA"):
        root = Path(os.environ["LOCALAPPDATA"]) / "Photo Flow Studio"
        installed = sorted(root.glob("colmap*/bin/colmap.exe"))
        if installed:
            return installed[-1].resolve()
    found = shutil.which("colmap.exe" if os.name == "nt" else "colmap")
    if found:
        return Path(found).resolve()
    raise ValueError("No native COLMAP found. Specify --colmap with a CUDA-enabled executable.")


def gpu_indices(value):
    if not re.fullmatch(r"(?:0|[1-9]\d*)(?:,(?:0|[1-9]\d*))*", value):
        raise ValueError("Use a GPU index such as 0 or a list such as 0,1.")
    if len(set(value.split(","))) != len(value.split(",")):
        raise ValueError("Select each GPU only once.")
    return value


def ply_count(path):
    with path.open("rb") as f:
        if f.readline(64).strip() != b"ply":
            raise ValueError("Fusion produced an invalid PLY file.")
        for _ in range(100):
            line = f.readline(256)
            if line.startswith(b"element vertex "):
                return int(line.split()[-1])
            if not line or line.startswith(b"end_header"):
                break
    raise ValueError("Fusion output contains no vertex header.")


def check_cuda(binary, folder, env):
    info = subprocess.run(
        [str(binary), "-h"],
        check=False,
        cwd=folder,
        env=env,
        capture_output=True,
        text=True,
        errors="replace",
        timeout=30,
    )
    banner = (info.stdout + info.stderr).strip()
    if info.returncode:
        raise ValueError(f"COLMAP version check failed ({info.returncode}). {banner[-500:]}")
    if "without cuda" in banner.lower() or "no cuda" in banner.lower():
        raise ValueError("This COLMAP build has no CUDA support.")
    return next((line for line in banner.splitlines() if "COLMAP " in line), "unknown")


def runner(binary, folder, report, log, require_cuda=True):
    binary = executable(binary)
    env = os.environ.copy()
    env.setdefault("CUDA_DEVICE_ORDER", "PCI_BUS_ID")
    if os.name == "nt":
        env["QT_PLUGIN_PATH"] = str(binary.parent.parent / "plugins")
        env["PATH"] = os.pathsep.join(
            (str(binary.parent), str(binary.parent.parent / "lib"), env.get("PATH", ""))
        )
    if require_cuda:
        report["external_colmap"] = check_cuda(binary, folder, env)
        report["gpu_indices"] = gpu_indices(report.get("gpus", "0"))

    def run(stage, *args, timeout=None):
        progress(log, "COLMAP · " + stage.replace("_", " "), stage=stage)
        stage_log = folder / f"{stage}.log"
        with stage_log.open("wb") as dest:
            result = subprocess.run(
                [str(binary), stage, *map(str, args)],
                check=False,
                cwd=folder,
                env=env,
                timeout=timeout,
                stdout=dest,
                stderr=subprocess.STDOUT,
            )
        if result.returncode:
            with stage_log.open("rb") as f:
                f.seek(max(0, stage_log.stat().st_size - 1200))
                tail = f.read().decode(errors="replace").strip()
            raise ValueError(f"{stage} failed ({result.returncode}). See {stage}.log. {tail}")

    return run


def reconstruct(folder, preset, report, binary, vocab_tree, log):
    """Use the same native COLMAP version for all writes/reads of its database."""
    run = runner(binary, folder, report, log)
    db = folder / "cuda.db"
    images = folder / "images"
    models = folder / "gpu_models"
    models.mkdir()
    common = ["--database_path", db]
    version = re.search(r"COLMAP (\d+)\.(\d+)", report["external_colmap"])
    release = tuple(map(int, version.groups())) if version else (0, 0)
    modern = release >= (3, 13)
    if vocab_tree and release < (3, 11):
        raise ValueError("FAISS vocabulary trees require COLMAP 3.11 or newer.")
    extract = "FeatureExtraction" if modern else "SiftExtraction"
    match = "FeatureMatching" if modern else "SiftMatching"
    threads, gpu = report["threads"], report["gpus"]
    extra = []
    if report["mask"]:
        extra.extend(["--ImageReader.mask_path", folder / "masks"])
    if report["focal_px"]:
        w, h = report["working_size"]
        extra.extend(["--ImageReader.camera_params", f"{report['focal_px']},{w / 2},{h / 2},0"])
    log(f"Extracting SIFT features on CUDA {gpu}")
    run(
        "feature_extractor",
        *common,
        "--image_path",
        images,
        "--ImageReader.single_camera",
        1,
        "--ImageReader.camera_model",
        "SIMPLE_RADIAL",
        f"--{extract}.use_gpu",
        1,
        f"--{extract}.gpu_index",
        gpu,
        "--FeatureExtraction.max_image_size"
        if release >= (4, 0)
        else "--SiftExtraction.max_image_size",
        preset.size,
        f"--{extract}.num_threads",
        threads,
        "--SiftExtraction.max_num_features",
        preset.features,
        *extra,
    )
    loop = []
    if vocab_tree:
        loop = [
            "--SequentialMatching.loop_detection",
            1,
            "--SequentialMatching.vocab_tree_path",
            vocab_tree,
            "--SequentialMatching.loop_detection_period",
            report["loop_period"],
            "--SequentialMatching.loop_detection_num_images",
            24,
            "--SequentialMatching.loop_detection_max_num_features",
            1536,
        ]
    log(f"Matching features on CUDA {gpu}")
    run(
        "sequential_matcher",
        *common,
        f"--{match}.use_gpu",
        1,
        f"--{match}.gpu_index",
        gpu,
        f"--{match}.num_threads",
        threads,
        *(["--SequentialMatching.num_threads", threads] if release >= (3, 12) else []),
        "--SequentialMatching.overlap",
        len(preset.offsets),
        "--SequentialMatching.quadratic_overlap",
        1,
        *loop,
    )
    with sqlite3.connect(db) as conn:
        report["features"] = conn.execute("SELECT total(rows) FROM keypoints").fetchone()[0]
        report["verified_pairs"] = conn.execute(
            "SELECT count(*) FROM two_view_geometries WHERE rows>0"
        ).fetchone()[0]
    conn.close()
    run(
        "mapper",
        *common,
        "--image_path",
        images,
        "--output_path",
        models,
        "--Mapper.num_threads",
        threads,
        "--Mapper.min_model_size",
        3,
        "--Mapper.init_min_tri_angle",
        8,
        "--Mapper.filter_max_reproj_error",
        2.5,
        "--Mapper.random_seed" if modern else "--random_seed",
        report["seed"],
    )
    results = {
        p.name: pc.Reconstruction(str(p)) for p in models.iterdir() if (p / "images.bin").is_file()
    }
    return sparse.export_model(folder, results, report, "gpu_models")


def densify(images, model, folder, preset, threads, gpus, binary, report, log):
    run = runner(binary, folder, report, log)
    workspace = folder / "stereo"
    workspace.mkdir()
    run(
        "image_undistorter",
        "--image_path",
        images,
        "--input_path",
        model,
        "--output_path",
        workspace,
        "--output_type",
        "COLMAP",
        "--max_image_size",
        preset.size,
    )
    # Bound source views per reference. This configuration belongs to our new workspace.
    config = workspace / "stereo" / "patch-match.cfg"
    lines = config.read_text(encoding="utf-8").splitlines()
    n = min(preset.stereo_views, report["registered"] - 1)
    config.write_text(
        "\n".join(f"__auto__, {n}" if s.strip().startswith("__auto__") else s for s in lines)
        + "\n",
        encoding="utf-8",
    )
    run(
        "patch_match_stereo",
        "--workspace_path",
        workspace,
        "--workspace_format",
        "COLMAP",
        "--PatchMatchStereo.gpu_index",
        gpus,
        "--PatchMatchStereo.max_image_size",
        preset.size,
        "--PatchMatchStereo.num_iterations",
        preset.iterations,
        "--PatchMatchStereo.geom_consistency",
        1,
    )
    tmp = workspace / "fused.ply"
    fusion_options = []
    if (images.parent / "masks").is_dir():
        path = masks.undistort(images.parent / "masks", model, workspace)
        fusion_options = ["--StereoFusion.mask_path", path]
    run(
        "stereo_fusion",
        "--workspace_path",
        workspace,
        "--workspace_format",
        "COLMAP",
        "--input_type",
        "geometric",
        "--StereoFusion.num_threads",
        threads,
        *fusion_options,
        "--StereoFusion.min_num_pixels",
        min(5, report["registered"]),
        "--output_path",
        tmp,
    )
    count = ply_count(tmp)
    if count < 1:
        raise ValueError("CUDA stereo returned no points. Check overlap and camera motion.")
    tmp.rename(folder / "dense.ply")
    report["dense_points"] = count
