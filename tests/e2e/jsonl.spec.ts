import { expect, test } from '@playwright/test';

test('preview a JSONL file selected in the remote directory listing', async ({page}) => {
  await page.addInitScript(() => {
    const profile = {id:'demo',name:'JSONL test',host:'localhost',port:22,username:'reader',auth:'password',keyPath:'',startPath:''};
    const data = new TextEncoder().encode('{"step":1}\n{"step":2}');
    Object.assign(window, {
      isTauri: true,
      __TAURI_INTERNALS__: {invoke: async (command:string, args:Record<string,unknown>) => {
        switch (command) {
          case 'load_profiles': return [profile];
          case 'probe_host': return {fingerprint:'test',knownFingerprint:'test'};
          case 'connect': return {id:'demo',home:'/logs'};
          case 'list_dir': return {done:true,entries:[{name:'events.jsonl',path:'/logs/events.jsonl',isDir:false,isLink:false,modified:0,size:data.length}]};
          case 'read_range':
            if(args.path!=='/logs/events.jsonl') throw Error('Unexpected file');
            return data.slice(Number(args.offset),Number(args.offset)+Number(args.length)).buffer;
        }
      }}
    });
  });
  await page.goto('/');
  await page.locator('[data-profile="demo"]').click();
  await page.locator('#conn-password').fill('test');
  await page.locator('#submit-connection').click();
  await page.getByRole('option',{name:/events\.jsonl/}).click();
  await expect(page.locator('.code-view code')).toHaveText('{"step":1}\n{"step":2}',{useInnerText:true});
});

for (const filename of ['events.jsonl', 'events.NDJSON']) {
  test('preview records in ' + filename, async ({page}) => {
    const records = '{"id":1,"text":"第一条"}\n{"id":2,"text":"第二条"}';
    await page.goto('/');
    await page.locator('#local-input').setInputFiles({
      name: filename, mimeType: 'application/octet-stream', buffer: Buffer.from(records)
    });
    const code = page.locator('.code-view code');
    await expect(code).toHaveText(records, {useInnerText:true});
    await expect(code.locator('.hljs-attr').first()).toBeVisible();
  });
}

test('decode a JSONL record spanning two preview chunks', async ({page}) => {
  const prefix = '{"text":"';
  const first = prefix + 'a'.repeat(256 * 1024 - 1 - prefix.length);
  await page.goto('/');
  await page.locator('#local-input').setInputFiles({
    name:'large.jsonl', mimeType:'application/octet-stream',
    buffer:Buffer.from(first + '图"}\n{"id":2}')
  });
  await expect(page.locator('#next-text')).toBeEnabled();
  await page.locator('#next-text').click();
  await expect(page.locator('.code-view code')).toHaveText('图"}\n{"id":2}');
  await expect(page.locator('#next-text')).toBeDisabled();
});
