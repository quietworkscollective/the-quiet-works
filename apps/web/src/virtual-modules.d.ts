declare module '*.glb.gz?url&inline' {
  const asset: string;
  export default asset;
}

declare module '*?raw' {
  const source: string;
  export default source;
}

