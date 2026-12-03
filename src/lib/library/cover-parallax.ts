import { configure, defineImgAutoParallax } from 'img-auto-parallax'

// Browser-only: the element extends HTMLElement, so callers must import this lazily.
configure({
	model: 'fastdepth',
	// Cached depth maps let later visits skip the model download entirely.
	cacheModel: 'cache-api',
	cacheDepthMap: 'indexeddb',
	// The ONNX Runtime wasm (~28.7MB) exceeds Cloudflare's 25 MiB per-asset limit,
	// so load it from the CDN. Keep the version in sync with pnpm-lock.yaml.
	wasmPaths: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/',
})
defineImgAutoParallax()
