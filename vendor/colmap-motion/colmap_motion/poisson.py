"""Isolate native Poisson failures and keep its scratch files in the job directory."""

import sys

import pycolmap as pc

if __name__ == "__main__":
    source, target, depth, threads = sys.argv[1:]
    options = pc.PoissonMeshingOptions()
    options.num_threads = int(threads)
    options.depth = int(depth)
    options.trim = 5
    pc.poisson_meshing(source, target, options)
