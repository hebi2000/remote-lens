import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
export default defineConfig({
  testDir:'tests/e2e',workers:1,timeout:30000,
  use:{baseURL:'http://127.0.0.1:1420',viewport:{width:1440,height:940},launchOptions:existsSync(edge)?{executablePath:edge}:{},screenshot:'only-on-failure'},
  webServer:{command:'npm run dev',url:'http://127.0.0.1:1420',reuseExistingServer:true},
});
