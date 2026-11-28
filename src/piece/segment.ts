import {
  AutoModel, SamModel, AutoProcessor, Tensor, RawImage,
  type ProgressInfo,
} from '@huggingface/transformers';

const RMBG_ID = 'briaai/RMBG-1.4';
const SAM_ID = 'Xenova/slimsam-77-uniform';

type Device = 'webgpu' | 'wasm';
let rmbgPromise: Promise<Rmbg> | null = null;
let modelProgress: ((ratio: number) => void) | null = null;
const SEEN_KEY = 'imageshot.rmbgSeen';

/** Where model download progress (0..1) is reported while a model loads (RMBG or SlimSAM). */
export function setModelProgress(cb: ((ratio: number) => void) | null): void {
  modelProgress = cb;
}

function onDownload(info: ProgressInfo): void {
  if (info.status === 'progress_total') modelProgress?.(Math.min(1, info.progress / 100));
}

/** True when starting the auto cutout would trigger a first-time model download (not loaded now, none seen before). */
export function rmbgNeedsDownload(): boolean {
  if (rmbgPromise) return false;
  try {
    return localStorage.getItem(SEEN_KEY) !== '1';
  } catch {
    return true;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1');
  } catch {
    /* storage unavailable */
  }
}

export interface DeviceHints {
  userAgent: string;
  maxTouchPoints: number;
  mobile?: boolean;        // navigator.userAgentData.mobile (Chromium only)
  deviceMemory?: number;   // GB, navigator.deviceMemory (Chromium only)
}

/** Phones/tablets and <=4 GB devices: tab memory is tight, so cut out at a lower resolution on wasm. */
export function isLowMemory(h: DeviceHints): boolean {
  if (h.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile/i.test(h.userAgent)) return true;
  if (/Macintosh/.test(h.userAgent) && h.maxTouchPoints > 1) return true; // iPadOS reports as a Mac
  return h.deviceMemory !== undefined && h.deviceMemory <= 4;
}

function currentHints(): DeviceHints {
  const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean }; deviceMemory?: number };
  return { userAgent: nav.userAgent, maxTouchPoints: nav.maxTouchPoints ?? 0, mobile: nav.userAgentData?.mobile, deviceMemory: nav.deviceMemory };
}

const LOW_MEMORY = typeof navigator !== 'undefined' && isLowMemory(currentHints());
/** RMBG input side. The full 1024 needs several hundred MB of activations, which phones cannot spare. */
const RMBG_SIDE = LOW_MEMORY ? 512 : 1024;

let forceWasm = LOW_MEMORY;

function defaultDevice(): Device {
  if (forceWasm) return 'wasm';
  return (navigator as Navigator & { gpu?: unknown }).gpu ? 'webgpu' : 'wasm';
}

interface Rmbg {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  model: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  processor: any;
}

async function createRmbg(device: Device): Promise<Rmbg> {
  const model = await AutoModel.from_pretrained(RMBG_ID, {
    // RMBG-1.4 ships a custom architecture; bypass model_type lookup.
    config: { model_type: 'custom' } as never,
    device,
    // transformers.js defaults to fp32 (~176 MB) on webgpu. RMBG-1.4 also ships model_fp16.onnx (~88 MB,
    // dtype 'fp16') and model_quantized.onnx (~44 MB, dtype 'q8', the wasm default).
    dtype: device === 'webgpu' ? 'fp16' : 'q8',
    progress_callback: onDownload,
  });
  const processor = await AutoProcessor.from_pretrained(RMBG_ID, {
    config: {
      do_normalize: true, do_pad: false, do_rescale: true, do_resize: true,
      image_mean: [0.5, 0.5, 0.5], image_std: [1, 1, 1],
      feature_extractor_type: 'ImageFeatureExtractor',
      resample: 2, rescale_factor: 1 / 255, size: { width: RMBG_SIDE, height: RMBG_SIDE },
    } as never,
  });
  markSeen();
  return { model, processor };
}

/** One in-flight/finished promise; WebGPU failure retries once on wasm; failure clears the memo. */
function memoLoad<T>(label: string, create: (device: Device) => Promise<T>, get: () => Promise<T> | null, set: (p: Promise<T> | null) => void): Promise<T> {
  const cur = get();
  if (cur) return cur;
  const attempt = (async () => {
    const device = defaultDevice();
    try {
      return await create(device);
    } catch (e) {
      if (device === 'wasm') throw e;
      console.warn(`[segment] ${label} webgpu failed, retrying on wasm`, e);
      return await create('wasm');
    }
  })();
  set(attempt);
  attempt.catch(() => { if (get() === attempt) set(null); });
  return attempt;
}

/** On low-memory devices keep only one model alive: free the other before loading. */
async function release(p: Promise<{ model: { dispose(): Promise<unknown> } }> | null): Promise<void> {
  if (!p) return;
  try {
    await (await p).model.dispose();
  } catch {
    /* failed load or already gone */
  }
}

