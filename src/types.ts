export interface Profile { id: string; name: string; host: string; port: number; username: string; auth: 'password' | 'key' | 'agent'; keyPath: string; startPath: string }
export interface FileEntry { name: string; path: string; size: number; modified: number; isDir: boolean; isLink: boolean }
export interface Backend {
  list(path: string, generation: number, offset: number): Promise<{entries:FileEntry[];done:boolean}>;
  closeDir(generation:number): Promise<void>;
  stat(path: string): Promise<FileEntry>;
  read(path: string, offset: number, length: number, signal?: AbortSignal): Promise<ArrayBuffer>;
  cancel(): Promise<void>;
  disconnect(): Promise<void>;
}
export interface RasterInfo { width: number; height: number; bands: number; bits: number[]; pages: number; levels: number; tiled: boolean; bigTiff: boolean; nodata: number | null; crs: string; bounds: number[] | null; page: number }
export interface RenderOptions { page: number; bands: number[]; mode: 'rgb' | 'gray'; stretch: 'percentile' | 'minmax' | 'manual'; min: number; max: number; gamma: number; center: [number, number]; zoom: number }
export interface RasterFrame { width: number; height: number; rgba: Uint8ClampedArray; window: number[]; sourceWindow: number[]; partial: boolean; level: number; ranges: [number, number][] }
