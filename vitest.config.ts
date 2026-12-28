import { defineConfig } from 'vitest/config'

export default defineConfig({
  // client 源码用 automatic JSX runtime（见 tsconfig.client.json）；esbuild 未显式指定时按 classic
  // 转换，单测里一渲染组件就会报 React is not defined
  esbuild: { jsx: 'automatic' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/__tests__/**/*.test.ts'],
  },
})
