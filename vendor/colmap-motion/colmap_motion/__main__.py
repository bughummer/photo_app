import argparse
import os
import sys
from pathlib import Path

import cv2
import pycolmap as pc

from .api import rebuild_dense, reconstruct_video
from .presets import PRESETS


def main(log=None):
    p = argparse.ArgumentParser(
        description="Reconstruct a video into a new folder of colored point clouds."
    )
    p.add_argument("source", type=Path, help="video or original run directory with --reuse")
    p.add_argument("output", type=Path, help="new output folder, never overwritten")
    p.add_argument("--reuse", action="store_true", help="skip mapping and regenerate stereo")
    p.add_argument(
        "--preset", choices=PRESETS, help="default balanced, or original preset with --reuse"
    )
    p.add_argument("--dense", choices=["auto", "cuda", "cpu", "off"], default="auto")
    p.add_argument("--sparse", choices=["auto", "cuda", "cpu"], default="auto")
    p.add_argument("--mesh", choices=["none", "poisson", "delaunay"], default="none")
    p.add_argument("--vocab-tree", type=Path)
    p.add_argument("--mask", action="store_true")
    p.add_argument("--loop-period", type=int, default=8)
    p.add_argument("--seed", type=int, default=42)
    p.add_argument("--poisson-depth", type=int, default=9)
    for key in ["size", "features", "displacement", "stereo-views", "iterations"]:
        p.add_argument("--" + key, type=float if key == "displacement" else int)
    p.add_argument("--colmap", type=Path, help="path to CUDA-enabled colmap.exe")
    p.add_argument("--gpus", default="0", help="CUDA device IDs, e.g. 0 or 0,1")
    p.add_argument("--threads", type=int, default=min(os.cpu_count() or 4, 10))
    p.add_argument("--start", type=float, default=0.0)
    p.add_argument("--end", type=float)
    p.add_argument("--sample-rate", type=float, default=9.0, help="candidate frames per second")
    p.add_argument(
        "--uniform", action="store_true", help="keep every candidate, disabling keyframe selection"
    )
    p.add_argument(
        "--focal-px", type=float, help="initial focal length in working-resolution pixels"
    )
    p.add_argument("--verbose", action="store_true", help="include native COLMAP progress")
    args = p.parse_args()
    if not args.verbose:
        pc.logging.minloglevel = 1
    cv2.setNumThreads(max(1, min(4, args.threads)))
    kwargs = {
        "dense_mode": args.dense,
        "threads": args.threads,
        "gpus": args.gpus,
        "colmap": args.colmap,
        "log": log or (lambda msg: print(msg, flush=True)),
    }
    try:
        settings = {
            key: getattr(args, key)
            for key in ("size", "features", "displacement", "stereo_views", "iterations")
            if getattr(args, key) is not None
        }
        if args.reuse:
            if (
                args.start
                or args.vocab_tree
                or settings
                or args.mask
                or args.mesh != "none"
                or args.sparse != "auto"
                or args.end is not None
                or args.uniform
                or args.focal_px is not None
                or args.sample_rate != 9
            ):
                p.error("Frame selection and focal length cannot change with --reuse.")
            report = rebuild_dense(args.source, args.output, preset=args.preset, **kwargs)
        else:
            report = reconstruct_video(
                args.source,
                args.output,
                preset=args.preset or "balanced",
                start=args.start,
                end=args.end,
                sample_rate=args.sample_rate,
                uniform=args.uniform,
                focal_px=args.focal_px,
                sparse_mode=args.sparse,
                mesh=args.mesh,
                mask=args.mask,
                vocab_tree=args.vocab_tree,
                loop_period=args.loop_period,
                seed=args.seed,
                poisson_depth=args.poisson_depth,
                overrides=settings,
                **kwargs,
            )
    except KeyboardInterrupt:
        print("Stopped.", file=sys.stderr)
        return 130
    except Exception as exc:
        if args.verbose:
            raise
        print(f"Error — {exc}", file=sys.stderr)
        return 1
    if "dense_points" in report:
        print(
            f"{report['dense_backend'].upper()} stereo produced {report['dense_points']:,} points"
        )
    print(f"Finished in {report['seconds']['total']:.1f}s. Output saved in {args.output.resolve()}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
