import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
const edge='C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const executablePath=process.env.PLAYWRIGHT_EXECUTABLE_PATH||(existsSync(edge)?edge:undefined);
export default defineConfig({
  testDir:'tests',testMatch:'*.e2e.ts',workers:1,timeout:30000,
  use:{baseURL:'http://127.0.0.1:4174',viewport:{width:360,height:800},launchOptions:{executablePath},trace:'retain-on-failure'},
  webServer:{command:'npm run dev -- --port 4174 --strictPort',url:'http://127.0.0.1:4174',reuseExistingServer:false,env:{VITE_SUPABASE_URL:'https://fake-cake.supabase.test',VITE_SUPABASE_ANON_KEY:'sb_publishable_test-fixture-only'}}
});
