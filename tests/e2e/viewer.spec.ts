import { test, expect } from '@playwright/test';
import path from 'node:path';
const ready=async(page:import('@playwright/test').Page)=>{await expect(page.locator('#preview-body')).not.toHaveClass(/loading/);};
const pixels=async(page:import('@playwright/test').Page)=>page.locator('#raster-canvas').evaluate((c:HTMLCanvasElement)=>c.toDataURL());
test('multiband RGB, gray, zoom and stretch',async({page})=>{
  const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto('/?demo=1');await expect(page.locator('#band-r')).toBeVisible();await ready(page);
  const before=await pixels(page);await page.locator('#band-r').selectOption('4');await ready(page);expect(await pixels(page)).not.toBe(before);
  await page.locator('#raster-mode').selectOption('gray');await ready(page);await expect(page.locator('#band-g')).toBeDisabled();
  await page.locator('#raster-in').click();await ready(page);await expect(page.locator('#raster-zoom')).toHaveText('2.0×');await expect(page.locator('#preview-message')).toContainText('局部');
  await page.locator('#stretch').selectOption('manual');await page.locator('#range-min').fill('500');await page.locator('#range-max').fill('20000');await page.locator('#apply-range').click();await ready(page);await expect(page.locator('#stretch-values')).toContainText('500.0 → 20000.0');
  expect(errors).toEqual([]);
});
test('PNG preview and directory filtering',async({page})=>{
  await page.goto('/?demo=1');await page.getByRole('option',{name:/preview.png/}).click();await expect(page.locator('#normal-image')).toBeVisible();await page.locator('#image-actual').click();await expect(page.locator('#image-zoom')).toHaveText('100%');
  await page.locator('#filter').fill('missing');await expect(page.locator('#file-list')).toContainText('没有匹配');await page.locator('#filter').fill('.png');await expect(page.getByRole('option')).toHaveCount(1);
});
test('Python syntax, HTML source, Markdown and relative images',async({page})=>{
  await page.goto('/?demo=1');await page.locator('#path').fill('/demo/scripts');await page.locator('#path').press('Enter');await page.getByRole('option',{name:/analyze.py/}).click();await expect(page.locator('.code-view')).toContainText('import rasterio');await expect(page.locator('.hljs-keyword').first()).toBeVisible();
  await page.getByRole('option',{name:/index.html/}).click();await expect(page.frameLocator('.html-report').locator('h1')).toHaveText('Remote Lens');await page.locator('#source-mode').click();await expect(page.locator('.code-view')).toContainText('<!doctype html>');
  await page.locator('#path').fill('/demo');await page.locator('#path').press('Enter');await page.getByRole('option',{name:/README.md/}).click();await expect(page.locator('.markdown-view h1')).toHaveText('Remote Lens 示例数据');await expect(page.locator('.markdown-view img')).toHaveJSProperty('naturalWidth',640);
});
test('BigTIFF local file',async({page})=>{
  await page.goto('/');await page.locator('#local-input').setInputFiles(path.resolve('public/fixtures/bigtiff.tif'));await expect(page.locator('.badge')).toHaveText('BigTIFF');await ready(page);await expect(page.locator('#raster-canvas')).toHaveJSProperty('width',256);
});
test('65536 square image is a bounded local preview',async({page})=>{
  await page.goto('/');await page.locator('#local-input').setInputFiles(path.resolve('public/fixtures/huge-shared-tiles.tif'));await expect(page.locator('#raster-panel')).toBeVisible();await ready(page);await expect(page.locator('#preview-message')).toContainText('局部');const dimensions=await page.locator('#raster-canvas').evaluate((c:HTMLCanvasElement)=>[c.width,c.height]);expect(dimensions[0]).toBeLessThanOrEqual(1400);expect(dimensions[1]).toBeLessThanOrEqual(1000);
});
test('multipage TIFF updates band controls',async({page})=>{
  await page.goto('/');await page.locator('#local-input').setInputFiles(path.resolve('public/fixtures/multipage.tif'));await expect(page.locator('#raster-page')).toBeVisible();await ready(page);await page.locator('#raster-page').selectOption({value:'1'});await ready(page);await expect(page.locator('#raster-mode')).toHaveValue('gray');await expect(page.locator('#band-r option')).toHaveCount(1);await expect(page.locator('#raster-page')).toHaveValue('1');
});
test('Markdown script and remote network image are blocked',async({page})=>{
  await page.goto('/');const requests:string[]=[];page.on('request',r=>{if(r.url().includes('example.invalid'))requests.push(r.url());});
  const text='<script>window.pwned=true</script>\n<img src="https://example.invalid/image" onerror="window.pwned=true">\n\n![remote](https://example.invalid/remote.png)\n\n# Safe';
  await page.locator('#local-input').setInputFiles({name:'unsafe.md',mimeType:'text/markdown',buffer:Buffer.from(text)});await expect(page.locator('.markdown-view h1')).toHaveText('Safe');expect(await page.evaluate(()=>('pwned' in window))).toBe(false);expect(requests).toEqual([]);
});
test('switching files clears old previews and disconnects cleanly',async({page})=>{
  await page.goto('/?demo=1');await expect(page.locator('#band-r')).toBeVisible();await page.getByRole('option',{name:/preview.png/}).click();await page.getByRole('option',{name:/multiband.tif/}).click();await expect(page.locator('#raster-panel')).toBeVisible();await ready(page);await expect(page.locator('#normal-image')).toHaveCount(0);await page.locator('#disconnect').click();await expect(page.locator('#preview-body')).toContainText('连接已断开');
});
