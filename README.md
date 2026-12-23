# Photo Flow Studio

Photo Flow Studio is a local photo and video editor for moving color and animating still images.

## Photo effects

Open **Effects** to browse the 24 photo effects. Each thumbnail shows the effect on the same sample portrait. Opening a group leaves your current effect and settings in place. Choose a thumbnail to switch effects.

| Group | Effects |
| --- | --- |
| Movement & reflections | Fluid smear, Swirl, Bulge, Water lens, Nebula ribbons, Nebula touch, Nebula path, Mirror distortion |
| Particles & glitch | Particle bloom, Fragment field, Disperse, Point cloud, Wind trails, Digital glitch |
| Paint & brushwork | Paint pull, Painterly dissolve, Paintity, Painterly |
| Smoke, ink & glass | Smoke, Smoky dissolution, Turbulent Ink, Turbulent Glass, Liquid Displacement, Eroded Identity |

The **Effects** heading shows the selected effect. Collapse it to make room for the controls. On a phone, the list closes automatically after you pick an effect. Tap **Effects** below the photo to reopen it.

Click or tap with **Nebula touch** to marble the colors under the brush. Hold and paint to cover a larger area. Each stroke stops at release. For a long, fading trail, choose **Nebula ribbons** and drag outward from a colorful edge.

## Nebula path

Choose **Try Nebula path** on the start screen to experiment with two editable trails on a portrait. For your own photo, open it and choose **Effects → Movement & reflections → Nebula path**.

1. Choose **Area** and brush over the parts of the photo where you want marbling. Leave the area unpainted to use the full width of each path.
2. Choose **Path**. Start just inside a colorful edge and draw a curve into the background. The brush pulls detail from the starting point into glowing folds, then fades to mist. Adjust **Brush size** before each stroke. For finer wisps, add a second, narrower path.
3. Use **Erase** to trim the effect or **Area** to reveal more. **Show guides** displays the selection and stroke direction. **Clear mask** reveals the full paths.
4. Try **Reef gold** for teal, gold and green, or choose your own **Depth**, **Ribbon**, **Light** and **Mist** colors. Lower **Color mix** to keep more of the photo's colors. Adjust **Strength**, **Curl** or **Glow** live. **New variation** changes the folds while keeping your paths.

**Undo** removes one stroke or mask edit at a time. **Keep & new** finishes the current layer so you can paint another with different colors. Switching effects also finishes the layer. **Export PNG** saves the image without guides at the editor's working size, up to 1800 pixels on the long side.

## Painterly

Open a photo and choose **Painterly** under **Paint & brushwork**, or choose **Try Painterly** on the start screen. The editor paints the entire image automatically. Broad strokes establish the main shapes and finer strokes follow contrasting edges. The colors come from your photo.

- **Oil paint** uses layered strokes with raised ridges. **Gouache** uses shorter, flatter blocks of color. **Dry brush** leaves fine gaps between the bristles.
- **Stroke size** and **Stroke length** control the marks. Increase **Fine detail** to preserve features such as eyes and small lettering. **Paint texture** adjusts the light on the paint surface. **Paint amount** blends the painting with the original.
- **New variation** rearranges the strokes. **Reset paint** restores the selected medium's starting settings. Use **Hold for original** to compare and **Protect areas** to keep parts of the photo unchanged.

Choose **Export PNG** to save a still at the working resolution, up to 1800 pixels on the long side. Painting runs locally in a background worker. Export becomes available once the latest adjustments finish.

To animate part of the painting, choose **Add smoke to painting**. In Smoky dissolution, toggle **Use Painterly as the base** to switch between the painting and the photo. Editing the painting keeps your existing smoke strokes and their settings. Opening a different image clears the strokes and the painted base.

## Smoky dissolution

Open an image and select **Smoky dissolution** under **Smoke, ink & glass**. Your photo starts untouched. To explore a finished example, select **Try smoky dissolution** on the start screen. It opens an AI-generated portrait with two editable strokes.

