// Read dimensions before asking the browser to allocate a decoded image.
export function imageDimensions(data: ArrayBuffer): [number,number] | null {
  const v=new DataView(data),b=new Uint8Array(data),n=b.length;
  if(n<16)return null;
  const ascii=(start:number,end:number)=>String.fromCharCode(...b.slice(start,end));
  if(n>=24&&ascii(1,4)==='PNG')return [v.getUint32(16),v.getUint32(20)];
  if(ascii(0,3)==='GIF')return [v.getUint16(6,true),v.getUint16(8,true)];
  if(n>=26&&ascii(0,2)==='BM')return [Math.abs(v.getInt32(18,true)),Math.abs(v.getInt32(22,true))];
  if(n>=30&&ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP'){
    const type=ascii(12,16);
    if(type==='VP8X')return [1+b[24]+b[25]*256+b[26]*65536,1+b[27]+b[28]*256+b[29]*65536];
    if(type==='VP8L'){const bits=v.getUint32(21,true);return [(bits&0x3fff)+1,((bits>>>14)&0x3fff)+1];}
    if(type==='VP8 '&&b[23]===0x9d&&b[24]===1&&b[25]===0x2a)return [v.getUint16(26,true)&0x3fff,v.getUint16(28,true)&0x3fff];
  }
  if(b[0]===0xff&&b[1]===0xd8){
    let p=2;
    while(p+4<n){if(b[p++]!==0xff)continue;while(p<n&&b[p]===0xff)p++;const marker=b[p++];if(marker===0xda||marker===0xd9)break;if(marker===1||(marker>=0xd0&&marker<=0xd7))continue;if(p+2>n)break;const size=v.getUint16(p);if(size<2||p+size>n)break;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&size>=7)return [v.getUint16(p+5),v.getUint16(p+3)];p+=size;}
  }
  return null;
}
export function validateImageDimensions(data: ArrayBuffer): [number,number] {
  const dimensions=imageDimensions(data);
  if(!dimensions||dimensions.some(n=>!Number.isFinite(n)||n<=0))throw Error('无法安全读取图片尺寸。请下载后打开，或转换为 PNG / JPG / WebP。');
  if(dimensions[0]*dimensions[1]>40_000_000)throw Error('图片超过 4000 万像素，已停止解码。超大影像请使用 TIFF 格式。');
  return dimensions;
}
