"""High level API. The only writable location is the requested new run directory."""

import json
import math
import sqlite3
import subprocess
from contextlib import contextmanager
from dataclasses import asdict, replace
from pathlib import Path
from time import perf_counter

import cv2
import pycolmap as pc

from . import cuda, dense, frames, masks, meshing, sparse
from .cloud import evaluate
from .coverage import write_coverage
from .presets import PRESETS, Preset
from .progress import progress


def _save(folder, report):
    tmp = folder / "report.json.tmp"
    tmp.write_text(json.dumps(report, indent=2, allow_nan=False), encoding="utf-8")
    tmp.replace(folder / "report.json")


@contextmanager
def _run(output, report, log):
    folder = Path(output).expanduser().resolve()
    if folder.exists():
        raise FileExistsError(f"Choose a new output directory. Already exists at {folder}")
    folder.mkdir(parents=True, exist_ok=False)
    start = perf_counter()
    report.update(
        status="running", seconds={}, warnings=[], pycolmap=pc.__version__, opencv=cv2.__version__
    )
    _save(folder, report)

    @contextmanager
    def time_stage(name):
        label = (
            name.replace("_", " ")
            .replace("cuda", "CUDA")
            .replace("cpu", "CPU")
            .replace("poisson", "Poisson")
            .replace("delaunay", "Delaunay")
        )
        progress(log, f"Starting {label}…", stage=name)
        report["stage"] = name
        _save(folder, report)
        t = perf_counter()
        try:
            yield
        finally:
            elapsed = perf_counter() - t
            report["seconds"][name] = round(elapsed, 4)
            _save(folder, report)
            log(f"{label} took {elapsed:.1f}s")

    try:
        yield folder, time_stage
        report["status"] = "complete"
    except (Exception, KeyboardInterrupt) as exc:
        report["status"] = "failed"
        report["error"] = str(exc) or type(exc).__name__
        raise
    finally:
        report["seconds"]["total"] = round(perf_counter() - start, 4)
        _save(folder, report)


def _stereo(rec, images, model, folder, time_stage, report, colmap, log):
    requested = report["dense_requested"]
    report["dense_backend"] = "off"
    if requested == "off":
        return
    if requested in ("cuda", "auto"):
        try:
            with time_stage("cuda_stereo"):
                cuda.densify(
                    images,
                    model,
                    folder,
                    Preset(**report["settings"]),
                    report["threads"],
                    report["gpus"],
                    colmap,
                    report,
                    log,
                )
            report["dense_backend"] = "cuda"
            return
        except (ValueError, OSError, subprocess.SubprocessError, RuntimeError, cv2.error) as exc:
            report["cuda_error"] = str(exc)
            if requested == "cuda":
                raise
            message = f"Switching to CPU stereo. {exc}"
            if report.get("matching_cuda_error") == str(exc):
                report["warnings"].remove(f"Switching to CPU matching. {exc}")
                message = f"Switching to CPU for matching and stereo. {exc}"
            report["warnings"].append(message)
            log(message)
    report["dense_backend"] = "cpu"
    with time_stage("cpu_stereo"):
        dense.densify(
            rec,
            images,
            folder,
            report,
            log,
            stride={"fast": 4, "balanced": 3, "detail": 2}[report["preset"]],
        )


def _options(preset, dense_mode, threads, gpus):
    if preset not in PRESETS or dense_mode not in ("auto", "cpu", "cuda", "off"):
        raise ValueError("Invalid preset or dense mode.")
    if not isinstance(threads, int) or not 1 <= threads <= 128:
        raise ValueError("Use between 1 and 128 workers.")
    return {
        "preset": preset,
        "settings": asdict(PRESETS[preset]),
        "dense_requested": dense_mode,
        "threads": threads,
        "gpus": cuda.gpu_indices(str(gpus)),
        "sparse_backend": "cpu",
    }


