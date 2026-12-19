import { TimeSculptureRenderer, sculptureSampling } from './time-sculpture.mjs';
import { isTimeEffect, timeSize } from './time-effects.mjs';
import { TimeRenderer } from './time-renderer.mjs';
import { AfterimageFanRenderer } from './afterimage-fan.mjs';
import { Input, ALL_FORMATS, BlobSource, VideoSampleSink, Output, Mp4OutputFormat, BufferTarget, CanvasSource, EncodedPacketSink, EncodedAudioPacketSource, canEncodeVideo } from '../node_modules/mediabunny/dist/bundles/mediabunny.mjs';
import { frameTimes, clampTime } from './timeline.mjs';
import { WebGL2VideoRenderer } from './webgl2-renderer.mjs';
import { samplingSchedule, setFrame } from './temporal-mapping.mjs';
import { EchoWebGLRenderer } from './echo-renderer.mjs';
import { echoFrameTimes, EchoPlaybackHistory, normalizeEchoParams } from './temporal-echoes.mjs';
import { FracturedRenderer } from '../fractured/renderer.mjs';
import { normalizeFracturedParams } from '../fractured/parameters.mjs';
import { AnchorTracker } from '../fractured/face.mjs';
import { ErodedRenderer } from '../eroded/renderer.mjs';
import { normalizeParams as normalizeErodedParams } from '../eroded/parameters.mjs';

let input = null;
let track = null;
let sink = null;
let file = null;
let duration = 0;
let previewCanvas = null;
let decodeQueue = Promise.resolve();
const canceledRanges = new Set();

function disposeInput() {
  input?.dispose();
  input = track = sink = file = previewCanvas = null;
  duration = 0;
}

async function inspectVideo(sourceFile) {
  if (typeof VideoDecoder === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    throw new Error('Video Studio needs WebCodecs video decoding and OffscreenCanvas. Update Chrome or Edge and try again.');
  }
  if (sourceFile.size > 500 * 1024 * 1024) throw new Error('Choose a video under 500 MB for this first version.');
  const candidate = new Input({ source: new BlobSource(sourceFile), formats: ALL_FORMATS });
  try {
    if (!await candidate.canRead()) throw new Error('This video container is not supported. Try MP4 or WebM.');
    const videoTrack = await candidate.getPrimaryVideoTrack();
    if (!videoTrack) throw new Error('The file has no video track.');
    if (!await videoTrack.canDecode()) throw new Error('This video codec cannot be decoded by this browser.');
    const clipDuration = await candidate.computeDuration();
    const width = await videoTrack.getDisplayWidth();
    const height = await videoTrack.getDisplayHeight();
    if (!Number.isFinite(clipDuration) || clipDuration <= 0 || !width || !height) throw new Error('Video duration or dimensions could not be read.');
    return { candidate, videoTrack, clipDuration, width, height, hasAudio: !!await candidate.getPrimaryAudioTrack() };
  } catch (error) {
    candidate.dispose();
    throw error;
  }
}

async function open(sourceFile) {
  disposeInput();
  const found = await inspectVideo(sourceFile);
  input = found.candidate;
  track = found.videoTrack;
  sink = new VideoSampleSink(track);
  file = sourceFile;
  duration = found.clipDuration;
  const scale = Math.min(1, 1280 / Math.max(found.width, found.height));
  const width = Math.max(2, Math.floor(found.width * scale / 2) * 2);
  const height = Math.max(2, Math.floor(found.height * scale / 2) * 2);
  previewCanvas = new OffscreenCanvas(width, height);
  const encodeSupported = typeof VideoEncoder !== 'undefined' && await canEncodeVideo('avc', { width, height, frameRate: 24 });
  const exportAvailable = duration <= 60 && encodeSupported;
  const exportReason = duration > 60 ? 'Stage 1 MP4 export is limited to 60 seconds.' : encodeSupported ? '' : 'H.264 MP4 encoding is unavailable in this browser.';
  return { duration, width, height, hasAudio: found.hasAudio, exportAvailable, exportReason };
}

async function extract(time) {
  if (!sink) throw new Error('Open a video before extracting frames.');
  const sample = await sink.getSample(clampTime(time, duration - 0.000001));
  if (!sample) throw new Error('No decoded frame was found at this time.');
  try {
    const context = previewCanvas.getContext('2d');
    context.clearRect(0, 0, previewCanvas.width, previewCanvas.height);
    sample.draw(context, 0, 0, previewCanvas.width, previewCanvas.height);
    return await createImageBitmap(previewCanvas);
  } finally {
    sample.close();
  }
}