1. Set **Next brush size** and tap or drag on the photo. Each stroke creates a numbered area. Smoke draws color from the photo and stays within the brush marks. Where strokes cross, the first stroke keeps its pixels.
2. Adjust **Wisp size**, **Wind angle**, **Trail length**, **Smoke density**, **Dissolve** and **Motion** for the selected area. **New variation** changes its pattern. **Pause area** holds it at the current frame while the other areas move.
3. Choose **Keep & new** for a fresh set of controls. You can also paint directly onto untouched pixels to start another area with a copy of the current settings. Subsequent edits affect only the selected area.
4. Tap an existing stroke or choose its number from the menu to edit it again. Use **Show mask** to see its boundaries. **Reset area** restores its default settings. **Delete** removes the selected stroke. Switching effects keeps the areas available. Opening a new photo clears them.

With the photo focused, use the arrow keys to move the brush and Space or Enter to paint or select. Hold Shift with an arrow key for a one-pixel step. Press **Hold for original** to compare with the photo.

**Pause all** stops the preview. **Export PNG** saves the current frame at the working resolution. **Export video** renders a four-second loop at 24 fps with up to 1080 pixels on the long side. **Export GIF** saves a smaller loop with up to 480 pixels on the long side. Areas paused individually stay still in both animated exports. The mask overlay is only for editing.

## Protect part of a photo

Open a photo, choose **Protect areas**, then click or drag over the pixels you want to keep. The turquoise tint shows the mask while editing. Adjust **Size**, use **Erase** to remove protection, or choose **Undo mask** or **Clear**. Select **Done** to resume editing. Protected areas show the original photo across brushes, animated previews, and exports. Removing protection reveals the effects underneath. Opening another photo clears the mask.

## Run

Install Node.js 20 or newer, then run `npm install` and `npm start` to open the Electron desktop app. For a browser preview, run `npm run web` and visit `http://127.0.0.1:4173`. Use **Video Studio** in the header or open `http://127.0.0.1:4173/video.html` for Stage 1 video editing.

Open a JPG, PNG, or WebP image. Drag across it with a mouse or finger using Fluid smear, Swirl, Bulge, Disperse, Paint pull, Water lens, Smoke, Particle bloom, Fragment field, Wind trails, Painterly dissolve, Digital glitch, Mirror distortion, or Point cloud. Paint pull draws broad directional patches with broken edges from the image's existing colors. Water lens bends the image into ripples and adds subtle color separation. Smoke drags source colors into soft wisps. Particle bloom scatters soft sparks of source color. Fragment field lifts small irregular shards with an optional perspective grid. Wind trails follows the drag with fading strands. Painterly dissolve layers curved bristles of different lengths and widths. Digital glitch shifts bands of pixels and splits color channels. Mirror distortion folds nearby details into vertical reflections. Point cloud scatters round, depth-scaled dots. Adjust brush size and strength. Keep moving lets strokes, fibers, fragments, paint marks, and cloud points continue briefly after release; switch it off to stop at release. Undo, Reset image, and Export PNG are available.

## Brush shapes

Choose **Generate brush** to make a random shape. Complexity changes how many lobes its outline has, Roughness changes how far they protrude, Texture adds translucent gaps, and Soft edge smooths the boundary. Edit the Seed to reproduce a variation, or choose **New variation** for a new seed. Adjusting a control updates an active generated brush. **Import PNG brush** still turns a PNG into a shape: transparent PNGs use alpha by default, and opaque PNGs use dark pixels by default. Change **Use image** to select transparency, dark areas, or light areas. Either shape works with every movement effect. **Save brush PNG** exports the active shape; **Use round** restores the built-in brush. Brush shapes stay local to the running app, so save one as a PNG to reuse it later. Photoshop `.abr` files are not supported.

Images are processed locally. Fragment field, Particle bloom, and Point cloud are layered 2D effects inspired by the reference images; they do not reconstruct 3D geometry. The working image is capped at 1800 pixels on its longest side for interactive performance, so exported PNGs use that working resolution. Image Studio exports PNGs and supports animation exports for selected effects. Video Studio exports MP4 clips.

## Video Studio Stage 1

### Time effects

Open a clip, then choose a tool under **Effect → Time effects**. Press **Play**, drag the timeline or click **Preview motion** to move past the first frame. These effects use up to 1.5 seconds of earlier footage. At the very start there is no trail yet. A steady camera makes it easier to isolate the moving subject.

