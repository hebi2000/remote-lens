import { invoke, isTauri } from '@tauri-apps/api/core';
import type { Backend, FileEntry, Profile } from './types';
import { checkAbort, normalizePath } from './utils';
export const desktop = isTauri();
export class RemoteBackend implements Backend {
  generation = 0;
  constructor(public id: string) {}
  list(path:string, generation:number, offset:number): Promise<{entries:FileEntry[];done:boolean}> {
    return invoke('list_dir', {id:this.id, path, generation, first:offset===0});
  }
  async closeDir(generation:number) {await invoke('close_dir',{id:this.id,generation});}
  stat(path: string): Promise<FileEntry> { return invoke('stat_file', { id: this.id, path }); }
  async read(path: string, offset: number, length: number, signal?: AbortSignal): Promise<ArrayBuffer> {
    checkAbort(signal);
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(length) || offset < 0 || length < 0 || length > 64 * 1024 * 1024) throw Error('读取范围超出限制');
    const generation = this.generation;
    const out = new Uint8Array(length); let written = 0;
    while (written < length) {
      checkAbort(signal);
      const bytes = await invoke<ArrayBuffer | number[]>('read_range', { id: this.id, path, offset: offset + written, length: Math.min(length - written, 4 * 1024 * 1024), generation });
      const data = new Uint8Array(bytes); out.set(data, written); written += data.byteLength;
      if (data.byteLength === 0) break;
    }
    checkAbort(signal); return out.buffer.slice(0, written);
  }
  async cancel() { await invoke('set_generation', { id: this.id, generation: ++this.generation }); }
  async disconnect() { await invoke('disconnect', { id: this.id }); }
}
const demoFiles: FileEntry[] = [
  {name:'imagery',path:'/demo/imagery',size:0,modified:0,isDir:true,isLink:false},
  {name:'scripts',path:'/demo/scripts',size:0,modified:0,isDir:true,isLink:false},
  {name:'README.md',path:'/demo/README.md',size:0,modified:0,isDir:false,isLink:false},
  {name:'multiband.tif',path:'/demo/imagery/multiband.tif',size:0,modified:0,isDir:false,isLink:false},
  {name:'preview.png',path:'/demo/imagery/preview.png',size:0,modified:0,isDir:false,isLink:false},
  {name:'analyze.py',path:'/demo/scripts/analyze.py',size:0,modified:0,isDir:false,isLink:false},
  {name:'index.html',path:'/demo/scripts/index.html',size:0,modified:0,isDir:false,isLink:false},
];
export class DemoBackend implements Backend {
  buffers = new Map<string, ArrayBuffer>();
  local = new Map<string, File>();
  async data(path: string) {
    if (!this.buffers.has(path)) {
      const item = demoFiles.find(f => f.path === path && !f.isDir); if (!item) throw Error('找不到文件');
      const response = await fetch(`/fixtures/${item.name}`); if (!response.ok) throw Error('示例文件未生成，请运行 node scripts/make-fixtures.mjs');
      this.buffers.set(path, await response.arrayBuffer());
    }
    return this.buffers.get(path)!;
  }
  add(file: File) { const path = '/local/' + file.name; this.local.set(path, file); return this.entry(path, file); }
  entry(path: string, file: File): FileEntry { return {name:file.name,path,size:file.size,modified:file.lastModified/1000,isDir:false,isLink:false}; }
  async closeDir(_generation:number) {}
  async list(path:string,_generation:number,offset:number) {
    const all=await this.listLocal(path);
    return {entries:all.slice(offset,offset+100),done:offset+100>=all.length};
  }
  private async listLocal(path: string) {
    path = normalizePath(path);
    if (path === '/local') return [...this.local].map(([p,f])=>this.entry(p,f));
    if (!['/demo','/demo/imagery','/demo/scripts','/'].includes(path)) throw Error('示例目录不存在');
    if (path === '/') return [{name:'demo',path:'/demo',size:0,modified:0,isDir:true,isLink:false}];
    return Promise.all(demoFiles.filter(f => f.path.slice(0, f.path.lastIndexOf('/')) === path).map(async f => f.isDir ? f : {...f,size:(await this.data(f.path)).byteLength}));
  }
  async stat(path: string) { if (this.local.has(path)) return this.entry(path,this.local.get(path)!); const f=demoFiles.find(e=>e.path===path);if(!f)throw Error('找不到文件');return {...f,size:(await this.data(path)).byteLength}; }
  async read(path: string, offset: number, length: number, signal?: AbortSignal) { checkAbort(signal);const file=this.local.get(path);const result=file ? await file.slice(offset, offset+length).arrayBuffer() : (await this.data(path)).slice(offset,offset+length);checkAbort(signal);return result; }
  async cancel() {}
  async disconnect() { this.buffers.clear(); this.local.clear(); }
}
export async function loadProfiles(): Promise<Profile[]> { return desktop ? invoke('load_profiles') : JSON.parse(localStorage.getItem('remote-lens-profiles') ?? '[]'); }
export async function saveProfiles(profiles: Profile[]) { if (desktop) await invoke('save_profiles', {profiles}); else localStorage.setItem('remote-lens-profiles', JSON.stringify(profiles)); }
