export function escapeHtml(value: unknown): string { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!)); }
export function formatBytes(n: number): string { if (!n) return '0 B'; const i = Math.min(4, Math.floor(Math.log(n) / Math.log(1024))); return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${['B','KiB','MiB','GiB','TiB'][i]}`; }
export function normalizePath(path: string, base = '/'): string {
  const segments = (path.startsWith('/') ? path : `${base}/${path}`).split('/'); const out: string[] = [];
  for (const part of segments) { if (!part || part === '.') continue; if (part === '..') out.pop(); else out.push(part); }
  return '/' + out.join('/');
}
export function parentPath(path: string): string { return normalizePath(path + '/..'); }
export function extension(name: string): string { return name.split('.').pop()?.toLowerCase() ?? ''; }
export function fileKind(name: string): 'raster' | 'image' | 'markdown' | 'code' | 'other' {
  const ext = extension(name);
  if (ext === 'jsonl' || ext === 'ndjson') return 'code';
  if (['tif','tiff','btf','bigtiff'].includes(ext)) return 'raster';
  if (['png','jpg','jpeg','webp','bmp','gif','avif'].includes(ext)) return 'image';
  if (['md','markdown'].includes(ext)) return 'markdown';
  if (['py','html','htm','js','jsx','ts','tsx','json','yaml','yml','sh','bash','css','scss','txt','log','csv','toml','ini','cfg','xml','rs','c','cpp','h','sql','ipynb','env','gitignore'].includes(ext) || !name.includes('.')) return 'code';
  return 'other';
}
export function abortError(): DOMException { return new DOMException('请求已取消', 'AbortError'); }
export function checkAbort(signal?: AbortSignal): void { if (signal?.aborted) throw abortError(); }
export function errorText(e: unknown): string { return e instanceof Error ? e.message : String(e); }
