export const MAX_SOURCE_BYTES = 48 * 1024 * 1024;
export type Window4 = [number, number, number, number];
export function planWindow(width: number, height: number, bands: number, bytesPerSample: number, center: [number, number], zoom: number): {window: Window4; partial: boolean} {
  if (![width,height,bands,bytesPerSample,zoom,...center].every(Number.isFinite) || width <= 0 || height <= 0 || bands <= 0 || zoom <= 0) throw Error('无效的栅格尺寸');
  let w=Math.max(1,Math.floor(width/Math.max(1,zoom)));let h=Math.max(1,Math.floor(height/Math.max(1,zoom)));
  const ratio=Math.min(1,Math.sqrt(MAX_SOURCE_BYTES/(w*h*Math.max(8,bytesPerSample)*bands)));
  w=Math.max(1,Math.floor(w*ratio));h=Math.max(1,Math.floor(h*ratio));
  const x=Math.max(0,Math.min(width-w,Math.round(center[0]*width-w/2)));
  const y=Math.max(0,Math.min(height-h,Math.round(center[1]*height-h/2)));
  return {window:[x,y,x+w,y+h],partial:w<width||h<height};
}
export function valueRange(values: ArrayLike<number>, nodata: number | null, mode: string, manual: [number,number]): [number,number] {
  if(mode==='manual'){if(!manual.every(Number.isFinite)||manual[1]<=manual[0])throw Error('拉伸上限必须大于下限');return manual;}
  const samples:number[]=[];const step=Math.max(1,Math.ceil(values.length/65536));
  for(let i=0;i<values.length;i+=step){const v=values[i];if(Number.isFinite(v)&&v!==nodata)samples.push(v);}
  if(!samples.length)return [0,1];samples.sort((a,b)=>a-b);
  const low=mode==='percentile'?Math.floor((samples.length-1)*.02):0;
  const high=mode==='percentile'?Math.ceil((samples.length-1)*.98):samples.length-1;
  return [samples[low],samples[high]===samples[low]?samples[low]+1:samples[high]];
}
export function colorize(channels: ArrayLike<number>[], ranges: [number,number][], nodata: number|null, gamma:number): Uint8ClampedArray {
  if(!Number.isFinite(gamma)||gamma<=0)throw Error('Gamma 必须大于 0');
  const n=channels[0].length;const out=new Uint8ClampedArray(n*4);
  for(let i=0;i<n;i++){
    let valid=true;
    for(let c=0;c<3;c++){const k=channels.length===1?0:c;const v=channels[k][i];if(!Number.isFinite(v)||v===nodata)valid=false;const [lo,hi]=ranges[k];out[i*4+c]=255*Math.pow(Math.max(0,Math.min(1,(v-lo)/(hi-lo))),1/gamma);}
    out[i*4+3]=valid?255:0;
  }
  return out;
}
