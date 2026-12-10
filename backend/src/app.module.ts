import { Module } from '@nestjs/common';
import { CoreModule } from './core.module';
import { HealthModule } from './health/health.module';

@Module({
  imports: [CoreModule, HealthModule],
})
export class AppModule {}