| Effect | How to use it |
| --- | --- |
| Temporal Long Exposure | Set the shutter length. Average softens movement, Lighten keeps bright trails, Add light accumulates excess brightness, Median suppresses passing subjects, and Motion weighted emphasizes change. |
| Temporal Fractal | Click or drag on the subject to place the spiral. Change its reach, direction, curl and recursion. Choose source colors, Ember or Aurora. |
| Temporal Decay | Aim the particles behind the movement. Adjust dissolve, drift, scatter and particle size. Raise the motion threshold to ignore small changes in the background. |
| Motion Topography | Movement raises a colored surface. Adjust its height, smoothing and contour density. Drag to rotate or scroll to zoom. |
| Temporal Paint | Full canvas paints with a mix of moments. Brush only leaves the rest of the image unchanged. Choose a delay and paint directly on the preview. **Advance time along stroke** draws progressively closer to the current frame. Use the eraser or undo individual strokes. |
| 4D Photography | Layer colored points from multiple poses along a time axis. Choose **Motion only** to hide the background. Adjust the latest slice and its width to isolate a moment. Drag to orbit or scroll to zoom. |

In either 3D view, the arrow keys rotate and **Home** resets the camera. **Save frame PNG** and **Export MP4** include your camera angle and settings. Paint delays are relative to the selected time window and follow playback. Opening another clip clears the brush strokes and any reconstruction. The six effects use a local WebGL 2 frame history of at most 37 samples, capped at 720 pixels on the long side. MP4 export uses 24 fps, supports clips up to 60 seconds, and copies compatible AAC audio.

**4D Photography** uses time as depth by default. Each point represents an image position and a sampled instant. For a camera moving through a scene, expand **Scene depth with COLMAP**, choose an interval and select **Reconstruct depth**. This runs the Balanced sparse preset and fits the largest connected model. It displays static landmarks over their first-to-last observation intervals, including any gaps. Shots with little parallax may fail. Moving subjects are best viewed in the default time mode. The reconstruction does not infer a moving object's physical 3D geometry. For MP4, choose an interval covering the clip to avoid empty sections.

**Save timed PLY** exports the points in the selected slices with color, relative XYZ and a float `time` field in clip seconds. In COLMAP mode, `time` is the first observation and XYZ is normalized scene geometry. Open it under **Scene Point Cloud → Open PLY** for a static view.

### Scene Point Cloud

Street reconstruction needs **FFmpeg** and **COLMAP** on the computer running Video Studio. Install FFmpeg on PATH or set `FFMPEG_BIN` to its executable path.

