"""Working units are pixels on the longest edge, feature counts and keyframe offsets."""

from dataclasses import dataclass


@dataclass(frozen=True)
class Preset:
    size: int
    features: int
    offsets: tuple[int, ...]
    checks: int
    displacement: float
    stereo_views: int
    iterations: int


PRESETS = {
    "fast": Preset(960, 3500, (1, 2, 4, 8), 16, 0.065, 5, 3),
    "balanced": Preset(1280, 6500, (1, 2, 3, 5, 8, 13), 32, 0.045, 8, 4),
    "detail": Preset(1920, 11000, (1, 2, 3, 4, 5, 7, 10, 15, 22), 64, 0.03, 12, 5),
}
