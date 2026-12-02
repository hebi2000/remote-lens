// Self-contained loopback SSH/SFTP integration test. Never uses production credentials.
const fs=require('fs');const fsp=require('fs/promises');const path=require('path');const crypto=require('crypto');const {spawn}=require('child_process');
const {Server,utils}=require('ssh2');const {chromium}=require('playwright');const assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),fixture=path.join(root,'public/fixtures');
const key=crypto.generateKeyPairSync('rsa',{modulusLength:2048}).privateKey.export({type:'pkcs1',format:'pem'});
const S=utils.sftp.STATUS_CODE;const handles=new Map();let serial=0;const clients=new Set();let app,browser;
const datasetSize = 50000;
const baseline = process.argv.includes('--baseline-0.1.2');
let fileOpens = 0;
const attrs=(stat)=>({mode:stat.isDirectory()?0o40755:0o100644,uid:1000,gid:1000,size:stat.size,atime:Math.floor(stat.atimeMs/1000),mtime:Math.floor(stat.mtimeMs/1000)});
const resolve=(p)=>{if(p==='.'||p==='/'||p==='/fixtures')return fixture;if(!p.startsWith('/fixtures/'))throw Error('outside fixture');const target=path.resolve(fixture,p.slice('/fixtures/'.length));if(!target.startsWith(fixture+path.sep))throw Error('outside fixture');return target;};
const server=new Server({hostKeys:[key],algorithms:{kex:['diffie-hellman-group14-sha256']}},client=>{
  clients.add(client);client.on('close',()=>clients.delete(client));client.on('error',()=>{});
  client.on('authentication',ctx=>{if(ctx.method==='password'&&ctx.username==='viewer'&&ctx.password==='fixture-only')ctx.accept();else ctx.reject();});
  client.on('ready',()=>client.on('session',accept=>accept().on('sftp',accept=>{
    const sftp=accept();const safe=fn=>(...args)=>Promise.resolve().then(()=>fn(...args)).catch(()=>sftp.status(args[0],S.FAILURE));
    const handle=(obj)=>{const b=Buffer.alloc(8);b.writeBigUInt64BE(BigInt(++serial));handles.set(b.toString('hex'),obj);return b;};
    sftp.on('REALPATH',safe(async(id,p)=>{resolve(p);sftp.name(id,[{filename:p==='.'?'/fixtures':p,longname:p,attrs:attrs(await fsp.stat(resolve(p)))}]);}));
    for(const op of ['STAT','LSTAT'])sftp.on(op,safe(async(id,p)=>sftp.attrs(id,attrs(await fsp.stat(resolve(p))))));
    sftp.on('OPENDIR',safe(async(id,p)=>{
      if(p==='/photos')return sftp.handle(id,handle({next:0}));
      const dir=resolve(p);const names=await fsp.readdir(dir);sftp.handle(id,handle({dir,names,done:false}));
    }));
    sftp.on('READDIR',safe(async(id,h)=>{
      const info=handles.get(h.toString('hex'));
      if(info.next!==undefined){
        if(info.next>=datasetSize)return sftp.status(id,S.EOF);
        const entries=[];
        for(let n=0;n<100 && info.next<datasetSize;n++,info.next++){
          const filename='frame-'+String(info.next).padStart(5,'0')+'.jpg';
          entries.push({filename,longname:filename,attrs:{mode:0o100644,size:info.next+1}});
        }
        return sftp.name(id,entries);
      }
      if(info.done){sftp.status(id,S.EOF);return;}info.done=true;sftp.name(id,await Promise.all(info.names.map(async n=>({filename:n,longname:n,attrs:attrs(await fsp.stat(path.join(info.dir,n)))}))));
    }));
    sftp.on('OPEN',safe(async(id,p,flags)=>{fileOpens++;if(flags!==utils.sftp.OPEN_MODE.READ){sftp.status(id,S.PERMISSION_DENIED);return;}sftp.handle(id,handle({file:await fsp.open(resolve(p),'r')}));}));
    sftp.on('FSTAT',safe(async(id,h)=>sftp.attrs(id,attrs(await handles.get(h.toString('hex')).file.stat()))));
    sftp.on('READ',safe(async(id,h,offset,length)=>{const file=handles.get(h.toString('hex')).file;const b=Buffer.alloc(Math.min(length,256*1024));const {bytesRead}=await file.read(b,0,b.length,offset);if(!bytesRead)sftp.status(id,S.EOF);else sftp.data(id,b.subarray(0,bytesRead));}));
    sftp.on('CLOSE',safe(async(id,h)=>{const info=handles.get(h.toString('hex'));handles.delete(h.toString('hex'));if(info?.file)await info.file.close();sftp.status(id,S.OK);}));
  })));
});
async function main(){
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const port=server.address().port;
  const profile={id:'test',name:'Loopback test',host:'127.0.0.1',port,username:'viewer',auth:'password',keyPath:'',startPath:''};
  const webview=await fsp.mkdtemp(path.join(require('os').tmpdir(),'remote-lens-webview-'));
  const debugPort=19347;
  const executable=baseline?'release/Remote-Lens-0.1.2.exe':'src-tauri/target/release/remote-lens.exe';
  app=spawn(path.join(root,executable),[],{windowsHide:true,env:{...process.env,WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:`--remote-debugging-port=${debugPort}`,WEBVIEW2_USER_DATA_FOLDER:webview},stdio:'inherit'});
  const deadline=Date.now()+20000;
  while(Date.now()<deadline){if(app.exitCode!==null)throw Error('Desktop exited with '+app.exitCode);try{const debug=await fetch(`http://127.0.0.1:${debugPort}/json/version`);browser=await chromium.connectOverCDP((await debug.json()).webSocketDebuggerUrl,{timeout:2000});break;}catch{await new Promise(r=>setTimeout(r,400));}}
  if(!browser)throw Error('Native WebView debug endpoint did not start');
  const page=browser.contexts()[0].pages()[0];await page.waitForSelector('#connect-new');
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  const invoke=(cmd,args)=>page.evaluate(({cmd,args})=>window.__TAURI_INTERNALS__.invoke(cmd,args),{cmd,args});
  const probe=await invoke('probe_host',{profile});assert.match(probe.fingerprint,/^SHA256:/);console.log('PASS SSH host key fingerprint');
  await assert.rejects(invoke('connect',{login:{profile,password:'fixture-only',fingerprint:'SHA256:wrong'}}));console.log('PASS host key mismatch rejected before authentication');
  const connection=await invoke('connect',{login:{profile,password:'fixture-only',fingerprint:probe.fingerprint}});assert.equal(connection.home,'/fixtures');console.log('PASS password authentication and SFTP home');
  const listing=await invoke('list_dir',{id:connection.id,path:'/fixtures',generation:1,first:true});assert((baseline?listing:listing.entries).some(e=>e.name==='multiband.tif'));console.log('PASS native SFTP directory listing');
  const bytes=await page.evaluate(async({id})=>{const b=await window.__TAURI_INTERNALS__.invoke('read_range',{id,path:'/fixtures/multiband.tif',offset:0,length:16,generation:0});return Array.from(new Uint8Array(b));},{id:connection.id});assert.deepEqual(bytes.slice(0,4),[73,73,42,0]);console.log('PASS SFTP range -> native binary IPC');
  await invoke('set_generation',{id:connection.id,generation:1});await assert.rejects(invoke('read_range',{id:connection.id,path:'/fixtures/multiband.tif',offset:0,length:10,generation:0}));console.log('PASS stale reads cancelled');
  const destination=path.join(root,'tools/native-downloaded.png');await invoke('download_file',{id:connection.id,path:'/fixtures/preview.png',destination,token:'smoke-download'});assert.deepEqual(await fsp.readFile(destination),await fsp.readFile(path.join(fixture,'preview.png')));console.log('PASS complete native download');
  await invoke('disconnect',{id:connection.id});
  // Use the actual dialog and file list for the end-to-end remote image path.
  await page.locator('#connect-new').click();await page.locator('#conn-host').fill('127.0.0.1');await page.locator('#conn-port').fill(String(port));await page.locator('#conn-user').fill('viewer');await page.locator('#conn-password').fill('fixture-only');await page.locator('#submit-connection').click();
  await page.getByRole('option',{name:/^multiband.tif/}).click();await page.waitForFunction(()=>document.querySelector('#raster-canvas')?.width===512&&!document.querySelector('#preview-body')?.classList.contains('loading'),{timeout:15000});
  await page.locator('#raster-mode').selectOption('gray');await page.waitForFunction(()=>!document.querySelector('#preview-body').classList.contains('loading'),{timeout:10000});
  await page.screenshot({path:path.join(root,'artifacts/native-preview.png')});assert.deepEqual(errors,[]);console.log('PASS native UI -> SSH -> GeoTIFF worker -> rendered canvas');
  const pathInput=page.locator('#path');
  await pathInput.fill('/photos');
  const opensBefore=fileOpens;
  const start=performance.now();
  await pathInput.press('Enter');
  const first=page.locator('[title="frame-00000.jpg"]');
  await first.waitFor({timeout:150000});
  await first.click({trial:true});
  console.log('50,000 JPG names, first actionable row ('+(baseline?'0.1.2':'0.1.3')+'): '+Math.round(performance.now()-start)+' ms');
  if(!baseline){
    assert.equal(await page.locator('#folder-count').textContent(),'已加载 100 项');
    await page.locator('#file-list').evaluate(el=>{el.scrollTop=el.scrollHeight;});
    await page.waitForFunction(()=>document.querySelector('#folder-count').textContent==='已加载 200 项');
    assert((await page.locator('.file-row').count())<50);
    await page.locator('#filter').fill('frame-49999');
    await page.locator('#filter').press('Enter');
    await page.waitForFunction(()=>document.querySelector('#folder-count').textContent==='共 50000 项',null,{timeout:150000});
    await page.locator('[title="frame-49999.jpg"]').waitFor();
    await page.locator('#filter').fill('');
    await page.locator('#sort-size').click();
    assert.equal(await page.locator('.file-row').first().getAttribute('title'),'frame-49999.jpg');
    console.log('PASS scroll fetched 100 more, full search found last JPG, 50000 unique paths, global size sort');
  }
  assert.equal(fileOpens,opensBefore);console.log('PASS zero file opens while browsing JPG names');
  const stored=await invoke('load_profiles',{});await invoke('save_profiles',{profiles:stored.filter(p=>!(p.host==='127.0.0.1'&&p.port===port))});
  await page.locator('#disconnect').click();console.log('PASS clean disconnect');
}
if(process.argv.includes('--serve')){
  server.listen(0,'127.0.0.1',()=>console.log(server.address().port));
  process.stdin.resume();
  process.stdin.on('end',()=>{for(const c of clients)c.end();server.close();});
}else{
  main().then(()=>console.log('NATIVE INTEGRATION PASS')).catch(e=>{console.error(e);process.exitCode=1;}).finally(async()=>{try{await browser?.close();}catch{}app?.kill();for(const c of clients)c.end();server.close();setTimeout(()=>process.exit(process.exitCode||0),500).unref();});
}
