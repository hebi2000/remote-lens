import {test,expect} from '@playwright/test';
test('directory single click selects; double click and Enter descend',async({page})=>{
  await page.goto('/?demo=1');await expect(page.locator('#band-r')).toBeVisible();
  await page.locator('#up').click();await expect(page.locator('#path')).toHaveValue('/demo');
  const folder=page.getByRole('option',{name:/imagery/});await folder.click();await expect(page.locator('#path')).toHaveValue('/demo');
  await folder.dblclick();await expect(page.locator('#path')).toHaveValue('/demo/imagery');
  await page.locator('#back').click();await expect(page.locator('#path')).toHaveValue('/demo');
  await page.getByRole('option',{name:/scripts/}).press('Enter');await expect(page.locator('#path')).toHaveValue('/demo/scripts');
});
test('two connected servers switch without logging in again and restore folders',async({page})=>{
  await page.addInitScript(()=>{
    const w=window as any;w.isTauri=true;w.testLog=[];
    const profiles=['A','B'].map(id=>({id,name:'Server '+id,host:id,port:22,username:'test',auth:'password',keyPath:'',startPath:''}));
    w.__TAURI_INTERNALS__={invoke:async(cmd:string,args:any)=>{
      w.testLog.push({cmd,args});
      if(cmd==='load_profiles')return profiles;
      if(cmd==='probe_host')return {fingerprint:'SHA256:test',knownFingerprint:'SHA256:test'};
      if(cmd==='connect')return {id:args.login.profile.id,home:'/home/'+args.login.profile.id};
      if(cmd==='list_dir')return {done:true,entries:[{name:'child',path:args.path+'/child',isDir:true,isLink:false,size:0,modified:0}]};
      if(cmd==='set_generation'&&args.id==='A')throw Error('old connection lost');
      return null;
    }};
  });
  await page.goto('/');await page.locator('[data-profile="A"]').click();await page.locator('#conn-password').fill('test');await page.locator('#submit-connection').click();await expect(page.locator('#path')).toHaveValue('/home/A');
  await page.getByRole('option',{name:/child/}).dblclick();await expect(page.locator('#path')).toHaveValue('/home/A/child');
  await page.locator('[data-profile="B"]').click();await page.locator('#conn-password').fill('test');await page.locator('#submit-connection').click();await expect(page.locator('#path')).toHaveValue('/home/B');
  await page.locator('[data-profile="A"]').click();await expect(page.locator('#path')).toHaveValue('/home/A/child');await expect(page.locator('#connection-dialog')).not.toBeVisible();
  await page.locator('[data-profile="B"]').click();await expect(page.locator('#path')).toHaveValue('/home/B');
  expect(await page.evaluate(()=>(window as any).testLog.filter((e:any)=>e.cmd==='connect').length)).toBe(2);
});
