import { expect, test } from '@playwright/test';

test('50,000 JPGs can be browsed and searched in batches', async ({page}) => {
  await page.addInitScript(() => {
    const p = {id:'images',name:'Images',host:'localhost',port:22,username:'viewer',auth:'password',keyPath:'',startPath:''};
    let next = 0;
    const jpg = atob(document.createElement('canvas').toDataURL('image/jpeg').split(',')[1]);
    const bytes = Uint8Array.from(jpg,c=>c.charCodeAt(0));
    Object.assign(window,{isTauri:true,__TAURI_INTERNALS__:{invoke:async (cmd:string,args:{first:boolean;offset:number;length:number})=>{
      if(cmd==='load_profiles')return [p];
      if(cmd==='probe_host')return {fingerprint:'test',knownFingerprint:'test'};
      if(cmd==='connect')return {id:'images',home:'/photos'};
      if(cmd==='list_dir'){
        if(args.first){next=0;performance.mark('directory-open');}
        const entries=[];
        while(entries.length<100 && next<50000){
          const name='frame-'+String(next++).padStart(5,'0')+'.jpg';
          entries.push({name,path:'/photos/'+name,size:bytes.length,isDir:false,isLink:false,modified:0});
        }
        return {entries,done:entries.length<100};
      }
      if(cmd==='read_range'){
        document.body.dataset.imageRead='yes';
        return bytes.slice(args.offset,args.offset+args.length).buffer;
      }
      return null;
    }}});
  });
  await page.goto('/');
  await page.locator('[data-profile="images"]').click();
  await page.locator('#conn-password').fill('test');
  await page.locator('#submit-connection').click();
  await expect(page.locator('#folder-count')).toHaveText('已加载 100 项');
  const first=page.locator('[title="frame-00000.jpg"]');
  await first.click({trial:true});
  console.log('Simulated IPC, first actionable JPG (ms)',Math.round(await page.evaluate(()=>performance.measure('first-actionable','directory-open').duration)));
  expect(await page.locator('body').getAttribute('data-image-read')).toBeNull();
  await first.click();
  await expect(page.locator('#preview-body img')).toBeVisible();
  await page.locator('#file-list').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(page.locator('#folder-count')).toHaveText('已加载 200 项');
  expect(await page.locator('.file-row').count()).toBeLessThan(50);
  await page.locator('#filter').fill('frame-49999');
  await expect(page.getByRole('option')).toHaveCount(0);
  await page.getByRole('button',{name:'搜索整个目录'}).click();
  await expect(page.locator('#folder-count')).toHaveText('共 50000 项',{timeout:25000});
  await expect(page.getByRole('option')).toHaveText(/frame-49999.jpg/);
  await page.locator('#filter').fill('');
  await page.locator('#file-list').evaluate(el=>{el.scrollTop=el.scrollHeight;});
  await expect(page.locator('[title="frame-49999.jpg"]')).toBeVisible();
  expect(await page.locator('.file-row').count()).toBeLessThan(50);
});

test('leaving during a scan discards an outstanding remote page', async ({page}) => {
  await page.addInitScript(() => {
    const profile = {id:'photos', name:'Photos', host:'localhost', port:22, username:'viewer', auth:'password', keyPath:'', startPath:''};
    const fixture = (path:string, name:string, isDir=false) => ({name,path:path+'/'+name,isDir,isLink:false,size:1,modified:0});
    let pages = 0;
    Object.assign(window, {isTauri:true, __TAURI_INTERNALS__:{invoke:async (cmd:string, args:{path:string;first:boolean}) => {
      if(cmd==='load_profiles')return [profile];
      if(cmd==='probe_host')return {fingerprint:'test',knownFingerprint:'test'};
      if(cmd==='connect')return {id:'photos',home:'/photos'};
      if(cmd==='list_dir'){
        if(args.path==='/photos/child')return {done:true,entries:[fixture(args.path,'current.py')]};
        pages++;
        document.body.dataset.pages=String(pages);
        if(args.first)return {done:false,entries:[fixture(args.path,'child',true),
          ...Array.from({length:99},(_,i)=>fixture(args.path,i+'.jpg'))]};
        await new Promise<void>(resolve=>window.addEventListener('release-directory-page',()=>resolve(),{once:true}));
        return {done:false,entries:[fixture(args.path,'late.jpg')]};
      }
      return null;
    }}});
  });
  await page.goto('/');
  await page.locator('[data-profile="photos"]').click();
  await page.locator('#conn-password').fill('test');
  await page.locator('#submit-connection').click();
  await expect(page.locator('#folder-count')).toHaveText('已加载 100 项');
  await page.locator('#sort-size').click();
  await expect(page.locator('body')).toHaveAttribute('data-pages','2');
  await page.getByRole('button',{name:'取消扫描'}).click();
  await page.evaluate(()=>window.dispatchEvent(new Event('release-directory-page')));
  await expect(page.locator('#folder-count')).toHaveText('已加载 101 项');
  await page.locator('#sort-name').click();
  await expect(page.locator('body')).toHaveAttribute('data-pages','3');
  await page.getByRole('option',{name:/child/}).dblclick();
  await expect(page.locator('#folder-count')).toHaveText('共 1 项');
  await page.evaluate(()=>window.dispatchEvent(new Event('release-directory-page')));
  await expect(page.getByRole('option')).toHaveText(/current.py/);
  await expect(page.locator('#folder-count')).toHaveText('共 1 项');
});
