import './html-preview.css';
import type { Backend } from './types';
import { checkAbort, errorText, extension, normalizePath, parentPath } from './utils';
import { validateImageDimensions } from './image-meta';

export const HTML_LIMIT = 4 * 1024 * 1024;
const imageTypes: Record<string, string> = {
  jpg:'image/jpeg', jpeg:'image/jpeg', png:'image/png', gif:'image/gif', webp:'image/webp', bmp:'image/bmp'
};
const tags = new Set(('article aside header footer main nav section div span p br hr h1 h2 h3 h4 h5 h6 ' +
  'blockquote pre code b strong i em s del u small sub sup mark kbd samp time ul ol li dl dt dd ' +
  'table caption colgroup col thead tbody tfoot tr th td figure figcaption details summary img a').split(' '));
const skip = new Set(['script','noscript','template','iframe','object','embed','audio','video','base','meta','title']);
const attrs = ['class','id','title','lang','dir','align','width','height','colspan','rowspan','scope','style','alt','open','start'];
const shell = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src blob:; base-uri 'none'; form-action 'none'">
<style>
body{margin:16px;color:#202124;background:white;overflow-wrap:anywhere}
img{max-width:100%;object-fit:contain} img[data-pending]:not([width]):not([height]){width:160px;height:96px}
a[role=link]{color:#1565a9;text-decoration:underline;cursor:pointer}
</style></head><body></body></html>`;

function resourcePath(raw:string | null, base:string): string | undefined {
  const reference=raw?.trim();
  if(!reference || reference.startsWith('#'))return;
  const part=reference.split(/[?#]/,1)[0];
  if(!part)return;
  let path:string;
  try { path=decodeURIComponent(part); } catch { path=part; }
  if (/^[a-z][\w+.-]*:|^\/\/|[\\\u0000-\u001f]/i.test(path))return;
  return normalizePath(path,base);
}

async function readResource(backend:Backend, path:string, limit:number, signal:AbortSignal) {
  checkAbort(signal);
  const file=await backend.stat(path);
  checkAbort(signal);
  if(file.isDir || file.size>limit)throw Error('文件超过预览限制或是目录');
  return backend.read(path,0,file.size,signal);
}

async function readImage(backend:Backend, path:string, signal:AbortSignal) {
  const bytes=await readResource(backend,path,40*1024*1024,signal);
  checkAbort(signal);
  const [width,height]=validateImageDimensions(bytes);
  const url=URL.createObjectURL(new Blob([bytes],{type:imageTypes[extension(path)]}));
  return {url,width,height};
}

function openOriginal(container:HTMLElement, backend:Backend, path:string, signal:AbortSignal) {
  const dialog=document.createElement('dialog');
  dialog.className='html-original';
  dialog.setAttribute('aria-label','查看原图');
  const caption=document.createElement('span');
  caption.textContent=path;
  const close=document.createElement('button');
  close.textContent='返回网页';
  close.onclick=()=>dialog.close();
  const bar=document.createElement('div');
  bar.append(caption,close);
  const status=document.createElement('p');
  status.textContent='正在读取原图…';
  dialog.append(bar,status);
  container.append(dialog);
  const controller=new AbortController();
  const leave=()=>{controller.abort();dialog.remove();};
  signal.addEventListener('abort',leave,{once:true});
  let url:string | undefined;
  controller.signal.addEventListener('abort',()=>{
    if(url)URL.revokeObjectURL(url);
    signal.removeEventListener('abort',leave);
  },{once:true});
  dialog.onclose=leave;
  dialog.showModal();
  void readImage(backend,path,controller.signal).then(asset=>{
    url=asset.url;
    if(controller.signal.aborted){URL.revokeObjectURL(url);return;}
    const img=new Image();
    img.alt=path;
    img.src=url;
    status.replaceWith(img);
  }).catch(error=>{if(!controller.signal.aborted)status.textContent=errorText(error);});
}

type ReportImage = {path:string; wanted:boolean; loading:boolean; url?:string};

function lazyImages(doc:Document, backend:Backend, signal:AbortSignal) {
  const images=new Map<HTMLImageElement,ReportImage>();
  const queue=new Set<HTMLImageElement>();
  let running=0;
  function pump() {
    while(!signal.aborted && running<3 && queue.size){
      const img=queue.values().next().value!;
      queue.delete(img);
      const state=images.get(img)!;
      state.loading=true;
      running++;
      void readImage(backend,state.path,signal).then(asset=>{
        if(signal.aborted || !state.wanted){URL.revokeObjectURL(asset.url);return;}
        state.url=asset.url;
        // Keep the same layout when discarding an off-screen bitmap.
        if(!img.hasAttribute('width') && !img.hasAttribute('height')){
          img.width=asset.width;
          img.height=asset.height;
          if(!img.style.height)img.style.height='auto';
        }
        img.style.aspectRatio ||= 'auto '+asset.width+' / '+asset.height;
        delete img.dataset.pending;
        img.src=asset.url;
      }).catch(error=>{
        if(signal.aborted)return;
        img.alt='图片无法显示 · '+state.path;
        img.title=errorText(error);
        observer.unobserve(img);
      }).finally(()=>{state.loading=false;running--;pump();});
    }
  }
  const observer=new IntersectionObserver(entries=>{
    for(const entry of entries){
      const img=entry.target as HTMLImageElement;
      const state=images.get(img)!;
      state.wanted=entry.isIntersecting;
      if(state.wanted && !state.url && !state.loading)queue.add(img);
      if(!state.wanted){
        queue.delete(img);
        if(state.url){
          img.removeAttribute('src');
          URL.revokeObjectURL(state.url);
          state.url=undefined;
        }
      }
    }
    pump();
  },{root:doc,rootMargin:'300px'});
  signal.addEventListener('abort',()=>{
    observer.disconnect();
    queue.clear();
    for(const state of images.values())if(state.url)URL.revokeObjectURL(state.url);
    images.clear();
  },{once:true});
  return (img:HTMLImageElement,path:string)=>{
    images.set(img,{path,wanted:false,loading:false});
    img.dataset.pending='';
    observer.observe(img);
  };
}

export async function showHtml(container:HTMLElement, backend:Backend, path:string, source:string, signal:AbortSignal) {
  checkAbort(signal);
  const frame=document.createElement('iframe');
  frame.title='网页预览';
  frame.className='html-report';
  // Parent supplies visible images. The embedded document cannot run scripts.
  frame.setAttribute('sandbox','allow-same-origin');
  const loaded=new Promise<void>((resolve,reject)=>{
    const abort=()=>reject(new DOMException('预览已取消','AbortError'));
    signal.addEventListener('abort',abort,{once:true});
    frame.onload=()=>{signal.removeEventListener('abort',abort);resolve();};
  });
  frame.srcdoc=shell;
  container.replaceChildren(frame);
  await loaded;
  checkAbort(signal);
  const doc=frame.contentDocument;
  if(!doc?.body)throw Error('网页预览未能初始化，请切换至源码查看。');
  const base=parentPath(path);
  const observe=lazyImages(doc,backend,signal);
  const styles:{path:string;node:HTMLStyleElement}[]=[];
  // Parse in an inert template. Only newly created, allowlisted nodes enter the frame.
  const template=document.createElement('template');
  template.innerHTML=source;
  function copy(node:Node, parent:Node) {
    if(node.nodeType===Node.TEXT_NODE){parent.appendChild(doc!.createTextNode(node.textContent??''));return;}
    if(!(node instanceof Element) || node.namespaceURI!=='http://www.w3.org/1999/xhtml')return;
    const tag=node.localName;
    if(skip.has(tag))return;
    if(tag==='style' || tag==='link'){
      const style=doc!.createElement('style');
      if(tag==='style')style.textContent=node.textContent;
      else{
        const url=resourcePath(node.getAttribute('href'),base);
        if(!node.getAttribute('rel')?.toLowerCase().split(/\s+/).includes('stylesheet') || !url || extension(url)!=='css' || styles.length>=16)return;
        styles.push({path:url,node:style});
      }
      style.media=node.getAttribute('media')??'';
      doc!.head.append(style);
      return;
    }
    let target=parent;
    if(tags.has(tag)){
      const el=doc!.createElement(tag);
      for(const key of attrs)if(node.hasAttribute(key))el.setAttribute(key,node.getAttribute(key)!);
      parent.appendChild(el);
      target=el;
      if(tag==='img'){
        const src=node.getAttribute('data-src') || node.getAttribute('src');
        const url=resourcePath(src,base);
        const img=el as HTMLImageElement;
        img.alt ||= src || '图片';
        if(url && imageTypes[extension(url)])observe(img,url);
      }
      if(tag==='a'){
        const href=node.getAttribute('href')??'';
        const url=resourcePath(href,base);
        if(href.startsWith('#') || (url && imageTypes[extension(url)])){
          el.setAttribute('role','link');el.tabIndex=0;
          const open=()=>{
            if(url)openOriginal(container,backend,url,signal);
            else doc!.getElementById(href.slice(1))?.scrollIntoView();
          };
          el.onclick=open;
          el.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();open();}};
        }
      }
    }
    for(const child of node.childNodes)copy(child,target);
  }
  const body=doc.createDocumentFragment();
  for(const node of template.content.childNodes)copy(node,body);
  doc.body.append(body);
  for(const style of styles){
    try{
      const bytes=await readResource(backend,style.path,512*1024,signal);
      checkAbort(signal);
      style.node.textContent=new TextDecoder().decode(bytes);
    }catch{if(signal.aborted)return;}
  }
}
