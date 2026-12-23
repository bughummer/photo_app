import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np

from colmap_motion import cuda, masks, meshing, sparse
from colmap_motion.presets import PRESETS


class TestOptions(unittest.TestCase):
    def test_camera_pan_and_independent_motion(self):
        random = np.random.default_rng(9)
        bg = random.integers(0, 256, (288, 480), dtype=np.uint8)
        obj = random.integers(0, 256, (80, 90), dtype=np.uint8)
        current = bg.copy()
        current[100:180, 110:200] = obj
        self.assertFalse(masks.moving_pixels(current, np.roll(current, 4, axis=1)).any())
        later = np.roll(bg, 4, axis=1)
        later[108:188, 114:204] = obj
        region = masks.moving_pixels(current, later)
        self.assertGreater(region[100:180, 110:200].mean(), 0.75)
        self.assertLess(region[:, 300:].mean(), 0.01)

    def test_loop_candidates_skip_previous_pairs_and_symmetric_duplicates(self):
        ids = [12, 10, 6, 4, 2, 1, 15, 21]
        with patch.object(sparse.pc, "VocabTreePairGenerator") as generator:
            generator.return_value.all_pairs.return_value = [
                (12, 12),
                (12, 10),
                (12, 2),
                (12, 1),
                (1, 12),
                (21, 6),
            ]
            result = sparse.loop_candidates(None, ids, PRESETS["fast"], 2, "tree.bin", 5)
        self.assertEqual(result, {12: [1], 21: [6]})
        options, _, queries = generator.call_args.args
        self.assertEqual(options.vocab_tree_path, "tree.bin")
        self.assertEqual(queries, [12, 1, 21])

    def test_mesh_excludes_depth_discontinuities(self):
        pixels = np.array([[x, y] for x in range(2, 12, 2) for y in range(2, 12, 2)])
        depth = np.where(pixels[:, 0] > 6, 5.0, 1.0)
        faces = meshing.triangulate(pixels, depth, 16, 16, 2)
        self.assertGreater(len(faces), 5)
        self.assertTrue((np.ptp(depth[faces], axis=1) == 0).all())

    def test_native_matches_use_selected_gpus_tree_and_mask(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            db = sqlite3.connect(folder / "cuda.db")
            db.executescript(
                "CREATE TABLE keypoints(rows INTEGER); CREATE TABLE two_view_geometries(rows INTEGER);"
            )
            db.close()
            report = {
                "external_colmap": "COLMAP 4.2.1",
                "threads": 6,
                "mask": True,
                "focal_px": None,
                "seed": 23,
                "gpus": "0,1",
                "loop_period": 6,
            }
            tree = folder / "vocabulary tree.bin"
            with patch.object(cuda, "runner") as make_run, patch.object(sparse, "export_model"):
                cuda.reconstruct(folder, PRESETS["balanced"], report, None, tree, lambda _: None)
            extraction, matching, mapping = [
                call.args for call in make_run.return_value.call_args_list
            ]

            def option(cmd, flag):
                return cmd[cmd.index("--" + flag) + 1]

            self.assertEqual(option(extraction, "FeatureExtraction.gpu_index"), "0,1")
            self.assertEqual(option(extraction, "FeatureExtraction.use_gpu"), 1)
            self.assertEqual(option(extraction, "ImageReader.mask_path"), folder / "masks")
            self.assertEqual(option(matching, "FeatureMatching.gpu_index"), "0,1")
            self.assertEqual(option(matching, "FeatureMatching.use_gpu"), 1)
            self.assertEqual(option(matching, "SequentialMatching.vocab_tree_path"), tree)
            self.assertEqual(option(matching, "SequentialMatching.loop_detection_period"), 6)
            self.assertEqual(option(mapping, "Mapper.random_seed"), 23)
