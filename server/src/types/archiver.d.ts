declare module "archiver" {
  import { Transform } from "node:stream";

  export interface ArchiverOptions {
    zlib?: { level?: number };
    highWaterMark?: number;
    statConcurrency?: number;
  }

  export interface EntryData {
    name: string;
    date?: Date | string;
    mode?: number;
    prefix?: string;
    store?: boolean;
  }

  export class Archiver extends Transform {
    constructor(options?: ArchiverOptions);
    append(source: Buffer | string, data: EntryData): this;
    finalize(): Promise<void>;
    pointer(): number;
  }

  export class ZipArchive extends Archiver {
    constructor(options?: ArchiverOptions);
  }

  export class TarArchive extends Archiver {
    constructor(options?: ArchiverOptions);
  }

  export class JsonArchive extends Archiver {
    constructor(options?: ArchiverOptions);
  }
}
