import { DirectoryList } from './directory';
import './style.css';
import 'highlight.js/styles/github-dark.css';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { createIcons, Folder, FileCode, FileImage, File, Server, Plus, ArrowLeft, ArrowRight, ArrowUp, RefreshCw, Search, Download, Copy, X, ZoomIn, ZoomOut, Maximize, Layers, Unplug, ChevronRight, SlidersHorizontal, Home, Eye, Settings2 } from 'lucide';
import hljs from 'highlight.js/lib/common';
import { marked, Renderer } from 'marked';
import DOMPurify from 'dompurify';
import { desktop, RemoteBackend, DemoBackend, loadProfiles, saveProfiles } from './api';
import { RasterView } from './raster-view';
import { validateImageDimensions } from './image-meta';
import { HTML_LIMIT, showHtml } from './html-preview';
import type { Backend, FileEntry, Profile, RasterFrame, RasterInfo } from './types';
import { escapeHtml as esc, formatBytes, fileKind, extension, normalizePath, parentPath, errorText } from './utils';

const icons = {Folder,FileCode,FileImage,File,Server,Plus,ArrowLeft,ArrowRight,ArrowUp,RefreshCw,Search,Download,Copy,X,ZoomIn,ZoomOut,Maximize,Layers,Unplug,ChevronRight,SlidersHorizontal,Home,Eye,Settings2};
const $ = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const icon = (name:string) => `<i data-lucide="${name}"></i>`;
const paintIcons = () => createIcons({icons,attrs:{'stroke-width':1.6}});
let profiles: Profile[] = [];
let backend: Backend | undefined;
let activeProfileId: string | undefined;
const sessions = new Map<string, {backend: Backend; name: string; home: string; path: string; history: string[]; index: number}>();
let currentPath = '/';
let homePath = '/';

let selected: FileEntry | undefined;
let history: string[] = [];
let historyIndex = -1;
let directoryRequest = 0;
let previewRequest = 0;

let raster: RasterView | undefined;
let previewAbort = new AbortController();
let blobUrls: string[] = [];
let imageScale = 1;
let textOffset = 0;
let rawText = '';
let textDecoder = new TextDecoder('utf-8');
let markdownMode = true;
let downloadToken: string | undefined;
let downloadUnlisten: (()=>void) | undefined;
let toastTimer: ReturnType<typeof setTimeout>;

$('#app').innerHTML = `
<header class="app-header"><div class="brand"><span class="brand-mark">R<span>·</span></span><div>Remote Lens<small>远程文件浏览器</small></div></div><div id="connection-state" class="connection-state"><span class="status-dot"></span>未连接</div><div class="header-actions"><button id="local-open">${icon('folder')}打开本地文件</button><button id="connect-new" class="primary">${icon('plus')}连接服务器</button></div></header>
<main class="workspace">
<aside class="sidebar"><div class="section-label">服务器 <button id="add-server" class="icon-button" title="添加服务器">${icon('plus')}</button></div><div id="profiles"></div><button id="demo" class="demo-button">${icon('layers')}体验示例文件<span>DEMO</span></button><div class="sidebar-divider"></div><div class="section-label">目录</div><nav id="tree"><p class="muted sidebar-hint">连接后浏览远程目录</p></nav><div class="sidebar-bottom"><span class="small-label">REMOTE LENS / 0.1</span><p>只读浏览 · 按需加载</p></div></aside>
<section class="files-pane"><div class="nav-bar"><button id="back" class="icon-button" title="后退" disabled>${icon('arrow-left')}</button><button id="forward" class="icon-button" title="前进" disabled>${icon('arrow-right')}</button><button id="up" class="icon-button" title="上一级" disabled>${icon('arrow-up')}</button><button id="refresh" class="icon-button" title="刷新" disabled>${icon('refresh-cw')}</button><span id="folder-count" class="muted"></span></div><form id="path-form"><span>/</span><input id="path" aria-label="目录路径" placeholder="输入远程路径" disabled><button class="icon-button" title="打开路径">${icon('chevron-right')}</button></form><div class="filter-bar"><div class="search-field">${icon('search')}<input id="filter" placeholder="筛选当前目录" aria-label="筛选当前目录"></div><button id="hidden-toggle" class="icon-button" title="显示隐藏文件" aria-pressed="false">${icon('eye')}</button></div><div class="file-heading"><button id="sort-name">名称 ↓</button><button id="sort-size">大小</button></div><div id="file-list" role="listbox" aria-label="文件列表"><div class="file-empty">尚未连接服务器</div></div><div id="list-pager"></div></section>
<section class="preview-pane"><div class="preview-heading"><div class="preview-title"><span id="file-icon">${icon('file')}</span><div><strong id="file-title">文件预览</strong><span id="file-subtitle">选择一个文件开始</span></div></div><div class="preview-actions"><button id="previous-file" class="icon-button" title="上一张图片" disabled>${icon('arrow-left')}</button><button id="next-file" class="icon-button" title="下一张图片" disabled>${icon('arrow-right')}</button><button id="copy-path" class="icon-button" title="复制文件路径" disabled>${icon('copy')}</button><button id="download" class="icon-button" title="下载文件" disabled>${icon('download')}</button></div></div><div id="preview-toolbar" class="preview-toolbar" hidden></div><div id="preview-body" class="preview-body"><div class="welcome"><span class="eyebrow">YOUR FILES, A CLOSER LOOK</span><h1>远程文件，<br>打开就能看。</h1><p>浏览服务器目录，查看图片与代码。<br>为多波段遥感影像，保留专注的查看空间。</p><button id="welcome-connect" class="primary">${icon('server')}添加服务器连接</button><button id="welcome-demo" class="text-button">先体验示例 ${icon('arrow-right')}</button><div class="format-tags"><span>PNG / JPG</span><span>GeoTIFF</span><span>PY / HTML / MD</span></div></div></div><div id="raster-panel" class="raster-panel" hidden></div><div id="preview-message" class="preview-message" role="status" hidden></div></section>
</main><footer><span id="status">就绪</span><div><span id="transfer"></span><button id="disconnect" hidden>${icon('unplug')}断开连接</button><span>SSH / SFTP</span></div></footer><div id="toast" class="toast" role="alert" hidden></div><input id="local-input" type="file" hidden multiple><dialog id="connection-dialog"></dialog>`;

