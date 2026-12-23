# COLMAP Motion

This standalone Python package reconstructs a moving, single-camera video. Video Studio uses the same source through `run.py`. Use Python 3.11–3.13, 64-bit, in a virtual environment.

```sh
python -m pip install -r requirements.txt
python -m colmap_motion walk.mp4 new-run --preset balanced --sparse auto --dense auto --gpus 0,1
python -m colmap_motion walk.mp4 second-run --mask --vocab-tree /path/to/vocab_tree_faiss_flickr100K_words256K.bin --mesh poisson
python -m colmap_motion --help
python -m unittest discover -s tests
```

Each run creates a new output directory with a JSON report, selected frames, sparse reconstruction and PLY exports. The optional GPU stages call a CUDA build of COLMAP specified with `--colmap` or `COLMAP_BIN`, discovered in Video Studio's Windows install, or found on PATH. Explicit CUDA requests surface errors. Automatic mode can retry on CPU. Use trusted FAISS SIFT trees from [COLMAP 3.11.1](https://github.com/colmap/colmap/releases/tag/3.11.1). Video Studio verifies its downloads before passing a local tree path to the library.

CPU loop search retrieves additional pairs with PyCOLMAP, then verifies them geometrically. Native CUDA matching uses COLMAP sequential loop detection. The motion masks estimate independent motion between selected frames. They cannot classify objects. Poisson uses oriented surface normals from local neighborhoods or CUDA fusion. Delaunay uses the native mesher for CUDA fusion and CUDA-matched sparse models, and calibrated image-plane triangulation for CPU samples. Per-view surfaces can overlap.

The Python entry points are `colmap_motion.reconstruct_video` and `colmap_motion.rebuild_dense`. The latter reuses a saved sparse solution in a fresh output folder. To package this library independently, run `python -m pip wheel --no-deps .`.
