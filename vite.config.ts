import { defineConfig } from 'vite';
export default defineConfig({ build: { target: 'es2022', sourcemap: false }, test: { include: ['tests/**/*.test.ts'] } } as never);
