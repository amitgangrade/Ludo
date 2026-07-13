/// <reference types="vitest/config" />
import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

// base './' keeps asset URLs relative so the same build works at
// https://<user>.github.io/<any-repo-name>/ and on localhost.
export default defineConfig({
  base: './',
  plugins: [preact()],
  build: { target: 'es2022' },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
