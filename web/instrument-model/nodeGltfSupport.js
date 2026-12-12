export function installNodeGltfImageSupport() {
  if (typeof globalThis.self === "undefined") {
    globalThis.self = globalThis;
  }
  if (typeof globalThis.createImageBitmap === "undefined") {
    globalThis.createImageBitmap = async (blob) => {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
      const isPng =
        bytes.length >= 24 &&
        bytes[0] === 0x89 &&
        bytes[1] === 0x50 &&
        bytes[2] === 0x4e &&
        bytes[3] === 0x47;
      const width = isPng ? view.getUint32(16, false) : 1;
      const height = isPng ? view.getUint32(20, false) : 1;
      return { width, height, close() {} };
    };
  }
}
