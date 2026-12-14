import { Global, Module } from '@nestjs/common';
import { CloudinaryFileStore, FileStore } from '../imports/file-store';

/** One FileStore (Cloudinary) for imports, expense receipts, payslips and reports. Tests override it. */
@Global()
@Module({
  providers: [{ provide: FileStore, useClass: CloudinaryFileStore }],
  exports: [FileStore],
})
export class FilesModule {}