async function sampleRange(options, requestId, reportProgress = true) {
  if (!track) throw new Error('Open a video before sampling time.');
  const { start, end, count, width, height } = options;
  const times = samplingSchedule(start, end, count, duration);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 2 || height < 2 || width * height * count * 4 > 96 * 1024 * 1024) throw new Error('Temporal preview exceeds the 96 MB memory budget. Reduce resolution or frame count.');
  const volume = new Uint8Array(width * height * count * 4);
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const samples = new VideoSampleSink(track);
  let index = 0;
  try {
    for await (const sample of samples.samplesAtTimestamps(times)) {
      if (canceledRanges.has(requestId)) { sample?.close(); throw new Error('Temporal sampling canceled.'); }
      if (!sample) throw new Error(`No video frame was decoded at ${times[index].toFixed(3)} seconds.`);
      try {
        context.clearRect(0, 0, width, height);
        sample.draw(context, 0, 0, width, height);
        const pixels = context.getImageData(0, 0, width, height).data;
        if (options.topDown) volume.set(pixels, index * pixels.length);
        else setFrame(volume, pixels, index, width, height, count);
      } finally { sample.close(); }
      index++;
      if (reportProgress && (index % 4 === 0 || index === count)) self.postMessage({ type: 'progress', id: requestId, value: index / count });
    }
    if (canceledRanges.has(requestId)) throw new Error('Temporal sampling canceled.');
    if (index !== count) throw new Error('The decoder ended before all temporal frames were sampled.');
    return { buffer: volume.buffer, width, height, depth: count, timestamps: times };
  } finally { canceledRanges.delete(requestId); }
}

async function extractEcho(time, rawParams, requestId) {
  if (!track) throw new Error('Open a video before extracting echoes.');
  const params = normalizeEchoParams(rawParams);
  const schedule = echoFrameTimes(time, duration, params);
  const scale = Math.min(1, 640 / Math.max(previewCanvas.width, previewCanvas.height));
  const width = Math.max(2, Math.round(previewCanvas.width * scale));
  const height = Math.max(2, Math.round(previewCanvas.height * scale));
  const canvas = new OffscreenCanvas(width, height);
  const context = canvas.getContext('2d');
  const samples = new VideoSampleSink(track);
  const frames = [];
  try {
    let index = 0;
    for await (const sample of samples.samplesAtTimestamps(schedule.map(item => item.time))) {
      if (canceledRanges.has(requestId)) throw new Error('Echo preview canceled.');
      if (!sample) throw new Error(`No frame was decoded at ${schedule[index].time.toFixed(3)} seconds.`);
      try {
        context.clearRect(0, 0, width, height);
        sample.draw(context, 0, 0, width, height);
        frames.push({ age: schedule[index].age, time: schedule[index].time, bitmap: await createImageBitmap(canvas) });
      } finally { sample.close(); }
      index++;
    }
    if (frames.length !== schedule.length || canceledRanges.has(requestId)) throw new Error('Echo preview was interrupted.');
    return { width, height, frames };
  } catch (error) {
    for (const frame of frames) frame.bitmap.close();
    throw error;
  } finally { canceledRanges.delete(requestId); }
}

