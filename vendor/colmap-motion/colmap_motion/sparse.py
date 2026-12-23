"""Streaming RootSIFT matching followed by native COLMAP geometric verification and SfM."""

from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass

import cv2
import numpy as np
import pycolmap as pc

from .progress import progress


def load_image(path, mode=cv2.IMREAD_COLOR):
    # imdecode also supports paths outside the active Windows code page.
    im = cv2.imdecode(np.fromfile(path, dtype=np.uint8), mode)
    if im is None:
        raise ValueError(f"Cannot decode {path}")
    return im


@dataclass
class Features:
    id: int
    xy: np.ndarray
    descriptors: np.ndarray


def features(path, image_id, limit, mask=None):
    im = load_image(path, cv2.IMREAD_GRAYSCALE)
    kp, desc = cv2.SIFT_create(nfeatures=limit, contrastThreshold=0.018).detectAndCompute(im, mask)
    if desc is None:
        return Features(image_id, np.empty((0, 2), np.float32), np.empty((0, 128), np.float32))
    # COLMAP pixel centers are at .5, OpenCV centers are at integer coordinates.
    xy = np.asarray([k.pt for k in kp], dtype=np.float32) + 0.5
    desc /= np.maximum(desc.sum(axis=1, keepdims=True), 1e-8)
    np.sqrt(desc, out=desc)
    return Features(image_id, xy, desc)


def correspondences(index, query, checks):
    ids, dist = index.knnSearch(query, 2, params={"checks": checks})
    # FLANN returns squared L2 distances. Enforce one match per target.
    src = np.flatnonzero(dist[:, 0] < 0.8**2 * dist[:, 1])
    score = dist[src, 0] / dist[src, 1]
    ordered = src[np.argsort(score)]
    _, keep = np.unique(ids[ordered, 0], return_index=True)
    src = ordered[keep]
    return np.column_stack((src, ids[src, 0])).astype(np.uint32)


def match_target(current, previous, checks):
    if len(current.xy) < 15:
        return []
    index = cv2.flann_Index(current.descriptors, {"algorithm": 1, "trees": 4})
    return [
        (src, correspondences(index, src.descriptors, checks))
        for src in previous
        if len(src.xy) >= 15
    ]


def loop_candidates(db, ids, preset, threads, vocab_tree, period):
    """Retrieve revisits and exclude pairs already searched by sequential matching."""
    options = pc.VocabTreePairingOptions()
    options.vocab_tree_path = str(vocab_tree)
    options.num_threads = threads
    options.num_images = min(24, len(ids))
    options.max_num_features = 1536
    options.num_nearest_neighbors = 2
    order = {idx: i for i, idx in enumerate(ids)}
    queries = list(dict.fromkeys([*ids[::period], ids[-1]]))
    generator = pc.VocabTreePairGenerator(options, db, queries)
    seen, groups = set(), {}
    for a, b in generator.all_pairs():
        distance = abs(order[a] - order[b])
        pair = tuple(sorted((a, b)))
        if distance < 3 or distance in preset.offsets or pair in seen:
            continue
        others = groups.setdefault(a, [])
        if len(others) < 6:
            others.append(b)
            seen.add(pair)
    return groups