function toast(message:string) { clearTimeout(toastTimer);$('#toast').textContent=message;$('#toast').hidden=false;toastTimer=setTimeout(()=>$('#toast').hidden=true,6500); }
function status(message:string) {$('#status').textContent=message;}
function message(message:string) {$('#preview-message').textContent=message;$('#preview-message').hidden=!message;}
function busy(value:boolean) {$('#preview-body').classList.toggle('loading',value);if(value)status('正在读取预览…');else status('就绪');}
function showError(error:unknown) {busy(false);message(errorText(error));}
function iconFor(file:FileEntry) {return file.isDir?'folder':['raster','image'].includes(fileKind(file.name))?'file-image':['code','markdown'].includes(fileKind(file.name))?'file-code':'file';}
function renderProfiles() {
  $('#profiles').innerHTML=profiles.length?profiles.map(p=>`<div class="profile-row"><button class="profile ${activeProfileId===p.id?'active-profile':''}" data-profile="${esc(p.id)}">${icon('server')}<span><strong>${esc(p.name||p.host)}</strong><small>${sessions.has(p.id)?'已连接 · ':''}${esc(p.username)}@${esc(p.host)}</small></span></button><button class="icon-button profile-edit" data-edit="${esc(p.id)}" title="编辑连接">${icon('settings-2')}</button></div>`).join(''):'<p class="muted sidebar-hint">还没有保存的连接</p>';
  $('#profiles').querySelectorAll<HTMLButtonElement>('[data-profile]').forEach(button=>button.onclick=()=>{
    const id=button.dataset.profile!;const session=sessions.get(id);
    if(session)void setBackend(session.backend,session.name,session.home,id).catch(e=>toast(errorText(e)));
    else connectionDialog(profiles.find(p=>p.id===id));
  });
  $('#profiles').querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(button=>button.onclick=()=>connectionDialog(profiles.find(p=>p.id===button.dataset.edit)));
  paintIcons();
}
let showHidden = false;
const iconsForRows = new Map<string,string>();
const iconCache = document.createElement('span');
iconCache.hidden = true;
document.body.append(iconCache);
for (const name of ['folder','file-image','file-code','file']) {
  iconCache.innerHTML = icon(name);
  paintIcons();
  iconsForRows.set(name,iconCache.innerHTML);
}
iconCache.remove();
const listing = new DirectoryList($('#file-list'),$('#folder-count'),$('#list-pager'),files=>files.map(entry=>{
  const path=esc(entry.path),active=selected?.path===entry.path;
  return '<button role="option" aria-selected="'+active+'" class="file-row '+(active?'selected':'')+'" data-path="'+path+'" title="'+esc(entry.name)+'"><span class="file-type '+(entry.isDir?'folder':fileKind(entry.name))+'">'+iconsForRows.get(iconFor(entry))+'</span><span class="file-name">'+esc(entry.name)+(entry.isLink?' ↗':'')+'</span><span class="file-size">'+(entry.isDir?'—':formatBytes(entry.size))+'</span></button>';
}).join(''), renderTree, toast, () => void navigate(currentPath, history[historyIndex] !== currentPath));