On **Windows x64 with an NVIDIA GPU**, choose **Scene Point Cloud → COLMAP → Reconstruct walk** in the desktop app. If COLMAP is missing, click **Install COLMAP**. Video Studio downloads the [official CUDA build](https://github.com/colmap/colmap/releases/tag/4.2.1) (395 MiB), checks its SHA-256, installs it under `%LOCALAPPDATA%\Photo Flow Studio`, and continues the reconstruction. For the browser version, run `npm run install:colmap` in the project folder first. Windows needs a current NVIDIA driver for CUDA and the [Microsoft Visual C++ x64 runtime](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist).

On other platforms, install COLMAP on PATH. To use a specific installation, set `COLMAP_BIN` to its executable path before starting the app. On Windows, point it at `bin\colmap.exe` in the extracted folder.

Choose **Scene Point Cloud → COLMAP** and click **Reconstruct walk**. **Balanced** is the default. You can override the sample rate for any preset. Raise it if neighboring views have too little overlap.

| Preset | Frames/s | Long edge limit | SIFT feature limit | Dense iterations |
| --- | ---: | ---: | ---: | ---: |
| Fast | 2 | 800 px | 2,048 | 2 |
| Balanced | 3 | 960 px | 4,096 | 3 |
| Quality | 4 | 1,280 px | 8,192 | 5 |

FFmpeg selects an available hardware decoder automatically. If frame extraction fails, Video Studio discards partial frames and retries once with software decoding. COLMAP can still use all visible CUDA GPUs for feature extraction and matching. If GPU processing fails, the app retries those steps on the CPU. Set `COLMAP_GPU=0` before launch to force CPU decoding and sparse reconstruction, or `COLMAP_GPU=1` to request GPU features even on a build reporting no CUDA support.

Video Studio displays the largest connected sparse model. **Build dense cloud** uses that model's preset and requires a CUDA-enabled COLMAP build and compatible NVIDIA GPU. Both results show how many sampled frames COLMAP could register in that model. If many are missing, try a shorter continuous shot or increase the sample rate to get more overlap. **Browser preview** runs the lightweight reconstruction.

The viewer renders the full point cloud. **Fit scene** frames the main cluster and **Fit all points** includes distant outliers. Drag to rotate, Shift-drag to pan and scroll to zoom. **Point size** changes only the preview. Use **Save colored PLY** to keep the result before starting another reconstruction or closing the app. Choose **Scene Point Cloud → Open PLY** to view it again without the video or another COLMAP run.

Open a local MP4 or WebM in a recent Chrome, Edge, or Electron release with WebCodecs and OffscreenCanvas. Play or scrub the timeline, choose a frame-compatible effect, and click or drag on the preview to place it. **Save frame PNG** extracts the currently selected frame with the effect applied. **Export MP4** renders the effect over the full clip locally. Original AAC audio is copied into MP4 when present; other audio codecs produce a clear silent-export notice. Stage 1 limits input files to 500 MB, export duration to 60 seconds, working resolution to 1280 pixels, and output to 200 MB. Export runs in a worker and uses a bounded frame cache.

See [Video Studio design](docs/video-studio.md) for the audit, effect compatibility, module boundaries, and later-stage plans. Run `npm test` for timeline, cache, browser decoding, seeking, effects, exports, and Image Studio regression checks. On a fresh machine, run `npx playwright install chromium` first, or set `CHROMIUM_PATH` to an installed Chromium executable.

## Spacetime Cube

In Video Studio, open a video and choose **Spacetime Cube** from the Effect menu. Set the start and end times, frame count, and preview width, then choose **Generate volume**. Drag the view to rotate, Shift drag or right drag to pan, and scroll to zoom. Switch between Stacked frames, Solid volume, and Cross-sections. Choose XY, XZ, or YZ to inspect a frame or a position through time, and move or animate the cutting plane. The camera presets, opacity, spacing, time-axis length, surface visibility, orbit animation, and PNG screenshot control are in the same panel. Sampling and rendering stay local to the device. The cube exports a screenshot; MP4 export applies to the regular video effects.

## Slit Scan

Open a video in Video Studio and choose **Slit Scan**. Select a time interval, frame count, and preview width, then choose **Generate scan**. A vertical scan line makes time run left to right; a horizontal line makes time run top to bottom. Set Line start and Line end to the same position for a fixed slit, or separate them to sweep the line across the image as time passes. Scan width averages nearby pixels. Adjusting direction, position, or width updates the sampled result without decoding the video again. **Save Slit Scan PNG** exports the still image locally.

## Temporal Echoes

Choose **Temporal Echoes** in Video Studio to make moving parts of a clip leave fading copies of their earlier positions. Adjust the number of echoes, time between them, trail strength, and motion threshold. Play or scrub the video to preview the effect. **Save frame PNG** saves the current echoed frame, and **Export MP4** renders the echoed clip while copying compatible original AAC audio. Processing stays local. Echo MP4 export is capped at a 720-pixel working size to keep its frame history bounded.

## Turbulent Glass

Choose **Turbulent Glass** in Image Studio or Video Studio to view a photo or clip through flowing, turbulent water. A looping GPU refraction field bends the image continuously, with moving ripples, restrained color separation, and subtle caustic highlights. Five presets control the strength and character of the flow. Optional face anchors and ghost layers can add local deformation. The same time and parameter values drive preview and export.

Image Studio saves the current frame as PNG and its short loop as MP4 or WebM, depending on the browser encoder. Video Studio saves a frame PNG and exports MP4 with compatible original AAC audio. Processing stays local; video export uses a 720-pixel working size and the existing 60-second export limit. The effect warps the supplied image without generating new content.

## Eroded Identity

Choose **Eroded Identity** in either studio for a 4.8-second looping granular dissolution effect that preserves the source image’s colors by default. Turn on **Monochrome** in Tonal style if you want a black and white result. Fine grains carry colors sampled from the original photo, shuffle through localized flow fields, and settle back into a clearer image. The pale background stays comparatively calm. Use Dust, Ink, Signal, or Ash decay, or start from one of five editable presets. Face emphasis uses adjustable anchors; automatic placement is available when the browser supports FaceDetector. The effect can also be used on other images with generic erosion regions.

Image Studio exports a still PNG and an MP4 or WebM loop when the browser encoder supports it. Video Studio previews the effect during playback and scrubbing, exports a frame PNG, and exports MP4 while copying compatible AAC audio. Processing stays local and uses the existing video export limits.

### COLMAP Motion

In Video Studio, open a video and select **COLMAP Motion**. For a first pass on walking footage, try **Balanced**, **256K** and a short interval with overlapping views and some sideways motion. Click **Reconstruct walk**. Check the registered view count before processing a whole walk.

The preview shows the current step, elapsed time and most recent output. Percentages apply to the current operation. A moving bar means the operation has no known total. **Connected** means the local server is responding. If it goes quiet for 12 seconds, the panel displays **Waiting for a response**. Use **Stop** to cancel.

- **Loop closure** searches for places the camera revisits. The selected [COLMAP FAISS vocabulary tree](https://github.com/colmap/colmap/releases/tag/3.11.1) downloads on first use. **Download all** caches 32K, 256K and 1M (364 MB total) and checks each SHA-256 digest. On Windows these files live under `%LOCALAPPDATA%\Photo Flow Studio\vocab`. Set `PHOTO_FLOW_VOCAB_DIR` to use another folder. **Off** uses nearby frames only. A larger tree consumes more memory and may change the candidate pairs. It does not guarantee more detail.
- **Mask moving objects** uses optical flow to find groups of features that move independently of the camera. The masks affect features and stereo. Fast motion, strong parallax or low texture can cause misses or remove stationary detail. Compare a short section with masking off.
- **Features & matches** and **Dense stereo** each have separate Auto, CUDA and CPU choices. Auto shows the reason for a CPU fallback. Explicit CUDA reports errors. Choose **GPU 0**, **GPU 1** or **Both GPUs** by CUDA device index. Install the CUDA build with `npm run install:colmap` on Windows or set `COLMAP_BIN` to your native executable. Dual devices can share matching and depth work. Each card has its own memory limit.
- **Mesh** defaults to None. **Poisson** requires a dense cloud and can fill gaps. **Delaunay** preserves more openings. CPU depths and CPU sparse landmarks use per-view Delaunay triangulation, so surfaces may overlap or have seams. CUDA fusion uses the native COLMAP Delaunay mesher, which needs CGAL. Switch between **Show points** and **Show mesh**, then use **Save colored PLY** and **Save mesh PLY** to keep the two outputs. Save before starting another job.
- **Advanced settings** override frame sampling, movement threshold as a percentage of the long edge, resolution, feature limit, CPU workers, seed, initial focal length in working pixels, loop interval in selected views, CUDA stereo source views and passes, and Poisson depth. Higher resolutions, feature limits and mesh depths use more memory. **Keep every sampled frame** disables adaptive selection. **Reset to preset** restores the advanced defaults.

First use needs internet access. Video Studio looks for 64-bit CPython 3.11, 3.12 or 3.13 and sets up a private environment. If it cannot find a compatible interpreter on Windows x64, it downloads the Python Software Foundation’s Python 3.13 runtime from NuGet (14 MiB), verifies the checksum and installs it under `%LOCALAPPDATA%\Photo Flow Studio`. The app installs Motion’s dependencies from PyPI and continues reconstruction automatically. The [standalone Motion library](vendor/colmap-motion) ships as source. To use an existing environment with its pinned dependencies, set `COLMAP_MOTION_PYTHON` to its interpreter before starting the app.
