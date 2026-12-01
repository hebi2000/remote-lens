import { describe, expect, test, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { fromArrayBuffer } from 'geotiff';
import { colorize, MAX_SOURCE_BYTES, planWindow, valueRange } from '../src/raster-math';
import { imageDimensions, validateImageDimensions } from '../src/image-meta';
import { normalizePath, escapeHtml } from '../src/utils';
vi.mock('@tauri-apps/api/core',()=>({isTauri:()=>false,invoke:vi.fn()}));
import { invoke } from '@tauri-apps/api/core';
import { RemoteBackend } from '../src/api';
const fixture=async(name:string)=>{const b=await readFile(new URL('../public/fixtures/'+name,import.meta.url));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};

describe('bounded raster rendering',()=>{
  test('a 48 GiB logical raster is cropped before allocation',()=>{const {window:w,partial}=planWindow(65536,65536,6,2,[.5,.5],1);expect(partial).toBe(true);expect((w[2]-w[0])*(w[3]-w[1])*8*6).toBeLessThanOrEqual(MAX_SOURCE_BYTES);expect(w[0]).toBeGreaterThan(0);});
  test('small rasters fit; edge windows stay inside image',()=>{expect(planWindow(512,384,6,2,[.5,.5],1).window).toEqual([0,0,512,384]);const {window:w}=planWindow(65536,65536,6,2,[1,0],1);expect(w[2]).toBe(65536);expect(w[1]).toBe(0);});
  test('invalid dimensions fail before allocating',()=>{expect(()=>planWindow(Infinity,10,3,2,[.5,.5],1)).toThrow();});
  test('NoData, NaN, and infinity are excluded from stretch',()=>{expect(valueRange([0,NaN,Infinity,10,20],0,'minmax',[0,1])).toEqual([10,20]);});
  test('constant images and manual bounds',()=>{expect(valueRange([42,42],null,'minmax',[0,1])).toEqual([42,43]);expect(()=>valueRange([1],null,'manual',[5,5])).toThrow();});
  test('gray is replicated and NoData transparent',()=>{const pixels=colorize([new Float32Array([0,5,10])],[[0,10]],0,1);expect([...pixels]).toEqual([0,0,0,0,128,128,128,255,255,255,255,255]);});
  test('percentile ignores isolated outliers',()=>{const values=Array.from({length:1000},(_,i)=>i);values[999]=1e10;expect(valueRange(values,null,'percentile',[0,1])[1]).toBeLessThan(1000);});
});
describe('actual TIFF decoding',()=>{
  test('six bands and internal overview preserve UInt16 values',async()=>{const tiff=await fromArrayBuffer(await fixture('multiband.tif'));const image=await tiff.getImage();expect(image.getSamplesPerPixel()).toBe(6);expect(image.getBitsPerSample(0)).toBe(16);expect(await tiff.getImageCount()).toBe(2);const data=await image.readRasters({window:[0,0,4,4],samples:[3,2,1]});expect(data[0][0]).toBe(18000);expect(data[1][0]).toBe(3500);expect(data[2][0]).toBe(7000);});
  test('BigTIFF headers and pixel data decode',async()=>{const tiff=await fromArrayBuffer(await fixture('bigtiff.tif'));expect(tiff.bigTiff).toBe(true);const image=await tiff.getImage();const data=await image.readRasters({window:[0,0,2,2],samples:[5]});expect(data[0][0]).toBe(9500);});
});
describe('input handling',()=>{
  test('normalize Linux paths and escape file names',()=>{expect(normalizePath('../图像/./test.tif','/home/user/code')).toBe('/home/user/图像/test.tif');expect(normalizePath('/../../etc')).toBe('/etc');expect(escapeHtml('<img onerror="x">')).toBe('&lt;img onerror=&quot;x&quot;&gt;');});
  test('read image size before decoding',async()=>{const b=await fixture('preview.png');expect(imageDimensions(b)).toEqual([640,420]);new DataView(b).setUint32(16,100000);expect(()=>validateImageDimensions(b)).toThrow('4000');});
  test('SFTP offsets above 4 GiB retain precision',async()=>{vi.mocked(invoke).mockResolvedValueOnce(new Uint8Array([1,2,3]).buffer);const backend=new RemoteBackend('test');const result=await backend.read('/big.tif',5*1024**3,3);expect([...new Uint8Array(result)]).toEqual([1,2,3]);expect(invoke).toHaveBeenCalledWith('read_range',expect.objectContaining({offset:5368709120,length:3}));});
  test('aborted reads do not issue requests',async()=>{vi.mocked(invoke).mockClear();const backend=new RemoteBackend('test');const abort=new AbortController();abort.abort();await expect(backend.read('/image',0,100,abort.signal)).rejects.toThrow();expect(invoke).not.toHaveBeenCalled();});
});
