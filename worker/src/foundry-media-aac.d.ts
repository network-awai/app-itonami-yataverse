declare module '@moq/libav/wasm-factory' {
  const create: (options: Record<string, unknown>) => Promise<unknown>;
  export default create;
}

declare module '*foundry-aac-decoder.wasm' {
  const module: WebAssembly.Module;
  export default module;
}