def reconstruct_video(
    video,
    output,
    *,
    preset="balanced",
    dense_mode="auto",
    threads=8,
    gpus="0",
    colmap=None,
    start=0.0,
    end=None,
    sample_rate=9.0,
    uniform=False,
    focal_px=None,
    sparse_mode="auto",
    vocab_tree=None,
    mask=False,
    mesh="none",
    loop_period=8,
    seed=42,
    poisson_depth=9,
    overrides=None,
    log=print,
):
    """Create a new directory containing the model, PLYs, diagnostics and reusable frames.

    Times are in seconds. focal_px is the initial focal length at the working resolution.
    A callable accepting one string may be passed as log. Returns a JSON-compatible report.
    """
    source = Path(video).expanduser().resolve()
    if not source.is_file():
        raise FileNotFoundError(f"Video does not exist at {source}")
    if (
        not math.isfinite(start)
        or start < 0
        or (end is not None and (not math.isfinite(end) or end <= start))
    ):
        raise ValueError("Use a nonnegative start and a later end time.")
    if not 0 < sample_rate <= 240:
        raise ValueError("Sample rate must be positive and at most 240.")
    if focal_px is not None and (not math.isfinite(focal_px) or focal_px <= 0):
        raise ValueError("Focal length must be positive.")
    report = _options(preset, dense_mode, threads, gpus)
    if sparse_mode not in ("cpu", "auto", "cuda") or mesh not in ("none", "poisson", "delaunay"):
        raise ValueError("Unknown matching or meshing method.")
    if mesh == "poisson" and dense_mode == "off":
        raise ValueError("Poisson requires dense stereo.")
    if not 1 <= loop_period <= 100 or not 0 <= seed <= 2147483647 or not 6 <= poisson_depth <= 12:
        raise ValueError("Invalid search interval, random seed or Poisson depth.")
    if vocab_tree:
        vocab_tree = Path(vocab_tree).resolve(strict=True)
    limits = {
        "size": (320, 4096),
        "features": (500, 32768),
        "displacement": (0.005, 0.25),
        "stereo_views": (2, 32),
        "iterations": (1, 12),
    }
    for key, value in (overrides or {}).items():
        if key not in limits or not limits[key][0] <= value <= limits[key][1]:
            raise ValueError(f"Invalid override for {key}.")
    settings = replace(PRESETS[preset], **(overrides or {}))
    report.update(
        settings=asdict(settings),
        sparse_requested=sparse_mode,
        mesh=mesh,
        mask=mask,
        vocab_tree=vocab_tree.name if vocab_tree else None,
        loop_period=loop_period,
        seed=seed,
        poisson_depth=poisson_depth,
    )
    cv2.setRNGSeed(seed)
    report.update(
        video=source.name,
        start=start,
        end=end,
        sample_rate=sample_rate,
        uniform=uniform,
        focal_px=focal_px,
    )
    with _run(output, report, log) as (folder, stage):
        with stage("frames"):
            frames.sample(source, folder, settings, report, log, start, end, sample_rate, uniform)
        log(f"Kept {report['selected']} of {report['candidates']} sampled frames")
        if mask:
            with stage("motion_masks"):
                masks.build(folder, report, log)
        rec = None
        if sparse_mode != "cpu":
            try:
                with stage("cuda_matching_and_mapping"):
                    rec = cuda.reconstruct(folder, settings, report, colmap, vocab_tree, log)
                report["sparse_backend"] = "cuda"
            except (
                ValueError,
                OSError,
                subprocess.SubprocessError,
                RuntimeError,
                sqlite3.Error,
            ) as exc:
                if sparse_mode == "cuda":
                    raise
                report["matching_cuda_error"] = str(exc)
                message = f"Switching to CPU matching. {exc}"
                log(message)
                report["warnings"].append(message)
        if rec is None:
            with stage("features_and_matching"):
                sparse.match(folder, settings, threads, report, log, focal_px, vocab_tree)
            with stage("mapping_and_export"):
                rec = sparse.reconstruct(folder, threads, report, log)
        with stage("quality_check"):
            evaluate(rec, folder, report)
            write_coverage(rec, folder, report)
        log(
            f"Registered {report['registered']}/{report['selected']} views, "
            f"{report['points']:,} landmarks, mean error {report['mean_error_px']:.3f} px"
        )
        for warning in report["warnings"]:
            log(f"Warning — {warning}")
        _stereo(
            rec,
            folder / "images",
            folder / report["model_path"],
            folder,
            stage,
            report,
            colmap,
            log,
        )
        if mesh != "none":
            try:
                with stage(mesh + "_meshing"):
                    meshing.build(folder, rec, report, colmap, log)
            except (
                ValueError,
                OSError,
                RuntimeError,
                cv2.error,
                subprocess.SubprocessError,
            ) as exc:
                warning = f"Mesh failed. Point cloud retained. {exc}"
                report["warnings"].append(warning)
                log(warning)
    return report


def rebuild_dense(
    previous, output, *, preset=None, dense_mode="auto", threads=8, gpus="0", colmap=None, log=print
):
    """Reuse a previous sparse solution. Write every new file into a fresh directory."""
    source = Path(previous).expanduser().resolve()
    old = json.loads((source / "report.json").read_text(encoding="utf-8"))
    if "model_path" not in old or not (source / "images").is_dir():
        raise ValueError("Select the original video run with images and a completed sparse model.")
    if dense_mode == "off":
        raise ValueError("Choose cpu, cuda or auto when rebuilding dense output.")
    model = (source / old["model_path"]).resolve()
    if not model.is_relative_to(source) or not (model / "images.bin").is_file():
        raise ValueError("Invalid model path in the source report.")
    report = _options(preset or old["preset"], dense_mode, threads, gpus)
    rec = pc.Reconstruction(str(model))
    if not all(
        Path(im.name).name == im.name and (source / "images" / im.name).is_file()
        for im in rec.images.values()
    ):
        raise ValueError("A registered image is missing or has an invalid name.")
    report.update(registered=rec.num_reg_images(), source_run=source.name)
    with _run(output, report, log) as (folder, stage):
        _stereo(rec, source / "images", model, folder, stage, report, colmap, log)
    return report
