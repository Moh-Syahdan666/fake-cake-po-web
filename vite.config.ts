import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig(({mode}) => {
  const env=loadEnv(mode,process.cwd(),'VITE_');
  const key=env.VITE_SUPABASE_ANON_KEY;
  if(key){
    let role='';
    try{role=JSON.parse(Buffer.from(key.split('.')[1]??'', 'base64url').toString()).role;}catch{/* Publishable keys are not JWTs. */}
    if(key.startsWith('sb_secret_')||role==='service_role')throw new Error('Gunakan kunci publik Supabase di VITE_SUPABASE_ANON_KEY. Kunci rahasia ditolak.');
  }
  return {plugins:[react()],build:{target:'es2022'}};
});
