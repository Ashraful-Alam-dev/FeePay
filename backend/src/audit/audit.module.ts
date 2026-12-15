import { Global, Module } from '@nestjs/common';
import { AuditController } from './audit.controller';
import { AuditService } from './audit.service';

// Used by both the api and the worker.
@Global()
@Module({ providers: [AuditService], exports: [AuditService] })
export class AuditModule {}

// Only the api process serves the admin read endpoint.
@Module({ controllers: [AuditController] })
export class AuditApiModule {}