async function exportVideo(effect, requestId) {
  if (!file) throw new Error('Open a video before exporting.');
  if (duration > 60) throw new Error('Stage 1 export is limited to 60 seconds. Trim the clip first or choose a shorter video.');
  const sculpture = effect?.name === 'time-sculpture';
  const timeArt = isTimeEffect(effect?.name);
  const fan = effect?.name === 'afterimage-fan';
  const echo = fan || effect?.name === 'temporal-echoes';
  const fractured = effect?.name === 'fractured-identity';
  const eroded = effect?.name === 'eroded-identity';
  const fractureParams = fractured ? normalizeFracturedParams(effect) : null;
  const erodedParams = eroded ? normalizeErodedParams(effect) : null;
  const { width, height } = sculpture || echo || fractured || eroded || timeArt
    ? timeSize(previewCanvas.width, previewCanvas.height) : previewCanvas;
  if (typeof VideoEncoder === 'undefined' || !await canEncodeVideo('avc', { width, height, frameRate: 24 })) throw new Error('This browser cannot encode H.264 MP4 at the working resolution.');
  const exportInput = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  let output = null;
  let renderer = null;
  let history = null;
  let tracker = null;
  try {
    const videoTrack = await exportInput.getPrimaryVideoTrack();
    const audioTrack = await exportInput.getPrimaryAudioTrack();
    const format = new Mp4OutputFormat();
    const target = new BufferTarget();
    output = new Output({ format, target });
    const canvas = new OffscreenCanvas(width, height);
    if (timeArt) {
      renderer = new TimeRenderer(canvas, width, height);
      if (effect.brush) renderer.setBrush(effect.brush);
      if (effect.model) renderer.setModel(effect.model);
    } else if (sculpture) {
      const options = sculptureSampling(previewCanvas.width, previewCanvas.height, duration);
      const volume = await sampleRange(options, requestId, false);
      renderer = new TimeSculptureRenderer(canvas, width, height, {...volume, data:new Uint8Array(volume.buffer)}, duration);
    } else renderer = fan ? new AfterimageFanRenderer(canvas, width, height) : echo ? new EchoWebGLRenderer(canvas, width, height) : fractured ? new FracturedRenderer(canvas, width, height) : eroded ? new ErodedRenderer(canvas,width,height) : new WebGL2VideoRenderer(canvas, width, height);
    if (echo) history = new EchoPlaybackHistory(width, height);
    if (fractured) {
      if (fractureParams.faceTracking) tracker = new AnchorTracker(fractureParams.anchors);
    }
    if (eroded && erodedParams.faceAware) tracker = new AnchorTracker(erodedParams.anchors);
    const source = new CanvasSource(canvas, { codec: 'avc', bitrate: 4_000_000, keyFrameInterval: 2 });
    output.addVideoTrack(source);
    let audioSource = null;
    let audioWarning = '';
    if (audioTrack) {
      const codec = await audioTrack.getCodec();
      if (codec === 'aac' && format.getSupportedCodecs().includes(codec)) {
        audioSource = new EncodedAudioPacketSource(codec);
        output.addAudioTrack(audioSource);
      } else audioWarning = `Original ${codec || 'unknown'} audio cannot be copied into MP4; this export is silent.`;
    }
    await output.start();
    const audioCopy = audioSource ? (async () => {
      const packets = new EncodedPacketSink(audioTrack);
      const decoderConfig = await audioTrack.getDecoderConfig();
      let first = true;
      for await (const packet of packets.packets()) {
        await audioSource.add(packet, first && decoderConfig ? { decoderConfig } : undefined);
        first = false;
      }
    })() : Promise.resolve();
    const frameCanvas = new OffscreenCanvas(width, height);
    const frameContext = frameCanvas.getContext('2d');
    const timestamps = frameTimes(duration, 24);
    const samples = new VideoSampleSink(videoTrack);
    let index = 0;
    for await (const sample of samples.samplesAtTimestamps(timestamps)) {
      if (!sample) throw new Error(`A frame could not be decoded at ${timestamps[index].toFixed(2)} seconds.`);
      try {
        frameContext.clearRect(0, 0, width, height);
        sample.draw(frameContext, 0, 0, width, height);
        if (timeArt) {
          renderer.capture(frameCanvas, timestamps[index]);
          renderer.render(effect);
        } else if (sculpture) renderer.render(timestamps[index], effect, frameCanvas);
        else if (echo) {
          renderer.render(frameCanvas, history.sourcesAt(timestamps[index], effect), effect);
          history.capture(frameCanvas, timestamps[index], effect);
        } else if (fractured) {
          const anchors = tracker ? tracker.update(frameCanvas) : fractureParams.anchors;
          renderer.render(frameCanvas, timestamps[index], fractureParams, anchors, true);
        } else if (eroded) {
          renderer.render(frameCanvas,timestamps[index],erodedParams,tracker?tracker.update(frameCanvas):erodedParams.anchors,true);
        } else renderer.render(frameCanvas, effect);
        await source.add(timestamps[index], Math.min(1 / 24, duration - timestamps[index]));
      } finally {
        sample.close();
      }
      index++;
      if (index % 12 === 0 || index === timestamps.length) self.postMessage({ type: 'progress', id: requestId, value: index / timestamps.length });
    }
    if (index !== timestamps.length) throw new Error('The decoder ended before all export frames were produced.');
    await audioCopy;
    await output.finalize();
    const buffer = target.buffer;
    if (!buffer) throw new Error('No MP4 data was produced.');
    if (buffer.byteLength > 200 * 1024 * 1024) throw new Error('The exported MP4 exceeds the 200 MB Stage 1 limit.');
    return { buffer, audioWarning };
  } catch (error) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel();
    throw error;
  } finally {
    history?.dispose();
    tracker?.dispose();
    renderer?.dispose();
    exportInput.dispose();
  }
}

self.onmessage = async ({ data }) => {
  const { id, type } = data;
  if (type === 'cancelRange') { canceledRanges.add(data.targetId); return; }
  try {
    if (type === 'open') {
      decodeQueue = Promise.resolve();
      self.postMessage({ id, value: await open(data.file) });
    } else if (type === 'extract') {
      const task = decodeQueue.then(() => extract(data.time));
      decodeQueue = task.catch(() => {});
      const bitmap = await task;
      self.postMessage({ id, value: { bitmap }, }, [bitmap]);
    } else if (type === 'echoPreview') {
      const task = decodeQueue.then(() => extractEcho(data.time, data.params, id));
      decodeQueue = task.catch(() => {});
      const result = await task;
      self.postMessage({ id, value: result }, result.frames.map(frame => frame.bitmap));
    } else if (type === 'export') {
      const result = await exportVideo(data.effect, id);
      self.postMessage({ id, value: result }, [result.buffer]);
    } else if (type === 'sampleRange') {
      const task = decodeQueue.then(() => sampleRange(data.options, id));
      decodeQueue = task.catch(() => {});
      const result = await task;
      self.postMessage({ id, value: result }, [result.buffer]);
    } else if (type === 'dispose') {
      disposeInput();
      self.postMessage({ id, value: true });
    }
  } catch (error) {
    self.postMessage({ id, error: error?.message || String(error) });
  }
};
