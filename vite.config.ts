import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
    root: 'web',
    plugins: [react()],
    build: {
        outDir: '../dist', emptyOutDir: true,
        // Bump the -2 to give every built file a new name, past a bad copy a browser cached for a year.
        rollupOptions: { output: { entryFileNames: 'assets/[name]-[hash]-2.js', chunkFileNames: 'assets/[name]-[hash]-2.js', assetFileNames: 'assets/[name]-[hash]-2[extname]' } },
    },
    test: { environment: 'jsdom', include: ['src/**/*.test.ts', 'src/**/*.test.tsx'], setupFiles: ['src/test-setup.ts'],
        testTimeout: 15_000, // the big-table tests take 2 s alone and several times that on a busy machine
        coverage: { include: ['src/**/*.{ts,tsx}'], reporter: ['text'] } },
});
