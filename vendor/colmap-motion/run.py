"""Run the bundled library with Python's isolated mode enabled."""

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from colmap_motion.__main__ import main  # noqa: E402


class StudioLog:
    def __call__(self, message):
        print(message, flush=True)

    def progress(self, message, **fields):
        print("@motion " + json.dumps({"message": message, **fields}), flush=True)


sys.exit(main(log=StudioLog()))
