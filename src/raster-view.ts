import type { Backend, FileEntry, RasterFrame, RasterInfo, RenderOptions } from './types';
import { errorText } from './utils';
export class RasterView {
  worker: Worker;
  abort = new AbortController();
  job = 0;
  busy = false;
  queued = false;
  info?: RasterInfo;
  frame?: RasterFrame;
  options: RenderOptions = {page:0,bands:[1,2,3],mode:'rgb',stretch:'percentile',min:0,max:65535,gamma:1,center:[.5,.5],zoom:1};
  constructor(private backend: Backend, file: FileEntry, private onInfo: (info:RasterInfo) => void, private onFrame: (frame:RasterFrame) => void, private onError: (message:string) => void, private onBusy: (busy:boolean) => void) {
    this.worker = new Worker(new URL('./raster.worker.ts', import.meta.url), {type:'module'});
    this.worker.onmessage = async event => {
      const m = event.data;
      if (m.type === 'range') {
        try { const data = await backend.read(file.path,m.offset,m.length,this.abort.signal); if (!this.abort.signal.aborted) this.worker.postMessage({type:'range-result',id:m.id,data},[data]); }
        catch(e) { if (!this.abort.signal.aborted) this.worker.postMessage({type:'range-result',id:m.id,error:errorText(e)}); }
      } else if (m.type === 'metadata') {
        this.info = m.info;
        if (m.info.bands < 3) this.options.mode = 'gray';
        this.options.bands = [1,Math.min(2,m.info.bands),Math.min(3,m.info.bands)];
        this.onInfo(m.info); this.render();
      } else if (m.type === 'frame') {
        this.busy = false;
        if (this.queued) {this.queued=false;this.render();return;}
        const changed = this.info?.page !== m.info.page;
        this.info = m.info; this.frame = m.frame;
        if (changed) this.onInfo(m.info);
        this.onFrame(m.frame); this.onBusy(false);
      } else if (m.type === 'error') {
        this.busy=false;this.queued=false;this.onBusy(false);this.onError(m.error);
      }
    };
    this.worker.onerror = e => {this.busy=false;this.onBusy(false);this.onError(e.message);};
    this.worker.postMessage({type:'open',size:file.size}); this.onBusy(true);
  }
  render() { if (this.busy) {this.queued=true;return;}this.busy=true;this.onBusy(true);this.worker.postMessage({type:'render',options:structuredClone(this.options),job:++this.job}); }
  move(dx:number,dy:number) {
    if(!this.frame||!this.info)return;
    const w=this.frame.sourceWindow;
    this.options.center=[Math.max(0,Math.min(1,this.options.center[0]+dx*(w[2]-w[0])/this.info.width)),Math.max(0,Math.min(1,this.options.center[1]+dy*(w[3]-w[1])/this.info.height))];this.render();
  }
  destroy() {this.abort.abort();this.worker.terminate();}
}