function renderTree() {
  const tree=$('#tree');
  tree.innerHTML='<button data-nav="'+esc(homePath)+'">'+icon('home')+'主目录</button><button data-nav="'+esc(parentPath(currentPath))+'">'+icon('arrow-up')+'上一级</button><div class="tree-path">'+esc(currentPath)+'</div>';
  let shown=0;
  for(const entry of listing.folders){
    if(!showHidden && entry.name.startsWith('.'))continue;
    const button=document.createElement('button');
    button.dataset.nav=entry.path;button.title=entry.path;
    button.innerHTML=iconsForRows.get('folder')+'<span>'+esc(entry.name)+'</span>';
    tree.append(button);
    if(++shown===80)break;
  }
  paintIcons();
}
$('#tree').onclick=e=>{
  const path=(e.target as HTMLElement).closest<HTMLElement>('[data-nav]')?.dataset.nav;
  if(path)void navigate(path);
};
function markSelected(file:FileEntry){
  selected=file;
  $('#file-list').querySelectorAll<HTMLElement>('[data-path]').forEach(row=>{
    const active=row.dataset.path===file.path;
    row.classList.toggle('selected',active);row.setAttribute('aria-selected',String(active));
  });
}
function rowEntry(event:Event){
  const path=(event.target as HTMLElement).closest<HTMLElement>('[data-path]')?.dataset.path;
  return path ? listing.lookup(path) : undefined;
}
$('#file-list').onclick=e=>{const file=rowEntry(e);if(file){if(file.isDir)markSelected(file);else void preview(file);}};
$('#file-list').ondblclick=e=>{const file=rowEntry(e);if(file?.isDir)void navigate(file.path);};
$('#file-list').onkeydown=e=>{const file=rowEntry(e);if(e.key==='Enter' && file?.isDir){e.preventDefault();void navigate(file.path);}};
async function navigate(path:string,push=true){
  if(!backend)return;
  const request=++directoryRequest;
  currentPath=normalizePath(path,currentPath);
  $<HTMLInputElement>('#path').value=currentPath;
  $<HTMLInputElement>('#filter').value='';
  status('正在读取目录…');
  try{
    const loading=listing.open(backend,currentPath);
    renderTree();
    await loading;
    if(request!==directoryRequest)return;
    if(push){history=history.slice(0,historyIndex+1);history.push(currentPath);historyIndex=history.length-1;}
    for(const id of ['up','refresh','path'])$<HTMLButtonElement>('#'+id).disabled=false;
    $<HTMLButtonElement>('#back').disabled=historyIndex<=0;
    $<HTMLButtonElement>('#forward').disabled=historyIndex>=history.length-1;
    status('目录已加载');
  }catch(e){if(request===directoryRequest){status('目录读取失败');toast(errorText(e));}}
}
async function cleanupPreview() {
  previewAbort.abort();previewAbort=new AbortController();raster?.destroy();raster=undefined;
  blobUrls.forEach(URL.revokeObjectURL);blobUrls=[];
  if(backend)await backend.cancel().catch(()=>{});
}
async function preview(file:FileEntry, source=false, encoding='utf-8') {
  const request=++previewRequest;await cleanupPreview();if(request!==previewRequest||!backend)return;
  markSelected(file);$('#file-title').textContent=file.name;$('#file-subtitle').textContent=`${formatBytes(file.size)} · ${file.path}`;$('#file-icon').innerHTML=icon(iconFor(file));
  for(const id of ['copy-path','download','previous-file','next-file'])$<HTMLButtonElement>('#'+id).disabled=false;
  $('#raster-panel').hidden=true;$('#preview-toolbar').hidden=true;$('#preview-body').innerHTML='';message('');busy(true);paintIcons();
  const kind=fileKind(file.name);
  try {
    if(kind==='raster'){
      $('#preview-body').innerHTML='<div class="canvas-stage"><canvas id="raster-canvas" aria-label="遥感影像预览"></canvas><div id="raster-location" class="image-caption"></div></div>';
      raster=new RasterView(backend,file,rasterControls,drawRaster,showError,busy);
    } else if(kind==='image')await previewImage(file,request);
    else if(isHtml(file) && !source && file.size<=HTML_LIMIT){
      const signal=previewAbort.signal;
      $('#preview-toolbar').hidden=false;
      $('#preview-toolbar').innerHTML='<div class="segmented"><button class="active">网页预览</button><button id="source-mode">源码</button></div><select id="encoding" aria-label="文本编码"><option value="utf-8">UTF-8</option><option value="gb18030">GB18030</option><option value="utf-16le">UTF-16 LE</option></select>';
      const select=$<HTMLSelectElement>('#encoding');
      select.value=encoding;
      select.onchange=()=>void preview(file,false,select.value);
      $('#source-mode').onclick=()=>void preview(file,true,encoding);
      const bytes=await backend.read(file.path,0,file.size,signal);
      if(request!==previewRequest)return;
      await showHtml($('#preview-body'),backend,file.path,new TextDecoder(encoding).decode(bytes),signal);
      if(request===previewRequest)busy(false);
    }
    else if(kind==='code'||kind==='markdown'){textOffset=0;textDecoder=new TextDecoder(encoding);markdownMode=kind==='markdown';await previewText(request);}
    else {busy(false);$('#preview-body').innerHTML=`<div class="empty-preview">${icon('file')}<h2>此文件暂不支持预览</h2><p>可以下载到本地后打开。</p><button id="unsupported-download">下载文件</button></div>`;$('#unsupported-download').onclick=downloadSelected;paintIcons();}
  }catch(e){if(request===previewRequest&&!previewAbort.signal.aborted)showError(e);}
}
function drawRaster(frame:RasterFrame) {
  const canvas=$<HTMLCanvasElement>('#raster-canvas');canvas.width=frame.width;canvas.height=frame.height;
  canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba),frame.width,frame.height),0,0);
  const w=frame.sourceWindow.map(Math.round);$('#raster-location').textContent=`X ${w[0]}–${w[2]} · Y ${w[1]}–${w[3]}  |  ${frame.level?'金字塔 L'+frame.level:'原始层'}`;
  $('#raster-zoom').textContent=`${raster!.options.zoom.toFixed(1)}×`;
  message(frame.partial?'当前显示局部区域。拖动影像或使用方向按钮移动；有金字塔时优先使用低分辨率层。':'');
  $('#stretch-values').textContent=frame.ranges.map((r,i)=>`${raster!.options.mode==='gray'?'灰度':['R','G','B'][i]} ${r[0].toFixed(1)} → ${r[1].toFixed(1)}`).join('   ');
}
function rasterControls(info:RasterInfo) {
  const bandOptions=(selected:number)=>Array.from({length:info.bands},(_,i)=>`<option value="${i+1}" ${i+1===selected?'selected':''}>Band ${i+1}</option>`).join('');
  $('#preview-toolbar').hidden=false;
  $('#preview-toolbar').innerHTML=`<span class="badge">${info.bigTiff?'BigTIFF':'GeoTIFF'}</span><span>${info.width.toLocaleString()} × ${info.height.toLocaleString()}</span><span>${info.bands} 波段 · ${info.bits[0]} bit</span><div class="toolbar-spacer"></div><button id="raster-out" class="icon-button" title="缩小">${icon('zoom-out')}</button><span id="raster-zoom">1.0×</span><button id="raster-in" class="icon-button" title="放大">${icon('zoom-in')}</button><button id="raster-fit" class="icon-button" title="复位">${icon('maximize')}</button>`;
  $('#raster-panel').hidden=false;
  $('#raster-panel').innerHTML=`<div class="raster-panel-top"><span>${icon('sliders-horizontal')}影像显示</span><span class="muted">${esc(info.crs)} · ${info.tiled?'瓦片存储':'条带存储'} · ${info.levels-1} 个金字塔层</span></div><div class="raster-controls"><label>模式<select id="raster-mode"><option value="rgb" ${info.bands<3?'disabled':''}>RGB 合成</option><option value="gray" ${info.bands<3?'selected':''}>单波段灰度</option></select></label><label><span class="channel r">R / 灰度</span><select id="band-r">${bandOptions(1)}</select></label><label><span class="channel g">G</span><select id="band-g">${bandOptions(Math.min(2,info.bands))}</select></label><label><span class="channel b">B</span><select id="band-b">${bandOptions(Math.min(3,info.bands))}</select></label><label>拉伸<select id="stretch"><option value="percentile">2%–98%</option><option value="minmax">最小 / 最大</option><option value="manual">自定义范围</option></select></label><label>Gamma<input id="gamma" type="number" min="0.1" max="5" step="0.1" value="1"></label><label>页<select id="raster-page">${Array.from({length:info.pages},(_,i)=>`<option value="${i}">${i+1}</option>`).join('')}</select></label></div><div class="raster-panel-bottom"><div id="manual-range" hidden><input id="range-min" aria-label="拉伸下限" type="number" value="0"><span>—</span><input id="range-max" aria-label="拉伸上限" type="number" value="65535"><button id="apply-range">应用</button></div><span id="stretch-values" class="muted"></span><div class="pan-buttons"><button data-move="-0.6,0" title="向左">←</button><button data-move="0,-0.6" title="向上">↑</button><button data-move="0,0.6" title="向下">↓</button><button data-move="0.6,0" title="向右">→</button></div></div>`;
  const update=()=>{if(!raster)return;const o=raster.options;o.mode=$<HTMLSelectElement>('#raster-mode').value as typeof o.mode;o.bands=['r','g','b'].map(c=>Number($<HTMLSelectElement>('#band-'+c).value));o.stretch=$<HTMLSelectElement>('#stretch').value as typeof o.stretch;o.gamma=Number($<HTMLInputElement>('#gamma').value);o.min=Number($<HTMLInputElement>('#range-min').value);o.max=Number($<HTMLInputElement>('#range-max').value);$('#manual-range').hidden=o.stretch!=='manual';$<HTMLSelectElement>('#band-g').disabled=$<HTMLSelectElement>('#band-b').disabled=o.mode==='gray';raster.render();};
  for(const id of ['raster-mode','band-r','band-g','band-b','stretch','gamma'])$('#'+id).onchange=update;
  $('#apply-range').onclick=update;
  if(raster){
    $<HTMLSelectElement>('#raster-page').value=String(raster.options.page);
    $<HTMLSelectElement>('#raster-mode').value=raster.options.mode;
    ['r','g','b'].forEach((c,i)=>$<HTMLSelectElement>('#band-'+c).value=String(raster!.options.bands[i]));
    $<HTMLSelectElement>('#stretch').value=raster.options.stretch;
    $<HTMLInputElement>('#gamma').value=String(raster.options.gamma);
    $<HTMLInputElement>('#range-min').value=String(raster.options.min);
    $<HTMLInputElement>('#range-max').value=String(raster.options.max);
    $('#manual-range').hidden=raster.options.stretch!=='manual';
    $<HTMLSelectElement>('#band-g').disabled=$<HTMLSelectElement>('#band-b').disabled=raster.options.mode==='gray';
  }
  $('#raster-page').onchange=()=>{if(!raster)return;const page=Number($<HTMLSelectElement>('#raster-page').value);raster.options.page=page;raster.options.center=[.5,.5];raster.options.zoom=1;raster.options.bands=[1,1,1];raster.options.mode='gray';raster.render();};
  $('#raster-in').onclick=()=>{if(raster){raster.options.zoom=Math.min(4096,raster.options.zoom*2);raster.render();}};
  $('#raster-out').onclick=()=>{if(raster){raster.options.zoom=Math.max(1,raster.options.zoom/2);raster.render();}};
  $('#raster-fit').onclick=()=>{if(raster){raster.options.zoom=1;raster.options.center=[.5,.5];raster.render();}};
  document.querySelectorAll<HTMLButtonElement>('[data-move]').forEach(b=>b.onclick=()=>{const [x,y]=b.dataset.move!.split(',').map(Number);raster?.move(x,y);});
  const canvas=$<HTMLCanvasElement>('#raster-canvas');let start:[number,number]|undefined;
  canvas.onpointerdown=e=>{start=[e.clientX,e.clientY];canvas.setPointerCapture(e.pointerId);};
  canvas.onpointerup=e=>{if(start){const box=canvas.getBoundingClientRect();raster?.move((start[0]-e.clientX)/box.width,(start[1]-e.clientY)/box.height);start=undefined;}};
  canvas.onpointercancel=()=>{start=undefined;};paintIcons();
}
async function previewImage(file:FileEntry,request:number) {
  if(file.size>40*1024*1024)throw Error('普通图片超过 40 MiB，建议下载查看。TIFF 使用专用分段预览。');
  const data=await backend!.read(file.path,0,file.size,previewAbort.signal);if(request!==previewRequest)return;
  validateImageDimensions(data);
  const blob=new Blob([data]);const bitmap=await createImageBitmap(blob);if(request!==previewRequest){bitmap.close();return;}if(bitmap.width*bitmap.height>40_000_000){bitmap.close();throw Error('图片超过 4000 万像素，已停止显示。');}
  const width=bitmap.width,height=bitmap.height;bitmap.close();
  const url=URL.createObjectURL(blob);blobUrls.push(url);imageScale=1;
  $('#preview-toolbar').hidden=false;$('#preview-toolbar').innerHTML=`<span>${width} × ${height}</span><span class="badge">${esc(extension(file.name).toUpperCase())}</span><div class="toolbar-spacer"></div><button id="image-out" class="icon-button" title="缩小">${icon('zoom-out')}</button><span id="image-zoom">适应窗口</span><button id="image-in" class="icon-button" title="放大">${icon('zoom-in')}</button><button id="image-fit">适应</button><button id="image-actual">1:1</button>`;
  $('#preview-body').innerHTML=`<div class="image-stage"><img id="normal-image" src="${url}" alt="${esc(file.name)}" draggable="false"></div>`;
  const img=$<HTMLImageElement>('#normal-image'),stage=$('.image-stage');
  const fit=()=>Math.min(1,(stage.clientWidth-48)/width,(stage.clientHeight-48)/height);
  const resize=()=>{img.style.width=width*imageScale+'px';img.style.maxWidth='none';img.style.maxHeight='none';$('#image-zoom').textContent=Math.round(imageScale*100)+'%';};
  $('#image-in').onclick=()=>{imageScale=Math.min(8,imageScale*1.5);resize();};$('#image-out').onclick=()=>{imageScale=Math.max(.02,imageScale/1.5);resize();};$('#image-fit').onclick=()=>{imageScale=fit();resize();};$('#image-actual').onclick=()=>{imageScale=1;resize();};
  imageScale=fit();resize();let drag:[number,number,number,number]|undefined;stage.onpointerdown=e=>{drag=[e.clientX,e.clientY,stage.scrollLeft,stage.scrollTop];stage.setPointerCapture(e.pointerId);};stage.onpointermove=e=>{if(drag){stage.scrollLeft=drag[2]+drag[0]-e.clientX;stage.scrollTop=drag[3]+drag[1]-e.clientY;}};stage.onpointerup=()=>{drag=undefined;};paintIcons();busy(false);
}
function isHtml(file:FileEntry){return ['html','htm'].includes(extension(file.name));}
async function previewText(request:number) {
  if(!selected||!backend)return;const start=textOffset;const chunk=await backend.read(selected.path,start,Math.min(256*1024,selected.size-start),previewAbort.signal);if(request!==previewRequest)return;
  textOffset+=chunk.byteLength;rawText=textDecoder.decode(chunk,{stream:textOffset<selected.size});
  if(rawText.includes('\0'))throw Error('检测到二进制内容，请下载后使用专用软件打开。');
  $('#preview-toolbar').hidden=false;$('#preview-toolbar').innerHTML=`<div class="segmented"><button id="source-mode" class="${!markdownMode?'active':''}">源码</button>${fileKind(selected.name)==='markdown'?`<button id="markdown-mode" class="${markdownMode?'active':''}">预览</button>`:''}</div><input id="text-search" placeholder="查找文本" aria-label="查找文本"><select id="encoding" aria-label="文本编码"><option value="utf-8">UTF-8</option><option value="gb18030">GB18030</option><option value="utf-16le">UTF-16 LE</option></select><div class="toolbar-spacer"></div><button id="copy-text">复制</button><button id="next-text" ${textOffset>=selected.size?'disabled':''}>下一段</button>`;
  $<HTMLSelectElement>('#encoding').value=textDecoder.encoding;
  $('#source-mode').onclick=()=>{markdownMode=false;void renderText(request);};if($('#markdown-mode'))$('#markdown-mode').onclick=()=>{markdownMode=true;void renderText(request);};
  $('#next-text').onclick=()=>void previewText(request).catch(showError);$('#copy-text').onclick=()=>void navigator.clipboard.writeText(rawText).then(()=>toast('已复制当前文本段'));
  $('#encoding').onchange=()=>{textOffset=0;textDecoder=new TextDecoder($<HTMLSelectElement>('#encoding').value);void previewText(request).catch(showError);};
  $('#text-search').oninput=()=>{const query=$<HTMLInputElement>('#text-search').value;markdownMode=false;drawCode(query);};
  message(selected.size>256*1024?`分段查看：${formatBytes(start)}–${formatBytes(textOffset)} / ${formatBytes(selected.size)}。大文件每次读取 256 KiB。`:'');
  await renderText(request);busy(false);
  if(request===previewRequest && selected && isHtml(selected)){
    const file=selected;
    if(file.size>HTML_LIMIT){message('HTML 超过 4 MiB，当前按 256 KiB 分段显示源码。');return;}
    const button=document.createElement('button');
    button.textContent='网页预览';
    button.onclick=()=>void preview(file,false,textDecoder.encoding);
    $('#source-mode').before(button);
  }
}
function drawCode(query='') {
  const lang:Record<string,string>={py:'python',html:'xml',htm:'xml',md:'markdown',yml:'yaml',sh:'bash',ts:'typescript',js:'javascript',rs:'rust',jsonl:'json',ndjson:'json'};
  const ext=extension(selected!.name),language=lang[ext]??ext;
  let html=esc(rawText);
  if(query){const escaped=esc(query);html=html.split(escaped).join(`<mark>${escaped}</mark>`);}
  else if(rawText.length<100000&&hljs.getLanguage(language))html=hljs.highlight(rawText,{language,ignoreIllegals:true}).value;
  $('#preview-body').innerHTML=`<div class="code-view"><div class="line-numbers" aria-hidden="true">${rawText.split('\n').map((_,i)=>i+1).join('\n')}</div><pre><code>${html}</code></pre></div>`;
  $('#source-mode')?.classList.add('active');$('#markdown-mode')?.classList.remove('active');
}
async function renderText(request:number) {
  if(!markdownMode){drawCode();return;}
  const renderer=new Renderer();renderer.image=({href,text})=>`<img data-remote-src="${esc(href)}" alt="${esc(text)}">`;renderer.link=({href,text})=>`<span class="markdown-link" title="${esc(href)}">${text}</span>`;
  const html=await marked.parse(rawText,{renderer});if(request!==previewRequest)return;
  $('#preview-body').innerHTML=`<article class="markdown-view">${DOMPurify.sanitize(html,{FORBID_TAGS:['iframe','style','form','input','button','video','audio','source','svg'],FORBID_ATTR:['src','srcset','href','style']})}</article>`;
  $('#source-mode').classList.remove('active');$('#markdown-mode')?.classList.add('active');
  const signal=previewAbort.signal;const parent=parentPath(selected!.path);
  for(const img of [...document.querySelectorAll<HTMLImageElement>('.markdown-view img')].slice(0,12)){
    const src=img.dataset.remoteSrc;if(!src||/^[a-z]+:|^\/\//i.test(src))continue;
    try{const path=normalizePath(decodeURIComponent(src.split('#')[0]),parent);if(fileKind(path)!=='image')continue;const file=await backend!.stat(path);if(file.size>4*1024*1024)continue;const bytes=await backend!.read(path,0,file.size,signal);if(request!==previewRequest)return;validateImageDimensions(bytes);const url=URL.createObjectURL(new Blob([bytes]));blobUrls.push(url);img.src=url;}catch{/* Missing attachments remain as alt text. */}
  }
}
async function downloadSelected() {
  if(!selected||!backend)return;if(downloadToken){toast('已有下载正在进行');return;}
  if(backend instanceof RemoteBackend){
    const path=await save({defaultPath:selected.name,title:'保存远程文件'});if(!path)return;
    const token=crypto.randomUUID();downloadToken=token;status('正在下载…');
    downloadUnlisten=await listen<{token:string;transferred:number;total:number}>('download-progress',e=>{if(e.payload.token===token){status(`下载 ${formatBytes(e.payload.transferred)} / ${formatBytes(e.payload.total)}`);}});
    $('#transfer').innerHTML='<button id="cancel-download">取消下载</button>';$('#cancel-download').onclick=()=>void invoke('cancel_download',{token});
    try{await invoke('download_file',{id:backend.id,path:selected.path,destination:path,token});toast('下载完成');}catch(e){toast(errorText(e));}finally{downloadToken=undefined;downloadUnlisten?.();$('#transfer').textContent='';status('就绪');}
  }else{
    if(selected.size>100*1024*1024){toast('本地示例模式不重复下载超过 100 MiB 的文件');return;}
    const data=await backend.read(selected.path,0,selected.size);const url=URL.createObjectURL(new Blob([data]));const a=document.createElement('a');a.href=url;a.download=selected.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
}
async function setBackend(next:Backend,name:string,home:string,profileId?:string) {
  ++previewRequest;++directoryRequest;listing.close();
  if(activeProfileId&&backend){const previous=sessions.get(activeProfileId);if(previous){previous.path=currentPath;previous.history=[...history];previous.index=historyIndex;}}
  await cleanupPreview();
  if(backend&&backend!==next&&!activeProfileId)await backend.disconnect().catch(()=>{});
  let restored=profileId?sessions.get(profileId):undefined;
  if(restored&&restored.backend!==next){await restored.backend.disconnect().catch(()=>{});sessions.delete(profileId!);restored=undefined;}
  backend=next;activeProfileId=profileId;selected=undefined;currentPath=home;homePath=home;
  history=restored?[...restored.history]:[];historyIndex=restored?.index??-1;
  if(profileId&&!restored)sessions.set(profileId,{backend:next,name,home,path:home,history:[],index:-1});
  $('#preview-body').innerHTML='<div class="empty-preview"><h2>选择文件预览</h2></div>';
  $('#preview-toolbar').hidden=true;$('#raster-panel').hidden=true;message('');busy(false);
  $('#file-title').textContent='文件预览';$('#file-subtitle').textContent=name;
  for(const id of ['copy-path','download','previous-file','next-file'])$<HTMLButtonElement>('#'+id).disabled=true;
  $('#connection-state').innerHTML=`<span class="status-dot online"></span>${esc(name)}`;$('#disconnect').hidden=false;renderProfiles();
  await navigate(restored?.path??home,!restored||history.length===0);
}
async function demo() {await setBackend(new DemoBackend(),'示例模式 · 合成测试数据','/demo');await navigate('/demo/imagery');const file=listing.all.find(e=>e.name==='multiband.tif');if(file)await preview(file);}
function connectionDialog(existing?:Profile) {
  const p=existing??{id:crypto.randomUUID(),name:'',host:'',port:22,username:'',auth:'password',keyPath:'',startPath:''};
  const dialog=$<HTMLDialogElement>('#connection-dialog');
  dialog.innerHTML=`<form id="connection-form"><div class="dialog-heading"><div><span class="eyebrow">SSH / SFTP</span><h2>${existing?'服务器连接':'添加服务器'}</h2></div><button type="button" id="close-dialog" class="icon-button" aria-label="关闭">${icon('x')}</button></div><label>连接名称<input id="conn-name" value="${esc(p.name)}" placeholder="例如：遥感数据服务器"></label><div class="form-grid"><label>服务器地址<input id="conn-host" value="${esc(p.host)}" placeholder="IP 或域名" required></label><label>端口<input id="conn-port" type="number" min="1" max="65535" value="${p.port}" required></label></div><label>用户名<input id="conn-user" value="${esc(p.username)}" autocomplete="username" required></label><label>认证方式<select id="conn-auth"><option value="password">密码</option><option value="key">SSH 私钥</option><option value="agent">SSH Agent</option></select></label><div id="password-field"><label>密码<input id="conn-password" type="password" autocomplete="current-password"></label></div><div id="key-field" hidden><label>私钥文件<div class="input-with-button"><input id="conn-key" value="${esc(p.keyPath)}" placeholder="选择本地私钥"><button id="pick-key" type="button">选择</button></div></label><label>私钥口令（如有）<input id="conn-passphrase" type="password" autocomplete="off"></label></div><label>起始目录<input id="conn-path" value="${esc(p.startPath)}" placeholder="留空使用用户主目录"></label><p class="muted">仅保存连接信息。密码和私钥口令只用于本次登录。</p><div id="host-check" hidden></div><p id="connection-error" class="error-text" role="alert"></p><div class="dialog-actions">${existing?'<button id="delete-profile" type="button" class="danger-text">移除配置</button>':''}<button id="save-profile" type="button">保存配置</button><button id="submit-connection" class="primary">验证并连接</button></div></form>`;
  $<HTMLSelectElement>('#conn-auth').value=p.auth;
  const authUI=()=>{$('#password-field').hidden=$<HTMLSelectElement>('#conn-auth').value!=='password';$('#key-field').hidden=$<HTMLSelectElement>('#conn-auth').value!=='key';};authUI();$('#conn-auth').onchange=authUI;
  const values=():Profile=>({id:p.id,name:$<HTMLInputElement>('#conn-name').value.trim(),host:$<HTMLInputElement>('#conn-host').value.trim(),port:Number($<HTMLInputElement>('#conn-port').value),username:$<HTMLInputElement>('#conn-user').value.trim(),auth:$<HTMLSelectElement>('#conn-auth').value as Profile['auth'],keyPath:$<HTMLInputElement>('#conn-key').value,startPath:$<HTMLInputElement>('#conn-path').value.trim()});
  const persist=async(profile:Profile)=>{profiles=profiles.filter(item=>item.id!==profile.id);profiles.push(profile);await saveProfiles(profiles);renderProfiles();};
  $('#save-profile').onclick=()=>{if(!$<HTMLFormElement>('#connection-form').reportValidity())return;void persist(values()).then(()=>{toast('连接配置已保存');dialog.close();}).catch(e=>$('#connection-error').textContent=errorText(e));};
  $('#close-dialog').onclick=()=>dialog.close();
  if($('#delete-profile'))$('#delete-profile').onclick=()=>{profiles=profiles.filter(item=>item.id!==p.id);void saveProfiles(profiles).then(()=>{renderProfiles();dialog.close();});};
  $('#pick-key').onclick=async()=>{if(!desktop){toast('请在桌面应用中选择 SSH 私钥');return;}const path=await open({multiple:false,directory:false,title:'选择 SSH 私钥'});if(typeof path==='string')$<HTMLInputElement>('#conn-key').value=path;};
  let verified:{fingerprint:string;host:string;port:number}|undefined;
  $<HTMLFormElement>('#connection-form').onsubmit=async event=>{
    event.preventDefault();if(!desktop){$('#connection-error').textContent='SSH 连接需要桌面版。浏览器中可以体验示例或打开本地文件。';return;}
    const profile=values(),submit=$<HTMLButtonElement>('#submit-connection');submit.disabled=true;$('#connection-error').textContent='';
    try{
      if(!verified||verified.host!==profile.host||verified.port!==profile.port){
        submit.textContent='正在验证主机…';const result=await invoke<{fingerprint:string;knownFingerprint:string|null}>('probe_host',{profile});
        if(result.knownFingerprint&&result.knownFingerprint!==result.fingerprint)throw Error('主机密钥与已保存记录不一致，已阻止连接。请核实服务器身份。');
        verified={fingerprint:result.fingerprint,host:profile.host,port:profile.port};
        if(!result.knownFingerprint){$('#host-check').hidden=false;$('#host-check').innerHTML=`<strong>首次连接，请核对服务器指纹</strong><code>${esc(result.fingerprint)}</code><label class="checkbox-label"><input id="trust-host" type="checkbox">我已核对并信任此服务器</label>`;submit.textContent='连接';return;}
      }
      if($('#trust-host')&&!$<HTMLInputElement>('#trust-host').checked)throw Error('请先核对并勾选信任服务器指纹');
      submit.textContent='正在连接…';const connection=await invoke<{id:string;home:string}>('connect',{login:{profile,password:$<HTMLInputElement>('#conn-password').value,passphrase:$<HTMLInputElement>('#conn-passphrase').value,fingerprint:verified.fingerprint}});
      $<HTMLInputElement>('#conn-password').value='';$<HTMLInputElement>('#conn-passphrase').value='';await persist(profile);dialog.close();await setBackend(new RemoteBackend(connection.id),profile.name||`${profile.username}@${profile.host}`,connection.home,profile.id);if(profile.startPath)await navigate(profile.startPath);
    }catch(e){$('#connection-error').textContent=errorText(e);}finally{submit.disabled=false;submit.textContent='连接';}
  };
  dialog.showModal();paintIcons();
}
$('#connect-new').onclick=$('#add-server').onclick=()=>connectionDialog();$('#welcome-connect').onclick=()=>connectionDialog();$('#demo').onclick=$('#welcome-demo').onclick=()=>void demo().catch(e=>toast(errorText(e)));
$('#path-form').onsubmit=e=>{e.preventDefault();void navigate($<HTMLInputElement>('#path').value);};$('#refresh').onclick=()=>void navigate(currentPath,false);$('#up').onclick=()=>void navigate(parentPath(currentPath));
$('#back').onclick=()=>{if(historyIndex>0)void navigate(history[--historyIndex],false);};$('#forward').onclick=()=>{if(historyIndex<history.length-1)void navigate(history[++historyIndex],false);};
const filterBox=$<HTMLInputElement>('#filter');
filterBox.oninput=()=>listing.filter(filterBox.value,showHidden);
filterBox.onkeydown=e=>{if(e.key==='Enter')void listing.scan();};
$('#hidden-toggle').onclick=()=>{showHidden=!showHidden;$('#hidden-toggle').setAttribute('aria-pressed',String(showHidden));listing.filter(filterBox.value,showHidden);};
$('#sort-name').onclick=()=>listing.order('name');
$('#sort-size').onclick=()=>listing.order('size');
$('#copy-path').onclick=()=>{if(selected)void navigator.clipboard.writeText(selected.path).then(()=>toast('已复制文件路径'));};$('#download').onclick=()=>void downloadSelected().catch(e=>toast(errorText(e)));
function adjacent(step:number){const files=listing.visible.filter(e=>!e.isDir&&['raster','image'].includes(fileKind(e.name)));const index=files.findIndex(e=>e.path===selected?.path);if(files[index+step])void preview(files[index+step]);}
$('#previous-file').onclick=()=>adjacent(-1);$('#next-file').onclick=()=>adjacent(1);
$('#local-open').onclick=()=>$<HTMLInputElement>('#local-input').click();
$('#local-input').onchange=async()=>{const files=[...($<HTMLInputElement>('#local-input').files??[])];if(!files.length)return;const local=new DemoBackend();files.forEach(f=>local.add(f));await setBackend(local,'本地文件 · 无远程连接','/local');if(listing.all[0])await preview(listing.all[0]);};
$('#disconnect').onclick=async()=>{++previewRequest;++directoryRequest;listing.close();await cleanupPreview();await backend?.disconnect().catch(()=>{});if(activeProfileId)sessions.delete(activeProfileId);activeProfileId=undefined;backend=undefined;renderProfiles();selected=undefined;$('#disconnect').hidden=true;$('#connection-state').innerHTML='<span class="status-dot"></span>未连接';$('#preview-body').innerHTML='<div class="empty-preview"><h2>连接已断开</h2><p>从左侧选择服务器重新连接。</p></div>';$('#preview-toolbar').hidden=true;$('#raster-panel').hidden=true;message('');status('连接已断开');};
window.addEventListener('keydown',e=>{if((e.ctrlKey||e.metaKey)&&e.key==='l'){e.preventDefault();$('#path').focus();}if(e.key==='Escape'&&raster){void cleanupPreview();busy(false);message('预览已停止，重新选择文件可再次打开。');}});
profiles=await loadProfiles().catch(()=>[]);renderProfiles();paintIcons();
if(new URLSearchParams(location.search).get('demo')==='1')void demo().catch(e=>toast(errorText(e)));
