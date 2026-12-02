import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

test('remote report resolves SFTP resources, reads on scroll and opens originals on click', async ({page}) => {
  const png=readFileSync('public/fixtures/preview.png').toString('base64');
  const paths={html:'/runs/42/report.htm',top:'/runs/42/img/图 1.png',far:'/runs/shared/far.png',
    original:'/originals/full.png',missing:'/runs/42/missing.png',css:'/runs/42/styles/report.css'};
  const html=`<!doctype html><html><head><link rel="stylesheet" href="styles/report.css"></head>
    <body><h1>训练报告</h1><img width="120" src="img/%E5%9B%BE%201.png?v=2" alt="首图">
    <img src="missing.png"><a href="/originals/full.png">查看原图</a>
    <div style="height:4000px"></div>${' '.repeat(265000)}
    <img src="../shared/far.png" alt="末图"><img src="https://example.invalid/blocked.png">
    <h2>报告末尾</h2>${'<p><img width="160" height="96" src="../shared/far.png"></p>'.repeat(997)}</body></html>`;
  const traffic:string[]=[];
  page.on('request',r=>{if(r.url().includes('example.invalid'))traffic.push(r.url());});
  await page.route(url=>url.pathname==='/',async route=>{
    const response=await route.fetch();
    await route.fulfill({response,headers:{...response.headers(),'content-security-policy':"frame-src 'self'; img-src 'self' blob: data:; object-src 'none'"}});
  });
  await page.addInitScript(({paths,html,png})=>{
    const enc=new TextEncoder();
    const image=Uint8Array.from(atob(png),c=>c.charCodeAt(0));
    const files=new Map<string,Uint8Array>([[paths.html,enc.encode(html)],[paths.css,enc.encode('h1{color:rgb(12,34,56)}')],
      [paths.top,image],[paths.far,image],[paths.original,image]]);
    const entry=(p:string)=>({path:p,name:p.split('/').pop(),isDir:false,isLink:false,modified:0,size:files.get(p)!.length});
    const profile={id:'html',name:'Report server',host:'localhost',port:22,username:'reader',auth:'password',keyPath:'',startPath:''};
    const reads:string[]=[];
    Object.assign(window,{htmlReads:reads,isTauri:true,__TAURI_INTERNALS__:{invoke:async(cmd:string,args:{path:string;offset:number;length:number})=>{
      if(cmd==='load_profiles')return [profile];
      if(cmd==='probe_host')return {fingerprint:'test',knownFingerprint:'test'};
      if(cmd==='connect')return {id:'html',home:'/runs/42'};
      if(cmd==='list_dir')return {entries:[entry(paths.html)],done:true};
      if(cmd==='stat_file'){if(!files.has(args.path))throw Error('找不到文件');return entry(args.path);}
      if(cmd==='read_range'){
        reads.push(args.path);
        if(args.path===paths.top && document.body.dataset.holdImage){
          document.body.dataset.imagePending='yes';
          await new Promise<void>(resolve=>window.addEventListener('finish-image',()=>resolve(),{once:true}));
        }
        return files.get(args.path)!.slice(args.offset,args.offset+args.length).buffer;
      }
      return null;
    }}});
  },{paths,html,png});
  await page.goto('/');
  await page.locator('[data-profile="html"]').click();
  await page.locator('#conn-password').fill('test');
  await page.locator('#submit-connection').click();
  await page.getByRole('option',{name:/report.htm/}).click();
  const report=page.frameLocator('.html-report');
  await expect(report.getByRole('heading',{name:'训练报告'})).toHaveCSS('color','rgb(12, 34, 56)');
  await expect(report.getByAltText('首图')).toHaveJSProperty('naturalWidth',640);
  await expect(report.getByAltText(/图片无法显示/)).toBeVisible();
  const reads=()=>page.evaluate(()=>(window as Window & {htmlReads?:string[]}).htmlReads);
  expect(await reads()).not.toContain(paths.far);
  expect(await reads()).not.toContain(paths.original);
  await report.getByRole('link',{name:'查看原图'}).click();
  await expect(page.getByRole('dialog').locator('img')).toHaveJSProperty('naturalWidth',640);
  await page.getByRole('button',{name:'返回网页'}).click();
  await report.getByAltText('末图').scrollIntoViewIfNeeded();
  await expect(report.getByAltText('末图')).toHaveJSProperty('naturalWidth',640);
  await expect(report.getByText('报告末尾')).toBeVisible();
  await page.getByRole('button',{name:'源码',exact:true}).click();
  await expect(page.locator('.code-view')).toContainText('<!doctype html>');
  await page.evaluate(()=>{document.body.dataset.holdImage='yes';});
  await page.getByRole('button',{name:'网页预览'}).click();
  await expect(page.locator('body')).toHaveAttribute('data-image-pending','yes');
  await page.getByRole('button',{name:'源码',exact:true}).click();
  await expect(page.locator('.code-view')).toContainText('<!doctype html>');
  await page.evaluate(()=>window.dispatchEvent(new Event('finish-image')));
  await expect(page.locator('.html-report')).toHaveCount(0);
  expect(traffic).toEqual([]);
});

test('oversized HTML keeps paged source available', async ({page})=>{
  await page.goto('/');
  await page.locator('#local-input').setInputFiles({name:'large.html',mimeType:'text/html',buffer:Buffer.alloc(4*1024*1024+1,32)});
  await expect(page.locator('#preview-message')).toContainText('4 MiB');
  await expect(page.locator('#next-text')).toBeEnabled();
  await expect(page.locator('.html-report')).toHaveCount(0);
});
