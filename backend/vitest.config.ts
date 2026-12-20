import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        environment: 'node',
        include: ['src/__tests__/**/*.test.ts'],
        globals: false,
        pool: 'forks',
        fileParallelism: false,
        isolate: false,
        coverage: {
            reporter: ['text', 'json-summary'],
            include: ['src/**/*.ts'],
            exclude: ['src/__tests__/**']
        }
    }
});