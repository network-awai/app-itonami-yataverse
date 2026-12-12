declare module 'tesseract.js-core/tesseract-core-lstm.js' {
  interface TessApi {
    Init(path: string, language: string, mode: number): number;
    SetImageFile(): void;
    SetSourceResolution(dpi: number): void;
    Recognize(monitor: null): number;
    GetUTF8Text(): string;
    GetHOCRText(page: number): string;
    Clear(): void;
    End(): void;
  }
  interface TessModule {
    FS: { writeFile(path: string, data: Uint8Array): void; unlink(path: string): void };
    TessBaseAPI: new () => TessApi;
    destroy(api: TessApi): void;
  }
  function create(options: {
    instantiateWasm(imports: WebAssembly.Imports, ready: (instance: WebAssembly.Instance, module: WebAssembly.Module) => void): WebAssembly.Exports;
    wasmBinary: Uint8Array;
    print(message: string): void;
    printErr(message: string): void;
  }): Promise<TessModule>;
  export default create;
}
declare module 'tesseract.js-core/tesseract-core-lstm.wasm' {
  const compiled: WebAssembly.Module;
  export default compiled;
}
declare module '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz' {
  const bytes: ArrayBuffer;
  export default bytes;
}
declare module '@tesseract.js-data/jpn/4.0.0_best_int/jpn.traineddata.gz' {
  const bytes: ArrayBuffer;
  export default bytes;
}
