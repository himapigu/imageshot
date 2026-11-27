import {
  pipeline, SamModel, AutoProcessor, Tensor, RawImage,
  type ProgressInfo,
} from '@huggingface/transformers';

const RMBG_ID = 'briaai/RMBG-1.4';
const SAM_ID = 'Xenova/slimsam-77-uniform';

type Device = 'webgpu' | 'wasm';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => Promise<any>;

let rmbgPromise: Promise<AnyFn> | null = null;
let rmbgProgress: ((ratio: number) => void) | null = null;

function defaultDevice(): Device {
  return (navigator as Navigator & { gpu?: unknown }).gpu ? 'webgpu' : 'wasm';
}

async function createRmbg(device: Device): Promise<AnyFn> {
  const p = await pipeline('background-removal', RMBG_ID, {
    device,
    progress_callback: (info: ProgressInfo) => {
      if (info.status === 'progress_total') rmbgProgress?.(Math.min(1, info.progress / 100));
    },
  });
  return p as unknown as AnyFn;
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

function loadRmbg(): Promise<AnyFn> {
  return memoLoad('RMBG', createRmbg, () => rmbgPromise, p => { rmbgPromise = p; });
}

export async function preloadRmbg(onProgress: (ratio: number) => void): Promise<void> {
  rmbgProgress = onProgress;
  try {
    await loadRmbg();
    onProgress(1);
  } finally {
    rmbgProgress = null;
  }
}

/** Foreground alpha (0..255) at the input canvas size. */
export async function removeBackground(img: HTMLCanvasElement): Promise<Uint8ClampedArray> {
  const run = await loadRmbg();
  console.info(`[segment] RMBG input ${img.width}x${img.height}`);
  let out: RawImage = await run(RawImage.fromCanvas(img));
  if (out.width !== img.width || out.height !== img.height) {
    out = await out.resize(img.width, img.height);
  }
  const n = img.width * img.height;
  const alpha = new Uint8ClampedArray(n);
  const ch = out.channels;
  if (ch === 4) for (let i = 0; i < n; i++) alpha[i] = out.data[i * 4 + 3];
  else if (ch === 1) alpha.set(out.data.subarray(0, n));
  else throw new Error(`unexpected RMBG output channels: ${ch}`);
  return alpha;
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
    SamModel.from_pretrained(SAM_ID, { device, dtype: 'fp32' }),
    AutoProcessor.from_pretrained(SAM_ID),
  ]);
  return { model: model as Sam["model"], processor };
}

function loadSam(): Promise<Sam> {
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
export async function segmentWithPoints(
  img: HTMLCanvasElement,
  points: { x: number; y: number; label: 0 | 1 }[],
): Promise<Uint8ClampedArray> {
  if (points.length === 0) throw new Error('segmentWithPoints: no points');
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
