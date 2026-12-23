import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
import pycolmap as pc

from colmap_motion import api, cuda
from colmap_motion.cloud import Cloud
from colmap_motion.dense import observe, project
from colmap_motion.frames import Frame, motion, select
from colmap_motion.presets import PRESETS
from colmap_motion.sparse import correspondences


class TestMotion(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.base = Path(temp.name)
        self.out = self.base / "new run"
        self.texture = np.random.default_rng(78).integers(0, 256, (144, 240), dtype=np.uint8)

    def test_repeated_frames(self):
        frames = [Frame(i, i / 9.0, self.texture, self.texture, 5.0) for i in range(32)]
        self.assertEqual([f.index for f in select(frames, 0.045)], [0])
        self.assertEqual(motion(self.texture, self.texture), 0.0)

    def test_camera_shift(self):
        shifted = np.roll(self.texture, 9, axis=1)
        self.assertAlmostEqual(motion(self.texture, shifted), 9 / 240.0, delta=0.006)
        frames = [
            Frame(i, i / 9.0, g, g, 100.0)
            for i, g in enumerate([self.texture, self.texture, shifted, shifted, shifted])
        ]
        self.assertEqual(len(list(select(frames, 0.045))), 2)

    def test_prefer_sharp_intermediate(self):
        candidates = [
            Frame(i, i / 9.0, g, g, s)
            for i, (g, s) in enumerate(
                [
                    (self.texture, 100.0),
                    (np.roll(self.texture, 8, 1), 100.0),
                    (np.roll(self.texture, 14, 1), 2.0),
                ]
            )
        ]
        with patch("colmap_motion.frames.motion", side_effect=[0.035, 0.062]):
            self.assertEqual([f.index for f in select(candidates, 0.045)], [0, 1])

    def test_static_video_fails_with_report(self):
        path = self.base / "hold.avi"
        writer = cv2.VideoWriter(str(path), cv2.VideoWriter_fourcc(*"MJPG"), 9.0, (240, 144))
        self.assertTrue(writer.isOpened())
        for _ in range(9):
            writer.write(cv2.cvtColor(self.texture, cv2.COLOR_GRAY2BGR))
        writer.release()
        with self.assertRaisesRegex(ValueError, "Fewer than three"):
            api.reconstruct_video(path, self.out, log=lambda _: None)
        report = json.loads((self.out / "report.json").read_text())
        self.assertEqual(report["stage"], "frames")
        self.assertEqual(report["status"], "failed")

    def test_never_replace(self):
        path = self.base / "input.avi"
        path.write_bytes(b"original")
        self.out.mkdir()
        with self.assertRaises(FileExistsError):
            api.reconstruct_video(path, self.out)
        self.assertEqual(list(self.out.iterdir()), [])
        self.assertEqual(path.read_bytes(), b"original")

    def test_validate(self):
        for bad in ("0,0", "1,a", "-1", "0,"):
            with self.assertRaises(ValueError):
                cuda.gpu_indices(bad)
        self.assertEqual(cuda.gpu_indices("1,0"), "1,0")
        path = self.base / "input.avi"
        path.touch()
        for kwargs in ({"end": 0.0}, {"threads": 0}, {"focal_px": -1}, {"sample_rate": 0}):
            with self.assertRaises(ValueError):
                api.reconstruct_video(path, self.out, **kwargs)
        self.assertFalse(self.out.exists())

    def test_ratio_and_unique(self):
        class Index:
            def knnSearch(self, query, k, params):
                return (
                    np.array([[1, 5], [1, 3], [2, 4], [3, 1]]),
                    np.array([[0.4, 1.0], [0.1, 1.0], [0.65, 1.0], [0.0, 0.0]]),
                )

        np.testing.assert_array_equal(correspondences(Index(), None, 4), [[1, 1]])

    def test_ply_roundtrip(self):
        path = self.base / "cloud.ply"
        xyz = np.float32([[1, 3, 2], [4, 1, -3]])
        rgb = np.uint8([[17, 45, 82], [120, 213, 50]])
        with Cloud(path) as cloud:
            for i in range(2):
                cloud.append(xyz[i : i + 1], rgb[i : i + 1])
        self.assertEqual(cuda.ply_count(path), 2)
        r = pc.Reconstruction()
        r.import_PLY(str(path))
        self.assertEqual(r.num_points3D(), 2)
        points = sorted(r.points3D.values(), key=lambda p: p.xyz[0])
        np.testing.assert_allclose([p.xyz for p in points], xyz)
        np.testing.assert_array_equal([p.color for p in points], rgb)

    def test_depth_at_known_disparity(self):
        K = np.array([[200.0, 0.0, 120.0], [0.0, 200.0, 72.0], [0.0, 0.0, 1.0]])
        y, x = np.mgrid[30:110:7, 50:200:7]
        px = np.float32(np.column_stack((x.ravel(), y.ravel())))
        rays = np.column_stack(((px - K[:2, 2]) / 200.0, np.ones(len(px))))
        np.testing.assert_allclose(project(rays * 4.0, K, 0.0), px, atol=0.001)
        z = observe(
            self.texture,
            np.roll(self.texture, -10, 1),
            px,
            rays,
            np.full(len(px), 4.1),
            np.eye(3),
            np.array([-0.2, 0.0, 0.0]),
            K,
            0.0,
        )
        self.assertGreater(np.isfinite(z).mean(), 0.90)
        self.assertAlmostEqual(np.nanmedian(z), 4.0, delta=0.02)
        # With rotation only there is no baseline to triangulate.
        bad = observe(
            self.texture,
            self.texture,
            px,
            rays,
            np.full(len(px), 4.0),
            np.eye(3),
            np.zeros(3),
            K,
            0.0,
        )
        self.assertTrue(np.isnan(bad).all())

    def test_explicit_cuda_never_silently_falls_back(self):
        for mode in ("auto", "cuda"):
            report = api._options("balanced", mode, 2, "0")
            output = self.base / mode
            messages = []
            with (
                patch("colmap_motion.cuda.densify", side_effect=ValueError("test failure")),
                patch("colmap_motion.dense.densify") as cpu,
            ):

                def run(output=output, report=report, messages=messages):
                    with api._run(output, report, messages.append) as (directory, stage):
                        api._stereo(
                            None, None, None, directory, stage, report, None, messages.append
                        )

                if mode == "auto":
                    run()
                    cpu.assert_called_once()
                    self.assertTrue(any("Switching to CPU" in x for x in messages))
                else:
                    with self.assertRaisesRegex(ValueError, "test failure"):
                        run()
                    cpu.assert_not_called()
                self.assertEqual(report["cuda_error"], "test failure")

    def test_cuda_commands(self):
        commands = []
        self.out.mkdir()
        binary = self.base / "colmap.exe"
        binary.touch()

        def invoke(args, **kwargs):
            commands.append(args)
            if args[1] == "image_undistorter":
                directory = Path(args[args.index("--output_path") + 1]) / "stereo"
                directory.mkdir()
                (directory / "patch-match.cfg").write_text("00000001.jpg\n__auto__, 20\n")
            if args[1] == "stereo_fusion":
                target = Path(args[args.index("--output_path") + 1])
                with Cloud(target) as writer:
                    writer.append([[0, 0, 1]], [[128, 0, 0]])
            return subprocess.CompletedProcess(args, 0, "COLMAP with CUDA", "")

        report = {"registered": 9}
        with patch("subprocess.run", side_effect=invoke):
            cuda.densify(
                self.base,
                self.base,
                self.out,
                PRESETS["fast"],
                2,
                "0,1",
                binary,
                report,
                lambda _: None,
            )
        self.assertEqual(
            [c[1] for c in commands],
            ["-h", "image_undistorter", "patch_match_stereo", "stereo_fusion"],
        )
        self.assertIn("0,1", commands[2])
        self.assertIn("__auto__, 5", (self.out / "stereo/stereo/patch-match.cfg").read_text())
        self.assertEqual(report["dense_points"], 1)


if __name__ == "__main__":
    unittest.main()