async function loadRmbg(): Promise<Rmbg> {
  if (LOW_MEMORY && samPromise) {
    const p = samPromise;
    samPromise = null;
    embedCache = null;
    await release(p);
  }
  return memoLoad('RMBG', createRmbg, () => rmbgPromise, p => { rmbgPromise = p; });
}

export async function preloadRmbg(onProgress: (ratio: number) => void): Promise<void> {
  setModelProgress(onProgress);
  try {
    await loadRmbg();
    onProgress(1);
  } finally {
    setModelProgress(null);
  }
}

/**
 * Run `fn`; if it throws while on WebGPU, switch to wasm for the rest of the session,
 * drop the cached models, and run it once more.
 */
async function withWasmRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (forceWasm || defaultDevice() === 'wasm') throw e;
    console.warn('[segment] inference failed on webgpu, retrying on wasm', e);
    forceWasm = true;
    rmbgPromise = null;
    samPromise = null;
    embedCache = null;
    return await fn();
  }
}

/** Foreground alpha (0..255) at the input canvas size. */
export function removeBackground(img: HTMLCanvasElement): Promise<Uint8ClampedArray> {
  return withWasmRetry(async () => {
    const { model, processor } = await loadRmbg();
    console.info(`[segment] RMBG input ${img.width}x${img.height} at ${RMBG_SIDE}, ${defaultDevice()}`);
    const { pixel_values } = await processor(RawImage.fromCanvas(img));
    const { output } = await model({ input: pixel_values });
    const mask: RawImage = await RawImage.fromTensor(output[0].mul(255).to('uint8')).resize(img.width, img.height);
    if (mask.channels !== 1) throw new Error(`unexpected RMBG output channels: ${mask.channels}`);
    return new Uint8ClampedArray(mask.data);
  });
}

// ---- SlimSAM ----

interface Sam {
  model: SamModel & { get_image_embeddings(i: unknown): Promise<unknown> };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  processor: any;
}
let samPromise: Promise<Sam> | null = null;

async function createSam(device: Device): Promise<Sam> {
  const [model, processor] = await Promise.all([
    // fp32 kept: the small SlimSAM encoder is the variant verified to work on both devices.
    SamModel.from_pretrained(SAM_ID, { device, dtype: 'fp32', progress_callback: onDownload }),
    AutoProcessor.from_pretrained(SAM_ID),
  ]);
  return { model: model as Sam["model"], processor };
}

async function loadSam(): Promise<Sam> {
  if (LOW_MEMORY && rmbgPromise) {
    const p = rmbgPromise;
    rmbgPromise = null;
    await release(p);
  }
  return memoLoad('SlimSAM', createSam, () => samPromise, p => { samPromise = p; });
}

interface EmbedCache {
  img: HTMLCanvasElement;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  inputs: any;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  embeddings: any;
}
let embedCache: EmbedCache | null = null;

/** Click points (canvas px; label 1 = include, 0 = exclude) -> alpha at the canvas size. */
export function segmentWithPoints(
  img: HTMLCanvasElement,
  points: { x: number; y: number; label: 0 | 1 }[],
): Promise<Uint8ClampedArray> {
  if (points.length === 0) return Promise.reject(new Error('segmentWithPoints: no points'));
  return withWasmRetry(() => runSam(img, points));
}

async function runSam(
  img: HTMLCanvasElement,
  points: { x: number; y: number; label: 0 | 1 }[],
): Promise<Uint8ClampedArray> {
  const { model, processor } = await loadSam();

  // Embeddings are cached per canvas object; draw into a new canvas to invalidate.
  if (!embedCache || embedCache.img !== img) {
    const inputs = await processor(RawImage.fromCanvas(img));
    const embeddings = await model.get_image_embeddings(inputs);
    embedCache = { img, inputs, embeddings };
  }
  const { inputs, embeddings } = embedCache;

  const input_points = processor.reshape_input_points(
    [[points.map(p => [p.x, p.y])]],
    inputs.original_sizes,
    inputs.reshaped_input_sizes,
  ) as Tensor;
  const input_labels = new Tensor('int64', BigInt64Array.from(points.map(p => BigInt(p.label))), [1, 1, points.length]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const outputs: any = await model({ ...embeddings, input_points, input_labels } as any);
  const masks: Tensor = (await processor.post_process_masks(
    outputs.pred_masks, inputs.original_sizes, inputs.reshaped_input_sizes,
  ))[0]; // [1, 3, H, W]

  const scores = outputs.iou_scores.data as ArrayLike<number>;
  let best = 0;
  for (let i = 1; i < 3 && i < scores.length; i++) if (scores[i] > scores[best]) best = i;

  const [, , h, w] = masks.dims;
  const plane = h * w;
  const data = masks.data as ArrayLike<number>;
  const out = new Uint8ClampedArray(img.width * img.height);
  for (let y = 0; y < img.height; y++) {
    const sy = Math.min(h - 1, Math.floor((y * h) / img.height));
    for (let x = 0; x < img.width; x++) {
      const sx = Math.min(w - 1, Math.floor((x * w) / img.width));
      out[y * img.width + x] = data[best * plane + sy * w + sx] ? 255 : 0;
    }
  }
  return out;
}
