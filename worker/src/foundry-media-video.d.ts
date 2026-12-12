declare module '@libav.js/variant-mediarecorder-transcoder/dist/libav-4.10.6.1.1-mediarecorder-transcoder.wasm.js' {
  const create: (options: Record<string, unknown>) => Promise<unknown>;
  export default create;
}

declare module '*foundry-video-decoder.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
