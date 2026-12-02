import type { Backend, FileEntry } from './types';
import { escapeHtml, errorText } from './utils';

type Sort = 'server' | 'name' | 'size';
type Listing = {
  backend: Backend; path: string; generation: number; count: number;
  done: boolean; pending?: Promise<void>; failed: boolean; scan?: symbol;
};
const ROW = 39, BUFFER = 6, PREFETCH = 20;
const collator = new Intl.Collator(undefined, { numeric: true });

export class DirectoryList {
  private listing?: Listing;
  all: FileEntry[] = [];
  visible: FileEntry[] = [];
  folders: FileEntry[] = [];
  private names = new Map<string, FileEntry>();
  lookup(path:string){return this.names.get(path);}
  private generation = 0;
  private firstRow = -1;
  private endRow = -1;
  private sort: Sort = 'server';
  private hidden = false;
  private query = '';
  private scheduled = false;

  constructor(private list: HTMLElement, private count: HTMLElement, private actions: HTMLElement,
    private rows: (files: FileEntry[]) => string, private onFolders: () => void,
    private report: (message:string) => void, private retry: () => void) {
    list.addEventListener('scroll', () => {
      if (this.scheduled) return;
      this.scheduled = true;
      requestAnimationFrame(() => {
        this.scheduled = false;
        this.draw();
        const remaining = this.visible.length - Math.ceil((list.scrollTop + list.clientHeight) / ROW);
        if (remaining <= PREFETCH && !this.query && !this.listing?.failed) void this.more();
      });
    });
    new ResizeObserver(() => this.draw(true)).observe(list);
    actions.onclick = event => {
      const action = (event.target as HTMLElement).closest('button')?.dataset.action;
      if (action === 'more') void this.more();
      if (action === 'scan') void this.scan();
      if (action === 'cancel' && this.listing) {this.listing.scan = undefined; this.sort = 'server'; this.controls();}
      if (action === 'retry' && this.listing) this.retry();
    };
  }

  close() {
    const previous = this.listing;
    this.listing = undefined;
    if (previous && !previous.done) void previous.backend.closeDir(previous.generation).catch(()=>{});
    this.all = []; this.visible = []; this.folders = []; this.names.clear();
    this.query = ''; this.sort = 'server'; this.list.scrollTop = 0;
    this.draw(true); this.controls();
  }
  async open(backend: Backend, path: string) {
    this.close();
    const listing: Listing = {backend,path,generation:++this.generation,count:0,done:false,failed:false};
    this.listing = listing;
    const first = this.page(listing);
    this.draw(true);
    await first;
  }
  private matches(file:FileEntry) {
    return (this.hidden || !file.name.startsWith('.')) && (!this.query || file.name.toLocaleLowerCase().includes(this.query));
  }
  private reorder() {
    if (this.sort === 'server' || !this.listing?.done) return;
    this.visible.sort((a,b)=>Number(b.isDir)-Number(a.isDir) ||
      (this.sort === 'size' ? b.size-a.size : 0) || collator.compare(a.name,b.name));
  }
  filter(query:string,hidden:boolean) {
    this.query=query.trim().toLocaleLowerCase(); this.hidden=hidden;
    this.visible=this.all.filter(file=>this.matches(file)); this.reorder();
    this.list.scrollTop=0; this.draw(true); this.controls(); this.onFolders();
  }
  order(sort: Sort) {
    this.sort=sort;
    if(this.listing?.done){this.reorder();this.list.scrollTop=0;this.draw(true);}
    else void this.scan();
    this.controls();
  }
  private page(listing:Listing):Promise<void> {
    if (listing.pending) return listing.pending;
    listing.pending = listing.backend.list(listing.path,listing.generation,listing.count).then(page=>{
      if (this.listing!==listing) return;
      if (!page.done && !page.entries.length) throw Error('目录读取没有进展，请刷新。');
      listing.count+=page.entries.length; listing.done=page.done;
      let foldersChanged=false;
      for (const file of page.entries) {
        if(this.names.has(file.path))continue;
        this.names.set(file.path,file); this.all.push(file);
        if(file.isDir){this.folders.push(file);foldersChanged=true;}
        if(this.matches(file))this.visible.push(file);
      }
      this.reorder();
      this.draw(!this.visible.length || (listing.done && this.sort !== 'server'));
      if(foldersChanged)this.onFolders();
    }).catch(e=>{
      if(this.listing===listing){listing.failed=true;listing.scan=undefined;if(!this.all.length)this.draw(true);throw e;}
    }).finally(()=>{listing.pending=undefined;if(this.listing===listing)this.controls();});
    this.controls();
    return listing.pending;
  }
  async more() {
    const l=this.listing;
    if(!l || l.done || l.failed) return;
    try {await this.page(l);} catch(e){this.report(errorText(e));}
  }
  async scan() {
    const l=this.listing;
    if(!l || l.done || l.failed || l.scan)return;
    const scan = Symbol();
    l.scan=scan;this.controls();
    while(this.listing===l && l.scan===scan && !l.done && !l.failed) {
      await this.more();
      await new Promise(resolve=>setTimeout(resolve,0));
    }
    if(l.scan===scan)l.scan=undefined;
    if(this.listing===l)this.controls();
  }
  draw(force=false) {
    const top=Math.max(0,Math.floor(this.list.scrollTop/ROW)-BUFFER);
    const end=Math.min(this.visible.length,top+Math.ceil(this.list.clientHeight/ROW)+BUFFER*2+1);
    const bottom=(this.visible.length-end)*ROW;
    if(!force && this.firstRow===top && this.endRow===end){
      const spacer=this.list.lastElementChild as HTMLElement | null;
      if(spacer && this.visible.length)spacer.style.height=bottom+'px';
      return;
    }
    this.firstRow=top; this.endRow=end;
    const spacer=(height:number)=>'<div aria-hidden="true" style="height:'+height+'px"></div>';
    this.list.innerHTML=this.visible.length ? spacer(top*ROW)+this.rows(this.visible.slice(top,end))+spacer(bottom)
      : '<div class="file-empty">'+(this.listing?.failed?'目录读取失败':this.listing?.pending&&!this.all.length&&!this.listing.done?'正在读取目录…':this.listing?'当前没有匹配的文件':'尚未打开目录')+'</div>';
  }
  private controls() {
    const l=this.listing;
    this.count.textContent=l ? (l.done?'共 ':'已加载 ')+this.all.length+' 项' : '';
    document.querySelector('#sort-name')!.textContent=this.sort==='name'?'名称 ↑':'名称';
    document.querySelector('#sort-size')!.textContent=this.sort==='size'?'大小 ↓':'大小';
    const button=(action:string,label:string)=>'<button data-action="'+action+'">'+escapeHtml(label)+'</button>';
    this.actions.innerHTML=!l||l.done?'':l.failed?button('retry','重新读取目录'):
      l.scan?'扫描中 '+button('cancel','取消扫描'):this.query?button('scan','搜索整个目录'):
      l.pending?'正在读取…':button('more','加载更多');
  }
}
