/**
 * Compatibility polyfills for older Chromium WebView2 (Windows), WebKitGTK (Linux),
 * and WKWebView (macOS) engines when running modern libraries such as pdfjs-dist v6.
 */

const HEX_TABLE: string[] = Array.from({ length: 256 }, (_, i) =>
  i.toString(16).padStart(2, '0')
);

type Uint8ArrayProtoExt = Uint8Array & {
  toHex?: () => string;
  toBase64?: (options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }) => string;
};

type Uint8ArrayCtorExt = Uint8ArrayConstructor & {
  fromHex?: (hex: string) => Uint8Array;
  fromBase64?: (
    base64: string,
    options?: { alphabet?: 'base64' | 'base64url' }
  ) => Uint8Array;
};

const u8Proto = Uint8Array.prototype as Uint8ArrayProtoExt;
const u8Ctor = Uint8Array as Uint8ArrayCtorExt;

if (typeof u8Proto.toHex !== 'function') {
  Object.defineProperty(u8Proto, 'toHex', {
    configurable: true,
    writable: true,
    value: function toHex(this: Uint8Array): string {
      let out = '';
      for (let i = 0; i < this.length; i++) {
        out += HEX_TABLE[this[i]];
      }
      return out;
    },
  });
}

if (typeof u8Ctor.fromHex !== 'function') {
  Object.defineProperty(u8Ctor, 'fromHex', {
    configurable: true,
    writable: true,
    value: function fromHex(hex: string): Uint8Array {
      if (typeof hex !== 'string' || hex.length % 2 !== 0) {
        throw new SyntaxError('Invalid hex string');
      }
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) {
        const byte = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
        if (Number.isNaN(byte)) throw new SyntaxError('Invalid hex character');
        out[i] = byte;
      }
      return out;
    },
  });
}

if (typeof u8Proto.toBase64 !== 'function') {
  Object.defineProperty(u8Proto, 'toBase64', {
    configurable: true,
    writable: true,
    value: function toBase64(
      this: Uint8Array,
      options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }
    ): string {
      const chunks: string[] = [];
      const chunkSize = 0x8000;
      for (let i = 0; i < this.length; i += chunkSize) {
        chunks.push(String.fromCharCode(...this.subarray(i, i + chunkSize)));
      }
      let b64 = btoa(chunks.join(''));
      if (options?.alphabet === 'base64url') {
        b64 = b64.replace(/\+/g, '-').replace(/\//g, '_');
      }
      if (options?.omitPadding) {
        b64 = b64.replace(/=+$/, '');
      }
      return b64;
    },
  });
}

if (typeof u8Ctor.fromBase64 !== 'function') {
  Object.defineProperty(u8Ctor, 'fromBase64', {
    configurable: true,
    writable: true,
    value: function fromBase64(
      base64: string,
      options?: { alphabet?: 'base64' | 'base64url' }
    ): Uint8Array {
      let normalized = base64.replace(/\s+/g, '');
      if (options?.alphabet === 'base64url') {
        normalized = normalized.replace(/-/g, '+').replace(/_/g, '/');
      }
      while (normalized.length % 4 !== 0) {
        normalized += '=';
      }
      const bin = atob(normalized);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
      }
      return out;
    },
  });
}

// Map.prototype.getOrInsert / getOrInsertComputed (TC39 Upsert / ES2026)
type MapProtoExt = Map<unknown, unknown> & {
  getOrInsert?: <K, V>(this: Map<K, V>, key: K, defaultValue: V) => V;
  getOrInsertComputed?: <K, V>(this: Map<K, V>, key: K, callback: (key: K) => V) => V;
};

const mapProto = Map.prototype as MapProtoExt;
if (typeof mapProto.getOrInsert !== 'function') {
  Object.defineProperty(mapProto, 'getOrInsert', {
    configurable: true,
    writable: true,
    value: function getOrInsert<K, V>(this: Map<K, V>, key: K, defaultValue: V): V {
      if (this.has(key)) return this.get(key) as V;
      this.set(key, defaultValue);
      return defaultValue;
    },
  });
}

if (typeof mapProto.getOrInsertComputed !== 'function') {
  Object.defineProperty(mapProto, 'getOrInsertComputed', {
    configurable: true,
    writable: true,
    value: function getOrInsertComputed<K, V>(
      this: Map<K, V>,
      key: K,
      callback: (key: K) => V
    ): V {
      if (this.has(key)) return this.get(key) as V;
      const val = callback(key);
      this.set(key, val);
      return val;
    },
  });
}

// WeakMap.prototype.getOrInsert / getOrInsertComputed
type WeakMapProtoExt = WeakMap<WeakKey, unknown> & {
  getOrInsert?: <K extends WeakKey, V>(this: WeakMap<K, V>, key: K, defaultValue: V) => V;
  getOrInsertComputed?: <K extends WeakKey, V>(
    this: WeakMap<K, V>,
    key: K,
    callback: (key: K) => V
  ) => V;
};

const weakMapProto = WeakMap.prototype as WeakMapProtoExt;
if (typeof weakMapProto.getOrInsert !== 'function') {
  Object.defineProperty(weakMapProto, 'getOrInsert', {
    configurable: true,
    writable: true,
    value: function getOrInsert<K extends WeakKey, V>(
      this: WeakMap<K, V>,
      key: K,
      defaultValue: V
    ): V {
      if (this.has(key)) return this.get(key) as V;
      this.set(key, defaultValue);
      return defaultValue;
    },
  });
}

if (typeof weakMapProto.getOrInsertComputed !== 'function') {
  Object.defineProperty(weakMapProto, 'getOrInsertComputed', {
    configurable: true,
    writable: true,
    value: function getOrInsertComputed<K extends WeakKey, V>(
      this: WeakMap<K, V>,
      key: K,
      callback: (key: K) => V
    ): V {
      if (this.has(key)) return this.get(key) as V;
      const val = callback(key);
      this.set(key, val);
      return val;
    },
  });
}

// Promise.withResolvers (ES2024)
type PromiseCtorExt = PromiseConstructor & {
  withResolvers?: <T>() => {
    promise: Promise<T>;
    resolve: (value: T | PromiseLike<T>) => void;
    reject: (reason?: unknown) => void;
  };
  try?: <T, Args extends unknown[]>(
    fn: (...args: Args) => T | PromiseLike<T>,
    ...args: Args
  ) => Promise<Awaited<T>>;
};

const promiseCtor = Promise as PromiseCtorExt;
if (typeof promiseCtor.withResolvers !== 'function') {
  Object.defineProperty(promiseCtor, 'withResolvers', {
    configurable: true,
    writable: true,
    value: function withResolvers<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
  });
}

if (typeof promiseCtor.try !== 'function') {
  Object.defineProperty(promiseCtor, 'try', {
    configurable: true,
    writable: true,
    value: function promiseTry<T, Args extends unknown[]>(
      fn: (...args: Args) => T | PromiseLike<T>,
      ...args: Args
    ): Promise<Awaited<T>> {
      return new Promise((resolve, reject) => {
        try {
          resolve(fn(...args) as Awaited<T>);
        } catch (err) {
          reject(err);
        }
      });
    },
  });
}
