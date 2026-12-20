import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import pages from 'sidepages/react'

export default defineConfig({
  base: '/AssetTally/',
  plugins: [react(), pages({ mode: 'static' })],
})