def match(folder, preset, threads, report, log, focal_length=None, vocab_tree=None):
    path = str(folder / "database.db")
    images = folder / "images"
    reader = pc.ImageReaderOptions()
    if focal_length:
        h, w = load_image(next(images.glob("*.jpg")), cv2.IMREAD_GRAYSCALE).shape
        reader.camera_params = f"{focal_length},{w / 2},{h / 2},0"
    pc.Database.open(path).close()
    pc.import_images(path, str(images), camera_mode=pc.CameraMode.SINGLE, options=reader)
    options = pc.TwoViewGeometryOptions()
    options.ransac.max_error = 2.5
    options.ransac.random_seed = report["seed"]
    options.ransac.max_num_trials = 3000
    keys = tested = verified = 0
    inliers = []
    history = deque(maxlen=max(preset.offsets))
    pending = deque()
    workers = min(threads, 8)
    with pc.Database.open(path) as db, ThreadPoolExecutor(workers) as pool:
        camera = db.read_all_cameras()[0]
        rows = sorted(db.read_all_images(), key=lambda row: row.name)

        def finish(item):
            nonlocal tested, verified
            target, future = item
            for source, pairs in future.result():
                tested += 1
                if len(pairs) < options.min_num_inliers:
                    continue
                geometry = pc.estimate_two_view_geometry(
                    camera, source.xy, camera, target.xy, pairs, options
                )
                n = len(geometry.inlier_matches)
                if n >= options.min_num_inliers:
                    db.write_matches(source.id, target.id, pairs)
                    db.write_two_view_geometry(source.id, target.id, geometry)
                    inliers.append(n)
                    verified += 1

        with pc.DatabaseTransaction(db):
            for i, row in enumerate(rows):
                mask = None
                if report.get("mask"):
                    mask = load_image(folder / "masks" / (row.name + ".png"), cv2.IMREAD_GRAYSCALE)
                ft = features(images / row.name, row.image_id, preset.features, mask)
                if vocab_tree:
                    # FAISS uses COLMAP's quantized RootSIFT representation.
                    db.write_descriptors(
                        ft.id, np.clip(np.rint(ft.descriptors * 512), 0, 255).astype(np.uint8)
                    )
                db.write_keypoints(ft.id, ft.xy)
                keys += len(ft.xy)
                src = [history[-d] for d in preset.offsets if d <= len(history)]
                if src:
                    pending.append((ft, pool.submit(match_target, ft, src, preset.checks)))
                history.append(ft)
                if len(pending) >= workers:
                    finish(pending.popleft())
                if i == 0 or (i + 1) % 5 == 0 or i + 1 == len(rows):
                    progress(
                        log,
                        f"Extracted {i + 1}/{len(rows)} views · {verified:,} verified pairs",
                        current=i + 1,
                        total=len(rows),
                    )
            while pending:
                finish(pending.popleft())
        if vocab_tree:
            progress(log, "Searching for revisited views with the vocabulary tree", stage="loops")
            groups = loop_candidates(
                db,
                [row.image_id for row in rows],
                preset,
                threads,
                vocab_tree,
                report["loop_period"],
            )
            before = verified

            def read(idx):
                return Features(
                    idx,
                    db.read_keypoints(idx)[:, :2].copy(),
                    db.read_descriptors(idx).astype(np.float32) / 512,
                )

            with pc.DatabaseTransaction(db):
                for number, (idx, others) in enumerate(groups.items()):
                    if number % 5 == 0:
                        progress(
                            log,
                            f"Checking revisits in {number}/{len(groups)} groups",
                            current=number,
                            total=len(groups),
                        )
                    target = read(idx)
                    src = [read(j) for j in others]
                    pending.append((target, pool.submit(match_target, target, src, preset.checks)))
                    if len(pending) >= workers:
                        finish(pending.popleft())
                while pending:
                    finish(pending.popleft())
            report["loop_pairs"] = verified - before
            log(f"Verified {verified - before} additional pairs")

    report.update(
        features=keys,
        tested_pairs=tested,
        verified_pairs=verified,
        median_pair_inliers=int(np.median(inliers)) if inliers else 0,
    )
    if verified < 2:
        raise ValueError(
            "Too few verified image pairs. Use sharper, overlapping views with sideways movement."
        )


def reconstruct(folder, threads, report, log=print):
    models = folder / "models"
    models.mkdir()
    opts = pc.IncrementalPipelineOptions()
    opts.num_threads = opts.mapper.num_threads = threads
    opts.random_seed = opts.mapper.random_seed = report["seed"]
    opts.min_model_size = 3
    opts.mapper.init_min_tri_angle = 8.0
    opts.mapper.filter_max_reproj_error = 2.5
    opts.ba_local_max_num_iterations = 15
    opts.ba_local_max_refinements = 1
    opts.ba_global_max_num_iterations = 35
    opts.ba_global_max_refinements = 3
    opts.ba_local_function_tolerance = 1e-6
    opts.ba_global_function_tolerance = 1e-6
    opts.ba_global_frames_ratio = 1.25
    opts.ba_global_points_ratio = 1.25
    # Incremental mapping can start another model or discard a view.
    # Report activity without implying all candidates will register.
    added = 0

    def initial_pair():
        nonlocal added
        added = 2
        log("Initialized a camera pair")

    def next_image():
        nonlocal added
        added += 1
        if added < 10 or added % 5 == 0:
            log(f"Mapping cameras · {added} views added to this model")

    results = pc.incremental_mapping(
        str(folder / "database.db"),
        str(folder / "images"),
        str(models),
        opts,
        initial_image_pair_callback=initial_pair,
        next_image_callback=next_image,
    )
    return export_model(folder, results, report)


def export_model(folder, results, report, directory="models"):
    if not results:
        raise ValueError(
            "No 3D model. Check for parallax, scene cuts, motion blur or a changing zoom."
        )
    key, rec = max(
        results.items(), key=lambda item: (item[1].num_reg_images(), item[1].num_points3D())
    )
    if rec.num_reg_images() < 3 or rec.num_points3D() == 0:
        raise ValueError(
            "Fewer than three views could be reconstructed. Try a longer sideways pass."
        )
    report.update(
        models=len(results), model_path=f"{directory}/{key}", registered=rec.num_reg_images()
    )
    rec.export_PLY(str(folder / "sparse.ply"))
    return rec
