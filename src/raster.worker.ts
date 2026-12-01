import { BaseClient, BaseResponse, fromCustomClient, type GeoTIFF, type GeoTIFFImage } from 'geotiff';
import { colorize, planWindow, valueRange } from './raster-math';
import type { RasterInfo, RenderOptions } from './types';

const pending = new Map<number, {resolve: (data: ArrayBuffer) => void; reject: (error: Error) => void}>();
let sequence = 0;
let fileSize = 0;
let tiff: GeoTIFF;
let images: GeoTIFFImage[] = [];
let pages: number[] = [];
let controller = new AbortController();
let requested = 0;
let latestJob = 0;
const send = (message: unknown, transfer: Transferable[] = []) => postMessage(message, { transfer });

class Response extends BaseResponse {
  constructor(private data: ArrayBuffer, private start: number) { super(); }
  get status() { return 206; }
  getHeader(name: string) { return name.toLowerCase() === 'content-range' ? `bytes ${this.start}-${this.start + this.data.byteLength - 1}/${fileSize}` : 'application/octet-stream'; }
  async getData() { return this.data; }
}
class Client extends BaseClient {
  async request(options: RequestInit = {}) {
    const range = new Headers(options.headers).get('Range');
    const match = /^bytes=(\d+)-(\d+)$/.exec(range ?? '');
    if (!match) throw Error('无效的分段读取请求');
    const offset = Number(match[1]); const length = Math.min(Number(match[2]) + 1, fileSize) - offset;
    if (!Number.isSafeInteger(offset) || length <= 0 || length > 64 * 1024 * 1024) throw Error('TIFF 数据块偏移或大小超出支持范围');
    requested += length;
    if (requested > 160 * 1024 * 1024) throw Error('本次预览读取量超过 160 MiB，请缩小查看范围或为影像生成金字塔');
    if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const id = ++sequence;
    const data = await new Promise<ArrayBuffer>((resolve, reject) => {
      pending.set(id, {resolve, reject}); send({type: 'range', id, offset, length});
    });
    if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    return new Response(data, offset);
  }
}
function metadata(page: number): RasterInfo {
  const img = images[pages[page]];
  const keys = img.getGeoKeys(); let bounds: number[] | null = null;
  try { bounds = img.getBoundingBox(); } catch { /* Non-georeferenced TIFF. */ }
  const code = keys?.ProjectedCSTypeGeoKey ?? keys?.GeographicTypeGeoKey;
  return {width: img.getWidth(), height: img.getHeight(), bands: img.getSamplesPerPixel(), bits: Array.from({length: img.getSamplesPerPixel()}, (_,i) => img.getBitsPerSample(i)), pages: pages.length, levels: levelsFor(page).length, tiled: img.isTiled, bigTiff: tiff.bigTiff, nodata: img.getGDALNoData(), crs: code ? `EPSG:${code}` : '未标注坐标系', bounds, page};
}
function levelsFor(page: number) {
  const start = pages[page]; const end = pages[page + 1] ?? images.length;
  const base = images[start];
  return images.slice(start, end).filter(im => im.getSamplesPerPixel() === base.getSamplesPerPixel()).sort((a,b) => b.getWidth() - a.getWidth());
}
async function open(size: number) {
  fileSize = size; requested = 0;
  // GeoTIFF's typings omit BlockedSourceOptions; the runtime supports both options.
  const options = {blockSize: 64 * 1024, cacheSize: 64, maxRanges: 0, allowFullFile: false};
  tiff = await fromCustomClient(new Client('sftp://local-bridge'), options);
  for (let i = 0; i < 64; i++) {
    let img: GeoTIFFImage;
    try { img = await tiff.getImage(i); } catch (e) {
      if (i && /no image|index|out of range/i.test(String(e))) break;
      throw e;
    }
    images.push(img);
    const reduced = Number(img.fileDirectory.getValue('NewSubfileType') ?? 0) & 1;
    if (!reduced || pages.length === 0) pages.push(i);
  }
  send({type: 'metadata', info: metadata(0)});
}
async function render(options: RenderOptions, job: number) {
  controller.abort(); controller = new AbortController(); requested = 0; latestJob = job;
  const signal = controller.signal;
  const info = metadata(options.page);
  const levels = levelsFor(options.page);
  let img = levels[0];
  for (const candidate of levels.slice(1)) {
    if (candidate.getWidth() / options.zoom >= 1000 || img.getWidth() / options.zoom > 3000) img = candidate;
  }
  const samples = (options.mode === 'gray' ? [options.bands[0]] : options.bands).map(b => b - 1);
  if (samples.some(b => b < 0 || b >= info.bands)) throw Error('波段编号超出影像范围');
  const decodeBands = img.planarConfiguration === 1 ? info.bands : samples.length;
  const {window, partial} = planWindow(img.getWidth(), img.getHeight(), decodeBands, Math.max(...info.bits) / 8, options.center, options.zoom);
  const tw = img.getTileWidth(), th = img.getTileHeight();
  const tilesX = Math.ceil(window[2] / tw) - Math.floor(window[0] / tw);
  const tilesY = Math.ceil(window[3] / th) - Math.floor(window[1] / th);
  const decodeBytes = tilesX * tilesY * tw * th * decodeBands * Math.max(...info.bits) / 8;
  if (!Number.isFinite(decodeBytes) || decodeBytes > 96 * 1024 * 1024) throw Error('当前区域需要解码过大的瓦片或条带。请放大查看；若仍失败，请先为原文件创建瓦片或金字塔。');
  const w = window[2] - window[0], h = window[3] - window[1];
  const factor = Math.min(1, 1400 / w, 1000 / h);
  const width = Math.max(1, Math.round(w * factor)), height = Math.max(1, Math.round(h * factor));
  img.tiles = []; // Cache only this render, sharing decoded tiles among selected bands.
  try {
    const data = await img.readRasters({window, samples, width, height, interleave: false, resampleMethod: 'nearest', signal});
    if (signal.aborted || job !== latestJob) return;
    const ranges = data.map(channel => valueRange(channel, info.nodata, options.stretch, [options.min, options.max]));
    const rgba = colorize(data, ranges, info.nodata, options.gamma);
    const sx = info.width / img.getWidth(), sy = info.height / img.getHeight();
    send({type:'frame', job, info, frame:{width,height,rgba,window,sourceWindow:[window[0]*sx,window[1]*sy,window[2]*sx,window[3]*sy],partial,level:levels.indexOf(img),ranges}}, [rgba.buffer]);
  } finally { img.tiles = null; }
}
onmessage = event => {
  const message = event.data;
  if (message.type === 'range-result') {
    const request = pending.get(message.id); pending.delete(message.id);
    if (message.error) request?.reject(Error(message.error)); else request?.resolve(message.data);
    return;
  }
  const task = message.type === 'open' ? open(message.size) : render(message.options, message.job);
  task.catch(error => { if (error?.name !== 'AbortError') send({type:'error', job:message.job, error:String(error?.message ?? error)}); });
};
