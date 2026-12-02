import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const output=path.join(root,'public/fixtures');await fs.mkdir(output,{recursive:true});

export function makeTiff(levels,{big=false}={}) {
  const buffer=Buffer.alloc(12*1024*1024);let cursor=big?16:8;let nextPointer=big?8:4;
  buffer.write('II',0);buffer.writeUInt16LE(big?43:42,2);
  if(big){buffer.writeUInt16LE(8,4);buffer.writeUInt16LE(0,6);}
  const offset=(p,v)=>big?buffer.writeBigUInt64LE(BigInt(v),p):buffer.writeUInt32LE(v,p);
  for(const level of levels){
    const {width,height,bands=6,reduced=false,shared=false,scalar=false}=level;
    const tile=128,nx=Math.ceil(width/tile),ny=Math.ceil(height/tile),count=nx*ny;
    const offsets=new Array(count).fill(0),sizes=new Array(count).fill(tile*tile*bands*2);
    const tags=[
      [254,4,[reduced?1:0]],[256,4,[width]],[257,4,[height]],[258,3,new Array(bands).fill(16)],
      [259,3,[1]],[262,3,[bands>=3?2:1]],[277,3,[bands]],[284,3,[1]],
      [322,4,[tile]],[323,4,[tile]],[324,big?16:4,offsets],[325,4,sizes],
      [339,3,new Array(bands).fill(1)], [33550,12,[30*(512/width),30*(512/width),0]],
      [33922,12,[0,0,0,400000,4200000,0]],[34735,3,[1,1,0,2,1024,0,1,1,3072,0,1,32650]],
      [42113,2,[...Buffer.from('0\0')]],
    ];
    if(bands>3)tags.push([338,3,new Array(bands-3).fill(0)]);
    tags.sort((a,b)=>a[0]-b[0]);
    cursor=Math.ceil(cursor/8)*8;offset(nextPointer,cursor);
    const ifd=cursor,entrySize=big?20:12,countSize=big?8:2,inlineSize=big?8:4;
    if(big)buffer.writeBigUInt64LE(BigInt(tags.length),cursor);else buffer.writeUInt16LE(tags.length,cursor);
    cursor+=countSize+tags.length*entrySize+inlineSize;nextPointer=ifd+countSize+tags.length*entrySize;
    let offsetsPos=0;
    tags.forEach(([tag,type,values],index)=>{
      const p=ifd+countSize+index*entrySize;buffer.writeUInt16LE(tag,p);buffer.writeUInt16LE(type,p+2);
      if(big)buffer.writeBigUInt64LE(BigInt(values.length),p+4);else buffer.writeUInt32LE(values.length,p+4);
      const itemSize=({2:1,3:2,4:4,12:8,16:8})[type],bytes=values.length*itemSize;
      let data=p+(big?12:8);
      if(bytes>inlineSize){cursor=Math.ceil(cursor/8)*8;offset(data,cursor);data=cursor;cursor+=bytes;}
      if(tag===324)offsetsPos=data;
      values.forEach((v,j)=>{const q=data+j*itemSize;if(type===2)buffer[q]=v;else if(type===3)buffer.writeUInt16LE(v,q);else if(type===4)buffer.writeUInt32LE(v,q);else if(type===12)buffer.writeDoubleLE(v,q);else buffer.writeBigUInt64LE(BigInt(v),q);});
    });
    cursor=Math.ceil(cursor/8)*8;const first=cursor;
    for(let index=0;index<count;index++){
      offset(offsetsPos+index*(big?8:4),shared?first:cursor);
      if(shared&&index>0)continue;
      const tx=index%nx,ty=Math.floor(index/nx);
      for(let y=0;y<tile;y++)for(let x=0;x<tile;x++){
        const u=(tx*tile+x)/width,v=(ty*tile+y)/height;
        const river=Math.abs(u-(.48+.08*Math.sin(v*9)))<.045;
        const field=(Math.floor(u*14)+Math.floor(v*10))%5;
        for(let b=0;b<bands;b++){
          const value=scalar?(1000+x*20+y*50):river?[2500,4800,6500,900,700,400][b%6]:[4000+field*2100+u*3000,7000+field*1800+v*2000,3500+field*1300,18000+field*2000,12000+field*1300,9500+field*1200][b%6];
          buffer.writeUInt16LE(Math.min(65535,Math.floor(value)),cursor);cursor+=2;
        }
      }
    }
  }
  return buffer.subarray(0,cursor);
}
const crcTable=Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
function chunk(name,data){const type=Buffer.from(name),body=Buffer.concat([type,data]);let crc=0xffffffff;for(const byte of body)crc=crcTable[(crc^byte)&255]^(crc>>>8);const result=Buffer.alloc(data.length+12);result.writeUInt32BE(data.length,0);body.copy(result,4);result.writeUInt32BE((crc^0xffffffff)>>>0,result.length-4);return result;}
export function png(width,height,pixel){const raw=Buffer.alloc((width*4+1)*height);for(let y=0;y<height;y++)for(let x=0;x<width;x++){const p=y*(width*4+1)+1+x*4;raw.set(pixel(x,y),p);}const header=Buffer.alloc(13);header.writeUInt32BE(width,0);header.writeUInt32BE(height,4);header[8]=8;header[9]=6;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',header),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);}
await fs.writeFile(path.join(output,'multiband.tif'),makeTiff([{width:512,height:384},{width:128,height:96,reduced:true}]));
await fs.writeFile(path.join(output,'multipage.tif'),makeTiff([{width:256,height:256,bands:3},{width:128,height:128,bands:1,scalar:true}]));
await fs.writeFile(path.join(output,'bigtiff.tif'),makeTiff([{width:256,height:256}],{big:true}));
await fs.writeFile(path.join(output,'huge-shared-tiles.tif'),makeTiff([{width:65536,height:65536,shared:true}],{big:true}));
await fs.writeFile(path.join(output,'preview.png'),png(640,420,(x,y)=>{const river=Math.abs(x/640-(.48+.08*Math.sin(y/420*9)))<.045;const n=(Math.floor(x/52)+Math.floor(y/48))%5;return river?[51,101,116,255]:[85+n*15,111+n*16,66+n*9,255];}));
await fs.writeFile(path.join(output,'analyze.py'),'"""示例代码：多波段遥感影像的按窗口读取。"""\nimport rasterio\nfrom rasterio.windows import Window\n\nwith rasterio.open("multiband.tif") as src:\n    bands = src.read([4, 3, 2], window=Window(0, 0, 512, 512))\n    print(src.crs, src.width, src.height)\n    print(bands.shape)\n');
await fs.writeFile(path.join(output,'index.html'),'<!doctype html>\n<html lang="zh-CN">\n  <head><title>遥感影像浏览</title></head>\n  <body>\n    <h1>Remote Lens</h1>\n    <p>示例影像来自服务器上的相邻目录。</p><img src="../imagery/preview.png" alt="示例影像"><p><a href="../imagery/preview.png">查看原图</a></p>\n  </body>\n</html>\n');
await fs.writeFile(path.join(output,'README.md'),'# Remote Lens 示例数据\n\n这些文件是**合成测试数据**，用于体验浏览和预览功能，不代表真实卫星观测。\n\n## 多波段影像\n\n- 6 个波段，16 位无符号整数\n- 128 × 128 瓦片，包含一个低分辨率金字塔层\n- 可以更换 RGB 波段组合，或查看单波段灰度\n\n![合成影像](imagery/preview.png)\n\n```python\nbands = src.read([4, 3, 2])\n```\n');
const icon=png(32,32,(x,y)=>{const border=x<3||y<3||x>28||y>28;const r=(x>=9&&x<=12&&y>=7&&y<=25)||(y>=7&&y<=10&&x>=12&&x<=21)||(x>=20&&x<=23&&y>=10&&y<=16)||(y>=15&&y<=18&&x>=12&&x<=21)||(x-y>=-5&&x-y<=-2&&y>=17&&y<=25);return border?[26,42,39,255]:r?[178,220,201,255]:[28,50,43,255];});
await fs.mkdir(path.join(root,'src-tauri/icons'),{recursive:true});const ico=Buffer.alloc(22);ico.writeUInt16LE(1,2);ico.writeUInt16LE(1,4);ico[6]=32;ico[7]=32;ico.writeUInt16LE(1,10);ico.writeUInt16LE(32,12);ico.writeUInt32LE(icon.length,14);ico.writeUInt32LE(22,18);await fs.writeFile(path.join(root,'src-tauri/icons/icon.ico'),Buffer.concat([ico,icon]));
console.log('Generated synthetic TIFF, BigTIFF, PNG, code and Markdown fixtures.');
